// 批量调换寝室
const cloud = require('wx-server-sdk');
cloud.init({
  env: cloud.DYNAMIC_CURRENT_ENV
});

const db = cloud.database();

exports.main = async (event, context) => {
  try {
    const { students } = event;
    
    console.log('批量调换寝室，学生数量:', Array.isArray(students) ? students.length : 0);
    
    if (!students || !Array.isArray(students) || students.length === 0) {
      return {
        success: false,
        message: '学生数据不能为空'
      };
    }
    
    const results = {
      successCount: 0,
      failedCount: 0,
      failedDetails: [],
      tagsToDelete: []
    };
    
    // 批量处理每个学生
    for (const student of students) {
      try {
        console.log('处理一名学生的寝室调换');
        
        // 查询用户信息
        const userResult = await db.collection('users').where({
          phone: student.phone,
          role: 'student'
        }).get();
        
        if (userResult.data.length === 0) {
          results.failedCount++;
          results.failedDetails.push({
            name: student.name,
            phone: student.phone,
            error: '用户不存在'
          });
          continue;
        }
        
        const user = userResult.data[0];
        const oldDormitory = user.dormitoryNumber;
        const newDormitory = student.newDormitory;
        
        // 重新查询学生的完整信息，确保获取最新的teacherId
        const studentFullInfoResult = await db.collection('users').doc(user._id).field({
          _id: true,
          teacherId: true,
          name: true,
          studentId: true,
          phone: true,
          isPartyMember: true,
          isCadre: true,
          isLeader: true,
          isZlx: true,
          class: true,
          className: true,
          college: true,
          department: true
        }).get();
        
        const studentFullInfo = studentFullInfoResult.data;
        const studentTeacherId = studentFullInfo ? studentFullInfo.teacherId : null;
        
        console.log('用户当前寝室:', oldDormitory, '-> 新寝室:', newDormitory);
        console.log('🔍 学生负责教师是否存在:', Boolean(studentTeacherId));
        
        // 更新users表
        await db.collection('users').doc(user._id).update({
          data: {
            dormitoryNumber: newDormitory,
            updateTime: new Date()
          }
        });
        
        // 处理原寝室的students数组和teachers数组
        if (oldDormitory) {
          const oldDormitoryResult = await db.collection('dormitories').where({
            dormitoryNumber: oldDormitory
          }).get();
          
          if (oldDormitoryResult.data.length > 0) {
            const oldDorm = oldDormitoryResult.data[0];
            const oldStudents = oldDorm.students || [];
            const oldTeachers = oldDorm.teachers || [];
            
            // 从原寝室移除学生
            const updatedOldStudents = oldStudents.filter(s => 
              s._id !== user._id && s.id !== user._id
            );
            
            // 检查是否需要更新teachers数组
            let updatedOldTeachers = [...oldTeachers];
            
            // 使用已查询的学生teacherId
            console.log('🔍 原寝室处理 - 学生teacherId:', studentTeacherId);
            
            if (studentTeacherId) {
              // 检查该老师是否在原寝室的teachers数组中
              const teacherInDormitory = oldTeachers.find(t => t.teacherId === studentTeacherId);
              
              if (teacherInDormitory) {
                // 检查该老师在原寝室是否还有其他负责的学生
                const remainingStudents = updatedOldStudents;
                
                // 查询剩余学生的teacherId
                if (remainingStudents.length > 0) {
                  const remainingStudentIds = remainingStudents.map(s => s._id);
                  const remainingStudentsResult = await db.collection('users').where({
                    _id: db.command.in(remainingStudentIds),
                    role: 'student'
                  }).field({
                    _id: true,
                    teacherId: true
                  }).get();
                  
                  // 检查是否还有学生属于该老师
                  const hasOtherStudents = remainingStudentsResult.data.some(s => s.teacherId === studentTeacherId);
                  
                  if (!hasOtherStudents) {
                    // 该老师在原寝室没有其他负责的学生了，从teachers数组中移除
                    updatedOldTeachers = updatedOldTeachers.filter(t => t.teacherId !== studentTeacherId);
                    console.log('从原寝室移除老师');
                  }
                } else {
                  // 原寝室没有其他学生了，移除该老师
                  updatedOldTeachers = updatedOldTeachers.filter(t => t.teacherId !== studentTeacherId);
                  console.log('原寝室无学生，移除老师');
                }
              }
            }
            
            await db.collection('dormitories').doc(oldDorm._id).update({
              data: {
                students: updatedOldStudents,
                teachers: updatedOldTeachers,
                updateTime: new Date()
              }
            });
            
            console.log('已从原寝室移除学生和更新老师');
            
            // 检查是否需要删除寝室标签
            await checkAndMarkTagsForDeletion(oldDormitory, results.tagsToDelete);
          }
        }
        
        // 处理新寝室的students数组和teachers数组
        const newDormitoryResult = await db.collection('dormitories').where({
          dormitoryNumber: newDormitory
        }).get();
        
        if (newDormitoryResult.data.length > 0) {
          const newDorm = newDormitoryResult.data[0];
          const newStudents = newDorm.students || [];
          const newTeachers = newDorm.teachers || [];
          
          // 检查学生是否已在新寝室中
          const existingStudent = newStudents.find(s => 
            s._id === user._id || s.id === user._id
          );
          
          if (!existingStudent) {
            // 添加学生到新寝室
            const studentInfo = {
              _id: studentFullInfo._id,
              name: studentFullInfo.name,
              studentId: studentFullInfo.studentId,
              phone: studentFullInfo.phone,
              isPartyMember: studentFullInfo.isPartyMember || false,
              isCadre: studentFullInfo.isCadre || false,
              isLeader: studentFullInfo.isLeader || false,
              isZlx: studentFullInfo.isZlx || false,
              class: studentFullInfo.class || studentFullInfo.className,
              college: studentFullInfo.college || studentFullInfo.department
            };
            
            newStudents.push(studentInfo);
            
            // 检查是否需要添加老师到新寝室
            let updatedNewTeachers = [...newTeachers];
            
            // 使用已查询的学生teacherId
            console.log('🔍 新寝室处理 - 学生teacherId:', studentTeacherId);
            
            if (studentTeacherId) {
              // 检查该老师是否已在新寝室的teachers数组中
              const teacherInNewDormitory = newTeachers.find(t => t.teacherId === studentTeacherId);
              
              console.log('🔍 新寝室现有教师:', newTeachers.map(t => t.teacherId));
              console.log('🔍 教师是否已在新寝室:', !!teacherInNewDormitory);
              
              if (!teacherInNewDormitory) {
                // 查询老师信息
                const teacherResult = await db.collection('users').where({
                  _id: studentTeacherId,
                  role: 'teacher'
                }).field({
                  _id: true,
                  name: true
                }).get();
                
                if (teacherResult.data.length > 0) {
                  const teacher = teacherResult.data[0];
                  const teacherInfo = {
                    teacherId: studentTeacherId,
                    teacherName: teacher.name,
                    associateTime: new Date(),
                    updateTime: new Date()
                  };
                  
                  updatedNewTeachers.push(teacherInfo);
                  console.log('添加老师到新寝室');
                }
              }
            }
            
            await db.collection('dormitories').doc(newDorm._id).update({
              data: {
                students: newStudents,
                teachers: updatedNewTeachers,
                updateTime: new Date()
              }
            });
            
            console.log('已添加学生和老师到新寝室');
          }
        } else {
          // 新寝室不存在，创建新寝室记录
          let newTeachers = [];
          
          // 如果学生有负责的老师，添加到teachers数组
          console.log('🔍 创建新寝室 - 学生teacherId:', studentTeacherId);
          
          if (studentTeacherId) {
            const teacherResult = await db.collection('users').where({
              _id: studentTeacherId,
              role: 'teacher'
            }).field({
              _id: true,
              name: true
            }).get();
            
            if (teacherResult.data.length > 0) {
              const teacher = teacherResult.data[0];
              newTeachers = [{
                teacherId: studentTeacherId,
                teacherName: teacher.name,
                associateTime: new Date(),
                updateTime: new Date()
              }];
              console.log('新寝室添加老师');
            }
          }
          
          const newDormitoryData = {
            dormitoryNumber: newDormitory,
            building: newDormitory.split('-')[0] || '',
            floor: newDormitory.split('-')[1] ? newDormitory.split('-')[1].substring(0, 1) : '',
            students: [{
              _id: studentFullInfo._id,
              name: studentFullInfo.name,
              studentId: studentFullInfo.studentId,
              phone: studentFullInfo.phone,
              isPartyMember: studentFullInfo.isPartyMember || false,
              isCadre: studentFullInfo.isCadre || false,
              isLeader: studentFullInfo.isLeader || false,
              isZlx: studentFullInfo.isZlx || false,
              class: studentFullInfo.class || studentFullInfo.className,
              college: studentFullInfo.college || studentFullInfo.department
            }],
            teachers: newTeachers,
            createTime: new Date(),
            updateTime: new Date()
          };
          
          await db.collection('dormitories').add({
            data: newDormitoryData
          });
          
          console.log('已创建新寝室记录');
        }
        
        results.successCount++;
        console.log('成功调换学生寝室');
        
      } catch (error) {
        console.error('调换学生寝室失败:', error && error.name);
        results.failedCount++;
        results.failedDetails.push({
          name: student.name,
          phone: student.phone,
          error: error.message
        });
      }
    }
    
    console.log('批量调换寝室结果:', {
      successCount: results.successCount,
      failedCount: results.failedCount
    });
    
    return {
      success: true,
      data: results
    };
    
  } catch (error) {
    console.error('批量调换寝室失败:', error);
    return {
      success: false,
      message: '批量调换失败: ' + error.message
    };
  }
};

// 检查并标记需要删除的寝室标签
async function checkAndMarkTagsForDeletion(dormitoryNumber, tagsToDelete) {
  try {
    // 查询原寝室是否还有党员
    const dormitoryResult = await db.collection('dormitories').where({
      dormitoryNumber: dormitoryNumber
    }).get();
    
    if (dormitoryResult.data.length === 0) {
      return;
    }
    
    const dormitory = dormitoryResult.data[0];
    const students = dormitory.students || [];
    
    // 检查是否还有党员
    const hasPartyMember = students.some(s => s.isPartyMember);
    if (!hasPartyMember) {
      // 查询是否有党员寝室标签
      const partyTagResult = await db.collection('dormitory_tag_records').where({
        dormitoryNumber: dormitoryNumber,
        tagType: '党员寝室'
      }).get();
      
      if (partyTagResult.data.length > 0) {
        tagsToDelete.push({
          dormitoryNumber: dormitoryNumber,
          tagType: '党员寝室',
          recordId: partyTagResult.data[0]._id
        });
      }
    }
    
    // 检查是否还有学生干部
    const hasCadre = students.some(s => s.isCadre);
    if (!hasCadre) {
      // 查询是否有学生干部寝室标签
      const cadreTagResult = await db.collection('dormitory_tag_records').where({
        dormitoryNumber: dormitoryNumber,
        tagType: '学生干部寝室'
      }).get();
      
      if (cadreTagResult.data.length > 0) {
        tagsToDelete.push({
          dormitoryNumber: dormitoryNumber,
          tagType: '学生干部寝室',
          recordId: cadreTagResult.data[0]._id
        });
      }
    }
    
  } catch (error) {
    console.error('检查寝室标签失败:', error);
  }
}
exports.main = require('./_shared/guard').protect('batchUpdateDormitories', cloud, exports.main);
