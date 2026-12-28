// 云函数入口文件
const cloud = require('wx-server-sdk')

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV }) // 使用当前云环境
const db = cloud.database()
const _ = db.command

// 云函数入口函数
exports.main = async (event, context) => {
  try {
    console.log('🚀 getTeacherInspections 云函数开始执行');
    console.log('📥 接收到的参数:', JSON.stringify(event, null, 2));
    
    const { teacherId } = event
    
    if (!teacherId) {
      console.error('❌ 缺少必要参数：teacherId');
      return {
        success: false,
        message: '缺少必要参数：teacherId'
      }
    }
    
    console.log('👤 教师标识:', teacherId, '(类型:', typeof teacherId, ')');
    console.log('🔍 当前查询的teacherId:', teacherId);
    
    // teacherId 现在是数组，使用 db.command.in 查询
    // 查询 teacherId 数组中包含当前教师ID的所有检查记录
    console.log('🔍 使用 db.command.in 查询 teacherId 数组包含:', teacherId);
    
    // 查询详细检查记录（从 inspections 集合）
    // 只要 teacherId 数组中包含当前教师ID，就显示该检查记录
    const inspectionsRes = await db.collection('inspections')
      .where({
        teacherId: _.in([teacherId]) // teacherId 现在是数组，查询数组中包含当前教师ID的记录
        // 移除 isCrossTeacherInspection 和 taskSource 过滤条件
        // 只要教师负责该寝室，无论是跨教师检查还是管理员分配，都应该显示
      })
      .orderBy('createdAt', 'desc')
      .limit(100)
      .get()
    
    console.log('📋 inspections 查询结果数量:', inspectionsRes.data.length);
    
    // 不再查询检查报告汇总（从 inspection_reports 集合）
    // 因为数据可能重复，我们只使用详细的检查记录
    
    // 处理检查记录数据
    const inspections = inspectionsRes.data.map(inspection => {
      const score = inspection.totalScore || inspection.score || 0;
      let result = '良好';
      let resultColor = 'success';
      
      if (score >= 95) {
        result = '五星';
        resultColor = 'success';
      } else if (score >= 90) {
        result = '四星';
        resultColor = 'success';
      } else if (score >= 85) {
        result = '三星';
        resultColor = 'warning';
      } else {
        result = '二星';
        resultColor = 'danger';
      }
      
      return {
        id: inspection._id,
        type: inspection.type || 'routine',
        date: formatDate(inspection.inspectionTime || inspection.createdAt),
        inspector: inspection.inspectorName || inspection.inspector || '系统',
        inspectorId: inspection.inspectorId || '',
        dormitoryNumber: inspection.dormitoryNumber,
        building: inspection.building || '',
        room: inspection.room || '',
        score: score,
        result: result,
        resultColor: resultColor,
        status: inspection.status || 'completed',
        statusText: getInspectionStatusText(inspection.status),
        issues: inspection.issues || [],
        images: inspection.images || [],
        notes: inspection.notes || '',
        duration: inspection.duration || 0,
        weather: inspection.weather || '',
        temperature: inspection.temperature || '',
        hasProblems: (inspection.issues && inspection.issues.length > 0),
        problemCount: inspection.issues ? inspection.issues.length : 0,
        rectificationStatus: inspection.rectificationStatus, // 添加整改状态字段
        buildingName: inspection.buildingName || inspection.building || '',
        studentNames: inspection.studentNames || [],
        inspectionTime: inspection.inspectionTime,
        inspectionTimeOriginal: inspection.inspectionTimeOriginal,
        totalScore: inspection.totalScore || 0,
        checkItems: inspection.checkItems || [],
        photos: inspection.photos || [],
        overallNotes: inspection.overallNotes || '',
        createdAt: inspection.createdAt
      };
    });
    
    // 计算统计数据
    const totalInspections = inspections.length;
    const averageScore = totalInspections > 0 
      ? Math.round(inspections.reduce((sum, item) => sum + item.score, 0) / totalInspections)
      : 0;
    
    const passCount = inspections.filter(item => item.score >= 90).length;
    const passRate = totalInspections > 0 ? Math.round((passCount / totalInspections) * 100) : 0;
    
    const problemCount = inspections.reduce((count, item) => count + item.problemCount, 0);
    
    // 按日期分组统计
    const dailyStats = {};
    inspections.forEach(inspection => {
      const date = inspection.date.split(' ')[0]; // 只取日期部分
      if (!dailyStats[date]) {
        dailyStats[date] = {
          date: date,
          count: 0,
          totalScore: 0,
          averageScore: 0
        };
      }
      dailyStats[date].count += 1;
      dailyStats[date].totalScore += inspection.score;
      dailyStats[date].averageScore = Math.round(dailyStats[date].totalScore / dailyStats[date].count);
    });
    
    const trendData = Object.values(dailyStats).sort((a, b) => a.date.localeCompare(b.date));
    
    const statistics = {
      totalInspections,
      averageScore,
      passRate,
      problemCount,
      trendData
    };
    
    console.log('📊 统计结果:', statistics);
    
    // 查询整改记录
    console.log('🔍 开始查询整改记录...');
    const inspectionIds = inspections.map(inspection => inspection._id);
    const inspectionIdFields = inspections.map(inspection => inspection.id);
    const allInspectionIds = [...inspectionIds, ...inspectionIdFields].filter(id => id); // 去重并过滤空值
    let rectificationList = [];
    
    if (allInspectionIds.length > 0) {
      console.log('🔍 查询整改记录，allInspectionIds:', allInspectionIds);
      try {
        const rectificationsRes = await db.collection('rectifications')
          .where({
            inspectionId: _.in(allInspectionIds)
          })
          .orderBy('createdAt', 'desc')
          .get();
        
        rectificationList = rectificationsRes.data.map(rect => ({
          id: rect._id,
          inspectionId: rect.inspectionId,
          dormitoryNumber: rect.dormitoryNumber,
          buildingName: rect.buildingName,
          studentNames: rect.studentNames || [],
          inspectionTime: rect.inspectionTime,
          inspector: rect.inspector,
          status: rect.status,
          totalScore: rect.totalScore,
          scoreLevel: rect.scoreLevel,
          scoreLevelText: rect.scoreLevelText,
          issues: rect.issues || [],
          issueCount: rect.issueCount || 0,
          photos: rect.photos || [],
          overallNotes: rect.overallNotes,
          deadline: rect.deadline,
          description: rect.description,
          rectificationPhotos: rect.rectificationPhotos || [],
          submittedAt: rect.submittedAt,
          reviewStatus: rect.reviewStatus,
          reviewNotes: rect.reviewNotes,
          reviewedAt: rect.reviewedAt,
          reviewerName: rect.reviewerName,
          createdAt: rect.createdAt,
          rectificationTime: rect.rectificationTime
        }));
        
        console.log('📋 查询到的整改记录数量:', rectificationList.length);
        console.log('📋 整改记录详情:', rectificationList.map(r => ({ 
          id: r.id, 
          inspectionId: r.inspectionId, 
          status: r.status,
          dormitoryNumber: r.dormitoryNumber
        })));
      } catch (rectError) {
        console.error('❌ 查询整改记录失败:', rectError);
        rectificationList = [];
      }
    }
    
    return {
      success: true,
      data: {
        pendingInspections: inspections.filter(i => i.status === 'pending'),
        completedInspections: inspections.filter(i => i.status === 'completed'),
        rectificationList: rectificationList,
        statistics
      }
    };
    
  } catch (error) {
    console.error('❌ getTeacherInspections 云函数执行失败:', error);
    return {
      success: false,
      message: '获取教师检查记录失败: ' + error.message
    };
  }
};

// 获取检查状态文本
function getInspectionStatusText(status) {
  const statusMap = {
    'completed': '已完成',
    'rectifying': '整改中',
    'unrectified': '未整改',
    'cancelled': '已取消'
  };
  return statusMap[status] || '未知';
}

// 格式化日期
function formatDate(date) {
  if (!date) return '未知时间';
  
  try {
    const d = new Date(date);
    const year = d.getFullYear();
    const month = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    const hours = String(d.getHours()).padStart(2, '0');
    const minutes = String(d.getMinutes()).padStart(2, '0');
    
    return `${year}-${month}-${day} ${hours}:${minutes}`;
  } catch (error) {
    console.error('日期格式化失败:', error);
    return '时间格式错误';
  }
}
exports.main = require('./_shared/guard').protect('getTeacherInspections', cloud, exports.main);
