// 获取教师已分配的学生查寝任务列表（含完成状态）
const cloud = require('wx-server-sdk');
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();

exports.main = async (event, context) => {
  const { teacherId, limit = 200 } = event;
  try {
    if (!teacherId) {
      return { success: false, message: '缺少teacherId' };
    }

    // 兼容不同来源的教师标识，优先解析教师用户记录获取 _id
    let teacherIdCandidates = [];
    try {
      const userRes = await db.collection('users').where({
        role: 'teacher',
        dbOr: db.command.or([
          { _id: teacherId },
          { id: teacherId },
          { teacherId: teacherId },
          { phone: teacherId },
        ])
      }).get();
      if (userRes.data && userRes.data.length > 0) {
        const u = userRes.data[0];
        teacherIdCandidates = [u._id, u.id, u.teacherId, u.phone].filter(Boolean);
      }
    } catch (e) {
      // 忽略解析用户失败，退化到仅使用传入teacherId
    }

    if (teacherIdCandidates.length === 0) {
      teacherIdCandidates = [teacherId];
    }

    const _ = db.command;
    const res = await db.collection('inspection_stu')
      .where({ 
        teacherId: _.in(teacherIdCandidates),
        assignedBy: _.neq('admin') // 排除管理员分配的任务
      })
      .orderBy('createTime', 'desc')
      .limit(limit)
      .get();

    // 获取学生班级信息
    const studentIds = [...new Set((res.data || []).map(item => item.studentId))];
    const studentClassMap = {};
    
    if (studentIds.length > 0) {
      try {
        const studentRes = await db.collection('users')
          .where({
            _id: db.command.in(studentIds),
            role: 'student'
          })
          .field({
            _id: true,
            studentId: true,
            class: true
          })
          .get();
        
        studentRes.data.forEach(student => {
          studentClassMap[student._id] = student.class;
        });
      } catch (e) {
        console.warn('获取学生班级信息失败:', e);
      }
    }

    const tasks = (res.data || []).map(item => ({
      id: item._id,
      studentId: item.studentId,
      studentName: item.studentName,
      studentClass: studentClassMap[item.studentId] || '未知班级',
      dormitoryNumber: item.dormitoryNumber,
      status: item.status || 'assigned',
      assignedTime: item.assignedTime || item.createTime,
      deadline: item.deadline,
      completedTime: item.completedTime,
      description: item.description || '执行查寝检查'
    }));

    return {
      success: true,
      data: tasks,
      total: tasks.length
    };
  } catch (error) {
    console.error('获取教师分配任务失败:', error);
    return {
      success: false,
      message: '获取任务列表失败: ' + error.message
    };
  }
};
exports.main = require('./_shared/guard').protect('getTeacherAssignedTasks', cloud, exports.main);
