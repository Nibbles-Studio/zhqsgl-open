// 添加宿舍信息云函数
const cloud = require('wx-server-sdk');

cloud.init({
  env: cloud.DYNAMIC_CURRENT_ENV
});

const db = cloud.database();

exports.main = async (event, context) => {
  console.log('添加宿舍信息函数开始执行，参数:', JSON.stringify(event));
  
  try {
    // 解构参数
    const { 
      dormitoryId, 
      building, 
      floor, 
      capacity, 
      type, 
      facilities,
      photos 
    } = event;
    
    // 检查必填参数
    if (!dormitoryId || !building || !floor || !capacity) {
      console.error('缺少必填参数');
      return {
        success: false,
        message: '缺少必填参数',
        missingFields: {
          dormitoryId: !dormitoryId,
          building: !building,
          floor: !floor,
          capacity: !capacity
        }
      };
    }
    
    // 验证楼层和容量
    const floorNum = parseInt(floor);
    let capacityNum = parseInt(capacity);
    
    if (isNaN(floorNum) || floorNum <= 0) {
      console.error('楼层必须为正整数:', floor);
      return {
        success: false,
        message: '楼层必须为正整数'
      };
    }
    
    if (isNaN(capacityNum) || capacityNum <= 0) {
      console.error('容量不合法，使用默认值4:', capacity);
      capacityNum = 4;
    }
    // 夹紧容量：最小4，最大6
    if (capacityNum < 4) capacityNum = 4;
    if (capacityNum > 6) capacityNum = 6;
    
    // 检查宿舍号是否已存在
    console.log('检查宿舍号是否已存在', dormitoryId);
    const dormitoryCheck = await db.collection('dormitories').where({
      dormitoryId: dormitoryId
    }).get();
    
    if (dormitoryCheck.data.length > 0) {
      console.error('宿舍号已存在:', dormitoryId);
      return {
        success: false,
        message: '该宿舍号已存在',
      };
    }
    
    // 创建宿舍记录
    console.log('开始创建宿舍记录');
    const dormitoryData = {
      dormitoryId: dormitoryId,
      building: building,
      floor: floorNum,
      capacity: capacityNum, // 范围 [4,6]
      type: type || '标准',
      facilities: facilities || '',
      photos: photos || [],
      occupiedCount: 0,
      status: 'active',
      lastInspectionTime: null,
      lastInspectionScore: null,
      createTime: db.serverDate(),
      updateTime: db.serverDate()
    };
    
    const result = await db.collection('dormitories').add({
      data: dormitoryData
    });
    
    console.log('宿舍记录创建成功:', result._id);
    
    return {
      success: true,
      message: '添加宿舍信息成功',
      dormitoryId: result._id
    };
    
  } catch (error) {
    console.error('添加宿舍信息失败，详细错误:', error);
    return {
      success: false,
      message: '添加宿舍信息失败，请重试',
      error: error.message || '未知错误'
    };
  }
};
exports.main = require('./_shared/guard').protect('addDormitory', cloud, exports.main);
