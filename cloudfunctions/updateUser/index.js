// 云函数入口文件
const cloud = require('wx-server-sdk')

cloud.init({
  env: cloud.DYNAMIC_CURRENT_ENV
})

const db = cloud.database()
const _ = db.command
const userCollection = db.collection('users')

// 云函数入口函数
exports.main = async (event, context) => {
  try {
    // 获取操作者信息
    const { OPENID, APPID } = cloud.getWXContext()
    const operatorId = event.operatorId || ''
    const operatorStudentId = event.operatorStudentId || ''
    
    // 检查用户ID是否存在
    if (!event._id) {
      console.error('更新用户失败: 缺少用户ID')
      return {
        success: false,
        error: '缺少用户ID'
      }
    }
    
    // 查询用户是否存在
    try {
      const userCheck = await userCollection.doc(event._id).get()
      if (!userCheck.data) {
        return {
          success: false,
          error: '用户不存在'
        }
      }
    } catch (err) {
      console.error('查询用户失败:', err)
      return {
        success: false,
        error: '无效的用户ID: ' + err.message
      }
    }

    // 获取操作者信息（如果是老师）
    let operatorDepartment = event.operatorDepartment || '';
    
    // 如果没有提供操作者所属学院，但提供了操作者ID，尝试查询
    if (!operatorDepartment && operatorId) {
      try {
        const operatorResult = await userCollection.where({
          _id: operatorId,
          role: 'teacher'
        }).get();
        
        if (operatorResult.data.length > 0) {
          operatorDepartment = operatorResult.data[0].department || operatorResult.data[0].college || '';
        }
      } catch (err) {
        console.log('查询操作者信息失败:', err);
      }
    }
    
    // 构建更新数据
    const updateData = {
      updatedAt: new Date()
    };
    
    console.log('🔍 接收到的更新字段数量:', Object.keys(event).length);
    
    // 只更新提供的字段
    if (event.name !== undefined) updateData.name = event.name;
    if (event.phone !== undefined) updateData.phone = event.phone;
    if (event.email !== undefined) updateData.email = event.email;
    if (event.department !== undefined) updateData.department = event.department;
    if (event.college !== undefined) updateData.college = event.college;
    if (event.major !== undefined) updateData.major = event.major;
    if (event.grade !== undefined) updateData.grade = event.grade;
    if (event.class !== undefined) updateData.class = event.class;
    if (event.className !== undefined) updateData.class = event.className; // 兼容前端字段
    if (event.dormitoryNumber !== undefined) updateData.dormitoryNumber = event.dormitoryNumber;
    if (event.building !== undefined) updateData.building = event.building;
    if (event.role !== undefined) updateData.role = event.role;
    if (event.status !== undefined) updateData.status = event.status;
    if (event.gender !== undefined) updateData.gender = event.gender;
    if (event.enrollmentYear !== undefined) updateData.enrollmentYear = event.enrollmentYear;
    if (event.identity !== undefined) updateData.identity = event.identity;
    if (event.isPartyMember !== undefined) updateData.isPartyMember = event.isPartyMember;
    if (event.isCadre !== undefined) updateData.isCadre = event.isCadre;
    if (event.isLeader !== undefined) updateData.isLeader = event.isLeader;
    if (event.isZlx !== undefined) updateData.isZlx = event.isZlx;
    if (event.tags !== undefined) updateData.tags = event.tags;
    if (event.permissions !== undefined) updateData.permissions = event.permissions;
    if (event.settings !== undefined) updateData.settings = event.settings;
    
    // 学生和教师特有字段
    if (event.studentId !== undefined) updateData.studentId = event.studentId;
    if (event.teacherId !== undefined) updateData.teacherId = event.teacherId;
    if (event.classes !== undefined) updateData.classes = event.classes;
    
    console.log('🔍 构建的更新字段数量:', Object.keys(updateData).length);
    
    // 更新用户信息
    await userCollection.doc(event._id).update({
      data: updateData
    });
    
    // 如果更新的是学生信息，同步更新dormitories集合中的students字段
    if (event.role === 'student' || updateData.role === 'student') {
      try {
        console.log('开始同步更新dormitories集合中的学生信息');
        
        // 获取更新后的用户信息
        const updatedUserResult = await userCollection.doc(event._id).get();
        const updatedUser = updatedUserResult.data;
        
        if (updatedUser && updatedUser.dormitoryNumber) {
          // 查找包含该学生的寝室记录
          const dormitoriesResult = await db.collection('dormitories').where({
            dormitoryNumber: updatedUser.dormitoryNumber
          }).get();
          
          if (dormitoriesResult.data && dormitoriesResult.data.length > 0) {
            const dormitory = dormitoriesResult.data[0];
            const students = dormitory.students || [];
            
            // 查找并更新对应的学生信息
            let studentUpdated = false;
            const updatedStudents = students.map(student => {
              if (student._id === event._id) {
                studentUpdated = true;
                // 只更新提供的字段，做增量更新
                const updatedStudent = { ...student };
                
                // 同步更新学生信息字段
                if (event.name !== undefined) updatedStudent.name = event.name;
                if (event.phone !== undefined) updatedStudent.phone = event.phone;
                if (event.email !== undefined) updatedStudent.email = event.email;
                if (event.studentId !== undefined) updatedStudent.studentId = event.studentId;
                if (event.major !== undefined) updatedStudent.major = event.major;
                if (event.grade !== undefined) updatedStudent.grade = event.grade;
                if (event.class !== undefined) updatedStudent.class = event.class;
                if (event.className !== undefined) updatedStudent.class = event.className;
                if (event.college !== undefined) updatedStudent.college = event.college;
                if (event.gender !== undefined) updatedStudent.gender = event.gender;
                if (event.enrollmentYear !== undefined) updatedStudent.enrollmentYear = event.enrollmentYear;
                if (event.identity !== undefined) updatedStudent.identity = event.identity;
                if (event.isPartyMember !== undefined) updatedStudent.isPartyMember = event.isPartyMember;
                if (event.isCadre !== undefined) updatedStudent.isCadre = event.isCadre;
                if (event.isLeader !== undefined) updatedStudent.isLeader = event.isLeader;
                if (event.isZlx !== undefined) updatedStudent.isZlx = event.isZlx;
                if (event.tags !== undefined) updatedStudent.tags = event.tags;
                
                console.log('更新寝室中的学生字段数量:', Object.keys(updatedStudent).length);
                return updatedStudent;
              }
              return student;
            });
            
            // 如果找到了对应的学生，更新寝室记录
            if (studentUpdated) {
              await db.collection('dormitories').doc(dormitory._id).update({
                data: {
                  students: updatedStudents,
                  updateTime: new Date()
                }
              });
               console.log('成功同步更新寝室中学生信息');
             } else {
               console.log('未在寝室记录中找到对应的学生');
             }
           } else {
             console.log('未找到对应的寝室记录');
           }
         } else {
           console.log('用户没有分配寝室或用户信息不完整');
         }
       } catch (syncError) {
         console.error('同步更新寝室中学生信息失败:', syncError);
         // 同步失败不影响用户信息更新，只记录错误
       }
     }
     
     // 如果更新的是学生信息，调用批量寝室关联云函数进行同步
     if (event.role === 'student' || updateData.role === 'student') {
       try {
         console.log('调用批量寝室关联云函数进行同步');
         
         // 分批调用关联，确保所有学生寝室信息都同步
         let offset = 0;
         const limit = 20;
         let hasMore = true;
         
         while (hasMore) {
           const result = await wx.cloud.callFunction({
             name: 'batchDormitorySync',
             data: { offset, limit }
           });
           
           if (result.result && result.result.success) {
             hasMore = result.result.hasMore || false;
             offset = result.result.nextOffset || (offset + limit);
             console.log(`寝室关联批次完成，offset: ${offset}, hasMore: ${hasMore}`);
             
             // 批次间稍作延迟，避免请求过于频繁
             if (hasMore) {
               await new Promise(resolve => setTimeout(resolve, 100));
             }
           } else {
             throw new Error(result.result?.message || '寝室关联失败');
           }
         }
         
         console.log('批量寝室关联同步完成');
       } catch (syncError) {
         console.error('批量寝室关联同步失败:', syncError);
         // 同步失败不影响用户信息更新，只记录错误
       }
     }
    
    return {
      success: true,
      message: '用户信息更新成功',
      data: {
        userId: event._id,
        updatedFields: Object.keys(updateData),
        updateTime: updateData.updatedAt
      }
    };
    
  } catch (error) {
    console.error('更新用户失败:', error);
    return {
      success: false,
      error: '更新用户失败: ' + error.message
    };
  }
};
exports.main = require('./_shared/guard').protect('updateUser', cloud, exports.main);
