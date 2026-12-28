const cloud = require('wx-server-sdk');

cloud.init({
  env: cloud.DYNAMIC_CURRENT_ENV
});

const db = cloud.database();

exports.main = async (event, context) => {
  console.log('submitInspectionReport 云函数开始执行');
  console.log('接收到的参数:', JSON.stringify(event, null, 2));
  console.log('🔍 关键提示：inspectorId应该使用teacherId参数，确保与用户数据库中的_id一致');
  console.log('🔍 当前teacherId参数:', event.teacherId);
  console.log('🔍 当前employeeId参数:', event.employeeId);
  console.log('🔍 请确保保存的teacherId与用户信息数据库中的_id字段一致');
  
  const wxContext = cloud.getWXContext();
  console.log('用户上下文:', {
    OPENID: wxContext.OPENID,
    APPID: wxContext.APPID
  });
  
  const { inspectionInfo, dormitoryCount, teacherId, employeeId, isStudentInspector, studentId } = event;
  
  // 参数验证
  if (!inspectionInfo) {
    console.error('缺少 inspectionInfo 参数');
    return {
      success: false,
      message: '缺少检查信息'
    };
  }
  
  if (!dormitoryCount || dormitoryCount <= 0) {
    console.error('寝室数量无效:', dormitoryCount);
    return {
      success: false,
      message: '寝室数量无效'
    };
  }
  
  try {
    // 创建检查报告记录
    console.log('开始保存检查报告到数据库');
    
    const reportData = {
      type: inspectionInfo.type || 'routine',
      typeText: inspectionInfo.typeText || '常规检查',
      scope: inspectionInfo.scope || 'single',
      building: inspectionInfo.building || '',
      floor: inspectionInfo.floor || '',
      dormitoryNumber: inspectionInfo.dormitoryNumber || '',
      inspectorId: teacherId || employeeId || studentId,
      inspectorName: inspectionInfo.inspectorName || '系统',
      inspectionTime: inspectionInfo.inspectionTime || new Date(),
      dormitoryCount: dormitoryCount,
      totalScore: inspectionInfo.totalScore || 0,
      averageScore: inspectionInfo.averageScore || 0,
      passRate: inspectionInfo.passRate || 0,
      problemCount: inspectionInfo.problemCount || 0,
      issues: inspectionInfo.issues || [],
      photos: inspectionInfo.photos || [],
      notes: inspectionInfo.notes || '',
      status: 'completed',
      createdAt: new Date(),
      updatedAt: new Date()
    };
    
    console.log('准备保存的报告数据:', JSON.stringify(reportData, null, 2));
    
    // 保存到数据库
    const result = await db.collection('inspection_reports').add({
      data: reportData
    });
    
    console.log('✅ 检查报告保存成功，ID:', result._id);
    
    return {
      success: true,
      message: '检查报告提交成功',
      data: {
        reportId: result._id,
        inspectionTime: reportData.inspectionTime,
        dormitoryCount: reportData.dormitoryCount,
        averageScore: reportData.averageScore
      }
    };
    
  } catch (error) {
    console.error('❌ 提交检查报告失败:', error);
    return {
      success: false,
      message: '提交检查报告失败: ' + error.message
    };
  }
};
exports.main = require('./_shared/guard').protect('submitInspectionReport', cloud, exports.main);
