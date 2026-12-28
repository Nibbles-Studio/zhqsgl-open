// 获取教师统计数据
const cloud = require('wx-server-sdk');
cloud.init({
  env: cloud.DYNAMIC_CURRENT_ENV
});

const db = cloud.database();

exports.main = async (event, context) => {
  const { teacherId, timeRange = 'month', countsOnly = false } = event;
  
  console.log('getTeacherStatistics接收到的参数:', { teacherId, timeRange });
  
  try {
    // 验证教师权限 - 支持多种ID类型查询
    const _ = db.command;
    let teacherResult;
    
    // 尝试用ID字段查询
    teacherResult = await db.collection('users').where(
      _.and([
        _.or([
          { _id: teacherId },
          { teacherId: teacherId },
          { phone: teacherId },
          { id: teacherId }
        ]),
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
    
    // 计算时间范围
    const now = new Date();
    let startDate = new Date();
    let endDate = new Date(); // 添加结束日期
    
    switch (timeRange) {
      case 'week':
        // 本周：从本周日0点到下周日0点
        const dayOfWeek = now.getDay(); // 0是周日，1是周一，...，6是周六
        startDate = new Date(now.getFullYear(), now.getMonth(), now.getDate() - dayOfWeek);
        startDate.setHours(0, 0, 0, 0);
        endDate = new Date(startDate.getTime() + 7 * 24 * 60 * 60 * 1000);
        console.log('本周时间范围（用于查询）:', { startDate, endDate, dayOfWeek });
        break;
      case 'month':
        startDate.setMonth(now.getMonth() - 1);
        break;
      case 'quarter':
        startDate.setMonth(now.getMonth() - 3);
        break;
      case 'year':
        startDate.setFullYear(now.getFullYear() - 1);
        break;
      case 'custom':
        if (event.startDate && event.endDate) {
          startDate = new Date(event.startDate);
          endDate = new Date(event.endDate);
        }
        break;
      default:
        startDate.setMonth(now.getMonth() - 1);
    }
    
    console.log('时间范围:', { startDate, endDate, timeRange });
    
    // 精确统计该教师负责的学生总数
    const totalStudentsCountRes = await db.collection('users').where({
      teacherId: teacher._id,
      role: 'student'
    }).count();
    const totalStudentsCount = totalStudentsCountRes.total || 0;
    
    // 轻量模式：只返回总数，避免首页超时
    if (countsOnly) {
      let totalDormitoriesCount = 0;
      let maleCount = 0;
      let femaleCount = 0;
      
      try {
        // 使用dormitories表统计寝室数量（与寝室列表页面保持一致）
        const dormitoriesCountResult = await db.collection('dormitories')
          .where({
            'teachers.teacherId': teacher._id
          })
          .count();
        totalDormitoriesCount = dormitoriesCountResult.total || 0;
        
        console.log('通过dormitories表统计的寝室数量:', totalDormitoriesCount);
        
        // 统计学生性别分布（仍使用users表，因为dormitories表没有性别信息）
        const COUNT_PAGE = 200;
        const rounds = Math.ceil(totalStudentsCount / COUNT_PAGE) || 1;
        for (let r = 0; r < rounds; r++) {
          const part = await db.collection('users')
            .where({ role: 'student', teacherId: teacher._id })
            .field({ gender: true })
            .skip(r * COUNT_PAGE)
            .limit(COUNT_PAGE)
            .get();
          (part.data || []).forEach(s => {
            if (s.gender === '男') maleCount += 1;
            if (s.gender === '女') femaleCount += 1;
          });
        }
      } catch (e) {
        console.warn('countsOnly 统计失败:', e.message);
        // 如果dormitories表查询失败，降级使用原来的方法
        try {
          const COUNT_PAGE = 200;
          const rounds = Math.ceil(totalStudentsCount / COUNT_PAGE) || 1;
          const dormSet = new Set();
          for (let r = 0; r < rounds; r++) {
            const part = await db.collection('users')
              .where({ role: 'student', teacherId: teacher._id })
              .field({ dormitoryNumber: true, gender: true })
              .skip(r * COUNT_PAGE)
              .limit(COUNT_PAGE)
              .get();
            (part.data || []).forEach(s => {
              if (s.dormitoryNumber) dormSet.add(s.dormitoryNumber);
              if (s.gender === '男') maleCount += 1;
              if (s.gender === '女') femaleCount += 1;
            });
          }
          totalDormitoriesCount = dormSet.size;
          console.log('降级使用users表统计的寝室数量:', totalDormitoriesCount);
        } catch (fallbackError) {
          console.error('降级统计也失败:', fallbackError);
        }
      }
      
      return {
        success: true,
        data: {
          totalStudents: totalStudentsCount,
          totalDormitoriesCount,
          maleCount,
          femaleCount
        }
      };
    }
    
    // 🔧 修复：直接从 dormitories 表获取该教师负责的所有寝室号（避免students表的100条限制）
    let dormitoryNumbers = [];
    let totalDormitoriesCount = 0;
    
    try {
      console.log('🔍 开始从dormitories表获取寝室列表');
      
      // 首先统计寝室总数
      const dormitoriesCountResult = await db.collection('dormitories')
        .where({
          'teachers.teacherId': teacher._id
        })
        .count();
      totalDormitoriesCount = dormitoriesCountResult.total || 0;
      
      console.log('✅ 寝室总数:', totalDormitoriesCount);
      
      // 分页获取所有寝室号（每页100条）
      const PAGE_SIZE = 100;
      const totalPages = Math.ceil(totalDormitoriesCount / PAGE_SIZE);
      
      for (let page = 0; page < totalPages; page++) {
        const dormitoriesPage = await db.collection('dormitories')
          .where({
            'teachers.teacherId': teacher._id
          })
          .field({
            dormitoryNumber: true
          })
          .skip(page * PAGE_SIZE)
          .limit(PAGE_SIZE)
          .get();
        
        const pageNumbers = dormitoriesPage.data
          .map(d => d.dormitoryNumber)
          .filter(d => d && d !== '未分配');
        
        dormitoryNumbers = dormitoryNumbers.concat(pageNumbers);
        
        console.log(`✅ 第 ${page + 1}/${totalPages} 页，获取 ${pageNumbers.length} 个寝室号`);
      }
      
      console.log('✅ 从dormitories表获取的寝室号总数:', dormitoryNumbers.length);
      console.log('✅ 寝室号列表示例:', dormitoryNumbers.slice(0, 5));
      
    } catch (dormError) {
      console.warn('⚠️ 从dormitories表获取寝室号失败，降级使用users表:', dormError.message);
      
      // 降级方案：从users表获取学生列表，支持分页
      try {
        const dormSet = new Set();
        const COUNT_PAGE = 200;
        const rounds = Math.ceil(totalStudentsCount / COUNT_PAGE) || 1;
        
        for (let r = 0; r < rounds; r++) {
          const studentsPage = await db.collection('users')
            .where({ role: 'student', teacherId: teacher._id })
            .field({ dormitoryNumber: true })
            .skip(r * COUNT_PAGE)
            .limit(COUNT_PAGE)
            .get();
          
          (studentsPage.data || []).forEach(s => {
            if (s.dormitoryNumber && s.dormitoryNumber !== '未分配') {
              dormSet.add(s.dormitoryNumber);
            }
          });
        }
        
        dormitoryNumbers = Array.from(dormSet);
        totalDormitoriesCount = dormitoryNumbers.length;
        console.log('✅ 降级方案：从users表获取的寝室号数量:', dormitoryNumbers.length);
      } catch (fallbackError) {
        console.error('❌ 降级方案也失败:', fallbackError);
        dormitoryNumbers = [];
        totalDormitoriesCount = 0;
      }
    }
    
    console.log('✅ 最终寝室号列表长度:', dormitoryNumbers.length);
    console.log('✅ 寝室总数:', totalDormitoriesCount);
    
    // 如果没有寝室，返回空统计
    if (dormitoryNumbers.length === 0) {
      return {
        success: true,
        data: {
          totalInspections: 0,
          totalStudents: totalStudentsCount,
          totalDormitoriesCount: 0,
          averageScore: 0,
          passRate: 0,
          problemCount: 0,
          problemTypeStats: [],
          problemStats: {
            totalProblems: 0,
            pendingProblems: 0,
            completedProblems: 0
          },
          weeklyInspectedCount: 0,
          weeklyPendingRectifications: 0,
          weeklyRectifiedCount: 0,
          trendData: [],
          dormitoryStats: [],
          scoreDistribution: {
            excellent: 0,
            good: 0,
            fair: 0,
            poor: 0
          }
        }
      };
    }
    
    // 查询检查记录（分批获取，避免1000条限制）
    let inspections = [];
    const MAX_BATCH_SIZE = 1000;
    let skip = 0;
    let hasMore = true;
    
    while (hasMore) {
      const batchResult = await db.collection('inspections')
        .where({
          dormitoryNumber: _.in(dormitoryNumbers),
          inspectionTime: _.gte(startDate).and(_.lte(endDate))
        })
        .orderBy('inspectionTime', 'desc')
        .skip(skip)
        .limit(MAX_BATCH_SIZE)
        .get();
      
      if (batchResult.data && batchResult.data.length > 0) {
        inspections = inspections.concat(batchResult.data);
        skip += batchResult.data.length;
        hasMore = batchResult.data.length === MAX_BATCH_SIZE;
      } else {
        hasMore = false;
      }
    }
    
    console.log('查询到的检查记录数量:', inspections.length);
    console.log('🔍 检查记录详情:', JSON.stringify(inspections.slice(0, 2), null, 2));
    
    if (inspections.length > 0) {
      console.log('🔍 第一条检查记录时间:', inspections[0].inspectionTime);
      console.log('🔍 第一条检查记录寝室:', inspections[0].dormitoryNumber);
      console.log('🔍 第一条检查记录问题:', inspections[0].issues);
    }
    
    // 计算统计数据
    const totalInspections = inspections.length;
    const totalStudents = totalStudentsCount;
    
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
    
    // 生成问题类型统计
    const problemTypeStats = generateProblemTypeStats(inspections);
    console.log('🔍 生成的问题类型统计:', problemTypeStats);
    
    // 生成问题状态统计
    const problemStats = generateProblemStats(inspections);
    console.log('🔍 生成的问题状态统计:', problemStats);
    
    // 添加调试信息到返回结果中
    const debugInfo = {
      inspectionsCount: inspections.length,
      problemTypeStatsLength: problemTypeStats.length,
      problemStats: problemStats,
      sampleInspection: inspections.length > 0 ? {
        hasIssues: !!inspections[0].issues,
        issuesLength: inspections[0].issues ? inspections[0].issues.length : 0,
        issuesSample: inspections[0].issues ? inspections[0].issues.slice(0, 2) : null,
        fullInspection: inspections[0] // 添加完整的检查记录
      } : null
    };
    
    // 生成趋势数据（按天统计）
    const trendData = generateTrendData(inspections, startDate, endDate);
    
    // 生成寝室统计
    const dormitoryStats = generateDormitoryStats(inspections, dormitoryNumbers);
    
    // 生成分数分布
    const scoreDistribution = generateScoreDistribution(validScores);
    
    // 计算本周检查相关数据
    // 如果查询的就是本周数据，直接使用所有检查记录
    // 否则需要从查询结果中筛选出本周的数据
    let weeklyInspections = inspections;
    
    if (timeRange !== 'week') {
      // 如果查询的不是本周，需要重新筛选本周数据
      const currentTime = new Date();
      const weekStart = new Date(currentTime.getFullYear(), currentTime.getMonth(), currentTime.getDate() - currentTime.getDay());
      weekStart.setHours(0, 0, 0, 0);
      const weekEnd = new Date(weekStart.getTime() + 7 * 24 * 60 * 60 * 1000);
      
      console.log('🔍 需要筛选本周数据，时间范围:', { weekStart, weekEnd, currentTime });
      
      weeklyInspections = inspections.filter(inspection => {
        const inspectionDate = new Date(inspection.inspectionTime);
        return inspectionDate >= weekStart && inspectionDate < weekEnd;
      });
    } else {
      console.log('🔍 查询范围就是本周，直接使用所有检查记录');
    }
    
    console.log('🔍 本周检查记录数量:', weeklyInspections.length);
    
    // 已查寝数量：本周的所有检查记录
    const weeklyInspectedCount = weeklyInspections.length;
    
    // 查询本周有问题的检查记录对应的整改记录
    const weeklyInspectionsWithIssues = weeklyInspections.filter(inspection => 
      inspection.issues && inspection.issues.length > 0
    );
    
    console.log('🔍 本周有问题的检查记录数量:', weeklyInspectionsWithIssues.length);
    
    let weeklyPendingRectifications = 0;
    let weeklyRectifiedCount = 0;
    
    if (weeklyInspectionsWithIssues.length > 0) {
      const weeklyInspectionIds = weeklyInspectionsWithIssues.map(inspection => inspection._id);
      const weeklyRectificationsResult = await db.collection('rectifications')
        .where({
          inspectionId: _.in(weeklyInspectionIds)
        })
        .get();
      
      const weeklyRectifications = weeklyRectificationsResult.data;
      console.log('🔍 本周整改记录数量:', weeklyRectifications.length);
      console.log('🔍 本周整改记录详情:', weeklyRectifications.map(r => ({ inspectionId: r.inspectionId, status: r.status })));
      
      // 建立整改记录映射
      const rectificationMap = new Map();
      weeklyRectifications.forEach(rect => {
        rectificationMap.set(rect.inspectionId, rect);
      });
      
      // 遍历每个有问题的检查记录，判断整改状态
      weeklyInspectionsWithIssues.forEach(inspection => {
        const rectification = rectificationMap.get(inspection._id);
        
        if (!rectification) {
          // 没有整改记录，算作待整改
          weeklyPendingRectifications += 1;
        } else if (rectification.status === 'approved') {
          // 整改已通过
          weeklyRectifiedCount += 1;
        } else if (rectification.status === 'pending' || rectification.status === 'rejected' || rectification.status === 'completed') {
          // 待审核、被拒绝、已提交但未通过，都算作待整改
          weeklyPendingRectifications += 1;
        } else {
          // 其他状态，算作待整改
          weeklyPendingRectifications += 1;
        }
      });
      
      console.log('🔍 本周待整改数量:', weeklyPendingRectifications);
      console.log('🔍 本周已整改数量:', weeklyRectifiedCount);
    } else {
      console.log('🔍 本周没有有问题的检查记录');
    }
    
    // 生成检查频率数据（使用聚合查询）
    const inspectionFrequency = await generateInspectionFrequencyByAggregate(dormitoryNumbers, startDate, endDate);
    
    const statistics = {
      totalInspections,
      totalStudents,
      totalDormitoriesCount,
      averageScore,
      passRate,
      problemCount,
      problemTypeStats,
      problemStats,
      trendData,
      dormitoryStats,
      scoreDistribution,
      weeklyInspectedCount,
      weeklyPendingRectifications,
      weeklyRectifiedCount,
      inspectionFrequency,
      debugInfo
    };
    
    console.log('📊 最终统计结果:', statistics);
    console.log('📊 本周统计关键数据:', {
      weeklyInspectedCount,
      weeklyPendingRectifications,
      weeklyRectifiedCount,
      timeRange
    });
    
    return {
      success: true,
      data: statistics
    };
    
  } catch (error) {
    console.error('获取教师统计数据失败:', error);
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
function generateDormitoryStats(inspections, dormitoryNumbers) {
  const dormitoryMap = new Map();
  
  // 初始化所有寝室
  dormitoryNumbers.forEach(dormitoryNumber => {
    dormitoryMap.set(dormitoryNumber, {
      dormitoryNumber,
      inspectionCount: 0,
      averageScore: 0,
      totalScore: 0,
      lastInspection: null
    });
  });
  
  // 统计每个寝室的数据
  inspections.forEach(inspection => {
    const dormitoryNumber = inspection.dormitoryNumber;
    if (dormitoryMap.has(dormitoryNumber)) {
      const dormitoryData = dormitoryMap.get(dormitoryNumber);
      dormitoryData.inspectionCount += 1;
      dormitoryData.totalScore += (inspection.totalScore || inspection.score || 0);
      dormitoryData.averageScore = Math.round(dormitoryData.totalScore / dormitoryData.inspectionCount);
      
      if (!dormitoryData.lastInspection || new Date(inspection.inspectionTime) > new Date(dormitoryData.lastInspection)) {
        dormitoryData.lastInspection = inspection.inspectionTime;
      }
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

// 生成问题类型统计
function generateProblemTypeStats(inspections) {
  console.log('🔍 开始生成问题类型统计，检查记录数量:', inspections.length);
  const problemTypeMap = new Map();
  
  // 定义问题类型映射
  const problemTypes = [
    { id: 'hygiene_poor', name: '寝室内卫生较差', severity: 'warning' },
    { id: 'smoking', name: '寝室有烟头', severity: 'danger' },
    { id: 'balcony_clutter', name: '阳台有杂物堆积', severity: 'warning' },
    { id: 'electrical_hazard', name: '私拉电线', severity: 'warning' },
    { id: 'fire_hazard', name: '有违规电器', severity: 'danger' },
    { id: 'weapon', name: '有违规藏匿管制刀具', severity: 'danger' },
    { id: 'pet', name: '擅自饲养宠物', severity: 'danger' }
  ];
  
  console.log('🔍 定义的问题类型:', problemTypes);
  
  // 初始化所有问题类型
  problemTypes.forEach(type => {
    problemTypeMap.set(type.id, {
      type: type.id,
      count: 0
    });
  });
  
  console.log('🔍 初始化的问题类型映射:', Array.from(problemTypeMap.entries()));
  
  // 统计每个检查记录中的问题
  inspections.forEach((inspection, index) => {
    console.log(`🔍 处理第${index + 1}个检查记录:`, inspection);
    if (inspection.issues && Array.isArray(inspection.issues)) {
      console.log('🔍 检查记录问题:', inspection.issues);
      inspection.issues.forEach((issue, issueIndex) => {
        console.log(`🔍 问题${issueIndex + 1}详情:`, issue);
        console.log('🔍 问题类型:', issue.id); // 使用id字段而不是type
        console.log('🔍 问题严重程度:', issue.severity);
        console.log('🔍 是否在映射中:', problemTypeMap.has(issue.id));
        if (problemTypeMap.has(issue.id)) {
          problemTypeMap.get(issue.id).count += 1;
          console.log('🔍 更新计数，当前计数:', problemTypeMap.get(issue.id).count);
        } else {
          console.log('🔍 问题类型不在预定义列表中:', issue.id);
        }
      });
    } else {
      console.log('🔍 检查记录没有issues字段或不是数组:', inspection.issues);
    }
  });
  
  console.log('🔍 最终问题类型映射:', Array.from(problemTypeMap.entries()));
  
  // 转换为数组并过滤掉计数为0的类型，同时添加严重程度信息
  const result = Array.from(problemTypeMap.values())
    .filter(item => item.count > 0)
    .map(item => {
      const problemType = problemTypes.find(type => type.id === item.type);
      return {
        type: item.type,
        count: item.count,
        severity: problemType ? problemType.severity : 'warning'
      };
    });
  console.log('🔍 过滤后的结果:', result);
  
  return result;
}

// 生成问题状态统计
function generateProblemStats(inspections) {
  let totalProblems = 0;
  let pendingProblems = 0;
  let completedProblems = 0;
  
  inspections.forEach(inspection => {
    if (inspection.issues && Array.isArray(inspection.issues)) {
      totalProblems += inspection.issues.length;
      
      // 简化逻辑：所有问题都算作待整改，因为检查记录中的问题通常都是新发现的问题
      pendingProblems += inspection.issues.length;
    }
  });
  
  return {
    totalProblems,
    pendingProblems,
    completedProblems
  };
}

// 生成检查频率数据（分批获取所有记录后统计）
async function generateInspectionFrequencyByAggregate(dormitoryNumbers, startDate, endDate) {
  console.log('🔍 开始分批获取所有检查记录并统计星期频率...');
  
  const weekDays = ['周一', '周二', '周三', '周四', '周五', '周六', '周日'];
  const _ = db.command;
  
  try {
    // 分批获取所有检查记录（避免1000条限制）
    let allInspections = [];
    const MAX_BATCH_SIZE = 1000;
    let skip = 0;
    let hasMore = true;
    
    while (hasMore) {
      const batchResult = await db.collection('inspections')
        .where({
          dormitoryNumber: _.in(dormitoryNumbers),
          inspectionTime: _.gte(startDate).and(_.lte(endDate))
        })
        .field({
          inspectionTime: true // 只获取时间字段，减少数据传输
        })
        .skip(skip)
        .limit(MAX_BATCH_SIZE)
        .get();
      
      if (batchResult.data && batchResult.data.length > 0) {
        allInspections = allInspections.concat(batchResult.data);
        skip += batchResult.data.length;
        hasMore = batchResult.data.length === MAX_BATCH_SIZE;
        console.log(`🔍 已获取 ${allInspections.length} 条检查记录...`);
      } else {
        hasMore = false;
      }
    }
    
    console.log(`🔍 总共获取 ${allInspections.length} 条检查记录，开始统计星期频率...`);
    
    // 初始化频率映射
    const frequencyMap = new Map();
    const dayMap = {
      0: '周日',
      1: '周一', 
      2: '周二',
      3: '周三',
      4: '周四',
      5: '周五',
      6: '周六'
    };
    
    // 初始化所有天
    for (let i = 0; i < 7; i++) {
      frequencyMap.set(i, {
        day: dayMap[i],
        count: 0,
        percentage: 0
      });
    }
    
    // 统计每天的检查次数
    allInspections.forEach(inspection => {
      if (inspection.inspectionTime) {
        const inspectionDate = new Date(inspection.inspectionTime);
        const dayOfWeek = inspectionDate.getDay();
        const dayData = frequencyMap.get(dayOfWeek);
        if (dayData) {
          dayData.count += 1;
        }
      }
    });
    
    // 计算最大值和百分比（百分比用于柱状图高度，应该相对于最大值）
    const counts = Array.from(frequencyMap.values()).map(item => item.count);
    const maxCount = Math.max(...counts, 0);
    const frequencyData = Array.from(frequencyMap.values()).map(item => ({
      ...item,
      percentage: maxCount > 0 ? Math.round((item.count / maxCount) * 100) : 0
    }));
    
    // 按周一到周日顺序排序
    const dayOrder = ['周一', '周二', '周三', '周四', '周五', '周六', '周日'];
    const sortedData = dayOrder.map(day => 
      frequencyData.find(item => item.day === day) || { day, count: 0, percentage: 0 }
    );
    
    console.log('🔍 检查频率统计结果:', sortedData);
    console.log('🔍 总计:', totalCount);
    return sortedData;
  } catch (error) {
    console.error('🔍 分批获取检查记录失败:', error);
    // 返回空数据
    return weekDays.map(day => ({
      day: day,
      count: 0,
      percentage: 0
    }));
  }
}

// 生成检查频率数据（降级方案 - 内存统计）
function generateInspectionFrequency(inspections) {
  const dayMap = {
    0: '周日',
    1: '周一', 
    2: '周二',
    3: '周三',
    4: '周四',
    5: '周五',
    6: '周六'
  };
  
  const frequencyMap = new Map();
  
  // 初始化所有天
  for (let i = 0; i < 7; i++) {
    frequencyMap.set(i, {
      day: dayMap[i],
      count: 0,
      percentage: 0
    });
  }
  
  // 统计每天的检查次数
  inspections.forEach(inspection => {
    const inspectionDate = new Date(inspection.inspectionTime);
    const dayOfWeek = inspectionDate.getDay();
    frequencyMap.get(dayOfWeek).count += 1;
  });
  
  // 计算百分比
  const totalCount = inspections.length;
  const frequencyData = Array.from(frequencyMap.values()).map(item => ({
    ...item,
    percentage: totalCount > 0 ? Math.round((item.count / totalCount) * 100) : 0
  }));
  
  return frequencyData;
}
exports.main = require('./_shared/guard').protect('getTeacherStatistics', cloud, exports.main);
