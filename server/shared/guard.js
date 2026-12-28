'use strict';

const CALLER_KEYS = [
  'actor',
  'operator',
  'operatorId',
  'operatorStudentId',
  'operatorDepartment',
  'operatorRole',
  'operatorName',
  'currentUser',
  'currentUserId',
  'currentRole',
  'caller',
  'callerId',
  'callerRole',
  'userRole',
  'openid',
  'openId',
  '_openid',
  'OPENID',
  'unionid',
  'UNIONID',
  'passwordHash',
  'authVersion'
];

const SECRET_KEYS = new Set([
  'password',
  'passwordhash',
  'currentpassword',
  'newpassword',
  'oldpassword',
  'plainpassword',
  'temporarypassword',
  'sessiontoken',
  'usertoken',
  'accesstoken',
  'refreshtoken',
  'token'
]);

function deny(code, message) {
  return { success: false, code, message };
}

function unauthenticated() {
  return deny('UNAUTHENTICATED', '请先登录');
}

function forbidden(message) {
  return deny('FORBIDDEN', message || '没有权限执行此操作');
}

function passwordChangeRequired() {
  return deny('PASSWORD_CHANGE_REQUIRED', '请先修改密码');
}

function loadDefaultDeps() {
  try {
    const session = require('./session');
    const roles = require('./roles');
    if (!session || typeof session.resolveActor !== 'function') return null;
    if (!roles || typeof roles.getPolicy !== 'function') return null;
    return { session, roles };
  } catch (error) {
    return null;
  }
}

function loadScope() {
  try {
    return require('./scope');
  } catch (error) {
    return null;
  }
}

function isPlainObject(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function cleanEvent(event, name) {
  const source = isPlainObject(event) ? { ...event } : {};
  for (const key of CALLER_KEYS) delete source[key];
  if (name !== 'userLogin') delete source.password;
  if (name !== 'changeUserPassword') {
    delete source.currentPassword;
    delete source.newPassword;
    delete source.oldPassword;
  }
  delete source.plainPassword;
  delete source.temporaryPassword;
  return source;
}

function isSecretKey(key) {
  return SECRET_KEYS.has(String(key).toLowerCase());
}

function sanitizeResult(value, path = [], seen = new WeakSet()) {
  if (Array.isArray(value)) {
    return value.map((item, index) => sanitizeResult(item, path.concat(String(index)), seen));
  }
  if (!isPlainObject(value)) return value;
  if (seen.has(value)) return null;
  seen.add(value);
  const output = {};
  for (const key of Object.keys(value)) {
    if (isSecretKey(key)) {
      const keepTemporaryPassword = key === 'temporaryPassword'
        && path.length === 1
        && path[0] === 'data';
      if (keepTemporaryPassword) output[key] = value[key];
      continue;
    }
    output[key] = sanitizeResult(value[key], path.concat(key), seen);
  }
  return output;
}

function isInternalSource(cloud) {
  if (!cloud || typeof cloud.getWXContext !== 'function') return false;
  let context;
  try {
    context = cloud.getWXContext();
  } catch (error) {
    return false;
  }
  const source = context && typeof context.SOURCE === 'string' ? context.SOURCE : '';
  const parts = source.split(',').map((part) => part.trim()).filter(Boolean);
  return parts.includes('scf');
}

async function callHandler(handler, event, context, actor) {
  try {
    const result = await handler(event, context, actor);
    return sanitizeResult(result);
  } catch (error) {
    return { success: false, message: '操作失败' };
  }
}

// 只接受 name、cloud、handler。会话、角色和范围都从同目录加载，没有可从生产调用的注入参数。
function protect(name, cloud, handler) {
  return async function protectedCall(event, context) {
    const deps = loadDefaultDeps();
    if (!deps || !deps.session || typeof deps.session.resolveActor !== 'function') return unauthenticated();
    if (!deps.roles || typeof deps.roles.getPolicy !== 'function') return unauthenticated();
    if (!cloud || typeof handler !== 'function' || typeof name !== 'string' || !name) {
      return unauthenticated();
    }

    let policy;
    try {
      policy = deps.roles.getPolicy(name);
    } catch (error) {
      return forbidden('没有权限执行此操作');
    }
    const kind = policy && policy.kind;
    if (kind === 'retired') return forbidden('该入口已停用');
    if (kind !== 'public' && kind !== 'session' && kind !== 'internal' && kind !== 'business') {
      return forbidden('没有权限执行此操作');
    }

    const cleaned = cleanEvent(event, name);
    if (kind === 'public') return callHandler(handler, cleaned, context, null);

    if (kind === 'internal') {
      if (!isInternalSource(cloud)) return forbidden('订阅消息只能由云函数内部调用');
      return callHandler(handler, cleaned, context, null);
    }

    let actor;
    try {
      actor = await deps.session.resolveActor(cloud);
    } catch (error) {
      return unauthenticated();
    }
    if (!actor || !actor._id) return unauthenticated();

    if (actor.mustChangePassword === true && kind !== 'session') {
      return passwordChangeRequired();
    }
    if (kind === 'session') return callHandler(handler, cleaned, context, actor);

    const roles = policy.roles;
    if (!Array.isArray(roles) || !roles.includes(actor.role)) {
      return forbidden('没有权限执行此操作');
    }

    const scope = loadScope();
    if (!scope || typeof scope.scopeEvent !== 'function') {
      return forbidden('权限范围未配置');
    }
    let bound;
    try {
      bound = await scope.scopeEvent(name, cleaned, actor, cloud);
    } catch (error) {
      return forbidden('没有权限执行此操作');
    }
    if (!isPlainObject(bound)) return forbidden('没有权限执行此操作');
    return callHandler(handler, bound, context, actor);
  };
}

module.exports = {
  protect,
  sanitizeResult
};
