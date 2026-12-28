const cloud = require('wx-server-sdk');

cloud.init({
  env: cloud.DYNAMIC_CURRENT_ENV
});

const schoolConfig = require('./_shared/school-config');

function denied() {
  return { success: false, code: 'FORBIDDEN', message: '没有权限执行此操作' };
}

exports.main = async (event, context, actor) => {
  if (!actor || !actor._id || !['admin', 'teacher', 'student'].includes(actor.role)) {
    return denied();
  }
  try {
    const data = await schoolConfig.readSchoolConfig(cloud.database());
    return { success: true, data };
  } catch (error) {
    return schoolConfig.failureResult(error);
  }
};

exports.main = require('./_shared/guard').protect('getSchoolConfig', cloud, exports.main);
