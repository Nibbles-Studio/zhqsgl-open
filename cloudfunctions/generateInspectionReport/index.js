// 生成检查报告
const cloud = require('wx-server-sdk');

cloud.init({
  env: cloud.DYNAMIC_CURRENT_ENV
});

const db = cloud.database();

exports.main = async (event, context) => {
  try {
    const { inspectionId } = event;
    
    // 获取检查详情
    const inspectionResult = await db.collection('inspections').doc(inspectionId).get();
    
    if (!inspectionResult.data) {
      return {
        success: false,
        message: '检查记录不存在'
      };
    }
    
    const inspection = inspectionResult.data;
    
    // 生成报告数据
    const reportData = {
      inspectionId: inspectionId,
      dormitoryNumber: inspection.dormitoryNumber,
      inspectorName: inspection.inspectorName,
      inspectionDate: inspection.inspectionDate,
      inspectionType: inspection.inspectionType,
      overallScore: inspection.overallScore,
      overallNotes: inspection.overallNotes,
      issues: inspection.issues || [],
      photos: inspection.photos || [],
      recommendations: generateRecommendations(inspection),
      summary: generateSummary(inspection),
      generateTime: new Date()
    };
    
    // 保存报告到数据库
    const reportResult = await db.collection('inspection_reports').add({
      data: reportData
    });
    
    return {
      success: true,
      data: {
        reportId: reportResult._id,
        reportData: reportData
      }
    };
  } catch (error) {
    console.error('生成检查报告失败:', error);
    return {
      success: false,
      message: '生成检查报告失败'
    };
  }
};

// 生成建议
function generateRecommendations(inspection) {
  const recommendations = [];
  
  if (inspection.overallScore < 60) {
    recommendations.push('建议加强寝室卫生管理，定期进行清洁整理');
  }
  
  if (inspection.issues && inspection.issues.length > 0) {
    const unresolved = inspection.issues.filter(issue => !issue.resolved);
    if (unresolved.length > 0) {
      recommendations.push(`需要及时处理${unresolved.length}个未解决的问题`);
    }
  }
  
  if (inspection.overallScore >= 80) {
    recommendations.push('寝室整体状况良好，继续保持');
  }
  
  return recommendations;
}

// 生成总结
function generateSummary(inspection) {
  const totalIssues = inspection.issues ? inspection.issues.length : 0;
  const resolvedIssues = inspection.issues ? inspection.issues.filter(issue => issue.resolved).length : 0;
  
  let summary = `本次检查共发现${totalIssues}个问题`;
  if (totalIssues > 0) {
    summary += `，其中${resolvedIssues}个已解决，${totalIssues - resolvedIssues}个待处理`;
  }
  
  if (inspection.overallScore >= 95) {
    summary += '。寝室整体状况五星';
  } else if (inspection.overallScore >= 90) {
    summary += '。寝室整体状况四星';
  } else if (inspection.overallScore >= 85) {
    summary += '。寝室整体状况三星，需要改进';
  } else {
    summary += '。寝室整体状况二星，需要重点关注';
  }
  
  return summary;
}
exports.main = require('./_shared/guard').protect('generateInspectionReport', cloud, exports.main);
