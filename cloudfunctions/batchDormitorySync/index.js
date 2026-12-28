// 批量导入学生后的寝室关联云函数
const cloud = require('wx-server-sdk');

cloud.init({
  env: cloud.DYNAMIC_CURRENT_ENV
});

const db = cloud.database();

exports.main = async (event, context) => {
  try {
    const { offset = 0, limit = 20 } = event;
    console.log(`开始批量寝室关联，offset: ${offset}, limit: ${limit}`);
    
    // 1. 获取所有有寝室号的学生（分页）
    const studentsResult = await db.collection('users').where({
      role: 'student',
      dormitoryNumber: db.command.neq(null).and(db.command.neq('')).and(db.command.neq('未分配'))
    }).field({
      _id: true,
      name: true,
      studentId: true,
      dormitoryNumber: true,
      phone: true,
      email: true,
      major: true,
      grade: true,
      class: true,
      className: true,
      college: true,
      gender: true,
      enrollmentYear: true,
      identity: true,
      isPartyMember: true,
      isCadre: true,
      isLeader: true,
      tags: true
    }).skip(offset).limit(limit).get();
    
    console.log(`本批获取到 ${studentsResult.data.length} 个有寝室号的学生`);
    
    if (studentsResult.data.length === 0) {
      return {
        success: true,
        message: '没有更多需要关联的学生寝室数据',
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
      
      // 按照图片格式组织学生数据
      dormitoryMap.get(dormNum).push({
        _id: student._id,
        name: student.name,
        studentId: student.studentId,
        phone: student.phone,
        email: student.email,
        major: student.major,
        grade: student.grade,
        class: student.class,
        className: student.className || student.class,
        college: student.college,
        gender: student.gender,
        enrollmentYear: student.enrollmentYear,
        identity: student.identity,
        isPartyMember: student.isPartyMember || false,
        isCadre: student.isCadre || false,
        isLeader: student.isLeader || false,
        tags: student.tags || []
      });
    });
    
    console.log(`本批需要关联 ${dormitoryMap.size} 个寝室`);
    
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
          
          // 合并学生列表，去重（基于_id）
          const studentMap = new Map();
          existingStudents.forEach(s => {
            if (s._id) studentMap.set(s._id, s);
          });
          
          students.forEach(s => {
            if (s._id) studentMap.set(s._id, s);
          });
          
          const mergedStudents = Array.from(studentMap.values());
          
          // 按照图片格式更新寝室记录
          await db.collection('dormitories').doc(existing._id).update({
            data: {
              students: mergedStudents,
              currentCount: mergedStudents.length,
              capacity: Math.max(4, Math.min(6, existing.capacity || 4)), // 夹紧容量 [4,6]
              building: building,
              floor: floor,
              updateTime: now,
              lastUpdated: now
              // 注意：不更新 teachers 数组，保持现有教师关联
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
              teachers: [], // 新寝室没有教师关联
              createTime: now,
              updateTime: now,
              lastUpdated: now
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
      dormitoryNumber: db.command.neq(null).and(db.command.neq('')).and(db.command.neq('未分配'))
    }).count();
    
    const totalStudents = totalStudentsResult.total;
    const hasMore = (offset + limit) < totalStudents;
    
    console.log(`本批寝室关联完成，成功: ${syncedCount}，失败: ${errors.length}，还有更多: ${hasMore}`);
    
    return {
      success: true,
      message: `本批寝室关联完成`,
      errors: errors,
      hasMore: hasMore,
      total: totalStudents,
      currentOffset: offset,
      nextOffset: hasMore ? offset + limit : null,
      syncedDormitories: syncedCount
    };
    
  } catch (error) {
    console.error('批量寝室关联失败:', error);
    return {
      success: false,
      message: '批量寝室关联失败: ' + error.message
    };
  }
};
exports.main = require('./_shared/guard').protect('batchDormitorySync', cloud, exports.main);
