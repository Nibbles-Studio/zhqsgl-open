// 批量补充 dormitories 的 teacherId/teacherName
// 用法：
// - 传入 { teacherId: '<users表内教师的 _id>' }，函数会查询所有 teacherId=该_id 的学生；
// - 或传入 { teacherId: '<_id>', phones: ['133...', '135...'] } 仅按这些手机号的学生处理；
// 逻辑：
// 1) 查教师基本信息（用于 teacherName）；
// 2) 查询学生（按 teacherId 或 phones），分组 dormitoryNumber；
// 3) 对每个寝室 upsert：写入 teacherId/teacherName 和 updateTime；
// 4) 如寝室不存在则创建基础记录（不写 students，只写编号与教师信息）。

const cloud = require('wx-server-sdk');

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });

const db = cloud.database();

exports.main = async (event, context) => {
  try {
    const { teacherId, phones } = event || {};
    if (!teacherId) {
      return { success: false, message: '缺少 teacherId（应为 users 表内教师的 _id）' };
    }

    // 1) 教师信息
    const teacherSnap = await db.collection('users').doc(String(teacherId)).get().catch(() => ({}));
    const teacher = teacherSnap && teacherSnap.data;
    if (!teacher || teacher.role !== 'teacher') {
      return { success: false, message: '未找到教师或角色不为teacher', teacherId };
    }

    // 2) 查询学生
    let students = [];
    if (Array.isArray(phones) && phones.length > 0) {
      // 按手机号分批查询
      const chunk = (arr, size) => {
        const out = []; for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size)); return out;
      };
      const batches = chunk(phones, 100);
      for (const group of batches) {
        const snap = await db.collection('users')
          .where({ role: 'student', phone: db.command.in(group) })
          .field({ _id: true, name: true, realName: true, dormitoryNumber: true, phone: true, teacherId: true })
          .get();
        students.push(...(snap.data || []));
      }
      // 仅保留已被该教师关联的学生
      students = students.filter(s => s.teacherId === teacher._id);
    } else {
      // 按 teacherId 全量分页查询
      const PAGE = 200; let skip = 0;
      while (true) {
        const sr = await db.collection('users').where({ role: 'student', teacherId: teacher._id })
          .field({ _id: true, name: true, realName: true, dormitoryNumber: true, phone: true })
          .skip(skip).limit(PAGE).get();
        const batch = sr.data || []; students.push(...batch);
        if (batch.length < PAGE) break; skip += PAGE;
      }
    }

    // 过滤无寝室号
    const valid = students.filter(s => s.dormitoryNumber && s.dormitoryNumber !== '未分配');
    if (valid.length === 0) {
      return { success: true, message: '无有效寝室号的学生可更新', data: { updatedDormitories: 0, totalStudents: students.length } };
    }

    // 3) 分组寝室号
    const dormSet = new Set(valid.map(s => s.dormitoryNumber));

    // 4) upsert dormitories
    const dormCol = db.collection('dormitories');
    const now = db.serverDate();
    let updatedCount = 0;

    const toArray = Array.from(dormSet);
    for (const dormitoryNumber of toArray) {
      // 解析楼栋/楼层
      let building = '', floor = '';
      try {
        if (dormitoryNumber.includes('-')) {
          const parts = dormitoryNumber.split('-');
          building = parts[0];
          const room = String(parts[1] || '');
          floor = room ? room.charAt(0) : '';
        } else {
          building = dormitoryNumber.substring(0, 1) || '';
          floor = dormitoryNumber.substring(1, 2) || '';
        }
      } catch (_) {}

      const snap = await dormCol.where({ dormitoryNumber }).get();
      if (snap.data && snap.data.length > 0) {
        const doc = snap.data[0];
        // 获取现有的teachers数组
        let teachers = doc.teachers || [];
        
        // 检查是否已经存在该辅导员
        const existingTeacherIndex = teachers.findIndex(t => t.teacherId === teacher._id);
        
        if (existingTeacherIndex >= 0) {
          // 更新现有辅导员信息
          teachers[existingTeacherIndex] = {
            teacherId: teacher._id,
            teacherName: teacher.name || teacher.realName || '',
            associateTime: now
          };
        } else {
          // 添加新辅导员
          teachers.push({
            teacherId: teacher._id,
            teacherName: teacher.name || teacher.realName || '',
            associateTime: now
          });
        }
        
        await dormCol.doc(doc._id).update({
          data: {
            teachers: teachers,
            capacity: Math.max(4, Math.min(Number(doc.capacity) || 4, 6)),
            updateTime: now
          }
        });
      } else {
        await dormCol.add({
          data: {
            dormitoryNumber,
            building,
            floor,
            capacity: 4,
            currentCount: 0,
            students: [],
            teachers: [{
              teacherId: teacher._id,
              teacherName: teacher.name || teacher.realName || '',
              associateTime: now
            }],
            createTime: now,
            updateTime: now
          }
        });
      }
      updatedCount++;
    }

    return {
      success: true,
      message: '已补充 dormitories 的教师信息',
      data: { updatedDormitories: updatedCount, teacherId: teacher._id }
    };
  } catch (err) {
    console.error('更新 dormitories 教师信息失败:', err);
    return { success: false, message: '更新失败: ' + (err.message || '未知错误') };
  }
};


exports.main = require('./_shared/guard').protect('updateDormitoriesTeacher', cloud, exports.main);
