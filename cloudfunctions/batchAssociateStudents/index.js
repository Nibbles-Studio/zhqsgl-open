// 云函数入口文件
const cloud = require('wx-server-sdk')

cloud.init({
  env: cloud.DYNAMIC_CURRENT_ENV
})

const db = cloud.database()
const _ = db.command

// 分批处理大小
const BATCH_SIZE = 5

// 云函数入口函数
exports.main = async (event, context) => {
  const wxContext = cloud.getWXContext()
  const { teacherId, teacherName, studentPhoneNumbers, batchIndex = 0 } = event
  
  try {
    // 参数验证
    if (!teacherId || !teacherName || !studentPhoneNumbers || !Array.isArray(studentPhoneNumbers)) {
      return {
        success: false,
        error: '参数错误'
      }
    }
    
    // 验证teacherId是否是有效的用户_id
    const teacherResult = await db.collection('users').doc(teacherId).get();
    if (!teacherResult.data) {
      return {
        success: false,
        error: '教师ID无效，请确保使用的是users表中的_id字段'
      }
    }
    
    const teacher = teacherResult.data;
    if (teacher.role !== 'teacher') {
      return {
        success: false,
        error: '指定的用户不是教师角色'
      }
    }
    
    console.log('验证教师信息:', { teacherId, teacherName: teacher.name, role: teacher.role });
    
    // 分批处理：只处理当前批次的数据
    const startIndex = batchIndex * BATCH_SIZE
    const endIndex = Math.min(startIndex + BATCH_SIZE, studentPhoneNumbers.length)
    const currentBatchPhones = studentPhoneNumbers.slice(startIndex, endIndex)
    
    console.log(`处理第 ${batchIndex + 1} 批，范围: ${startIndex}-${endIndex-1}，数量: ${currentBatchPhones.length}`);
    
    // 查找这些手机号对应的学生（使用索引优化查询）
    const studentsResult = await db.collection('users')
      .where({
        phone: _.in(currentBatchPhones),
        role: 'student'
      })
      .field({
        _id: true,
        phone: true,
        dormitoryNumber: true
      })
      .get()
    
    const students = studentsResult.data
    console.log(`找到 ${students.length} 个学生`);
    
    // 更新这些学生的教师信息
    let updatedCount = 0
    const updatePromises = students.map(student => {
      return db.collection('users').doc(student._id).update({
        data: {
          teacherId: teacherId,
          teacherName: teacherName,
          updateTime: new Date()
        }
      }).then(res => {
        if (res.stats.updated > 0) {
          updatedCount++
          return res
        }
      })
    })
    
    // 等待所有更新操作完成
    await Promise.all(updatePromises)

    // —— 补齐 dormitories 的 teacherId/teacherName ——
    try {
      // 只处理有寝室号的学生
      const validStudents = students.filter(s => s.dormitoryNumber && s.dormitoryNumber !== '未分配')
      const dormSet = new Set(validStudents.map(s => s.dormitoryNumber))

      if (dormSet.size > 0) {
        const dormCol = db.collection('dormitories')
        const now = db.serverDate()

        // 批量查询寝室信息（使用索引优化）
        const dormArray = Array.from(dormSet)
        const dormResult = await dormCol.where({
          dormitoryNumber: _.in(dormArray)
        }).get()

        // 批量更新寝室信息
        const updatePromises = dormResult.data.map(doc => {
          let teachers = doc.teachers || [];
          
          // 检查是否已经存在该辅导员
          const existingTeacherIndex = teachers.findIndex(t => t.teacherId === teacherId);
          
          if (existingTeacherIndex >= 0) {
            // 更新现有辅导员信息
            teachers[existingTeacherIndex] = {
              teacherId: teacherId,
              teacherName: teacherName,
              associateTime: now
            };
          } else {
            // 添加新辅导员
            teachers.push({
              teacherId: teacherId,
              teacherName: teacherName,
              associateTime: now
            });
          }
          
          return dormCol.doc(doc._id).update({
            data: {
              teachers: teachers
              // 只更新teachers数组，不更新其他字段
            }
          })
        })

        await Promise.all(updatePromises)
        console.log(`更新了 ${dormResult.data.length} 个寝室的教师信息`);
      }
    } catch (e) {
      console.warn('批量关联后更新 dormitories 失败（不中断流程）:', e.message)
    }

    // 计算是否还有更多批次需要处理
    const totalBatches = Math.ceil(studentPhoneNumbers.length / BATCH_SIZE)
    const hasMoreBatches = batchIndex + 1 < totalBatches

    return {
      success: true,
      updatedCount: updatedCount,
      totalStudents: students.length,
      batchInfo: {
        currentBatch: batchIndex + 1,
        totalBatches: totalBatches,
        hasMoreBatches: hasMoreBatches,
        batchSize: BATCH_SIZE
      }
    }
  } catch (error) {
    console.error('批量关联学生失败:', error)
    return {
      success: false,
      error: error.message
    }
  }
}
exports.main = require('./_shared/guard').protect('batchAssociateStudents', cloud, exports.main);
