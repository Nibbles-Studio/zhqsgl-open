// 小程序会话与密码规则。身份以云函数结果为准，本地不保存密码或会话令牌。

const PASSWORD_MIN_LENGTH = 10;
const PASSWORD_MAX_LENGTH = 128;
const CLOUD_CALL_TIMEOUT_MS = 15000;

const LEGACY_STORAGE_KEYS = [
  'userInfo',
  'userRole',
  'loginPersistent',
  'loginTimestamp',
  'remembered_phone',
  'remembered_studentId',
  'remembered_password',
  'remembered_loginType',
  'remembered_role',
  'userToken',
  'loginTime',
  'adminInfo',
  'temporaryPassword',
  'isLoggedIn'
];

const SECRET_FIELDS = [
  'password',
  'passwordHash',
  'temporaryPassword',
  'openid',
  'unionid',
  'sessionToken',
  'token',
  'userToken'
];

const ROLE_HOME = {
  student: '/pages/student/home/home',
  teacher: '/pages/teacher/home/home',
  admin: '/pages/admin/dashboard/dashboard'
};

const BLOCKED_PASSWORDS = new Set([
  '1234567890',
  '0123456789',
  'password123',
  'password1234',
  'admin123456',
  'qwertyuiop',
  '1111111111',
  '0000000000'
]);

const IMPORT_LOGIN_HINT = '导入的账号尚未激活，没有统一密码，不能直接登录。请逐人重置并告知临时密码后再登录。';
const PASSWORD_HINT = '新密码需为10到128个字符，且不要使用统一密码';

function toPublicUser(user) {
  if (!user || typeof user !== 'object') return null;
  const copy = {};
  Object.keys(user).forEach((key) => {
    if (SECRET_FIELDS.indexOf(key) === -1) copy[key] = user[key];
  });
  delete copy.isLoggedIn;
  delete copy.persistent;
  delete copy.loginPersistent;
  const id = copy._id || copy.id || copy.userId || '';
  if (id) {
    copy._id = copy._id || id;
    copy.id = copy.id || id;
    copy.userId = copy.userId || id;
  }
  return copy;
}

function validateLoginInput(input) {
  const source = input || {};
  const loginType = source.loginType === 'studentId' ? 'studentId' : 'phone';
  const password = typeof source.password === 'string' ? source.password : '';
  if (!password) return { ok: false, message: '请输入密码' };
  if (password.length > PASSWORD_MAX_LENGTH) return { ok: false, message: '密码过长' };
  if (loginType === 'phone') {
    if (!/^1[3-9]\d{9}$/.test(String(source.phone || '').trim())) {
      return { ok: false, message: '请输入正确的手机号' };
    }
  } else if (!/^[A-Za-z0-9_-]{3,32}$/.test(String(source.studentId || '').trim())) {
    return { ok: false, message: '请输入正确的学工号' };
  }
  return { ok: true, message: '' };
}

function buildLoginRequest(input) {
  const source = input || {};
  const password = typeof source.password === 'string' ? source.password : '';
  if (source.loginType === 'studentId') {
    return { studentId: String(source.studentId || '').trim(), password };
  }
  return { phone: String(source.phone || '').trim(), password };
}

function validateNewPassword(password, currentPassword) {
  if (typeof password !== 'string' || password.length === 0) {
    return { ok: false, message: '请输入新密码' };
  }
  if (password.length < PASSWORD_MIN_LENGTH || password.length > PASSWORD_MAX_LENGTH) {
    return { ok: false, message: PASSWORD_HINT };
  }
  if (/^(.)\1+$/.test(password) || BLOCKED_PASSWORDS.has(password.toLowerCase())) {
    return { ok: false, message: '请设置本人专属密码，不要使用统一密码' };
  }
  if (typeof currentPassword === 'string' && currentPassword && password === currentPassword) {
    return { ok: false, message: '新密码不能与当前密码相同' };
  }
  return { ok: true, message: '' };
}

function validatePasswordChange(form) {
  const source = form || {};
  if (!source.currentPassword) return { ok: false, message: '请输入当前密码' };
  const checked = validateNewPassword(source.newPassword, source.currentPassword);
  if (!checked.ok) return checked;
  if (source.newPassword !== source.confirmPassword) {
    return { ok: false, message: '两次输入的密码不一致' };
  }
  return { ok: true, message: '' };
}

function buildChangePasswordRequest(form) {
  const source = form || {};
  return {
    currentPassword: source.currentPassword,
    newPassword: source.newPassword
  };
}

function buildResetPasswordRequest(user) {
  const userId = user && (user._id || user.id || user.userId);
  if (!userId) return { ok: false, message: '请先选择要重置密码的用户' };
  return { ok: true, data: { userId } };
}

function isSupportedBatchOperation(type) {
  return type === 'change_role' || type === 'change_department' || type === 'delete';
}

function interpretAuthResult(result) {
  if (!result || typeof result !== 'object') {
    return {
      ok: false,
      code: 'UNAUTHENTICATED',
      message: '请重新登录',
      mustChangePassword: false,
      user: null
    };
  }
  if (result.success !== true) {
    const code = result.code === 'FORBIDDEN' || result.code === 'PASSWORD_CHANGE_REQUIRED' || result.code === 'UNAUTHENTICATED'
      ? result.code
      : 'UNAUTHENTICATED';
    return {
      ok: false,
      code,
      message: typeof result.message === 'string' && result.message ? result.message : '请重新登录',
      mustChangePassword: code === 'PASSWORD_CHANGE_REQUIRED',
      user: result.data ? toPublicUser(result.data) : null
    };
  }
  const user = toPublicUser(result.data);
  const mustChangePassword = result.mustChangePassword === true || !!(user && user.mustChangePassword);
  return {
    ok: true,
    code: mustChangePassword ? 'PASSWORD_CHANGE_REQUIRED' : 'OK',
    message: '',
    mustChangePassword,
    user
  };
}

function canEnterApp(auth) {
  return !!(auth && auth.ok && !auth.mustChangePassword && auth.user && ROLE_HOME[auth.user.role]);
}

function roleHomePath(role) {
  return ROLE_HOME[role] || '';
}

function decideNavigation(auth, cachedRole) {
  void cachedRole;
  if (auth && auth.mustChangePassword) {
    return {
      action: 'change_password',
      path: '',
      role: auth.user && auth.user.role ? auth.user.role : ''
    };
  }
  if (canEnterApp(auth)) {
    return { action: 'enter', path: roleHomePath(auth.user.role), role: auth.user.role };
  }
  return { action: 'login', path: '', role: '' };
}

function extractTemporaryPassword(result) {
  if (!result || result.success !== true || !result.data) return '';
  const value = result.data.temporaryPassword;
  return typeof value === 'string' ? value : '';
}

function acknowledgeTemporaryPassword(storage, result) {
  clearLegacyStorage(storage);
  const password = extractTemporaryPassword(result);
  return {
    shown: password.length > 0,
    password,
    persisted: false
  };
}

function temporaryPasswordDialog(result) {
  const password = extractTemporaryPassword(result);
  if (!password) {
    return {
      title: '未返回临时密码',
      content: '操作已完成，但没有可展示的临时密码。请重新重置后再告知用户。',
      password: ''
    };
  }
  return {
    title: '临时密码（仅显示一次）',
    content: '请立即告知该用户。关闭后无法再次查看，小程序不会保存该密码。对方登录后必须先修改密码。\n临时密码：' + password,
    password
  };
}

function clearLegacyStorage(storage) {
  if (!storage || typeof storage.removeStorageSync !== 'function') return;
  LEGACY_STORAGE_KEYS.forEach((key) => {
    try {
      storage.removeStorageSync(key);
    } catch (error) {
      void error;
    }
  });
}

function isTimeoutError(error) {
  return !!(error && (error.code === 'TIMEOUT' || error.timeout === true));
}

function withTimeout(promise, timeoutMs) {
  const limit = typeof timeoutMs === 'number' && timeoutMs > 0 ? timeoutMs : CLOUD_CALL_TIMEOUT_MS;
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => {
      const error = new Error('请求超时，请稍后重试');
      error.code = 'TIMEOUT';
      error.timeout = true;
      reject(error);
    }, limit);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

function createCallGuard() {
  let generation = 0;
  return {
    begin() {
      generation += 1;
      return generation;
    },
    isCurrent(token) {
      return token === generation;
    },
    invalidate() {
      generation += 1;
    }
  };
}

async function endClientSession(callFunction, storage, timeoutMs) {
  let timeout = false;
  let failed = false;
  try {
    await withTimeout(callFunction('logout', {}), timeoutMs);
  } catch (error) {
    timeout = isTimeoutError(error);
    failed = true;
  }
  clearLegacyStorage(storage);
  return { ok: !failed, timeout, cleared: true };
}

async function completePasswordChange(callFunction, storage, form, timeoutMs) {
  const check = validatePasswordChange(form);
  if (!check.ok) return { ok: false, message: check.message, mustRelogin: false };
  let raw;
  try {
    raw = await withTimeout(callFunction('changeUserPassword', buildChangePasswordRequest(form)), timeoutMs);
  } catch (error) {
    return {
      ok: false,
      timeout: isTimeoutError(error),
      message: isTimeoutError(error) ? '修改密码超时，请稍后重试' : '修改失败，请稍后重试',
      mustRelogin: false
    };
  }
  if (!raw || raw.success !== true) {
    return {
      ok: false,
      code: raw && raw.code,
      message: (raw && raw.message) || '修改失败',
      mustRelogin: false
    };
  }
  await endClientSession(callFunction, storage, timeoutMs);
  return { ok: true, mustRelogin: true, message: '密码已更新，请使用新密码重新登录' };
}

function createAuthFlow(options) {
  const callFunction = options.callFunction;
  const storage = options.storage;
  const timeoutMs = options.timeoutMs;
  const guard = createCallGuard();
  let alive = true;
  let privacy = 'pending';
  let view = 'login';
  let user = null;
  let pendingNavigation = null;

  function applyAuth(auth, source) {
    const decision = decideNavigation(auth, null);
    if (decision.action === 'change_password') {
      view = 'change_password';
      user = auth.user || null;
      pendingNavigation = null;
      return {
        ok: true,
        view: 'change_password',
        mustChangePassword: true,
        navigate: null,
        user,
        message: ''
      };
    }
    if (decision.action === 'enter') {
      view = 'login';
      user = auth.user;
      pendingNavigation = decision.path;
      return {
        ok: true,
        view: 'enter',
        mustChangePassword: false,
        navigate: decision.path,
        user,
        message: ''
      };
    }
    view = 'login';
    user = null;
    pendingNavigation = null;
    return {
      ok: false,
      view: 'login',
      mustChangePassword: false,
      navigate: null,
      user: null,
      code: auth.code,
      message: source === 'restore' ? '' : (auth.message || '登录失败')
    };
  }

  function ignored(reason) {
    return { ignored: true, reason, navigate: null };
  }

  async function runAuth(name, payload, source, token) {
    clearLegacyStorage(storage);
    let raw;
    try {
      raw = await withTimeout(callFunction(name, payload), timeoutMs);
    } catch (error) {
      if (!alive || !guard.isCurrent(token) || privacy !== 'settled') {
        return ignored(privacy !== 'settled' ? 'privacy' : 'stale');
      }
      return {
        ok: false,
        timeout: isTimeoutError(error),
        message: isTimeoutError(error)
          ? (source === 'login' ? '登录超时，请稍后重试' : '会话恢复超时，请稍后重试')
          : (source === 'login' ? '登录失败，请稍后重试' : '无法恢复登录状态'),
        view: 'login',
        navigate: null
      };
    }
    if (!alive || !guard.isCurrent(token) || privacy !== 'settled') {
      return ignored(privacy !== 'settled' ? 'privacy' : 'stale');
    }
    return applyAuth(interpretAuthResult(raw), source);
  }

  return {
    snapshot() {
      return {
        view,
        privacy,
        user: user ? toPublicUser(user) : null,
        pendingNavigation
      };
    },
    setAlive(value) {
      alive = !!value;
      if (!alive) {
        pendingNavigation = null;
        guard.invalidate();
      }
    },
    setPrivacy(state) {
      privacy = state;
      if (state !== 'settled') {
        pendingNavigation = null;
        guard.invalidate();
      }
    },
    invalidate() {
      pendingNavigation = null;
      guard.invalidate();
    },
    consumeNavigation() {
      const path = pendingNavigation;
      pendingNavigation = null;
      return path;
    },
    restore() {
      if (!alive) return Promise.resolve(ignored('stale'));
      if (privacy !== 'settled') return Promise.resolve(ignored('privacy'));
      const token = guard.begin();
      return runAuth('getSession', {}, 'restore', token);
    },
    login(input) {
      if (!alive) return Promise.resolve(ignored('stale'));
      if (privacy !== 'settled') return Promise.resolve(ignored('privacy'));
      const check = validateLoginInput(input);
      if (!check.ok) return Promise.resolve({ ok: false, message: check.message, view: 'login', navigate: null });
      const token = guard.begin();
      return runAuth('userLogin', buildLoginRequest(input), 'login', token);
    },
    submitPasswordChange(form) {
      if (!alive) return Promise.resolve(ignored('stale'));
      const token = guard.begin();
      return completePasswordChange(callFunction, storage, form, timeoutMs).then((outcome) => {
        if (!alive || !guard.isCurrent(token)) return ignored('stale');
        if (outcome.ok) {
          view = 'login';
          user = null;
          pendingNavigation = null;
        }
        return outcome;
      });
    },
    logout() {
      const token = guard.begin();
      return endClientSession(callFunction, storage, timeoutMs).then((outcome) => {
        if (!alive || !guard.isCurrent(token)) return ignored('stale');
        view = 'login';
        user = null;
        pendingNavigation = null;
        return outcome;
      });
    }
  };
}

function wxStorage() {
  return {
    getStorageSync(key) {
      return wx.getStorageSync(key);
    },
    setStorageSync(key, value) {
      wx.setStorageSync(key, value);
    },
    removeStorageSync(key) {
      wx.removeStorageSync(key);
    }
  };
}

function isLocalMediaPath(value) {
  if (typeof value !== 'string') return false;
  const path = value.trim();
  if (!path || path.startsWith('cloud://')) return false;
  return /^(wxfile:|https?:\/\/tmp|https?:\/\/usr|\/)/.test(path);
}

function cloudFileId(photo) {
  if (typeof photo === 'string') {
    const value = photo.trim();
    if (!value || value.length > 500 || isLocalMediaPath(value)) return '';
    return value;
  }
  if (!photo || typeof photo !== 'object') return '';
  if (typeof photo.tempFilePath === 'string' && isLocalMediaPath(photo.tempFilePath)) return '';
  const fileID = typeof photo.fileID === 'string' ? photo.fileID.trim() : '';
  if (fileID && fileID.length <= 500 && !isLocalMediaPath(fileID)) return fileID;
  const url = typeof photo.url === 'string' ? photo.url.trim() : '';
  if (url && url.length <= 500 && !isLocalMediaPath(url)) return url;
  return '';
}

function localPhotoPath(photo) {
  if (typeof photo === 'string') return isLocalMediaPath(photo) ? photo.trim() : '';
  if (!photo || typeof photo !== 'object') return '';
  const temp = typeof photo.tempFilePath === 'string' ? photo.tempFilePath.trim() : '';
  if (isLocalMediaPath(temp)) return temp;
  const url = typeof photo.url === 'string' ? photo.url.trim() : '';
  if (isLocalMediaPath(url)) return url;
  return '';
}

function buildRectificationRequest(form, photoIds, now) {
  const source = form || {};
  const inspectionId = String(source.inspectionId || '').trim();
  const content = typeof source.description === 'string' ? source.description.trim() : '';
  const photos = Array.isArray(photoIds)
    ? photoIds.map((item) => (typeof item === 'string' ? item.trim() : '')).filter((item) => item && item.length <= 500 && !isLocalMediaPath(item))
    : [];
  if (!inspectionId) return { ok: false, message: '缺少检查记录' };
  if (!content) return { ok: false, message: '请填写整改说明' };
  if (content.length > 2000) return { ok: false, message: '整改说明过长' };
  if (!photos.length) return { ok: false, message: '请上传整改照片' };
  if (photos.length > 9) return { ok: false, message: '最多上传9张照片' };
  let time = typeof source.completedTime === 'string' ? source.completedTime.trim() : '';
  if (!time || time.length > 40) time = typeof now === 'string' && now ? now : new Date().toISOString();
  if (time.length > 40) return { ok: false, message: '整改时间无效' };
  return {
    ok: true,
    data: {
      inspectionId,
      content,
      photos,
      time
    }
  };
}

function callCloud(name, data, timeoutMs) {
  if (typeof wx === 'undefined' || !wx.cloud || typeof wx.cloud.callFunction !== 'function') {
    const error = new Error('云能力不可用');
    error.code = 'NO_CLOUD';
    return Promise.reject(error);
  }
  const task = wx.cloud.callFunction({ name, data: data || {} }).then((res) => res && res.result);
  return withTimeout(task, timeoutMs || CLOUD_CALL_TIMEOUT_MS);
}

async function requireRole(app, role) {
  if (!app || typeof app.confirmSession !== 'function') return null;
  const auth = await app.confirmSession({ role });
  if (!auth || auth.timeout || !auth.ok || auth.mustChangePassword || !auth.user) return null;
  if (auth.user.role !== role) return null;
  return auth.user;
}

module.exports = {
  PASSWORD_MIN_LENGTH,
  PASSWORD_MAX_LENGTH,
  CLOUD_CALL_TIMEOUT_MS,
  LEGACY_STORAGE_KEYS,
  IMPORT_LOGIN_HINT,
  PASSWORD_HINT,
  toPublicUser,
  validateLoginInput,
  buildLoginRequest,
  validateNewPassword,
  validatePasswordChange,
  buildChangePasswordRequest,
  buildResetPasswordRequest,
  isSupportedBatchOperation,
  interpretAuthResult,
  canEnterApp,
  roleHomePath,
  decideNavigation,
  extractTemporaryPassword,
  acknowledgeTemporaryPassword,
  temporaryPasswordDialog,
  clearLegacyStorage,
  isTimeoutError,
  withTimeout,
  endClientSession,
  completePasswordChange,
  createAuthFlow,
  wxStorage,
  callCloud,
  requireRole,
  cloudFileId,
  localPhotoPath,
  buildRectificationRequest
};
