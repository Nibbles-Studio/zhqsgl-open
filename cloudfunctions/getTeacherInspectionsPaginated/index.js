const cloud = require('wx-server-sdk');

cloud.init({
  env: cloud.DYNAMIC_CURRENT_ENV
});

const db = cloud.database();
const _ = db.command;

// 云函数入口函数
exports.main = async (event, context) => {
  try {
    console.log('🚀 getTeacherInspectionsPaginated 云函数开始执行');
    console.log('📥 接收到的参数:', JSON.stringify(event, null, 2));
    
    const { teacherId, page = 1, pageSize = 10, filter = 'all', keyword = '' } = event;
    
    if (!teacherId) {
      console.error('❌ 缺少必要参数：teacherId');
      return {
        success: false,
        message: '缺少必要参数：teacherId'
      };
    }
    
    console.log('👤 教师标识:', teacherId, '(类型:', typeof teacherId, ')');
    console.log('🔍 期望查询的teacherId值:', teacherId);
    
    // 构建基础查询条件 - teacherId 现在是数组，使用 db.command.in 查询
    // 只要 teacherId 数组中包含当前教师ID，就显示该检查记录
    let whereCondition = {
      teacherId: _.in([teacherId]) // teacherId 现在是数组，查询数组中包含当前教师ID的记录
      // 移除 isCrossTeacherInspection 过滤条件
      // 只要教师负责该寝室，无论是跨教师检查还是管理员分配，都应该显示
    };
    
    console.log('🔍 查询条件:', JSON.stringify(whereCondition, null, 2));
    
    // 调试：查询数据库中的实际数据
    console.log('🔍 调试：查询数据库中的检查记录样本...');
    const debugResult = await db.collection('inspections').limit(3).get();
    console.log('🔍 数据库中的检查记录样本:', debugResult.data.map(item => ({
      _id: item._id,
      teacherId: item.teacherId,
      employeeId: item.employeeId,
      inspector: item.inspector,
      inspectorId: item.inspectorId,
      dormitoryNumber: item.dormitoryNumber
    })));
    
    // 如果有搜索关键词，添加搜索条件
    if (keyword) {
      whereCondition.$and = [
        {
          $or: [
            { dormitoryNumber: new RegExp(keyword, 'i') },
            { building: new RegExp(keyword, 'i') },
            { buildingName: new RegExp(keyword, 'i') },
            { notes: new RegExp(keyword, 'i') },
            { overallNotes: new RegExp(keyword, 'i') }
          ]
        }
      ];
    }
    
    // 根据筛选类型添加额外的查询条件
    if (filter === 'pending') {
      // 筛选待检查
      whereCondition.status = 'pending';
    } else if (filter === 'completed') {
      // 筛选已完成
      whereCondition.status = 'completed';
    } else if (filter === 'rectification') {
      // 筛选需要整改的（有问题的检查记录）
      whereCondition.$and = whereCondition.$and || [];
      whereCondition.$and.push({
        $or: [
          { 'issues.0': _.exists(true) }, // 有issues数组且不为空
          { 'problemTags.0': _.exists(true) }, // 有问题标签且不为空
          { rectificationStatus: _.in(['pending', 'rectifying', 'unrectified']) }
        ]
      });
    }
    
    console.log('最终查询条件:', JSON.stringify(whereCondition, null, 2));
    
    // 查询符合条件的总记录数
    const totalCountResult = await db.collection('inspections').where(whereCondition).count();
    const totalCount = totalCountResult.total;
    
    console.log('查询到的符合条件的总记录数:', totalCount);
    
    // 如果符合条件的记录数小于等于10，直接返回所有记录
    if (totalCount <= 10) {
      const allInspectionsResult = await db.collection('inspections')
        .where(whereCondition)
        .orderBy('createdAt', 'desc')
        .get();
      
      const allInspections = allInspectionsResult.data || [];
      
      // 格式化检查记录数据
      const formattedInspections = allInspections.map(inspection => formatInspectionData(inspection));
      
      // 对结果进行分页
      const skip = (page - 1) * pageSize;
      const paginatedInspections = formattedInspections.slice(skip, skip + pageSize);
      
      console.log(`第${page}页筛选结果:`, paginatedInspections.length);
      
      return {
        success: true,
        data: {
          inspections: paginatedInspections,
          statistics: await calculateStatistics(teacherId),
          totalCount: totalCount,
          currentPage: page,
          pageSize: pageSize,
          hasMore: skip + pageSize < totalCount,
          filteredCount: paginatedInspections.length
        }
      };
    }
    
    // 如果符合条件的记录数大于10，进行分页查询
    const skip = (page - 1) * pageSize;
    const inspectionsResult = await db.collection('inspections')
      .where(whereCondition)
      .orderBy('createdAt', 'desc')
      .skip(skip)
      .limit(pageSize)
      .get();
    
    const inspections = inspectionsResult.data || [];
    console.log(`第${page}页查询结果:`, inspections.length);
    
    // 格式化检查记录数据
    const formattedInspections = inspections.map(inspection => formatInspectionData(inspection));
    
    return {
      success: true,
      data: {
        inspections: formattedInspections,
        statistics: await calculateStatistics(teacherId),
        totalCount: totalCount,
        currentPage: page,
        pageSize: pageSize,
        hasMore: skip + pageSize < totalCount,
        filteredCount: formattedInspections.length
      }
    };
    
  } catch (error) {
    console.error('❌ getTeacherInspectionsPaginated 云函数执行失败:', error);
    return {
      success: false,
      message: '获取教师检查记录失败: ' + error.message
    };
  }
};

// 格式化检查记录数据
function formatInspectionData(inspection) {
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
    rectificationStatus: inspection.rectificationStatus,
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
}

// 计算统计信息的辅助函数
async function calculateStatistics(teacherId) {
  try {
    // 查询所有检查记录 - teacherId 现在是数组，使用 db.command.in 查询
    // 只要 teacherId 数组中包含当前教师ID，就统计该检查记录
    const allInspectionsResult = await db.collection('inspections')
      .where({
        teacherId: _.in([teacherId]) // teacherId 现在是数组，查询数组中包含当前教师ID的记录
        // 移除 isCrossTeacherInspection 过滤条件
      })
      .get();
    
    const allInspections = allInspectionsResult.data || [];
    
    // 计算统计数据
    const totalInspections = allInspections.length;
    const averageScore = totalInspections > 0 
      ? Math.round(allInspections.reduce((sum, item) => sum + (item.totalScore || item.score || 0), 0) / totalInspections)
      : 0;
    
    const passCount = allInspections.filter(item => (item.totalScore || item.score || 0) >= 90).length;
    const passRate = totalInspections > 0 ? Math.round((passCount / totalInspections) * 100) : 0;
    
    const problemCount = allInspections.reduce((count, item) => count + (item.issues ? item.issues.length : 0), 0);
    
    // 按状态统计
    const pendingCount = allInspections.filter(item => item.status === 'pending').length;
    const completedCount = allInspections.filter(item => item.status === 'completed').length;
    const rectificationCount = allInspections.filter(item => 
      (item.issues && item.issues.length > 0) || 
      (item.problemTags && item.problemTags.length > 0) ||
      ['pending', 'rectifying', 'unrectified'].includes(item.rectificationStatus)
    ).length;
    
    // 按日期分组统计
    const dailyStats = {};
    allInspections.forEach(inspection => {
      const date = formatDate(inspection.inspectionTime || inspection.createdAt).split(' ')[0];
      if (!dailyStats[date]) {
        dailyStats[date] = {
          date: date,
          count: 0,
          totalScore: 0,
          averageScore: 0
        };
      }
      dailyStats[date].count += 1;
      dailyStats[date].totalScore += (inspection.totalScore || inspection.score || 0);
      dailyStats[date].averageScore = Math.round(dailyStats[date].totalScore / dailyStats[date].count);
    });
    
    const trendData = Object.values(dailyStats).sort((a, b) => a.date.localeCompare(b.date));
    
    const statistics = {
      totalInspections,
      averageScore,
      passRate,
      problemCount,
      pendingCount,
      completedCount,
      rectificationCount,
      trendData
    };
    
    console.log('统计信息:', statistics);
    return statistics;
  } catch (error) {
    console.error('计算统计信息失败:', error);
    return {
      totalInspections: 0,
      averageScore: 0,
      passRate: 0,
      problemCount: 0,
      pendingCount: 0,
      completedCount: 0,
      rectificationCount: 0,
      trendData: []
    };
  }
}

// 获取检查状态文本
function getInspectionStatusText(status) {
  const statusMap = {
    'completed': '已完成',
    'pending': '待检查',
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
exports.main = require('./_shared/guard').protect('getTeacherInspectionsPaginated', cloud, exports.main);
