const cloud = require('wx-server-sdk');

cloud.init({
  env: cloud.DYNAMIC_CURRENT_ENV
});

const { handlePageData } = require('./logic');

exports.main = async (event, context, actor) => {
  return handlePageData(cloud.database(), event, actor);
};

exports.main = require('./_shared/guard').protect('getPageData', cloud, exports.main);
