'use strict';

const cloud = require('wx-server-sdk');

cloud.init({
  env: cloud.DYNAMIC_CURRENT_ENV
});

const passwordLib = require('./_shared/password');
const session = require('./_shared/session');

function failure(code, message) {
  const body = { success: false, message };
  if (code) body.code = code;
  return body;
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

exports.main = async (event, context, actor) => {
  try {
    if (!actor || typeof actor._id !== 'string' || !actor._id) {
      return failure('UNAUTHENTICATED', '请先登录');
    }
    if (!session.isActive(actor)) {
      return failure('FORBIDDEN', '账号不可用');
    }

    const source = event && typeof event === 'object' ? event : {};
    const currentPassword = source.currentPassword;
    const newPassword = source.newPassword;
    if (typeof currentPassword !== 'string' || typeof newPassword !== 'string' || !currentPassword) {
      return failure('', '请输入当前密码和新密码');
    }
    const policy = passwordLib.passwordPolicyMessage(newPassword);
    if (policy) return failure('', policy);

    const db = cloud.database();
    const fresh = await readUser(db, actor._id);
    if (!fresh) return failure('UNAUTHENTICATED', '请先登录');
    if (!session.isActive(fresh)) return failure('FORBIDDEN', '账号不可用');

    const currentOk = await passwordLib.verifyPassword(currentPassword, fresh.passwordHash);
    if (!currentOk) return failure('', '当前密码不正确');
    const reused = newPassword === currentPassword || await passwordLib.verifyPassword(newPassword, fresh.passwordHash);
    if (reused) return failure('', '新密码不能与当前密码相同');

    if (!db.command || typeof db.command.remove !== 'function') {
      return failure('', '密码修改失败');
    }
    const passwordHash = await passwordLib.hashPassword(newPassword);
    const stamp = typeof db.serverDate === 'function' ? db.serverDate() : new Date();
    await db.collection('users').doc(fresh._id).update({
      data: {
        passwordHash,
        authVersion: passwordLib.nextAuthVersion(fresh),
        mustChangePassword: false,
        temporaryPasswordExpiresAt: db.command.remove(),
        password: db.command.remove(),
        updateTime: stamp
      }
    });

    try {
      await session.endSession(cloud);
    } catch (error) {
      console.error('结束会话失败');
    }

    return { success: true, message: '密码已更新，请重新登录', mustChangePassword: false };
  } catch (error) {
    console.error('修改密码失败');
    return failure('', '密码修改失败');
  }
};
exports.main = require('./_shared/guard').protect('changeUserPassword', cloud, exports.main);
