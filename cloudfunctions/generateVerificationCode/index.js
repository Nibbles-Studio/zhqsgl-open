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
    message: '核验码入口已关闭'
  };
};
exports.main = require('./_shared/guard').protect('generateVerificationCode', cloud, exports.main);
