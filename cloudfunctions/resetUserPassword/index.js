'use strict';

const cloud = require('wx-server-sdk');

cloud.init({
  env: cloud.DYNAMIC_CURRENT_ENV
});

const passwordLib = require('./_shared/password');
const session = require('./_shared/session');

const ACTIVATED = new Set(['active', '正常']);
const CAN_ACTIVATE = new Set(['未激活', 'pending']);

function failure(code, message) {
  return { success: false, code, message, error: message };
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

function asDocId(value) {
  if (typeof value !== 'string') return '';
  const id = value.trim();
  if (!id || id.length > 128) return '';
  if (/[\u0000-\u001f\s$]/.test(id)) return '';
  return id;
}

async function readUser(db, id) {
  try {
    const result = await db.collection('users').doc(id).get();
    const data = result && result.data;
    if (!data || Array.isArray(data)) return null;
    return { ...data, _id: typeof data._id === 'string' ? data._id : id };
  } catch (error) {
    return null;
  }
}

function nextStatus(status) {
  if (ACTIVATED.has(status)) return status;
  if (CAN_ACTIVATE.has(status)) return 'active';
  return status;
}

exports.main = async (event, context, actor) => {
  try {
    const denied = adminGate(actor);
    if (denied) return denied;

    const source = event && typeof event === 'object' ? event : {};
    if (!presentUserId(source)) return failure('FORBIDDEN', '缺少用户ID');
    const userId = asDocId(source.userId);
    if (!userId) return failure('FORBIDDEN', '用户参数不正确');

    const db = cloud.database();
    const fresh = await readUser(db, userId);
    if (!fresh) return failure('FORBIDDEN', '用户不存在');
    if (!db.command || typeof db.command.remove !== 'function') {
      return failure('FORBIDDEN', '密码重置失败');
    }

    const temporaryPassword = passwordLib.generateTemporaryPassword();
    const passwordHash = await passwordLib.hashPassword(temporaryPassword);
    const temporaryPasswordExpiresAt = passwordLib.temporaryPasswordDeadline();
    const stamp = typeof db.serverDate === 'function' ? db.serverDate() : new Date();
    await db.collection('users').doc(fresh._id).update({
      data: {
        passwordHash,
        authVersion: passwordLib.nextAuthVersion(fresh),
        mustChangePassword: true,
        temporaryPasswordExpiresAt,
        status: nextStatus(fresh.status),
        password: db.command.remove(),
        updateTime: stamp
      }
    });

    return {
      success: true,
      message: '已发放临时密码，请单独告知对方。临时密码24小时内有效，登录后必须修改',
      data: {
        userId: fresh._id,
        temporaryPassword,
        temporaryPasswordExpiresAt
      }
    };
  } catch (error) {
    console.error('重置用户密码失败');
    return failure('FORBIDDEN', '密码重置失败');
  }
};

function presentUserId(source) {
  return Object.prototype.hasOwnProperty.call(source, 'userId') && source.userId !== undefined && source.userId !== null && source.userId !== '';
}
exports.main = require('./_shared/guard').protect('resetUserPassword', cloud, exports.main);
