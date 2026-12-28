const cloud = require('wx-server-sdk');

cloud.init({
  env: cloud.DYNAMIC_CURRENT_ENV
});

const { publicUser } = require('./_shared/session');

exports.main = async (event, context, actor) => {
  if (!actor || !actor._id) {
    return {
      success: false,
      code: 'UNAUTHENTICATED',
      message: '请先登录'
    };
  }
  return {
    success: true,
    data: publicUser(actor),
    mustChangePassword: actor.mustChangePassword === true
  };
};

exports.main = require('./_shared/guard').protect('getSession', cloud, exports.main);
