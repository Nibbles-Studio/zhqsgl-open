'use strict';

const cloud = require('wx-server-sdk');

cloud.init({
  env: cloud.DYNAMIC_CURRENT_ENV
});

exports.main = async (event, context, actor) => {
  void event;
  void context;
  void actor;
  return {
    success: false,
    code: 'FORBIDDEN',
    message: '已关闭自助注册，请联系管理员开通账号'
  };
};
exports.main = require('./_shared/guard').protect('userRegister', cloud, exports.main);
