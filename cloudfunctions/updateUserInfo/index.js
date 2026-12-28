const cloud = require('wx-server-sdk');

cloud.init({
  env: cloud.DYNAMIC_CURRENT_ENV
});

const db = cloud.database();

const PROFILE_FIELDS = [
  'name', 'realName', 'username', 'nickname', 'phone', 'email',
  'gender', 'avatar', 'avatarUrl', 'bio', 'position'
];

function text(value) {
  if (typeof value === 'string') return value.trim();
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return '';
}

function profileValue(field, value) {
  if (field === 'phone') {
    const phone = text(value);
    return /^1[3-9]\d{9}$/.test(phone) ? phone : null;
  }
  if (field === 'email') {
    const email = text(value);
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) && email.length <= 80 ? email : null;
  }
  if (field === 'gender') {
    const gender = text(value);
    return gender === '男' || gender === '女' ? gender : null;
  }
  const raw = text(value);
  const max = field === 'bio' ? 200 : 40;
  if (!raw || raw.length > max) return null;
  return raw;
}

function collectUpdates(event) {
  const updates = {};
  if (event && event.field) {
    if (!PROFILE_FIELDS.includes(event.field)) return null;
    const value = profileValue(event.field, event.value);
    if (value == null) return null;
    updates[event.field] = value;
    return updates;
  }
  const source = event && event.userInfo;
  if (!source || typeof source !== 'object' || Array.isArray(source)) return null;
  for (const field of PROFILE_FIELDS) {
    if (source[field] == null || source[field] === '') continue;
    const value = profileValue(field, source[field]);
    if (value == null) return null;
    updates[field] = value;
  }
  return Object.keys(updates).length ? updates : null;
}

exports.main = async (event, context, actor) => {
  if (!actor || !text(actor._id)) {
    return { success: false, message: '未找到用户信息' };
  }
  if (actor.role !== 'admin' && actor.role !== 'teacher') {
    return { success: false, message: '没有权限执行此操作' };
  }

  const updates = collectUpdates(event);
  if (!updates) {
    return { success: false, message: '不允许修改此字段' };
  }
  updates.updateTime = typeof db.serverDate === 'function' ? db.serverDate() : new Date();

  try {
    await db.collection('users').doc(text(actor._id)).update({ data: updates });
  } catch (error) {
    return { success: false, message: '更新用户信息失败' };
  }

  return {
    success: true,
    message: '用户信息更新成功',
    data: updates
  };
};
exports.main = require('./_shared/guard').protect('updateUserInfo', cloud, exports.main);
