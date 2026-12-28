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
    message: '该登录入口已关闭，请使用账号密码登录'
  };
};
exports.main = require('./_shared/guard').protect('login', cloud, exports.main);
