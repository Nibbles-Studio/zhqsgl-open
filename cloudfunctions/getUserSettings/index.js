const cloud = require('wx-server-sdk');

cloud.init({
  env: cloud.DYNAMIC_CURRENT_ENV
});

const db = cloud.database();

const DEFAULT_SETTINGS = {
  notificationEnabled: true,
  soundAlert: true,
  vibrationAlert: false
};

exports.main = async (event, context, actor) => {
  if (!actor || !actor._id || actor.role !== 'student') {
    return { success: false, message: '没有权限执行此操作' };
  }

  try {
    const settingsResult = await db.collection('user_settings').where({
      userId: actor._id
    }).get();
    const record = settingsResult.data && settingsResult.data[0];
    if (!record) {
      return { success: true, data: DEFAULT_SETTINGS };
    }
    return {
      success: true,
      data: {
        notificationEnabled: record.notificationEnabled !== false,
        soundAlert: record.soundAlert !== false,
        vibrationAlert: record.vibrationAlert === true
      }
    };
  } catch (error) {
    return { success: false, message: '获取用户设置失败' };
  }
};
exports.main = require('./_shared/guard').protect('getUserSettings', cloud, exports.main);
