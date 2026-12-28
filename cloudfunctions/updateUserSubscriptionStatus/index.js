const cloud = require('wx-server-sdk');

cloud.init({
  env: cloud.DYNAMIC_CURRENT_ENV
});

const db = cloud.database();

exports.main = async (event, context, actor) => {
  if (!actor || !actor._id || actor.role !== 'teacher') {
    return { success: false, message: '没有权限执行此操作' };
  }
  const status = event && event.subscriptionStatus;
  if (!status || typeof status.taskNotification !== 'boolean' || typeof status.problemNotification !== 'boolean') {
    return { success: false, message: '参数不完整' };
  }

  try {
    await db.collection('users').doc(actor._id).update({
      data: {
        taskNotificationSubscribed: status.taskNotification,
        problemNotificationSubscribed: status.problemNotification,
        subscriptionUpdateTime: new Date(),
        updateTime: new Date()
      }
    });
    return {
      success: true,
      message: '订阅状态更新成功',
      data: {
        userId: actor._id,
        taskNotificationSubscribed: status.taskNotification,
        problemNotificationSubscribed: status.problemNotification
      }
    };
  } catch (error) {
    return { success: false, message: '更新订阅状态失败' };
  }
};
exports.main = require('./_shared/guard').protect('updateUserSubscriptionStatus', cloud, exports.main);
