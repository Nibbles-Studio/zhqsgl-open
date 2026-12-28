const cloud = require('wx-server-sdk');

cloud.init({
  env: cloud.DYNAMIC_CURRENT_ENV
});

const db = cloud.database();

function describe(user) {
  const taskSubscribed = user.taskNotificationSubscribed === true;
  const problemSubscribed = user.problemNotificationSubscribed === true;
  if (taskSubscribed && problemSubscribed) return '已订阅所有通知';
  if (taskSubscribed) return '已订阅查寝任务通知';
  if (problemSubscribed) return '已订阅问题上报通知';
  return '未订阅任何通知';
}

exports.main = async (event, context, actor) => {
  if (!actor || actor.role !== 'teacher' || !actor._id) {
    return { success: false, message: '没有权限执行此操作' };
  }

  try {
    const userResult = await db.collection('users').doc(actor._id).get();
    const user = userResult && userResult.data;
    if (!user) return { success: false, message: '用户不存在' };
    return {
      success: true,
      message: '获取订阅状态成功',
      data: {
        userId: actor._id,
        taskNotificationSubscribed: user.taskNotificationSubscribed === true,
        problemNotificationSubscribed: user.problemNotificationSubscribed === true,
        subscriptionUpdateTime: user.subscriptionUpdateTime || null,
        hasAnySubscription: user.taskNotificationSubscribed === true || user.problemNotificationSubscribed === true,
        statusDescription: describe(user)
      }
    };
  } catch (error) {
    return { success: false, message: '获取订阅状态失败' };
  }
};
exports.main = require('./_shared/guard').protect('getUserSubscriptionStatus', cloud, exports.main);
