// 获取学生检查记录
const cloud = require('wx-server-sdk');

cloud.init({
  env: cloud.DYNAMIC_CURRENT_ENV
});

const db = cloud.database();

exports.main = async (event, context) => {
  const { studentId, dormitoryNumber } = event;
  
  console.log('🔍 获取学生检查记录:', { studentId, dormitoryNumber });
  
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
      .orderBy('inspectionTime', 'desc')
      .get();
    
    const allInspections = inspectionsResult.data;
    console.log('🔍 找到检查记录数量:', allInspections.length);
    
    // 过滤出该学生相关的检查记录（学生字段内含有这个学生名字）
    const studentInspections = allInspections.filter(inspection => {
      // 检查studentNames字段是否包含该学生
      if (inspection.studentNames && Array.isArray(inspection.studentNames)) {
        return inspection.studentNames.includes(user.name) || 
               inspection.studentNames.includes(user.realName) ||
               inspection.studentNames.includes(user.studentId);
      }
      return false;
    });
    
    console.log('🔍 过滤后学生相关检查记录数量:', studentInspections.length);
    
    // 格式化时间显示（UTC+8，只显示日期）
    const formatTimeForDisplay = (date) => {
      if (!date) return '';
      const d = new Date(date);
      if (isNaN(d.getTime())) return '';
      // 转换为UTC+8时区（北京时间）
      const utc8Date = new Date(d.getTime() + (8 * 60 * 60 * 1000));
      // 获取UTC+8时间
      const year = utc8Date.getUTCFullYear();
      const month = String(utc8Date.getUTCMonth() + 1).padStart(2, '0');
      const day = String(utc8Date.getUTCDate()).padStart(2, '0');
      return `${year}/${month}/${day}`;
    };
    
    // 处理检查记录数据
    const processedInspections = studentInspections.map(inspection => ({
      id: inspection._id,
      dormitoryNumber: inspection.dormitoryNumber,
      buildingName: inspection.buildingName || inspection.building || '',
      studentNames: inspection.studentNames || [],
      inspectionTime: formatTimeForDisplay(inspection.inspectionTime || inspection.createdAt),
      inspector: inspection.inspector || '系统',
      inspectorPhone: inspection.inspectorPhone || '',
      totalScore: inspection.totalScore || 0,
      checkItems: inspection.checkItems || [],
      issues: inspection.issues || [],
      photos: inspection.photos || [],
      overallNotes: inspection.overallNotes || '',
      status: inspection.status || 'completed',
      rectificationStatus: inspection.rectificationStatus,
      isStudentInspector: typeof inspection.isStudentInspector === 'boolean' ? inspection.isStudentInspector : null,
      createdAt: formatTimeForDisplay(inspection.createdAt)
    }));
    
    // 获取最近的5条记录
    const recentInspections = processedInspections.slice(0, 5);
    
    // 获取历史记录（所有记录）
    const historyInspections = processedInspections;
    
    // 查询整改记录
    const inspectionIds = studentInspections.map(inspection => inspection._id);
    let rectificationList = [];
    
    if (inspectionIds.length > 0) {
      const rectificationsResult = await db.collection('rectifications')
        .where({
          inspectionId: db.command.in(inspectionIds)
        })
        .orderBy('createdAt', 'desc')
        .get();
      
      rectificationList = rectificationsResult.data.map(rect => ({
        id: rect._id,
        inspectionId: rect.inspectionId,
        dormitoryNumber: rect.dormitoryNumber,
        buildingName: rect.buildingName || '',
        studentNames: rect.studentNames || [],
        inspectionTime: formatTimeForDisplay(rect.inspectionTime),
        inspector: rect.inspector,
        status: rect.status,
        totalScore: rect.totalScore || 0,
        scoreLevel: rect.scoreLevel,
        scoreLevelText: rect.scoreLevelText,
        issues: rect.issues || [],
        issueCount: rect.issueCount || 0,
        photos: rect.photos || [],
        overallNotes: rect.overallNotes,
        deadline: formatTimeForDisplay(rect.deadline),
        description: rect.description,
        rectificationPhotos: rect.rectificationPhotos || [],
        submittedAt: formatTimeForDisplay(rect.submittedAt),
        reviewStatus: rect.reviewStatus,
        reviewNotes: rect.reviewNotes,
        reviewedAt: formatTimeForDisplay(rect.reviewedAt),
        reviewerName: rect.reviewerName,
        createdAt: formatTimeForDisplay(rect.createdAt)
      }));
    }
    
    console.log('📊 返回数据统计:', {
      recentInspections: recentInspections.length,
      historyInspections: historyInspections.length,
      rectificationList: rectificationList.length
    });
    
    return {
      success: true,
      data: {
        recentInspections,
        historyInspections,
        rectificationList
      }
    };
    
  } catch (error) {
    console.error('❌ 获取学生检查记录失败:', error);
    return {
      success: false,
      message: '获取检查记录失败: ' + error.message
    };
  }
};
exports.main = require('./_shared/guard').protect('getStudentInspections', cloud, exports.main);
