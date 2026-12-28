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
    message: '该重置入口已关闭，请由管理员重置密码'
  };
};
exports.main = require('./_shared/guard').protect('resetStudentPassword', cloud, exports.main);
