// 导出分析报告
const cloud = require('wx-server-sdk');

cloud.init({
  env: cloud.DYNAMIC_CURRENT_ENV
});

const db = cloud.database();

exports.main = async (event, context) => {
  try {
    const { dateRange, dimension, reportData, reportType } = event;
    
    // 如果是统计报告类型，直接使用传入的报告数据
    if (reportType === 'statistics' && reportData) {
      // 生成报告文件
      const fileName = `statistics_report_${Date.now()}.json`;
      const reportContent = {
        reportInfo: {
          title: '数据统计报告',
          generateTime: new Date(),
          reportType: 'statistics',
          timeRange: reportData.timeRange || 'month'
        },
        data: reportData
      };
      
      const fileContent = JSON.stringify(reportContent, null, 2);
      
      // 上传到云存储
      const uploadResult = await cloud.uploadFile({
        cloudPath: `reports/${fileName}`,
        fileContent: Buffer.from(fileContent, 'utf8')
      });
      
      // 记录导出日志
      await db.collection('export_logs').add({
        data: {
          fileName,
          fileId: uploadResult.fileID,
          reportType: 'statistics',
          timeRange: reportData.timeRange || 'month',
          exportTime: new Date(),
          exportBy: cloud.getWXContext().OPENID
        }
      });
      
      return {
        success: true,
        data: {
          fileName,
          fileId: uploadResult.fileID
        },
        message: '统计报告导出成功'
      };
    }
    
    // 原有的分析报告逻辑
    const [startDate, endDate] = dateRange || [new Date(Date.now() - 30 * 24 * 60 * 60 * 1000), new Date()];
    
    let analysisData = {};
    let recordCount = 0;
    let chartCount = 0;
    
    // 根据维度生成不同的分析报告
    switch (dimension) {
      case '查寝情况':
        analysisData = await generateInspectionAnalysis(startDate, endDate);
        break;
      case '问题类型':
        analysisData = await generateProblemAnalysis(startDate, endDate);
        break;
      case '寝室评分':
        analysisData = await generateDormitoryScoreAnalysis(startDate, endDate);
        break;
      case '用户活跃度':
        analysisData = await generateUserActivityAnalysis(startDate, endDate);
        break;
      default:
        analysisData = await generateComprehensiveAnalysis(startDate, endDate);
        break;
    }
    
    recordCount = analysisData.dataCount || 0;
    chartCount = analysisData.chartCount || 0;
    
    // 生成报告文件
    const fileName = `analysis_report_${dimension}_${Date.now()}.json`;
    const reportContent = {
      reportInfo: {
        title: `${dimension}分析报告`,
        dateRange: `${startDate} - ${endDate}`,
        generateTime: new Date(),
        dimension
      },
      summary: analysisData.summary,
      charts: analysisData.charts,
      dataList: analysisData.dataList,
      insights: analysisData.insights
    };
    
    const fileContent = JSON.stringify(reportContent, null, 2);
    
    // 上传到云存储
    const uploadResult = await cloud.uploadFile({
      cloudPath: `reports/${fileName}`,
      fileContent: Buffer.from(fileContent, 'utf8')
    });
    
    // 记录导出日志
    await db.collection('export_logs').add({
      data: {
        fileName,
        fileId: uploadResult.fileID,
        reportType: 'analysis',
        dimension,
        dateRange,
        recordCount,
        chartCount,
        exportTime: new Date(),
        exportBy: cloud.getWXContext().OPENID
      }
    });
    
    return {
      success: true,
      data: {
        fileName,
        fileId: uploadResult.fileID,
        recordCount,
        chartCount
      },
      message: '分析报告导出成功'
    };
  } catch (error) {
    console.error('导出分析报告失败:', error);
    return {
      success: false,
      message: '导出失败'
    };
  }
};

// 生成查寝情况分析
async function generateInspectionAnalysis(startDate, endDate) {
  const inspections = await db.collection('inspections')
    .where({
      inspectionDate: db.command.gte(startDate).and(db.command.lte(endDate))
    })
    .get();
  
  const data = inspections.data;
  const totalCount = data.length;
  const passCount = data.filter(item => item.status === '合格').length;
  const failCount = totalCount - passCount;
  const passRate = totalCount > 0 ? (passCount / totalCount * 100).toFixed(2) : 0;
  
  return {
    dataCount: totalCount,
    chartCount: 3,
    summary: {
      totalInspections: totalCount,
      passCount,
      failCount,
      passRate: `${passRate}%`
    },
    charts: [
      {
        type: 'pie',
        title: '查寝结果分布',
        data: [
          { name: '合格', value: passCount },
          { name: '不合格', value: failCount }
        ]
      },
      {
        type: 'line',
        title: '查寝趋势',
        data: generateTrendData(data, 'inspectionDate')
      },
      {
        type: 'bar',
        title: '各楼栋查寝情况',
        data: generateBuildingData(data)
      }
    ],
    dataList: data.map(item => ({
      date: item.inspectionDate,
      dormitory: item.dormitoryId,
      status: item.status,
      score: item.score || 0,
      inspector: item.inspector
    })),
    insights: [
      `查寝合格率为${passRate}%`,
      `共进行了${totalCount}次查寝`,
      `不合格寝室${failCount}间，需要重点关注`
    ]
  };
}

// 生成问题类型分析
async function generateProblemAnalysis(startDate, endDate) {
  const problems = await db.collection('problems')
    .where({
      createTime: db.command.gte(new Date(startDate)).and(db.command.lte(new Date(endDate)))
    })
    .get();
  
  const data = problems.data;
  const totalCount = data.length;
  const typeStats = {};
  const priorityStats = {};
  
  data.forEach(item => {
    typeStats[item.type] = (typeStats[item.type] || 0) + 1;
    priorityStats[item.priority] = (priorityStats[item.priority] || 0) + 1;
  });
  
  return {
    dataCount: totalCount,
    chartCount: 2,
    summary: {
      totalProblems: totalCount,
      typeCount: Object.keys(typeStats).length,
      highPriorityCount: priorityStats['高'] || 0
    },
    charts: [
      {
        type: 'pie',
        title: '问题类型分布',
        data: Object.entries(typeStats).map(([name, value]) => ({ name, value }))
      },
      {
        type: 'bar',
        title: '问题优先级分布',
        data: Object.entries(priorityStats).map(([name, value]) => ({ name, value }))
      }
    ],
    dataList: data.map(item => ({
      title: item.title,
      type: item.type,
      priority: item.priority,
      status: item.status,
      createTime: item.createTime
    })),
    insights: [
      `共发出了${totalCount}个问题`,
      `问题类型${Object.keys(typeStats).length}种`,
      `高优先级问题${priorityStats['高'] || 0}个`
    ]
  };
}

// 生成寝室评分分析
async function generateDormitoryScoreAnalysis(startDate, endDate) {
  const inspections = await db.collection('inspections')
    .where({
      inspectionDate: db.command.gte(startDate).and(db.command.lte(endDate)),
      score: db.command.exists(true)
    })
    .get();
  
  const data = inspections.data;
  const scores = data.map(item => item.score).filter(score => score > 0);
  const totalCount = scores.length;
  const averageScore = totalCount > 0 ? (scores.reduce((sum, score) => sum + score, 0) / totalCount).toFixed(2) : 0;
  const maxScore = Math.max(...scores, 0);
  const minScore = Math.min(...scores, 100);
  
  return {
    dataCount: totalCount,
    chartCount: 2,
    summary: {
      totalScored: totalCount,
      averageScore,
      maxScore,
      minScore
    },
    charts: [
      {
        type: 'histogram',
        title: '评分分布',
        data: generateScoreDistribution(scores)
      },
      {
        type: 'line',
        title: '评分趋势',
        data: generateScoreTrend(data)
      }
    ],
    dataList: data.map(item => ({
      dormitory: item.dormitoryId,
      score: item.score,
      date: item.inspectionDate,
      status: item.status
    })),
    insights: [
      `平均评分${averageScore}分`,
      `最高分${maxScore}分，最低分${minScore}分`,
      `共有${totalCount}个评分记录`
    ]
  };
}

// 生成用户活跃度分析
async function generateUserActivityAnalysis(startDate, endDate) {
  const activities = await db.collection('user_activities')
    .where({
      activityTime: db.command.gte(new Date(startDate)).and(db.command.lte(new Date(endDate)))
    })
    .get();
  
  const data = activities.data;
  const totalCount = data.length;
  const userStats = {};
  const roleStats = {};
  
  data.forEach(item => {
    userStats[item.userName] = (userStats[item.userName] || 0) + 1;
    roleStats[item.userRole] = (roleStats[item.userRole] || 0) + 1;
  });
  
  const activeUsers = Object.keys(userStats).length;
  
  return {
    dataCount: totalCount,
    chartCount: 2,
    summary: {
      totalActivities: totalCount,
      activeUsers,
      averageActivityPerUser: totalCount > 0 ? (totalCount / activeUsers).toFixed(2) : 0
    },
    charts: [
      {
        type: 'bar',
        title: '用户角色活跃度',
        data: Object.entries(roleStats).map(([name, value]) => ({ name, value }))
      },
      {
        type: 'line',
        title: '活跃度趋势',
        data: generateActivityTrend(data)
      }
    ],
    dataList: data.map(item => ({
      userName: item.userName,
      userRole: item.userRole,
      activityType: item.activityType,
      activityTime: item.activityTime
    })),
    insights: [
      `共有${activeUsers}个活跃用户`,
      `总活动次数${totalCount}次`,
      `平均每用户活动次数${(totalCount / activeUsers).toFixed(2)}次`
    ]
  };
}

// 生成综合分析
async function generateComprehensiveAnalysis(startDate, endDate) {
  const inspectionAnalysis = await generateInspectionAnalysis(startDate, endDate);
  const problemAnalysis = await generateProblemAnalysis(startDate, endDate);
  const scoreAnalysis = await generateDormitoryScoreAnalysis(startDate, endDate);
  const activityAnalysis = await generateUserActivityAnalysis(startDate, endDate);
  
  return {
    dataCount: inspectionAnalysis.dataCount + problemAnalysis.dataCount + scoreAnalysis.dataCount + activityAnalysis.dataCount,
    chartCount: 8,
    summary: {
      ...inspectionAnalysis.summary,
      ...problemAnalysis.summary,
      ...scoreAnalysis.summary,
      ...activityAnalysis.summary
    },
    charts: [
      ...inspectionAnalysis.charts,
      ...problemAnalysis.charts,
      ...scoreAnalysis.charts,
      ...activityAnalysis.charts
    ],
    dataList: {
      inspections: inspectionAnalysis.dataList,
      problems: problemAnalysis.dataList,
      scores: scoreAnalysis.dataList,
      activities: activityAnalysis.dataList
    },
    insights: [
      ...inspectionAnalysis.insights,
      ...problemAnalysis.insights,
      ...scoreAnalysis.insights,
      ...activityAnalysis.insights
    ]
  };
}

// 辅助函数
function generateTrendData(data, dateField) {
  const dateStats = {};
  data.forEach(item => {
    const date = item[dateField];
    dateStats[date] = (dateStats[date] || 0) + 1;
  });
  return Object.entries(dateStats).map(([date, count]) => ({ date, count }));
}

function generateBuildingData(data) {
  const buildingStats = {};
  data.forEach(item => {
    const building = item.dormitoryId.charAt(0);
    buildingStats[building] = (buildingStats[building] || 0) + 1;
  });
  return Object.entries(buildingStats).map(([building, count]) => ({ building, count }));
}

function generateScoreDistribution(scores) {
  const ranges = ['0-60', '60-70', '70-80', '80-90', '90-100'];
  const distribution = ranges.map(range => ({ range, count: 0 }));
  
  scores.forEach(score => {
    if (score < 60) distribution[0].count++;
    else if (score < 70) distribution[1].count++;
    else if (score < 80) distribution[2].count++;
    else if (score < 90) distribution[3].count++;
    else distribution[4].count++;
  });
  
  return distribution;
}

function generateScoreTrend(data) {
  const dateScores = {};
  data.forEach(item => {
    const date = item.inspectionDate;
    if (!dateScores[date]) {
      dateScores[date] = { total: 0, count: 0 };
    }
    dateScores[date].total += item.score;
    dateScores[date].count++;
  });
  
  return Object.entries(dateScores).map(([date, stats]) => ({
    date,
    averageScore: (stats.total / stats.count).toFixed(2)
  }));
}

function generateActivityTrend(data) {
  const dateStats = {};
  data.forEach(item => {
    const date = item.activityTime.toISOString().split('T')[0];
    dateStats[date] = (dateStats[date] || 0) + 1;
  });
  return Object.entries(dateStats).map(([date, count]) => ({ date, count }));
}
exports.main = require('./_shared/guard').protect('exportAnalysisReport', cloud, exports.main);
