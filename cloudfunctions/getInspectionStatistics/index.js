// 获取检查统计数据
const cloud = require('wx-server-sdk');

cloud.init({
  env: cloud.DYNAMIC_CURRENT_ENV
});

const db = cloud.database();

exports.main = async (event, context) => {
  const { teacherId, phone, timeRange = 'month', startDate: startDateStr, endDate: endDateStr } = event;
  
  console.log('getInspectionStatistics接收到的参数:', {
    hasTeacherId: Boolean(teacherId),
    timeRange
  });
  
  try {
    // 验证教师权限 - 支持多种ID类型查询
    const _ = db.command;
    let teacherResult;
    
    // 尝试用ID字段查询 - 优先使用_id和id字段，最后才使用teacherId
    // 兼容直接传teacherId 或 phone
    const queryConditions = [];
    
    if (teacherId) {
      queryConditions.push({ _id: teacherId });
      queryConditions.push({ id: teacherId });
      queryConditions.push({ teacherId: teacherId });
    }
    
    if (phone) {
      queryConditions.push({ phone: phone });
    }
    
    console.log('教师查询条件数量:', queryConditions.length);
    
    if (queryConditions.length === 0) {
      return {
        success: false,
        message: '缺少教师查询条件'
      };
    }
    
    teacherResult = await db.collection('users').where(
      _.and([
        _.or(queryConditions),
        { role: 'teacher' }
      ])
    ).get();
    
    console.log('通过ID字段查询教师结果:', teacherResult.data.length);
  
    if (teacherResult.data.length === 0) {
      return {
        success: false,
        message: '无教师权限'
      };
    }
    
    const teacher = teacherResult.data[0];
    console.log('使用的教师信息:', { _id: teacher._id, id: teacher.id, teacherId: teacher.teacherId });
    
    // 计算时间范围
    const now = new Date();
    let startDate = new Date();
    let endDate = new Date();
    
    switch (timeRange) {
      case 'week':
        startDate = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
        break;
      case 'month':
        startDate = new Date(now.getFullYear(), now.getMonth(), 1);
        break;
      case 'quarter':
        const quarter = Math.floor(now.getMonth() / 3);
        startDate = new Date(now.getFullYear(), quarter * 3, 1);
        break;
      case 'year':
        startDate = new Date(now.getFullYear(), 0, 1);
        break;
      case 'custom':
        if (startDateStr && endDateStr) {
          startDate = new Date(startDateStr);
          endDate = new Date(endDateStr);
        }
        break;
      case 'all':
        // 查询所有时间的记录
        startDate = new Date('2020-01-01'); // 设置一个很早的日期
        endDate = new Date('2030-12-31');   // 设置一个很晚的日期
        break;
      default:
        startDate = new Date(now.getFullYear(), now.getMonth(), 1);
    }
    
    console.log('时间范围:', { startDate, endDate, timeRange });
    
    // 直接查询检查记录 - teacherId 现在是数组，使用 db.command.in 查询
    console.log('直接查询检查记录，使用teacherId:', teacher._id);
    console.log('教师信息完整:', { _id: teacher._id, id: teacher.id, teacherId: teacher.teacherId });
    
    const inspectionsResult = await db.collection('inspections')
      .where({
        teacherId: _.in([teacher._id]), // teacherId 现在是数组，查询数组中包含当前教师ID的记录
        inspectionTime: _.gte(startDate).and(_.lte(endDate))
      })
      .orderBy('inspectionTime', 'desc')
      .get();
    
    const inspections = inspectionsResult.data;
    console.log('查询到的检查记录数量:', inspections.length);
    console.log('检查记录详情:', inspections.map(i => ({ 
      id: i._id, 
      teacherId: i.teacherId, 
      employeeId: i.employeeId,
      inspector: i.inspector,
      dormitoryNumber: i.dormitoryNumber,
      issues: i.issues ? i.issues.length : 0,
      inspectionTime: i.inspectionTime
    })));
    
    // 计算统计数据
    const totalInspections = inspections.length;
    
    // 从检查记录中获取涉及的学生数量（通过寝室号去重）
    const dormitoryNumbers = [...new Set(inspections.map(i => i.dormitoryNumber).filter(d => d))];
    console.log('从检查记录中获取的寝室号列表:', dormitoryNumbers);
    
    // 统计涉及的学生数量（通过寝室号查询学生）
    let totalStudents = 0;
    if (dormitoryNumbers.length > 0) {
      const studentsResult = await db.collection('users').where({
        dormitoryNumber: _.in(dormitoryNumbers),
        role: 'student'
      }).count();
      totalStudents = studentsResult.total || 0;
    }
    
    // 计算平均分
    const validScores = inspections
      .map(i => i.totalScore || i.score)
      .filter(score => score !== undefined && score !== null);
    
    const averageScore = validScores.length > 0 
      ? Math.round(validScores.reduce((sum, score) => sum + score, 0) / validScores.length)
      : 0;
    
    // 计算合格率（90分以上为合格）
    const passCount = validScores.filter(score => score >= 90).length;
    const passRate = validScores.length > 0 ? Math.round((passCount / validScores.length) * 100) : 0;
    
    // 计算问题数量
    const problemCount = inspections.reduce((count, inspection) => {
      return count + (inspection.issues ? inspection.issues.length : 0);
    }, 0);
    
    // 生成趋势数据（按天统计）
    const trendData = generateTrendData(inspections, startDate, endDate);
    
    // 生成寝室统计
    const dormitoryStats = generateDormitoryStats(inspections);
    
    // 生成分数分布
    const scoreDistribution = generateScoreDistribution(validScores);
    
    // 查询待整改和已整改的寝室数量 - 按照新的逻辑
    // 1. 找到有issues的检查记录
    const inspectionsWithIssues = inspections.filter(inspection => 
      inspection.issues && inspection.issues.length > 0
    );
    
    console.log('有问题的检查记录数量:', inspectionsWithIssues.length);
    console.log('有问题的检查记录详情:', inspectionsWithIssues.map(i => ({ 
      id: i._id, 
      issues: i.issues ? i.issues.length : 0,
      inspectionTime: i.inspectionTime 
    })));
    
    // 2. 查询对应的整改记录
    const inspectionIds = inspectionsWithIssues.map(inspection => inspection._id);
    let rectificationCount = 0; // 待整改
    let rectifiedCount = 0;     // 已整改
    
    if (inspectionIds.length > 0) {
      console.log('查询整改记录，inspectionIds:', inspectionIds);
      const rectificationsResult = await db.collection('rectifications')
        .where({
          inspectionId: _.in(inspectionIds)
        })
        .get();
      
      const rectifications = rectificationsResult.data;
      console.log('整改记录数量:', rectifications.length);
      console.log('整改记录详情:', rectifications.map(r => ({ 
        id: r._id, 
        inspectionId: r.inspectionId, 
        status: r.status,
        createTime: r.createTime 
      })));
      
      // 3. 统计待整改和已整改
      // 待整改：rectifications集合中status字段是pending
      rectificationCount = rectifications.filter(rect => rect.status === 'pending').length;
      // 已整改：rectifications集合中status字段是approved
      rectifiedCount = rectifications.filter(rect => rect.status === 'approved').length;
    }
    
    console.log('待整改寝室数量:', rectificationCount);
    console.log('已整改寝室数量:', rectifiedCount);
    console.log('已检查记录数量:', totalInspections);
    
    // 计算今日检查数量
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const tomorrow = new Date(today);
    tomorrow.setDate(tomorrow.getDate() + 1);
    
    const todayInspections = inspections.filter(inspection => {
      const inspectionDate = new Date(inspection.inspectionTime);
      return inspectionDate >= today && inspectionDate < tomorrow;
    });
    
    const completedToday = todayInspections.length;
    console.log('今日检查数量:', completedToday);
    
    const statistics = {
      totalInspections,
      totalStudents,
      averageScore,
      passRate,
      problemCount,
      rectificationCount,
      rectifiedCount,
      completedToday,
      trendData,
      dormitoryStats,
      scoreDistribution
    };
    
    console.log('统计结果:', statistics);
    
    return {
      success: true,
      data: statistics
    };
    
  } catch (error) {
    console.error('获取检查统计数据失败:', error);
    return {
      success: false,
      message: '获取统计数据失败: ' + error.message
    };
  }
};

// 生成趋势数据
function generateTrendData(inspections, startDate, endDate) {
  const trendMap = new Map();
  
  // 初始化所有日期
  const currentDate = new Date(startDate);
  while (currentDate <= endDate) {
    const dateKey = currentDate.toISOString().split('T')[0];
    trendMap.set(dateKey, {
      date: dateKey,
      count: 0,
      averageScore: 0,
      totalScore: 0
    });
    currentDate.setDate(currentDate.getDate() + 1);
  }
  
  // 统计每天的检查数据
  inspections.forEach(inspection => {
    const date = new Date(inspection.inspectionTime);
    const dateKey = date.toISOString().split('T')[0];
    
    if (trendMap.has(dateKey)) {
      const dayData = trendMap.get(dateKey);
      dayData.count += 1;
      dayData.totalScore += (inspection.totalScore || inspection.score || 0);
      dayData.averageScore = Math.round(dayData.totalScore / dayData.count);
    }
  });
  
  return Array.from(trendMap.values());
}

// 生成寝室统计
function generateDormitoryStats(inspections) {
  const dormitoryMap = new Map();
  
  // 统计每个寝室的数据
  inspections.forEach(inspection => {
    const dormitoryNumber = inspection.dormitoryNumber;
    if (!dormitoryMap.has(dormitoryNumber)) {
      dormitoryMap.set(dormitoryNumber, {
        dormitoryNumber,
        inspectionCount: 0,
        averageScore: 0,
        totalScore: 0,
        lastInspection: null
      });
    }
    
    const dormitoryData = dormitoryMap.get(dormitoryNumber);
    dormitoryData.inspectionCount += 1;
    dormitoryData.totalScore += (inspection.totalScore || inspection.score || 0);
    dormitoryData.averageScore = Math.round(dormitoryData.totalScore / dormitoryData.inspectionCount);
    
    if (!dormitoryData.lastInspection || new Date(inspection.inspectionTime) > new Date(dormitoryData.lastInspection)) {
      dormitoryData.lastInspection = inspection.inspectionTime;
    }
  });
  
  return Array.from(dormitoryMap.values());
}

// 生成分数分布
function generateScoreDistribution(scores) {
  const distribution = {
    excellent: 0, // 95分以上
    good: 0,      // 90-94分
    fair: 0,      // 85-89分
    poor: 0       // 85分以下
  };
  
  scores.forEach(score => {
    if (score >= 95) {
      distribution.excellent += 1;
    } else if (score >= 90) {
      distribution.good += 1;
    } else if (score >= 85) {
      distribution.fair += 1;
    } else {
      distribution.poor += 1;
    }
  });
  
  return distribution;
}
exports.main = require('./_shared/guard').protect('getInspectionStatistics', cloud, exports.main);
