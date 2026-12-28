const cloud = require('wx-server-sdk');
cloud.init({
  env: cloud.DYNAMIC_CURRENT_ENV
});

const db = cloud.database();

exports.main = async (event, context) => {
  try {
    const { teacherId, teacherName, studentPhoneNumbers } = event;
    
    console.log('开始批量关联寝室，参数:', { teacherId, teacherName, studentPhoneNumbers: studentPhoneNumbers.length });
    
    if (!teacherId || !teacherName || !studentPhoneNumbers || studentPhoneNumbers.length === 0) {
      return {
        success: false,
        message: '参数不完整'
      };
    }
    
    // 验证teacherId是否是有效的用户_id
    const teacherResult = await db.collection('users').doc(teacherId).get();
    if (!teacherResult.data) {
      return {
        success: false,
        message: '教师ID无效，请确保使用的是users表中的_id字段'
      };
    }
    
    const teacher = teacherResult.data;
    if (teacher.role !== 'teacher') {
      return {
        success: false,
        message: '指定的用户不是教师角色'
      };
    }
    
    console.log('验证教师信息:', { teacherId, teacherName: teacher.name, role: teacher.role });
    
    // 1. 根据手机号获取学生信息
    const studentsResult = await db.collection('users').where({
      phone: db.command.in(studentPhoneNumbers),
      role: 'student'
    }).get();
    
    console.log('找到学生数量:', studentsResult.data.length);
    
    if (studentsResult.data.length === 0) {
      return {
        success: true,
        message: '没有找到对应的学生',
        updatedDormitoriesCount: 0
      };
    }
    
    // 2. 获取这些学生的寝室号
    const dormitoryNumbers = studentsResult.data
      .map(student => student.dormitoryNumber)
      .filter(dormNum => dormNum && dormNum.trim() !== '');
    
    console.log('需要关联的寝室号:', dormitoryNumbers);
    
    if (dormitoryNumbers.length === 0) {
      return {
        success: true,
        message: '学生没有寝室信息',
        updatedDormitoriesCount: 0
      };
    }
    
    // 3. 去重寝室号
    const uniqueDormitoryNumbers = [...new Set(dormitoryNumbers)];
    console.log('去重后的寝室号:', uniqueDormitoryNumbers);
    
    // 4. 为每个寝室添加辅导员信息
    let updatedCount = 0;
    const teacherInfo = {
      teacherId: teacherId,
      teacherName: teacherName,
      associateTime: new Date()
    };
    
    for (const dormitoryNumber of uniqueDormitoryNumbers) {
      try {
        // 查找寝室记录
        const dormitoryResult = await db.collection('dormitories').where({
          dormitoryNumber: dormitoryNumber
        }).get();
        
        if (dormitoryResult.data.length > 0) {
          const dormitory = dormitoryResult.data[0];
          let teachers = dormitory.teachers || [];
          
          // 检查是否已经存在该辅导员
          const existingTeacherIndex = teachers.findIndex(t => t.teacherId === teacherId);
          
          if (existingTeacherIndex >= 0) {
            // 更新现有辅导员信息
            teachers[existingTeacherIndex] = teacherInfo;
          } else {
            // 添加新辅导员
            teachers.push(teacherInfo);
          }
          
          // 更新寝室记录
          await db.collection('dormitories').doc(dormitory._id).update({
            data: {
              teachers: teachers,
              updateTime: new Date()
            }
          });
          
          updatedCount++;
          console.log(`成功更新寝室 ${dormitoryNumber}，辅导员数量: ${teachers.length}`);
        } else {
          console.log(`寝室 ${dormitoryNumber} 不存在，跳过`);
        }
      } catch (error) {
        console.error(`更新寝室 ${dormitoryNumber} 失败:`, error);
      }
    }
    
    console.log('批量关联寝室完成，更新数量:', updatedCount);
    
    return {
      success: true,
      message: `成功关联 ${updatedCount} 个寝室`,
      updatedDormitoriesCount: updatedCount
    };
    
  } catch (error) {
    console.error('批量关联寝室失败:', error);
    return {
      success: false,
      message: '批量关联寝室失败: ' + error.message
    };
  }
};
exports.main = require('./_shared/guard').protect('batchAssociateDormitories', cloud, exports.main);
