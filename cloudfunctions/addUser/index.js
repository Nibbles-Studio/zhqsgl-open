'use strict';

const cloud = require('wx-server-sdk');

cloud.init({
  env: cloud.DYNAMIC_CURRENT_ENV
});

const passwordLib = require('./_shared/password');
const session = require('./_shared/session');

const ROLES = new Set(['admin', 'teacher', 'student']);

function failure(code, message) {
  const body = { success: false, message, error: message };
  if (code) body.code = code;
  return body;
}

function adminGate(actor) {
  if (!actor || typeof actor._id !== 'string' || !actor._id) {
    return failure('UNAUTHENTICATED', '请先登录');
  }
  if (actor.mustChangePassword === true) {
    return failure('PASSWORD_CHANGE_REQUIRED', '请先修改密码后再继续');
  }
  if (!session.isActive(actor)) return failure('FORBIDDEN', '账号不可用');
  if (actor.role !== 'admin') return failure('FORBIDDEN', '需要管理员权限');
  return null;
}

function asText(value) {
  if (typeof value === 'string') return value.trim();
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return '';
}

function asPhone(value) {
  const text = typeof value === 'number' && Number.isSafeInteger(value) ? String(value) : asText(value);
  return /^1[3-9]\d{9}$/.test(text) ? text : '';
}

function asCode(value) {
  if (value === undefined || value === null || value === '') return '';
  const text = typeof value === 'number' && Number.isSafeInteger(value) ? String(value) : (typeof value === 'string' ? value.trim() : null);
  if (text === null) return null;
  if (!text) return '';
  return /^[A-Za-z0-9_-]{1,64}$/.test(text) ? text : null;
}

async function exists(db, query) {
  const found = await db.collection('users').where(query).limit(1).get();
  return Boolean(found && Array.isArray(found.data) && found.data.length > 0);
}

exports.main = async (event, context, actor) => {
  try {
    const denied = adminGate(actor);
    if (denied) return denied;

    const source = event && typeof event === 'object' ? event : {};
    const role = source.role;
    const phone = asPhone(source.phone);
    const name = asText(source.name);
    if (!ROLES.has(role)) return failure('', '无效的用户角色');
    if (!name || !phone) return failure('', '缺少必填参数');

    const studentCode = asCode(source.studentId);
    const teacherCode = asCode(source.teacherId);
    if (studentCode === null) return failure('', role === 'teacher' ? '工号格式不正确' : '学号格式不正确');
    if (teacherCode === null) return failure('', '工号格式不正确');

    let workId = '';
    if (role === 'teacher') {
      workId = teacherCode || studentCode;
      if (!workId) return failure('', '请填写工号');
    }

    const db = cloud.database();
    if (await exists(db, { phone })) return failure('', '该手机号已被注册');
    if (role === 'student' && studentCode && await exists(db, { role: 'student', studentId: studentCode })) {
      return failure('', '学号已存在');
    }
    if (role === 'teacher' && workId) {
      const teacherTaken = await exists(db, { role: 'teacher', teacherId: workId })
        || await exists(db, { role: 'teacher', studentId: workId });
      if (teacherTaken) return failure('', '该工号已存在');
    }

    const temporaryPassword = passwordLib.generateTemporaryPassword();
    const passwordHash = await passwordLib.hashPassword(temporaryPassword);
    const temporaryPasswordExpiresAt = passwordLib.temporaryPasswordDeadline();
    const stamp = typeof db.serverDate === 'function' ? db.serverDate() : new Date();
    const department = asText(source.department || source.college);

    const record = {
      name,
      phone,
      role,
      department,
      gender: asText(source.gender),
      status: 'active',
      passwordHash,
      authVersion: 0,
      mustChangePassword: true,
      temporaryPasswordExpiresAt,
      createTime: stamp,
      updateTime: stamp,
      lastLogin: null
    };
    const college = asText(source.college || source.department);
    if (college) record.college = college;

    if (role === 'student') {
      if (studentCode) record.studentId = studentCode;
      const room = asText(source.dormitoryNumber || source.dormitory);
      if (room) {
        record.dormitoryNumber = room;
        record.dormitoryId = room;
      }
      const className = asText(source.className || source.class);
      if (className) record.class = className;
      const enrollmentYear = asText(source.enrollmentYear);
      if (enrollmentYear) record.enrollmentYear = enrollmentYear;
      const identity = asText(source.identity);
      if (identity) record.identity = identity;
      if (typeof source.isPartyMember === 'boolean') record.isPartyMember = source.isPartyMember;
      if (typeof source.isCadre === 'boolean') record.isCadre = source.isCadre;
      if (typeof source.isZlx === 'boolean') record.isZlx = source.isZlx;
      record.isLeader = source.isLeader === true;
      // 这里的 teacherId 只保存辅导员文档引用，登录不会拿它匹配学生。
      if (teacherCode) record.teacherId = teacherCode;
      const teacherName = asText(source.teacherName);
      if (teacherName) record.teacherName = teacherName;
    } else if (role === 'teacher') {
      record.teacherId = workId;
      record.studentId = workId;
      const title = asText(source.title);
      if (title) record.title = title;
      const classes = asText(source.classes);
      if (classes) record.classes = classes;
    }

    if (role === 'teacher' || role === 'admin') {
      const buildings = asText(source.buildings);
      if (buildings) record.buildings = buildings;
      const workTime = asText(source.workTime);
      if (workTime) record.workTime = workTime;
    }
    if (source.systemPermissions && typeof source.systemPermissions === 'object') {
      record.systemPermissions = source.systemPermissions;
    }
    if (source.dataPermissions && typeof source.dataPermissions === 'object') {
      record.dataPermissions = source.dataPermissions;
    }
    if (source.functionPermissions && typeof source.functionPermissions === 'object') {
      record.functionPermissions = source.functionPermissions;
    }
    const remark = asText(source.remark);
    if (remark) record.remark = remark;

    const created = await db.collection('users').add({ data: record });
    return {
      success: true,
      message: '用户已创建。临时密码仅此一次显示，24小时内有效，登录后须立即修改',
      userId: created._id,
      data: {
        userId: created._id,
        temporaryPassword,
        temporaryPasswordExpiresAt,
        mustChangePassword: true
      }
    };
  } catch (error) {
    console.error('添加用户失败');
    return failure('', '添加用户失败，请重试');
  }
};
exports.main = require('./_shared/guard').protect('addUser', cloud, exports.main);
