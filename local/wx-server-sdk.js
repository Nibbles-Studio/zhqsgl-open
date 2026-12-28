'use strict';

const { getCloud } = require('./sdk-binding');

// 云函数在加载时执行 require('wx-server-sdk')。这里始终指向本次进程绑定的本地 SDK，
// 避免解析到真实 wx-server-sdk 或按请求路径加载模块。
const cloud = new Proxy({}, {
  get(_target, prop) {
    if (prop === 'then' || typeof prop === 'symbol') return undefined;
    const current = getCloud();
    const value = current[prop];
    return typeof value === 'function' ? value.bind(current) : value;
  }
});

module.exports = cloud;
