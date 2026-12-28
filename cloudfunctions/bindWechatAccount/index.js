const cloud = require('wx-server-sdk');

cloud.init({
  env: cloud.DYNAMIC_CURRENT_ENV
});

const db = cloud.database();

function text(value) {
  return typeof value === 'string' ? value.trim() : '';
}

function readOpenId() {
  try {
    const context = cloud.getWXContext();
    return text(context && context.OPENID);
  } catch (error) {
    return '';
  }
}

exports.main = async (event, context, actor) => {
  if (!actor || !actor._id) {
    return { success: false, message: '用户信息不存在' };
  }
  if (actor.role !== 'teacher' && actor.role !== 'student') {
    return { success: false, message: '没有权限执行此操作' };
  }

  const openid = readOpenId();
  if (!openid) return { success: false, message: '缺少微信身份' };

  try {
    const currentResult = await db.collection('users').doc(actor._id).get();
    const user = currentResult && currentResult.data;
    if (!user) return { success: false, message: '用户信息不存在' };
    const bound = text(user.openid || user._openid);
    if (bound && bound !== openid) {
      return { success: false, message: '该账号已绑定微信', data: { alreadyBound: true } };
    }

    const [byOpenid, byPrivate] = await Promise.all([
      db.collection('users').where({ openid }).get(),
      db.collection('users').where({ _openid: openid }).get()
    ]);
    const holders = []
      .concat(byOpenid.data || [])
      .concat(byPrivate.data || []);
    if (holders.some((row) => row && row._id && row._id !== actor._id)) {
      return { success: false, message: '该微信已绑定其他账号' };
    }

    if (bound === openid) {
      return { success: true, message: '该账号已绑定微信', data: { alreadyBound: true, bound: true } };
    }

    await db.collection('users').doc(actor._id).update({
      data: {
        _openid: openid,
        openid,
        bindTime: new Date(),
        updateTime: new Date()
      }
    });
    return { success: true, message: '微信绑定成功', data: { bound: true } };
  } catch (error) {
    return { success: false, message: '绑定失败' };
  }
};
exports.main = require('./_shared/guard').protect('bindWechatAccount', cloud, exports.main);
