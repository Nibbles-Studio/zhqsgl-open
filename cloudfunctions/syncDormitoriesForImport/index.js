// 批量导入后同步寝室数据（不包含教师信息）- 支持分批处理
const cloud = require('wx-server-sdk');

cloud.init({
  env: cloud.DYNAMIC_CURRENT_ENV
});

const db = cloud.database();

exports.main = async (event, context) => {
  try {
    const { offset = 0, limit = 20 } = event;
    console.log(`开始同步批量导入后的寝室数据，offset: ${offset}, limit: ${limit}`);
    
    // 1. 获取所有有寝室号的学生（分页）
    const studentsResult = await db.collection('users').where({
      role: 'student',
      dormitoryNumber: db.command.neq(null).and(db.command.neq(''))
    }).field({
      _id: true,
      name: true,
      studentId: true,
      dormitoryNumber: true,
      phone: true,
      className: true,
      class: true
    }).skip(offset).limit(limit).get();
    
    console.log(`本批获取到 ${studentsResult.data.length} 个有寝室号的学生`);
    
    if (studentsResult.data.length === 0) {
      return {
        success: true,
        message: '没有更多需要同步的学生寝室数据',
        syncedDormitories: 0,
        hasMore: false,
        total: 0
      };
    }
    
    // 2. 按寝室号分组学生
    const dormitoryMap = new Map();
    
    studentsResult.data.forEach(student => {
      const dormNum = student.dormitoryNumber;
      if (!dormNum) return;
      
      if (!dormitoryMap.has(dormNum)) {
        dormitoryMap.set(dormNum, []);
      }
      
      dormitoryMap.get(dormNum).push({
        _id: student._id,
        name: student.name,
        studentId: student.studentId,
        phone: student.phone,
        className: student.className || student.class || ''
      });
    });
    
    console.log(`本批需要同步 ${dormitoryMap.size} 个寝室`);
    
    // 3. 逐个处理寝室记录
    let syncedCount = 0;
    const errors = [];
    
    for (const [dormitoryNumber, students] of dormitoryMap.entries()) {
      try {
        // 解析楼栋和楼层
        let building = '';
        let floor = '';
        
        if (dormitoryNumber.includes('-')) {
          const parts = dormitoryNumber.split('-');
          building = parts[0];
          const room = String(parts[1] || '');
          floor = room ? room.charAt(0) : '';
        } else if (dormitoryNumber.length >= 3) {
          building = dormitoryNumber.charAt(0);
          floor = dormitoryNumber.charAt(1);
        }
        
        // 查询现有寝室记录
        const existingDorm = await db.collection('dormitories').where({
          dormitoryNumber: dormitoryNumber
        }).get();
        
        const now = db.serverDate();
        
        if (existingDorm.data.length > 0) {
          // 更新现有寝室
          const existing = existingDorm.data[0];
          const existingStudents = existing.students || [];
          
          // 合并学生列表，去重
          const studentMap = new Map();
          existingStudents.forEach(s => {
            const key = s._id || s.studentId || s.phone;
            if (key) studentMap.set(key, s);
          });
          
          students.forEach(s => {
            const key = s._id || s.studentId || s.phone;
            if (key) studentMap.set(key, s);
          });
          
          const mergedStudents = Array.from(studentMap.values());
          
          await db.collection('dormitories').doc(existing._id).update({
            data: {
              students: mergedStudents,
              currentCount: mergedStudents.length,
              capacity: Math.max(4, Math.min(6, existing.capacity || 4)), // 夹紧容量
              building: building,
              floor: floor,
              updateTime: now
              // 注意：不更新 teacherId 和 teacherName
            }
          });
          
          console.log(`更新寝室 ${dormitoryNumber} 成功，学生数: ${mergedStudents.length}`);
        } else {
          // 创建新寝室记录
          await db.collection('dormitories').add({
            data: {
              dormitoryNumber: dormitoryNumber,
              building: building,
              floor: floor,
              capacity: 4, // 默认容量
              currentCount: students.length,
              students: students,
              createTime: now,
              updateTime: now
              // 注意：不设置 teacherId 和 teacherName
            }
          });
          
          console.log(`创建寝室 ${dormitoryNumber} 成功，学生数: ${students.length}`);
        }
        
        syncedCount++;
        
      } catch (error) {
        console.error(`处理寝室 ${dormitoryNumber} 失败:`, error);
        errors.push({
          dormitoryNumber: dormitoryNumber,
          error: error.message
        });
      }
    }
    
    // 4. 检查是否还有更多数据
    const totalStudentsResult = await db.collection('users').where({
      role: 'student',
      dormitoryNumber: db.command.neq(null).and(db.command.neq(''))
    }).count();
    
    const totalStudents = totalStudentsResult.total;
    const hasMore = (offset + limit) < totalStudents;
    
    console.log(`本批寝室同步完成，成功: ${syncedCount}，失败: ${errors.length}，还有更多: ${hasMore}`);
    
    return {
      success: true,
      message: `本批寝室同步完成`,
      errors: errors,
      hasMore: hasMore,
      total: totalStudents,
      currentOffset: offset,
      nextOffset: hasMore ? offset + limit : null
    };
    
  } catch (error) {
    console.error('同步寝室数据失败:', error);
    return {
      success: false,
      message: '同步寝室数据失败: ' + error.message
    };
  }
};
exports.main = require('./_shared/guard').protect('syncDormitoriesForImport', cloud, exports.main);
