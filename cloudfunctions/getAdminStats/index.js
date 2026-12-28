// 获取管理员仪表板统计数据
const cloud = require('wx-server-sdk');
cloud.init({
  env: cloud.DYNAMIC_CURRENT_ENV
});

const db = cloud.database();

exports.main = async (event, context, actor) => {
  if (!actor || actor.role !== 'admin' || !actor._id) {
    return {
      success: false,
      message: '无管理员权限'
    };
  }

  try {
    
    // 获取系统统计数据
    let buildingsResult, dormitoriesResult, studentsResult, teachersResult;
    
    try {
      buildingsResult = await db.collection('buildings').count();
    } catch (error) {
      console.warn('获取楼栋数据失败:', error && error.code || error && error.message);
      buildingsResult = { total: 0 };
    }
    
    try {
      // 寝室总数 - 直接查询dormitories表记录总数
      dormitoriesResult = await db.collection('dormitories').count();
    } catch (error) {
      console.warn('获取寝室数据失败:', error && error.code || error && error.message);
      dormitoriesResult = { total: 0 };
    }
    
    try {
      studentsResult = await db.collection('users').where({ role: 'student' }).count();
    } catch (error) {
      console.warn('获取学生数据失败:', error && error.code || error && error.message);
      studentsResult = { total: 0 };
    }
    
    try {
      teachersResult = await db.collection('users').where({ role: 'teacher' }).count();
    } catch (error) {
      console.warn('获取教师数据失败:', error && error.code || error && error.message);
      teachersResult = { total: 0 };
    }
    
    
    const systemStats = {
      totalBuildings: buildingsResult.total,
      totalDormitories: dormitoriesResult.total,
      totalStudents: studentsResult.total,
      totalTeachers: teachersResult.total
    };
    
    // 获取实时数据
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const tomorrow = new Date(today);
    tomorrow.setDate(tomorrow.getDate() + 1);
    
    let urgentProblemsCountResult, warningsResult, processingProblemsResult, completedTodayResult, totalProblemsResult;
    
    try {
      urgentProblemsCountResult = await db.collection('problems').where({
        urgent: true,
        status: db.command.neq('completed')
      }).count();
    } catch (error) {
      console.warn('获取紧急问题数据失败', error && error.code || error && error.message);
      urgentProblemsCountResult = { total: 0 };
    }
    
    try {
      totalProblemsResult = await db.collection('problems').count();
    } catch (error) {
      console.warn('获取问题总数数据失败:', error && error.code || error && error.message);
      totalProblemsResult = { total: 0 };
    }
    
    try {
      // 预警管理是整改数，整改数是指inspections表中的状态为pending的
      warningsResult = await db.collection('inspections').where({
        status: 'pending'
      }).count();
    } catch (error) {
      console.warn('获取预警数据失败:', error && error.code || error && error.message);
      warningsResult = { total: 0 };
    }
    
    try {
      processingProblemsResult = await db.collection('problems').where({
        status: 'processing'
      }).count();
    } catch (error) {
      console.warn('获取处理中问题数据失败', error && error.code || error && error.message);
      processingProblemsResult = { total: 0 };
    }
    
    try {
      completedTodayResult = await db.collection('problems').where({
        status: 'completed',
        updateTime: db.command.gte(today).and(db.command.lt(tomorrow))
      }).count();
    } catch (error) {
      console.warn('获取今日完成问题数据失败:', error && error.code || error && error.message);
      completedTodayResult = { total: 0 };
    }
    
    
    const realtimeData = {
      urgentProblems: urgentProblemsCountResult.total,
      warnings: warningsResult.total,
      processingProblems: processingProblemsResult.total,
      completedToday: completedTodayResult.total,
      totalProblems: totalProblemsResult.total
    };
    
    // 获取楼栋对比数据
    let buildingsListResult;
    try {
      buildingsListResult = await db.collection('buildings').limit(10).get(); // 限制楼栋数量
    } catch (error) {
      console.warn('获取楼栋列表失败:', error && error.code || error && error.message);
      buildingsListResult = { data: [] };
    }
    const buildingComparison = [];
    
    // 限制处理的楼栋数量，避免超时
    const limitedBuildings = buildingsListResult.data.slice(0, 5);
    
    for (const building of limitedBuildings) {
      // 获取该楼栋的最近检查平均分
      let inspectionsResult;
      try {
        inspectionsResult = await db.collection('inspections')
          .where({
            building: building.name
          })
          .orderBy('inspectionTime', 'desc')
          .limit(5) // 减少检查记录数量
          .get();
      } catch (error) {
        console.warn(`获取楼栋${building.name}的检查记录失败`, error && error.code || error && error.message);
        inspectionsResult = { data: [] };
      }
      
      let avgScore = 0;
      if (inspectionsResult.data.length > 0) {
        const totalScore = inspectionsResult.data.reduce((sum, inspection) => sum + (inspection.score || 0), 0);
        avgScore = Math.round(totalScore / inspectionsResult.data.length);
      }
      
      let level = 'poor';
      if (avgScore >= 90) level = 'excellent';
      else if (avgScore >= 80) level = 'good';
      else if (avgScore >= 70) level = 'average';
      
      buildingComparison.push({
        id: building._id,
        name: building.name,
        score: avgScore,
        level: level
      });
    }
    
    // 获取待处理事项（紧急问题优先）
    // 获取紧急且未完成的问题
    let urgentProblemsResult;
    try {
      urgentProblemsResult = await db.collection('problems')
        .where({
          urgent: true,
          status: db.command.neq('completed')
        })
        .orderBy('createTime', 'desc')
        .limit(3)
        .get();
    } catch (error) {
      console.warn('获取紧急问题失败', error && error.code || error && error.message);
      urgentProblemsResult = { data: [] };
    }
    
    // 获取普通且未完成的问题
    let normalProblemsResult;
    try {
      normalProblemsResult = await db.collection('problems')
        .where({
          urgent: false,
          status: db.command.neq('completed')
        })
        .orderBy('createTime', 'desc')
        .limit(3)
        .get();
    } catch (error) {
      console.warn('获取普通问题失败', error && error.code || error && error.message);
      normalProblemsResult = { data: [] };
    }
    
    // 合并并限制总数为3个问题
    let pendingItems = [];
    
    // 先添加紧急问题
    for (const problem of urgentProblemsResult.data) {
      pendingItems.push({
        id: problem._id,
        title: problem.title,
        description: `${problem.dormitoryNumber || problem.dormitory || '未指定寝室'}`,
        createTime: getTimeAgo(problem.createTime),
        type: 'urgent',
        urgency: 'high',
        urgencyText: '紧急'
      });
    }
    
    // 如果紧急问题不足3个，补充普通问题
    if (pendingItems.length < 3) {
      const remainingSlots = 3 - pendingItems.length;
      for (let i = 0; i < Math.min(remainingSlots, normalProblemsResult.data.length); i++) {
        const problem = normalProblemsResult.data[i];
        pendingItems.push({
          id: problem._id,
          title: problem.title,
          description: `${problem.dormitoryNumber || problem.dormitory || '未指定寝室'}`,
          createTime: getTimeAgo(problem.createTime),
          type: 'normal',
          urgency: 'normal',
          urgencyText: '普通'
        });
      }
    }
    
    // 确保最多只显示3个问题
    pendingItems = pendingItems.slice(0, 3);
    
    // 获取最新动态（保持原有逻辑）
    const recentActivities = [];
    
    // 获取最近的问题处理记录
    let problemRecordsResult;
    try {
      problemRecordsResult = await db.collection('problem_records')
        .orderBy('createTime', 'desc')
        .limit(3)
        .get();
      
      for (const record of problemRecordsResult.data) {
        try {
          const problemResult = await db.collection('problems').doc(record.problemId).get();
          if (problemResult.data) {
            const problem = problemResult.data;
            recentActivities.push({
              id: record._id,
              type: 'problem',
              icon: '🔧',
            title: `${problem.dormitoryInfo?.buildingName || ''}${problem.dormitoryInfo?.number || ''}室${problem.title}`,
            description: record.content,
            time: getTimeAgo(record.createTime),
              status: problem.status === 'completed' ? 'completed' : 'processing'
            });
          }
        } catch (error) {
          console.warn(`获取问题${record.problemId}详情失败:`, error && error.code || error && error.message);
        }
      }
    } catch (error) {
      console.warn('获取问题处理记录失败:', error && error.code || error && error.message);
    }
    
    // 获取最近的检查记录
    let inspectionRecordsResult;
    try {
      inspectionRecordsResult = await db.collection('inspections')
        .orderBy('inspectionTime', 'desc')
        .limit(2)
        .get();
      
      for (const inspection of inspectionRecordsResult.data) {
        recentActivities.push({
          id: inspection._id,
          type: 'check',
          icon: '🔍',
          title: `${inspection.building}${inspection.dormitoryNumber}室检查`,
          description: `检查完成，得分${inspection.score || 0}分`,
          time: getTimeAgo(inspection.inspectionTime),
          status: 'completed'
        });
      }
    } catch (error) {
      console.warn('获取检查记录失败', error && error.code || error && error.message);
    }
    
    // 按时间排序
    recentActivities.sort((a, b) => new Date(b.time) - new Date(a.time));
    
    return {
      success: true,
      data: {
        systemStats,
        realtimeData,
        buildingComparison,
        recentActivities: recentActivities.slice(0, 5),
        pendingItems: pendingItems
      }
    };
  } catch (error) {
    console.error('获取管理员统计数据失败', error && error.code || error && error.message);
    return {
      success: false,
      message: '获取统计数据失败: ' + error.message
    };
  }
};

// 计算时间差
function getTimeAgo(date) {
  const now = new Date();
  const diff = now - new Date(date);
  const minutes = Math.floor(diff / 60000);
  const hours = Math.floor(diff / 3600000);
  const days = Math.floor(diff / 86400000);
  
  if (minutes < 60) {
    return `${minutes}分钟前`;
  } else if (hours < 24) {
    return `${hours}小时前`;
  } else {
    return `${days}天前`;
  }
}
exports.main = require('./_shared/guard').protect('getAdminStats', cloud, exports.main);
