'use strict';

class LocalDatabaseError extends Error {
  constructor(message, errCode = -1, code = 'LOCAL_DATABASE') {
    super(message);
    this.name = 'LocalDatabaseError';
    this.errCode = errCode;
    this.errMsg = message;
    this.code = code;
  }
}

function unavailableError() {
  return new LocalDatabaseError(
    '本地模式不可用：微信开放接口（含订阅消息）不会向外发送',
    -1,
    'LOCAL_UNAVAILABLE'
  );
}

const SKIP_PROXY = new Set(['then', 'toJSON', 'inspect', 'constructor', 'prototype']);

function expose(object, label) {
  return new Proxy(object, {
    get(target, prop, receiver) {
      if (typeof prop === 'symbol' || SKIP_PROXY.has(prop)) {
        return Reflect.get(target, prop, receiver);
      }
      if (prop in target) return Reflect.get(target, prop, receiver);
      throw new LocalDatabaseError(`本地未实现 ${label}.${String(prop)}，已拒绝执行，避免把未识别操作当成空操作`);
    }
  });
}

module.exports = {
  LocalDatabaseError,
  unavailableError,
  expose
};
