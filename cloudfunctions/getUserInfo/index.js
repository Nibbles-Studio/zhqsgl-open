const cloud = require('wx-server-sdk');

cloud.init({
  env: cloud.DYNAMIC_CURRENT_ENV
});

const db = cloud.database();

function text(value) {
  if (typeof value === 'string') return value.trim();
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return '';
}

function aliases(actor) {
  return [actor._id, actor.teacherId, actor.employeeId].map(text).filter(Boolean);
}

function publicProfile(user) {
  const id = text(user._id);
  return {
    _id: id,
    id,
    userId: id,
    name: user.name || user.realName || '',
    realName: user.realName || user.name || '',
    studentId: user.studentId || '',
    phone: user.phone || '',
    email: user.email || '',
    role: user.role || '',
    college: user.college || user.department || '',
    department: user.department || user.college || '',
    major: user.major || '',
    grade: user.grade || '',
    class: user.class || '',
    className: user.className || user.class || '',
    enrollmentYear: user.enrollmentYear || '',
    identity: user.identity || '',
    gender: user.gender || '',
    classes: user.classes || '',
    dormitoryNumber: user.dormitoryNumber || '',
    dormitory: user.dormitory || '',
    building: user.building || '',
    buildingNumber: user.buildingNumber || '',
    teacherName: user.teacherName || '',
    teacherId: user.teacherId || '',
    employeeId: user.employeeId || '',
    isCadre: user.isCadre === true,
    isStudentCadre: user.isStudentCadre === true,
    isPartyMember: user.isPartyMember === true,
    isLeader: user.isLeader === true,
    isDormitoryLeader: user.isDormitoryLeader === true,
    isZlx: user.isZlx === true,
    educationType: user.educationType || '',
    tags: Array.isArray(user.tags) ? user.tags : [],
    createTime: user.createTime || null,
    lastLoginTime: user.lastLoginTime || null,
    mustChangePassword: user.mustChangePassword === true
  };
}

async function teacherMaySee(actor, user) {
  if (!user || user.role !== 'student') return false;
  const keys = aliases(actor);
  if (keys.includes(text(user.teacherId)) || keys.includes(text(user.counselorId))) return true;
  const room = text(user.dormitoryNumber);
  if (!room) return false;
  try {
    const dorms = await db.collection('dormitories').where({ dormitoryNumber: room }).get();
    return (dorms.data || []).some((dorm) => {
      if (keys.includes(text(dorm.teacherId))) return true;
      return Array.isArray(dorm.teachers) && dorm.teachers.some((item) => keys.includes(text(item && item.teacherId)));
    });
  } catch (error) {
    return false;
  }
}

exports.main = async (event, context, actor) => {
  if (!actor || !text(actor._id)) {
    return { success: false, message: '用户信息不存在' };
  }

  const requested = text(event && event.userId) || text(actor._id);
  if (actor.role === 'student' && requested !== text(actor._id)) {
    return { success: false, message: '没有权限查看该用户' };
  }

  let user = requested === text(actor._id) ? actor : null;
  if (!user) {
    try {
      const result = await db.collection('users').doc(requested).get();
      user = result && result.data ? result.data : null;
      if (user && !user._id) user._id = requested;
    } catch (error) {
      user = null;
    }
  }

  if (!user) return { success: false, message: '用户信息不存在' };
  if (actor.role === 'teacher' && text(user._id) !== text(actor._id)) {
    const allowed = await teacherMaySee(actor, user);
    if (!allowed) return { success: false, message: '没有权限查看该用户' };
  }
  if (event && event.requiredRole && user.role !== event.requiredRole) {
    return { success: false, message: '角色权限不足' };
  }

  return { success: true, data: publicProfile(user) };
};
exports.main = require('./_shared/guard').protect('getUserInfo', cloud, exports.main);
