// 更换学生导员云函数
// 功能：
// 1. 更新users表中学生的teacherId和teacherName
// 2. 更新dormitories表中对应寝室的teachers数组
const cloud = require('wx-server-sdk');

cloud.init({
  env: cloud.DYNAMIC_CURRENT_ENV
});

const db = cloud.database();

exports.main = async (event, context) => {
  try {
    const { studentId, teacherId, teacherName } = event;
    
    console.log('开始更换学生导员，参数:', { studentId, teacherId, teacherName });
    
    // 参数验证
    if (!studentId || !teacherId || !teacherName) {
      return {
        success: false,
        message: '参数不完整：缺少学生ID、教师ID或教师姓名'
      };
    }
    
    // 1. 验证学生是否存在
    const studentResult = await db.collection('users').doc(studentId).get();
    if (!studentResult.data) {
      return {
        success: false,
        message: '学生不存在'
      };
    }
    
    const student = studentResult.data;
    if (student.role !== 'student') {
      return {
        success: false,
        message: '指定用户不是学生'
      };
    }
    
    // 2. 验证教师是否存在
    const teacherResult = await db.collection('users').doc(teacherId).get();
    if (!teacherResult.data) {
      return {
        success: false,
        message: '教师不存在'
      };
    }
    
    const teacher = teacherResult.data;
    if (teacher.role !== 'teacher') {
      return {
        success: false,
        message: '指定用户不是教师'
      };
    }
    
    console.log('验证通过，学生:', student.name, '教师:', teacher.name);
    
    // 3. 更新users表中学生的导员信息
    await db.collection('users').doc(studentId).update({
      data: {
        teacherId: teacherId,
        teacherName: teacherName,
        updateTime: new Date()
      }
    });
    
    console.log('已更新users表中学生的导员信息');
    
    // 4. 如果学生有寝室号，更新dormitories表中对应寝室的teachers数组
    if (student.dormitoryNumber && student.dormitoryNumber.trim() !== '') {
      try {
        // 查找学生的寝室记录
        const dormitoryResult = await db.collection('dormitories').where({
          dormitoryNumber: student.dormitoryNumber
        }).get();
        
        if (dormitoryResult.data && dormitoryResult.data.length > 0) {
          const dormitory = dormitoryResult.data[0];
          let teachers = dormitory.teachers || [];
          
          // 检查是否已经存在该辅导员
          const existingTeacherIndex = teachers.findIndex(t => t.teacherId === teacherId);
          
          if (existingTeacherIndex >= 0) {
            // 更新现有辅导员信息
            teachers[existingTeacherIndex] = {
              teacherId: teacherId,
              teacherName: teacherName,
              associateTime: new Date()
            };
          } else {
            // 添加新辅导员
            teachers.push({
              teacherId: teacherId,
              teacherName: teacherName,
              associateTime: new Date()
            });
          }
          
          // 更新寝室记录
          await db.collection('dormitories').doc(dormitory._id).update({
            data: {
              teachers: teachers,
              updateTime: new Date()
            }
          });
          
          console.log(`已更新寝室 ${student.dormitoryNumber} 的teachers数组，辅导员数量: ${teachers.length}`);
        } else {
          console.log(`学生寝室 ${student.dormitoryNumber} 不存在，跳过dormitories表更新`);
        }
      } catch (dormitoryError) {
        console.error('更新dormitories表失败:', dormitoryError);
        // dormitories表更新失败不影响整体流程，只记录错误
      }
    } else {
      console.log('学生没有寝室号，跳过dormitories表更新');
    }
    
    return {
      success: true,
      message: '导员更换成功',
      data: {
        studentId: studentId,
        studentName: student.name,
        teacherId: teacherId,
        teacherName: teacherName,
        dormitoryNumber: student.dormitoryNumber
      }
    };
    
  } catch (error) {
    console.error('更换学生导员失败:', error);
    return {
      success: false,
      message: '更换导员失败: ' + error.message
    };
  }
};
exports.main = require('./_shared/guard').protect('changeStudentTeacher', cloud, exports.main);
