// 提交问题报告
const cloud = require('wx-server-sdk');
cloud.init({
  env: cloud.DYNAMIC_CURRENT_ENV
});

const db = cloud.database();

exports.main = async (event, context) => {
  const { studentId, problem } = event;
  
  try {
    // 根据studentId获取用户信息
    const userResult = await db.collection('users').where({
      studentId: String(studentId),
      role: 'student'
    }).get();
    
    if (userResult.data.length === 0) {
      return {
        success: false,
        message: '学生用户不存在'
      };
    }
    
    const user = userResult.data[0];
    console.log('🔍 提交问题，学生:', user.name, '学号:', user.studentId);
    
    // 验证学生信息
    if (!user.studentId || !user.dormitoryNumber) {
      return {
        success: false,
        message: '学生信息不完整，请完善个人信息'
      };
    }
    
    // 创建问题记录
    const problemData = {
      // 问题基本信息
      title: problem.title,
      description: problem.description,
      category: problem.category,
      priority: problem.priority,
      isUrgent: problem.priority === 'high' || problem.priority === 'medium', // 根据priority判断是否紧急
      isAnonymous: problem.isAnonymous || false, // 是否匿名
      target: problem.target || 'counselor', // 送达对象
      status: 'pending',
      images: problem.images || [],
      contact: problem.contact,
      
      // 学生信息
      studentId: user.studentId,
      studentName: user.name || user.realName,
      dormitoryNumber: user.dormitoryNumber,
      building: user.building,
      college: user.college,
      major: user.major,
      grade: user.grade,
      class: user.class,
      phone: user.phone,
      email: user.email,
      
      // 时间信息
      createTime: new Date(),
      updateTime: new Date(),
      
      // 处理信息
      assignedTo: null,
      assignedTime: null,
      resolvedTime: null,
      resolution: null,
      feedback: null
    };
    
    console.log('📋 准备保存的问题数据:', JSON.stringify(problemData, null, 2));
    
    // 保存问题记录
    const result = await db.collection('problems').add({
      data: problemData
    });
    
    console.log('✅ 问题记录保存成功，ID:', result._id);
    
    // 如果是紧急问题，发送通知
    if (problemData.isUrgent) {
      console.log('🚨 紧急问题，发送通知');
      // 这里可以添加通知逻辑
    }
    
    return {
      success: true,
      message: '问题提交成功',
      data: {
        problemId: result._id,
        createTime: problemData.createTime
      }
    };
    
  } catch (error) {
    console.error('❌ 提交问题失败:', error);
    return {
      success: false,
      message: '提交问题失败: ' + error.message
    };
  }
};
exports.main = require('./_shared/guard').protect('submitProblem', cloud, exports.main);
