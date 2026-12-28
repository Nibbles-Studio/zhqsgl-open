// 获取教师统计数据
const cloud = require('wx-server-sdk');
cloud.init({
  env: cloud.DYNAMIC_CURRENT_ENV
});

const db = cloud.database();

exports.main = async (event, context) => {
  const { teacherOpenid } = event;
  
  try {
    console.log('获取教师统计数据，参数：', event);
    
    // 根据openid获取教师信息，支持多种查询方�?
    let userResult;
    
    // 首先尝试使用phone查询
    if (event.phone) {
      console.log('使用phone查询教师信息:', event.phone);
      userResult = await db.collection('users').where({
        phone: event.phone,
        role: 'teacher'
      }).get();
    } 
    // 然后尝试使用openid查询
    else if (teacherOpenid) {
      console.log('使用openid查询教师信息:', teacherOpenid);
      userResult = await db.collection('users').where({
        openid: teacherOpenid,
        role: 'teacher'
      }).get();
      
      // 如果没找到，尝试使用_openid查询
      if (userResult.data.length === 0) {
        console.log('使用_openid查询教师信息:', teacherOpenid);
        userResult = await db.collection('users').where({
          _openid: teacherOpenid,
          role: 'teacher'
        }).get();
      }
      
      // 如果还没找到，尝试使用其他ID字段查询
      if (userResult.data.length === 0) {
        console.log('使用其他ID字段查询教师信息:', teacherOpenid);
        const _ = db.command;
        userResult = await db.collection('users').where(
          _.and([
            _.or([
              { _id: teacherOpenid },
              { teacherId: teacherOpenid },
              { id: teacherOpenid }
            ]),
            { role: 'teacher' }
          ])
        ).get();
      }
    }
    
    if (!userResult || userResult.data.length === 0) {
      console.log('教师信息不存�?);
      return {
        success: false,
        message: '教师信息不存�?
      };
    }
    
    const teacher = userResult.data[0];
    console.log('找到教师信息:', teacher._id, teacher.name);
    
    const result = await processTeacherData(teacher);
    console.log('处理教师数据结果:', result);
    return result;
    
  } catch (error) {
    console.error('获取教师统计数据失败', error);
    return {
      success: false,
      message: '获取统计数据失败'
    };
  }
};

// 处理教师数据的辅助函�?
async function processTeacherData(teacher) {
  try {
    // 获取教师管理的寝室列�?
    console.log('查询寝室，teacherId:', teacher._id);
    const dormitoriesResult = await db.collection('dormitories').where({
      teacherId: teacher._id
    }).get();
    
    console.log('找到寝室数量:', dormitoriesResult.data.length);
    console.log('寝室数据示例:', dormitoriesResult.data.slice(0, 2));
    
    const dormitoryIds = dormitoriesResult.data.map(d => d._id);
    
    // 统计数据
    const totalDormitories = dormitoriesResult.data.length;
    const dormitories = dormitoriesResult.data;
    
    // 计算学生总数 - 从寝室的students数组计算
    const totalStudents = dormitories.reduce((sum, dorm) => {
      const studentCount = dorm.students ? dorm.students.length : 0;
      console.log(`寝室 ${dorm.dormitoryNumber} 学生�?`, studentCount);
      return sum + studentCount;
    }, 0);
    
    console.log('统计结果 - 总寝室数:', totalDormitories, '总学生数:', totalStudents);
    
    // 获取待处理任务数�?
    const pendingInspectionsResult = await db.collection('inspections').where({
      dormitoryId: db.command.in(dormitoryIds.length > 0 ? dormitoryIds : ['none']),
      'rectification.status': 'pending'
    }).count();
    
    // 获取本月检查次�?
    const now = new Date();
    const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1);
    const monthlyInspectionsResult = await db.collection('inspections').where({
      dormitoryId: db.command.in(dormitoryIds.length > 0 ? dormitoryIds : ['none']),
      inspectionTime: db.command.gte(startOfMonth)
    }).count();
    
    // 获取问题统计
    const inspectionsResult = await db.collection('inspections').where({
      dormitoryId: db.command.in(dormitoryIds.length > 0 ? dormitoryIds : ['none'])
    }).get();
    
    let totalProblems = 0;
    let pendingProblems = 0;
    let resolvedProblems = 0;
    
    inspectionsResult.data.forEach(inspection => {
      if (inspection.problems && inspection.problems.length > 0) {
        inspection.problems.forEach(problem => {
          totalProblems++;
          if (problem.status === 'pending' || problem.status === 'processing') {
            pendingProblems++;
          } else if (problem.status === 'resolved') {
            resolvedProblems++;
          }
        });
      }
    });
    
    // 计算已入住寝室数（有学生的寝室）
    const occupiedDormitories = dormitories.filter(dorm => 
      dorm.students && dorm.students.length > 0
    ).length;
    
    // 复用之前已声明的now和startOfMonth变量
    const newStudentsResult = await db.collection('users').where({
      role: 'student',
      teacherId: teacher._id,
      createTime: db.command.gte(startOfMonth)
    }).count();
    
    return {
      success: true,
      data: {
        stats: {
          totalDormitories,
          occupiedDormitories,
          totalStudents,
          newStudents: newStudentsResult.total || 0,
          pendingTasks: pendingInspectionsResult.total || 0,
          monthlyInspections: monthlyInspectionsResult.total || 0,
          totalProblems,
          pendingProblems,
          resolvedProblems,
          processingProblems: pendingProblems, // 处理中的问题
          urgentProblems: 0 // 紧急问题，可根据实际需求计�?
        },
        todayTasks: pendingProblems
      }
    };
  } catch (error) {
    console.error('处理教师数据失败', error);
    return {
      success: false,
      message: '处理教师数据失败'
    };
  }
}