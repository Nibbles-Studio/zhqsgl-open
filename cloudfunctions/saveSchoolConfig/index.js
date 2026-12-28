const cloud = require('wx-server-sdk');

cloud.init({
  env: cloud.DYNAMIC_CURRENT_ENV
});

const schoolConfig = require('./_shared/school-config');

function denied() {
  return { success: false, code: 'FORBIDDEN', message: '没有权限执行此操作' };
}

exports.main = async (event, context, actor) => {
  if (!actor || actor.role !== 'admin' || !actor._id) return denied();
  if (!event || event.invalid === true) {
    return { success: false, code: 'INVALID_CONFIG', message: '学校配置无效' };
  }
  try {
    const data = await schoolConfig.writeSchoolConfig(
      cloud.database(),
      event.version,
      event.config
    );
    return { success: true, data };
  } catch (error) {
    return schoolConfig.failureResult(error);
  }
};

exports.main = require('./_shared/guard').protect('saveSchoolConfig', cloud, exports.main);
