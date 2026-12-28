const cloud = require('wx-server-sdk');

cloud.init({
  env: cloud.DYNAMIC_CURRENT_ENV
});

const db = cloud.database();

const SETTING_FIELDS = ['notificationEnabled', 'soundAlert', 'vibrationAlert'];

function readSettings(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const settings = {};
  for (const key of Object.keys(value)) {
    if (!SETTING_FIELDS.includes(key) || typeof value[key] !== 'boolean') return null;
    settings[key] = value[key];
  }
  return Object.keys(settings).length ? settings : null;
}

exports.main = async (event, context, actor) => {
  if (!actor || !actor._id || actor.role !== 'student') {
    return { success: false, message: '没有权限执行此操作' };
  }
  const settings = readSettings(event && event.settings);
  if (!settings) {
    return { success: false, message: '设置内容无效' };
  }

  try {
    const existingResult = await db.collection('user_settings').where({
      userId: actor._id
    }).get();
    const now = new Date();
    if (!existingResult.data || existingResult.data.length === 0) {
      await db.collection('user_settings').add({
        data: {
          userId: actor._id,
          ...settings,
          createdAt: now,
          updatedAt: now
        }
      });
    } else {
      await db.collection('user_settings').where({
        userId: actor._id
      }).update({
        data: {
          ...settings,
          updatedAt: now
        }
      });
    }
    return { success: true, message: '设置更新成功' };
  } catch (error) {
    return { success: false, message: '更新用户设置失败' };
  }
};
exports.main = require('./_shared/guard').protect('updateUserSettings', cloud, exports.main);
