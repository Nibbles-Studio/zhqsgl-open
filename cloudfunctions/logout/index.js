const cloud = require('wx-server-sdk');

cloud.init({
  env: cloud.DYNAMIC_CURRENT_ENV
});

const { endSession } = require('./_shared/session');

exports.main = async (event, context, actor) => {
  if (!actor || !actor._id) {
    return {
      success: false,
      code: 'UNAUTHENTICATED',
      message: '请先登录'
    };
  }
  const ended = await endSession(cloud);
  if (!ended) {
    return {
      success: false,
      code: 'UNAUTHENTICATED',
      message: '请先登录'
    };
  }
  return {
    success: true,
    message: '已退出登录'
  };
};

exports.main = require('./_shared/guard').protect('logout', cloud, exports.main);
