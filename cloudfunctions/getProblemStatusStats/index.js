// 通过teacherId查询所有problem的status并累计计算返回
const cloud = require('wx-server-sdk');
cloud.init({
  env: cloud.DYNAMIC_CURRENT_ENV
});

const db = cloud.database();

exports.main = async (event, context) => {
  console.log('云函数getProblemStatusStats 开始执行');
  console.log('接收到的参数:', event);
  
  try {
    const { teacherId, timeRange = 'month' } = event;
    
    console.log('getProblemStatusStats接收到的参数:', { teacherId, timeRange });
    
    // 检查参数
    if (!teacherId) {
      console.log('缺少teacherId参数');
      return {
        success: false,
        message: '缺少teacherId参数'
      };
    }
    
    // 计算时间范围
    const now = new Date();
    let startDate = new Date();
    let endDate = new Date();
    
    switch (timeRange) {
      case 'week':
        startDate.setDate(now.getDate() - 7);
        endDate = now;
        break;
      case 'month':
        startDate.setMonth(now.getMonth() - 1);
        endDate = now;
        break;
      case 'all':
        // 全部时间范围，不设置时间限制
        startDate = null;
        endDate = null;
        break;
      case 'custom':
        startDate = event.startDate ? new Date(event.startDate) : new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
        endDate = event.endDate ? new Date(event.endDate) : now;
        break;
      default:
        startDate.setMonth(now.getMonth() - 1);
        endDate = now;
    }
    
    console.log('时间范围:', { startDate, endDate, timeRange });
    
    // 获取该教师负责的学生列表
    const studentsResult = await db.collection('users').where({
      teacherId: teacherId,
      role: 'student'
    }).get();
    
    const students = studentsResult.data;
    console.log('负责的学生数量:', students.length);
    
    if (students.length === 0) {
      return {
        success: true,
        data: {
          totalProblems: 0,
          pendingProblems: 0,
          processingProblems: 0,
          resolvedProblems: 0,
          ignoredProblems: 0,
          problemTrend: [],
          problemTypes: []
        }
      };
    }
    
    // 获取学生寝室号列表
    const dormitoryNumbers = students
      .map(s => s.dormitoryNumber)
      .filter(d => d && d !== '未分配');
    
    console.log('寝室号列表:', dormitoryNumbers);
    
    if (dormitoryNumbers.length === 0) {
      return {
        success: true,
        data: {
          totalProblems: 0,
          pendingProblems: 0,
          processingProblems: 0,
          resolvedProblems: 0,
          ignoredProblems: 0,
          problemTrend: [],
          problemTypes: []
        }
      };
    }
    
    // 构建查询条件
    let whereCondition = {
      dormitoryNumber: db.command.in(dormitoryNumbers)
    };
    
    // 如果有时间范围限制，添加时间条件
    if (startDate && endDate) {
      whereCondition.createTime = db.command.gte(startDate).and(db.command.lte(endDate));
    }
    
    // 查询检查记录（有问题的检查记录）
    const inspectionsResult = await db.collection('inspections')
      .where(whereCondition)
      .orderBy('inspectionTime', 'desc')
      .get();
    
    const inspections = inspectionsResult.data;
    console.log('查询到的检查记录数量:', inspections.length);
    
    // 筛选出有问题的检查记录
    const inspectionsWithIssues = inspections.filter(inspection => 
      inspection.issues && inspection.issues.length > 0
    );
    
    console.log('有问题的检查记录数量:', inspectionsWithIssues.length);
    
    // 获取这些检查记录对应的整改记录
    let rectifications = [];
    if (inspectionsWithIssues.length > 0) {
      const inspectionIds = inspectionsWithIssues.map(inspection => inspection._id);
      const rectificationsResult = await db.collection('rectifications')
        .where({
          inspectionId: db.command.in(inspectionIds)
        })
        .get();
      
      rectifications = rectificationsResult.data;
      console.log('查询到的整改记录数量:', rectifications.length);
    }
    
    // 统计问题状态
    const statusStats = {
      totalProblems: inspectionsWithIssues.length,
      pendingProblems: 0,
      processingProblems: 0,
      resolvedProblems: 0,
      ignoredProblems: 0
    };
    
    // 统计问题类型
    const typeStats = {};
    
    // 统计待整改：有问题的检查记录但没有整改记录，或者整改记录状态为pending
    inspectionsWithIssues.forEach(inspection => {
      const rectification = rectifications.find(rect => rect.inspectionId === inspection._id);
      
      if (!rectification) {
        // 没有整改记录，算作待整改
        statusStats.pendingProblems++;
      } else {
        // 有整改记录，根据状态统计
        switch (rectification.status) {
          case 'pending':
            statusStats.pendingProblems++;
            break;
          case 'completed':
            statusStats.processingProblems++;
            break;
          case 'approved':
            statusStats.resolvedProblems++;
            break;
          case 'rejected':
            statusStats.ignoredProblems++;
            break;
        }
      }
      
      // 统计问题类型
      if (inspection.issues && Array.isArray(inspection.issues)) {
        inspection.issues.forEach(issue => {
          const type = issue.type || issue.name || '其他';
          typeStats[type] = (typeStats[type] || 0) + 1;
        });
      }
    });
    
    // 生成问题趋势数据（按天统计）
    const problemTrend = generateProblemTrend(inspectionsWithIssues, startDate, endDate);
    
    // 格式化问题类型数据
    const problemTypes = Object.entries(typeStats).map(([type, count]) => ({
      type,
      count
    }));
    
    const statistics = {
      ...statusStats,
      problemTrend,
      problemTypes
    };
    
    console.log('问题统计结果:', statistics);
    
    return {
      success: true,
      data: statistics
    };
    
  } catch (error) {
    console.error('获取问题状态统计失败:', error);
    return {
      success: false,
      message: '获取问题统计失败: ' + error.message
    };
  }
};

// 生成问题趋势数据
function generateProblemTrend(inspections, startDate, endDate) {
  const trendMap = new Map();
  
  // 初始化所有日期
  if (startDate && endDate) {
    const currentDate = new Date(startDate);
    while (currentDate <= endDate) {
      const dateKey = currentDate.toISOString().split('T')[0];
      trendMap.set(dateKey, {
        date: dateKey,
        count: 0
      });
      currentDate.setDate(currentDate.getDate() + 1);
    }
  }
  
  // 统计每天的问题数量
  inspections.forEach(inspection => {
    const date = new Date(inspection.inspectionTime || inspection.createTime);
    const dateKey = date.toISOString().split('T')[0];
    
    if (trendMap.has(dateKey)) {
      const dayData = trendMap.get(dateKey);
      dayData.count += 1;
    }
  });
  
  return Array.from(trendMap.values());
}
exports.main = require('./_shared/guard').protect('getProblemStatusStats', cloud, exports.main);
