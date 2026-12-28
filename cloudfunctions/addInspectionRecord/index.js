// 添加查寝记录云函数
const cloud = require('wx-server-sdk');

cloud.init({
  env: cloud.DYNAMIC_CURRENT_ENV
});

const db = cloud.database();

exports.main = async (event, context) => {
  console.log('添加查寝记录函数开始执行，参数:', JSON.stringify(event));
  
  try {
    // 解构参数
    const { 
      dormitoryId, 
      studentId,
      studentName, 
      date, 
      score, 
      inspector, 
      problemDesc, 
      remark,
      photos 
    } = event;
    
    // 检查必填参数    
    if (!dormitoryId || !studentName || !date || score === undefined) {
      console.error('缺少必填参数');
      return {
        success: false,
        message: '缺少必填参数',
        missingFields: {
          dormitoryId: !dormitoryId,
          studentName: !studentName,
          date: !date,
          score: score === undefined
        }
      };
    }
    
    // 验证评分范围
    const scoreNum = parseInt(score);
    if (isNaN(scoreNum) || scoreNum < 0 || scoreNum > 100) {
      console.error('评分必须在0-100之间:', score);
      return {
        success: false,
        message: '评分必须在0-100之间'
      };
    }
    
    // 获取当前用户信息
    const wxContext = cloud.getWXContext();
    const { OPENID } = wxContext;
    
    // 获取操作者信息    let operatorInfo = null;
    try {
      // 尝试通过openid获取用户信息
      if (OPENID) {
        const userResult = await db.collection('users').where({
          openId: OPENID
        }).get();
        
        if (userResult.data && userResult.data.length > 0) {
          operatorInfo = userResult.data[0];
          console.log('通过openid获取到操作者信息', operatorInfo.name);
        }
      }
    } catch (error) {
      console.error('获取操作者信息失败，将使用默认', error);
    }
    
    // 获取寝室的负责教师ID数组
    let teacherIds = [];
    try {
      console.log('查询寝室信息以获取负责教师，dormitoryId:', dormitoryId);
      const dormitoryResult = await db.collection('dormitories')
        .where({
          dormitoryId: dormitoryId
        })
        .get();
      
      if (dormitoryResult.data && dormitoryResult.data.length > 0) {
        const dormitory = dormitoryResult.data[0];
        const teachers = dormitory.teachers || [];
        teacherIds = teachers.map(t => t.teacherId).filter(id => id);
        console.log('获取到寝室负责教师ID数组:', teacherIds);
      } else {
        console.warn('未找到寝室信息，dormitoryId:', dormitoryId);
      }
    } catch (error) {
      console.error('获取寝室教师信息失败:', error);
      // 继续执行，teacherIds 为空数组
    }
    
    // 创建查寝记录
    console.log('开始创建查寝记录');
    const inspectionData = {
      dormitoryId: dormitoryId,
      studentId: studentId || '',
      studentName: studentName,
      inspectionDate: date,
      score: scoreNum,
      inspector: inspector || (operatorInfo ? operatorInfo.name : '管理员'),
      inspectorId: operatorInfo ? operatorInfo._id : '',
      inspectorRole: operatorInfo ? operatorInfo.role : 'admin',
      problemDescription: problemDesc || '',
      remark: remark || '',
      photos: photos || [],
      teacherId: teacherIds, // 添加该寝室所有负责教师的teacherId数组
      status: 'active',
      createTime: db.serverDate(),
      updateTime: db.serverDate()
    };
    
    const result = await db.collection('inspections').add({
      data: inspectionData
    });
    
    console.log('查寝记录创建成功:', result._id);
    
    // 更新寝室信息
    try {
      console.log('更新寝室最近查寝时间', dormitoryId);
      await db.collection('dormitories').where({
        dormitoryId: dormitoryId
      }).update({
        data: {
          lastInspectionTime: db.serverDate(),
          lastInspectionScore: scoreNum
        }
      });
    } catch (error) {
      console.error('更新寝室信息失败，但不影响查寝记录添加', error);
      // 这里不返回错误，因为寝室更新失败不应该影响查寝记录添加的整体结果
    }
    
    return {
      success: true,
      message: '添加查寝记录成功',
      inspectionId: result._id
    };
    
  } catch (error) {
    console.error('添加查寝记录失败，详细错误:', error);
    return {
      success: false,
      message: '添加查寝记录失败，请重试',
      error: error.message || '未知错误'
    };
  }
};
exports.main = require('./_shared/guard').protect('addInspectionRecord', cloud, exports.main);
