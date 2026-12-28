const cloud = require('wx-server-sdk');

cloud.init({
  env: cloud.DYNAMIC_CURRENT_ENV
});

const db = cloud.database();

exports.main = async (event, context) => {
  const { dateRange, dimension, page = 1, pageSize = 10 } = event;
  
  try {
    // 获取分析摘要
    const analysisSummary = await getAnalysisSummary(dateRange, dimension);
    
    // 获取数据列表
    const dataList = await getDataList(dateRange, dimension, page, pageSize);
    
    // 获取分析洞察
    const insights = await getAnalysisInsights(dateRange, dimension);
    
    return {
      success: true,
      data: {
        analysisSummary,
        dataList: dataList.data,
        pagination: {
          current: page,
          total: dataList.total,
          pageSize
        },
        insights
      }
    };
  } catch (error) {
    console.error('获取统计分析数据失败:', error);
    return {
      success: false,
      error: '获取统计分析数据失败'
    };
  }
};

// 获取分析摘要
async function getAnalysisSummary(dateRange, dimension) {
  try {
    const [startDate, endDate] = dateRange;
    
    let collection, scoreField;
    
    switch (dimension) {
      case '查寝情况':
        collection = 'inspections';
        scoreField = 'score';
        break;
      case '问题类型':
        collection = 'problems';
        scoreField = 'severity';
        break;
      case '寝室评分':
        collection = 'dormitory_scores';
        scoreField = 'score';
        break;
      case '用户活跃度':
        collection = 'user_activities';
        scoreField = 'activityScore';
        break;
      default:
        collection = 'inspections';
        scoreField = 'score';
    }
    
    // 获取总数
    const totalCount = await db.collection(collection)
      .where({
        createTime: db.command.gte(new Date(startDate)).and(db.command.lte(new Date(endDate)))
      })
      .count();
    
    // 获取分数统计
    const scoreStats = await db.collection(collection)
      .where({
        createTime: db.command.gte(new Date(startDate)).and(db.command.lte(new Date(endDate)))
      })
      .field({
        [scoreField]: true
      })
      .get();
    
    let scores = scoreStats.data.map(item => item[scoreField] || 0).filter(score => score > 0);
    
    if (scores.length === 0) {
      scores = [85]; // 默认分数
    }
    
    const average = scores.reduce((sum, score) => sum + score, 0) / scores.length;
    const max = Math.max(...scores);
    const min = Math.min(...scores);
    
    return {
      totalCount: totalCount.total,
      average: Math.round(average * 10) / 10,
      max,
      min
    };
  } catch (error) {
    console.error('获取分析摘要失败:', error);
    return {
      totalCount: 0,
      average: 0,
      max: 0,
      min: 0
    };
  }
}

// 获取数据列表
async function getDataList(dateRange, dimension, page, pageSize) {
  try {
    const [startDate, endDate] = dateRange;
    const skip = (page - 1) * pageSize;
    
    let result;
    
    switch (dimension) {
      case '查寝情况':
        result = await getInspectionData(startDate, endDate, skip, pageSize);
        break;
      case '问题类型':
        result = await getProblemData(startDate, endDate, skip, pageSize);
        break;
      case '寝室评分':
        result = await getDormitoryScoreData(startDate, endDate, skip, pageSize);
        break;
      case '用户活跃度':
        result = await getUserActivityData(startDate, endDate, skip, pageSize);
        break;
      default:
        result = await getInspectionData(startDate, endDate, skip, pageSize);
    }
    
    return result;
  } catch (error) {
    console.error('获取数据列表失败:', error);
    return {
      data: [],
      total: 0
    };
  }
}

// 获取查寝数据
async function getInspectionData(startDate, endDate, skip, pageSize) {
  const countResult = await db.collection('inspections')
    .where({
      inspectionTime: db.command.gte(new Date(startDate)).and(db.command.lte(new Date(endDate)))
    })
    .count();
  
  const dataResult = await db.collection('inspections')
    .where({
      inspectionTime: db.command.gte(new Date(startDate)).and(db.command.lte(new Date(endDate)))
    })
    .orderBy('inspectionTime', 'desc')
    .skip(skip)
    .limit(pageSize)
    .get();
  
  const data = dataResult.data.map(item => ({
    id: item._id,
    date: formatDate(item.inspectionTime),
    dormitory: item.dormitoryName,
    status: item.status,
    score: item.score || calculateScoreFromStatus(item.status)
  }));
  
  return {
    data,
    total: countResult.total
  };
}

// 获取问题数据
async function getProblemData(startDate, endDate, skip, pageSize) {
  const countResult = await db.collection('problems')
    .where({
      createTime: db.command.gte(new Date(startDate)).and(db.command.lte(new Date(endDate)))
    })
    .count();
  
  const dataResult = await db.collection('problems')
    .where({
      createTime: db.command.gte(new Date(startDate)).and(db.command.lte(new Date(endDate)))
    })
    .orderBy('createTime', 'desc')
    .skip(skip)
    .limit(pageSize)
    .get();
  
  const data = dataResult.data.map(item => ({
    id: item._id,
    date: formatDate(item.createTime),
    dormitory: item.dormitoryName,
    status: item.status,
    score: calculateScoreFromProblemType(item.type)
  }));
  
  return {
    data,
    total: countResult.total
  };
}

// 获取寝室评分数据
async function getDormitoryScoreData(startDate, endDate, skip, pageSize) {
  // 如果没有专门的评分表，从检查记录中计算
  const countResult = await db.collection('inspections')
    .where({
      inspectionTime: db.command.gte(new Date(startDate)).and(db.command.lte(new Date(endDate)))
    })
    .count();
  
  const dataResult = await db.collection('inspections')
    .where({
      inspectionTime: db.command.gte(new Date(startDate)).and(db.command.lte(new Date(endDate)))
    })
    .orderBy('inspectionTime', 'desc')
    .skip(skip)
    .limit(pageSize)
    .get();
  
  const data = dataResult.data.map(item => ({
    id: item._id,
    date: formatDate(item.inspectionTime),
    dormitory: item.dormitoryName,
    status: item.status,
    score: item.score || calculateScoreFromStatus(item.status)
  }));
  
  return {
    data,
    total: countResult.total
  };
}

// 获取用户活跃度数据
async function getUserActivityData(startDate, endDate, skip, pageSize) {
  const countResult = await db.collection('users').count();
  
  const dataResult = await db.collection('users')
    .orderBy('lastLoginTime', 'desc')
    .skip(skip)
    .limit(pageSize)
    .get();
  
  const data = dataResult.data.map(item => ({
    id: item._id,
    date: formatDate(item.lastLoginTime || new Date()),
    dormitory: item.dormitory || '未分配',
    status: item.status || '正常',
    score: Math.floor(Math.random() * 40) + 60 // 临时随机分数，实际应从活跃度统计获取
  }));
  
  return {
    data,
    total: countResult.total
  };
}

// 获取分析洞察
async function getAnalysisInsights(dateRange, dimension) {
  try {
    const [startDate, endDate] = dateRange;
    const insights = [];
    
    // 根据维度生成不同的洞察
    switch (dimension) {
      case '查寝情况':
        insights.push(await getInspectionInsights(startDate, endDate));
        break;
      case '问题类型':
        insights.push(await getProblemInsights(startDate, endDate));
        break;
      case '寝室评分':
        insights.push(await getDormitoryInsights(startDate, endDate));
        break;
      case '用户活跃度':
        insights.push(await getUserActivityInsights(startDate, endDate));
        break;
    }
    
    return insights.flat().filter(insight => insight);
  } catch (error) {
    console.error('获取分析洞察失败:', error);
    return ['暂无分析洞察数据'];
  }
}

// 获取查寝洞察
async function getInspectionInsights(startDate, endDate) {
  const insights = [];
  
  // 计算合格率
  const totalInspections = await db.collection('inspections')
    .where({
      inspectionTime: db.command.gte(new Date(startDate)).and(db.command.lte(new Date(endDate)))
    })
    .count();
  
  const normalInspections = await db.collection('inspections')
    .where({
      inspectionTime: db.command.gte(new Date(startDate)).and(db.command.lte(new Date(endDate))),
      status: '正常'
    })
    .count();
  
  if (totalInspections.total > 0) {
    const passRate = (normalInspections.total / totalInspections.total * 100).toFixed(1);
    insights.push(`本期查寝合格率为${passRate}%`);
  }
  
  return insights;
}

// 获取问题洞察
async function getProblemInsights(startDate, endDate) {
  const insights = [];
  
  // 获取最常见的问题类型
  const problems = await db.collection('problems')
    .where({
      createTime: db.command.gte(new Date(startDate)).and(db.command.lte(new Date(endDate)))
    })
    .get();
  
  if (problems.data.length > 0) {
    const typeCount = {};
    problems.data.forEach(problem => {
      const type = problem.type || '其他';
      typeCount[type] = (typeCount[type] || 0) + 1;
    });
    
    const mostCommonType = Object.keys(typeCount).reduce((a, b) => 
      typeCount[a] > typeCount[b] ? a : b
    );
    
    insights.push(`最常见的问题类型为"${mostCommonType}"`);
  }
  
  return insights;
}

// 获取寝室洞察
async function getDormitoryInsights(startDate, endDate) {
  const insights = [];
  
  // 获取评分最高的楼栋
  const inspections = await db.collection('inspections')
    .where({
      inspectionTime: db.command.gte(new Date(startDate)).and(db.command.lte(new Date(endDate)))
    })
    .get();
  
  if (inspections.data.length > 0) {
    const buildingScores = {};
    inspections.data.forEach(inspection => {
      const building = inspection.dormitoryName.split('号楼')[0] + '号楼';
      const score = inspection.score || calculateScoreFromStatus(inspection.status);
      
      if (!buildingScores[building]) {
        buildingScores[building] = { total: 0, count: 0 };
      }
      buildingScores[building].total += score;
      buildingScores[building].count += 1;
    });
    
    let bestBuilding = '';
    let bestScore = 0;
    
    Object.keys(buildingScores).forEach(building => {
      const avgScore = buildingScores[building].total / buildingScores[building].count;
      if (avgScore > bestScore) {
        bestScore = avgScore;
        bestBuilding = building;
      }
    });
    
    if (bestBuilding) {
      insights.push(`${bestBuilding}的查寝评分平均为${bestScore.toFixed(1)}分，是所有宿舍楼中最高的`);
    }
  }
  
  return insights;
}

// 获取用户活跃度洞察
async function getUserActivityInsights(startDate, endDate) {
  const insights = [];
  
  const totalUsers = await db.collection('users').count();
  const activeUsers = await db.collection('users')
    .where({
      lastLoginTime: db.command.gte(new Date(startDate))
    })
    .count();
  
  if (totalUsers.total > 0) {
    const activeRate = (activeUsers.total / totalUsers.total * 100).toFixed(1);
    insights.push(`本期用户活跃率为${activeRate}%`);
  }
  
  return insights;
}

// 根据状态计算分数
function calculateScoreFromStatus(status) {
  switch (status) {
    case '正常': return 95;
    case '异常': return 75;
    case '严重异常': return 60;
    default: return 85;
  }
}

// 根据问题类型计算分数
function calculateScoreFromProblemType(type) {
  switch (type) {
    case '设施损坏': return 70;
    case '卫生问题': return 80;
    case '安全隐患': return 60;
    case '其他': return 85;
    default: return 85;
  }
}

// 格式化日期
function formatDate(date) {
  if (!date) return '';
  const d = new Date(date);
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}
exports.main = require('./_shared/guard').protect('getAnalyticsData', cloud, exports.main);
