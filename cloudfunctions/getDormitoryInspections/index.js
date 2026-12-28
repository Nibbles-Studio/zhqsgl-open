const cloud = require('wx-server-sdk');

cloud.init({
  env: cloud.DYNAMIC_CURRENT_ENV
});

const db = cloud.database();

exports.main = async (event, context) => {
  const wxContext = cloud.getWXContext();
  const { buildingName, roomNumber, status, limit = 10 } = event;
  
  console.log('getDormitoryInspections接收到的参数:', { buildingName, roomNumber, status, limit });
  
  try {
    // 构建查询条件 - 使用dormitoryNumber字段
    let whereCondition = {
      dormitoryNumber: roomNumber
    };
    
    // 如果有建筑名，也加入查询条件
    if (buildingName) {
      whereCondition.building = buildingName;
    }
    
    // 如果指定了状态，添加状态筛选
    if (status && status !== 'all') {
      whereCondition.status = status;
    }
    
    // 获取检查记录
    const inspectionsResult = await db.collection('inspections')
      .where(whereCondition)
      .orderBy('inspectionTime', 'desc')
      .limit(limit)
      .get();
    
    console.log('查询到的检查记录数量:', inspectionsResult.data.length);
    
    // 处理检查记录数据
    const inspections = inspectionsResult.data.map(inspection => ({
      id: inspection._id,
      title: inspection.title || '寝室检查',
      inspectionTime: inspection.inspectionTime,
      inspector: inspection.inspector,
      score: inspection.score,
      status: inspection.status,
      issues: inspection.issues || [],
      remarks: inspection.remarks || '',
      photos: inspection.photos || []
    }));
    
    return {
      success: true,
      data: inspections
    };
  } catch (error) {
    console.error('获取寝室检查记录失败:', error);
    return {
      success: false,
      message: '获取检查记录失败'
    };
  }
};
exports.main = require('./_shared/guard').protect('getDormitoryInspections', cloud, exports.main);
