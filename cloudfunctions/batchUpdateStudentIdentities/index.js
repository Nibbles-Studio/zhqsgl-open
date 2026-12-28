// 批量更新学生特殊身份
const cloud = require('wx-server-sdk');
cloud.init({
  env: cloud.DYNAMIC_CURRENT_ENV
});

const db = cloud.database();

exports.main = async (event, context) => {
  try {
    const { studentIds, identities } = event;
    
    console.log('批量更新学生身份，学号:', studentIds);
    console.log('要更新的身份:', identities);
    
    if (!studentIds || !Array.isArray(studentIds) || studentIds.length === 0) {
      return {
        success: false,
        message: '学号列表不能为空'
      };
    }
    
    if (!identities || !Array.isArray(identities) || identities.length === 0) {
      return {
        success: false,
        message: '身份列表不能为空'
      };
    }
    
    const results = {
      successCount: 0,
      failedCount: 0,
      notFoundCount: 0,
      failedDetails: []
    };
    
    // 构建更新数据
    const updateData = {};
    identities.forEach(identity => {
      switch (identity) {
        case 'party':
          updateData.isPartyMember = true;
          break;
        case 'cadre':
          updateData.isCadre = true;
          break;
        case 'leader':
          updateData.isLeader = true;
          break;
        case 'zlx':
          updateData.isZlx = true;
          break;
      }
    });
    
    console.log('要更新的字段:', updateData);
    
    // 批量处理每个学号
    for (const studentId of studentIds) {
      try {
        console.log('处理学号:', studentId);
        
        // 查询用户信息
        const userResult = await db.collection('users').where({
          studentId: studentId,
          role: 'student'
        }).get();
        
        if (userResult.data.length === 0) {
          console.log('未找到用户:', studentId);
          results.notFoundCount++;
          results.failedDetails.push({
            studentId: studentId,
            name: '未知',
            error: '用户不存在'
          });
          continue;
        }
        
        const user = userResult.data[0];
        console.log('找到用户:', user._id, user.name);
        
        // 更新users表
        await db.collection('users').doc(user._id).update({
          data: {
            ...updateData,
            updateTime: new Date()
          }
        });
        
        // 更新dormitories表中的students数组
        if (user.dormitoryNumber) {
          const dormitoryResult = await db.collection('dormitories').where({
            dormitoryNumber: user.dormitoryNumber
          }).get();
          
          if (dormitoryResult.data.length > 0) {
            const dormitory = dormitoryResult.data[0];
            const students = dormitory.students || [];
            
            // 更新对应学生的信息
            const updatedStudents = students.map(student => {
              if (student._id === user._id || student.id === user._id) {
                return {
                  ...student,
                  ...updateData
                };
              }
              return student;
            });
            
            // 更新dormitories表
            await db.collection('dormitories').doc(dormitory._id).update({
              data: {
                students: updatedStudents,
                updateTime: new Date()
              }
            });
            
            console.log('已更新dormitories表中的学生信息');
          }
        }
        
        results.successCount++;
        console.log('成功更新用户:', studentId, user.name);
        
      } catch (error) {
        console.error('更新用户失败:', studentId, error);
        results.failedCount++;
        results.failedDetails.push({
          studentId: studentId,
          name: user ? user.name : '未知',
          error: error.message
        });
      }
    }
    
    console.log('批量更新结果:', results);
    
    return {
      success: true,
      data: results
    };
    
  } catch (error) {
    console.error('批量更新学生身份失败:', error);
    return {
      success: false,
      message: '批量更新失败: ' + error.message
    };
  }
};
exports.main = require('./_shared/guard').protect('batchUpdateStudentIdentities', cloud, exports.main);
