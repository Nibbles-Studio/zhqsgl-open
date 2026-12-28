'use strict';

let current = null;

function bindCloud(cloud) {
  if (!cloud || typeof cloud.database !== 'function' || typeof cloud.getWXContext !== 'function') {
    throw new Error('本地 SDK 无效，已拒绝绑定');
  }
  current = cloud;
}

function getCloud() {
  if (!current) throw new Error('本地云环境尚未启动');
  return current;
}

module.exports = {
  bindCloud,
  getCloud
};
