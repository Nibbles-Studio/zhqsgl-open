// 获取学生检查统计数据
const cloud = require('wx-server-sdk');

cloud.init({
  env: cloud.DYNAMIC_CURRENT_ENV
});

const db = cloud.database();

exports.main = async (event, context) => {
  const { studentId, dormitoryNumber } = event;
  
  console.log('🔍 获取学生检查统计数据:', { studentId, dormitoryNumber });
  
  try {
    // 验证参数
    if (!studentId || !dormitoryNumber) {
      return {
        success: false,
        message: '缺少必要参数'
      };
    }

    // 获取用户信息
    const userResult = await db.collection('users').where({
      _id: studentId,
      role: 'student'
    }).get();
    
    if (userResult.data.length === 0) {
      return {
        success: false,
        message: '用户不存在'
      };
    }
    
    const user = userResult.data[0];
    console.log('✅ 找到学生用户:', user.name, user.dormitoryNumber);
    
    // 查询该寝室的所有检查记录
    const inspectionsResult = await db.collection('inspections')
      .where({
        dormitoryNumber: dormitoryNumber
      })
      .get();
    
    const allInspections = inspectionsResult.data;
    
    // 过滤出该学生相关的检查记录
    const studentInspections = allInspections.filter(inspection => {
      if (inspection.studentNames && Array.isArray(inspection.studentNames)) {
        return inspection.studentNames.includes(user.name) || 
               inspection.studentNames.includes(user.realName) ||
               inspection.studentNames.includes(user.studentId);
      }
      return false;
    });
    
    // 计算统计数据
    const totalInspections = studentInspections.length;
    
    // 计算平均分数
    const validScores = studentInspections
      .map(i => i.totalScore)
      .filter(score => score !== undefined && score !== null);
    
    const avgScore = validScores.length > 0 
      ? Math.round(validScores.reduce((sum, score) => sum + score, 0) / validScores.length)
      : 0;
    
    // 查询整改记录
    const inspectionIds = studentInspections.map(inspection => inspection._id);
    let pendingRectifications = 0;
    let completedRectifications = 0;
    
    if (inspectionIds.length > 0) {
      const rectificationsResult = await db.collection('rectifications')
        .where({
          inspectionId: db.command.in(inspectionIds)
        })
        .get();
      
      const rectifications = rectificationsResult.data;
      
      // 统计待整改和已整改
      pendingRectifications = rectifications.filter(rect => rect.status === 'pending').length;
      completedRectifications = rectifications.filter(rect => rect.status === 'approved').length;
    }
    
    const statistics = {
      totalInspections,
      avgScore,
      pendingRectifications,
      completedRectifications
    };
    
    console.log('📊 学生检查统计数据:', statistics);
    
    return {
      success: true,
      data: statistics
    };
    
  } catch (error) {
    console.error('❌ 获取学生检查统计数据失败:', error);
    return {
      success: false,
      message: '获取统计数据失败: ' + error.message
    };
  }
};
exports.main = require('./_shared/guard').protect('getStudentInspectionStats', cloud, exports.main);
