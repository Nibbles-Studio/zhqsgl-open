// 获取学生查寝任务
const cloud = require('wx-server-sdk');

cloud.init({
  env: cloud.DYNAMIC_CURRENT_ENV
});

const db = cloud.database();

exports.main = async (event, context) => {
  const { studentId } = event;
  
  try {
    console.log('🔍 获取学生查寝任务，学生ID:', studentId);
    
    // 从inspection_stu集合查询该学生的查寝任务
    const result = await db.collection('inspection_stu')
      .where({
        studentId: studentId,
        status: 'assigned' // 只查询已分配但未完成的任务
      })
      .get();
    
    const tasks = result.data || [];
    console.log('🔍 找到查寝任务数量:', tasks.length);
    
    // 格式化任务数据
    const formattedTasks = tasks.map(task => ({
      id: task._id,
      dormitoryNumber: task.dormitoryNumber,
      assignedTime: task.assignedTime,
      deadline: task.deadline,
      status: task.status,
      description: task.description || '执行查寝检查'
    }));
    
    return {
      success: true,
      data: formattedTasks
    };
    
  } catch (error) {
    console.error('❌ 获取学生查寝任务失败:', error);
    return {
      success: false,
      message: '获取查寝任务失败',
      error: error.message
    };
  }
};
exports.main = require('./_shared/guard').protect('getStudentInspectionTasks', cloud, exports.main);
