const test = require('node:test');
const assert = require('node:assert/strict');
const session = require('../utils/session');

function memoryStorage(initial) {
  const data = Object.assign({}, initial);
  return {
    data,
    getStorageSync(key) {
      return data[key];
    },
    setStorageSync(key, value) {
      data[key] = value;
    },
    removeStorageSync(key) {
      delete data[key];
    }
  };
}

function userResult(role, extra) {
  return {
    success: true,
    mustChangePassword: false,
    data: Object.assign({
      _id: role + '-1',
      role,
      name: '测试用户',
      phone: '13800138000',
      studentId: 'S1001',
      password: 'should-strip',
      passwordHash: 'hash',
      temporaryPassword: 'should-strip'
    }, extra)
  };
}

test('演示学工号可以提交，长度和字符仍受限制', () => {
  for (const studentId of ['T-DEMO-0001', 'S-DEMO-0001', 'A_B-1']) {
    const check = session.validateLoginInput({
      loginType: 'studentId',
      studentId,
      password: 'secret'
    });
    assert.equal(check.ok, true, studentId);
    assert.deepEqual(session.buildLoginRequest({
      loginType: 'studentId',
      studentId: ` ${studentId} `,
      password: 'secret'
    }), { studentId, password: 'secret' });
  }
  assert.equal(session.validateLoginInput({
    loginType: 'studentId',
    studentId: 'A'.repeat(32),
    password: 'secret'
  }).ok, true);
  for (const studentId of ['ab', 'A'.repeat(33), 'bad id', 'S/DEMO', '学号001']) {
    assert.equal(session.validateLoginInput({
      loginType: 'studentId',
      studentId,
      password: 'secret'
    }).ok, false, studentId);
  }
});

test('手机号和学工号登录只提交对应字段', () => {
  assert.deepEqual(session.buildLoginRequest({
    loginType: 'phone',
    phone: '13800138000',
    studentId: 'S1001',
    password: 'secret'
  }), { phone: '13800138000', password: 'secret' });
  assert.deepEqual(session.buildLoginRequest({
    loginType: 'studentId',
    phone: '13800138000',
    studentId: 'T2002',
    password: 'secret'
  }), { studentId: 'T2002', password: 'secret' });
});

test('新密码长度为 10 到 128，并拒绝统一密码', () => {
  assert.equal(session.validateNewPassword('short-1', 'old-password').ok, false);
  assert.equal(session.validateNewPassword('a'.repeat(129), 'old-password').ok, false);
  assert.equal(session.validateNewPassword('1'.repeat(10), 'old-password').ok, false);
  assert.equal(session.validateNewPassword('1234567890', 'old-password').ok, false);
  assert.equal(session.validateNewPassword('ab'.repeat(5), 'ab'.repeat(5)).ok, false);
  assert.equal(session.validateNewPassword('ab'.repeat(5), 'old-password-1').ok, true);
  assert.equal(session.validateNewPassword('ab'.repeat(64), 'old-password-1').ok, true);
});

test('改密请求只包含当前密码和新密码', () => {
  const request = session.buildChangePasswordRequest({
    currentPassword: 'temporary-1',
    newPassword: 'fresh-password',
    confirmPassword: 'fresh-password',
    userId: 'other-user'
  });
  assert.deepEqual(request, {
    currentPassword: 'temporary-1',
    newPassword: 'fresh-password'
  });
});

test('重置请求只有 userId，批量重置不在支持范围内', () => {
  const built = session.buildResetPasswordRequest({
    _id: 'user-1',
    id: 'legacy',
    password: '123456',
    resetType: 'default',
    customPassword: 'admin123456'
  });
  assert.deepEqual(built, { ok: true, data: { userId: 'user-1' } });
  assert.equal(session.isSupportedBatchOperation('reset_password'), false);
  assert.equal(session.isSupportedBatchOperation('change_role'), true);
});

test('服务端角色优先于本地缓存，公开资料不含密码', () => {
  const auth = session.interpretAuthResult(userResult('student'));
  const decision = session.decideNavigation(auth, 'admin');
  assert.equal(decision.role, 'student');
  assert.equal(decision.path, '/pages/student/home/home');
  assert.equal(auth.user.password, undefined);
  assert.equal(auth.user.passwordHash, undefined);
  assert.equal(auth.user.temporaryPassword, undefined);
  assert.equal(auth.user.id, 'student-1');
  assert.equal(auth.user.userId, 'student-1');
});

test('三种角色临时密码登录都停在改密，不进入首页', async () => {
  for (const role of ['student', 'teacher', 'admin']) {
    const storage = memoryStorage({ userRole: 'admin', loginPersistent: true, remembered_password: '123456' });
    const flow = session.createAuthFlow({
      storage,
      timeoutMs: 200,
      callFunction: (name) => {
        assert.equal(name, 'userLogin');
        return Promise.resolve({
          success: true,
          mustChangePassword: true,
          data: { _id: role + '-1', role, name: '需改密', mustChangePassword: true }
        });
      }
    });
    flow.setPrivacy('settled');
    const outcome = await flow.login({
      loginType: 'phone',
      phone: '13800138000',
      password: 'temporary-1'
    });
    assert.equal(outcome.mustChangePassword, true);
    assert.equal(outcome.navigate, null);
    assert.equal(flow.snapshot().view, 'change_password');
    assert.equal(flow.snapshot().pendingNavigation, null);
    assert.equal(storage.getStorageSync('remembered_password'), undefined);
    assert.equal(storage.getStorageSync('loginPersistent'), undefined);
  }
});

test('会话恢复要求改密时同样进入改密', async () => {
  const flow = session.createAuthFlow({
    storage: memoryStorage({ userRole: 'teacher', userInfo: { role: 'teacher', isLoggedIn: true } }),
    timeoutMs: 200,
    callFunction: (name, data) => {
      assert.equal(name, 'getSession');
      assert.deepEqual(data, {});
      return Promise.resolve({
        success: true,
        mustChangePassword: true,
        data: { _id: 'teacher-9', role: 'teacher' }
      });
    }
  });
  flow.setPrivacy('settled');
  const outcome = await flow.restore();
  assert.equal(outcome.view, 'change_password');
  assert.equal(outcome.navigate, null);
});

test('无有效会话时不采用缓存角色', async () => {
  const storage = memoryStorage({
    userRole: 'admin',
    loginPersistent: true,
    userInfo: { role: 'admin', isLoggedIn: true }
  });
  const flow = session.createAuthFlow({
    storage,
    timeoutMs: 200,
    callFunction: () => Promise.resolve({
      success: false,
      code: 'UNAUTHENTICATED',
      message: '请重新登录'
    })
  });
  flow.setPrivacy('settled');
  const outcome = await flow.restore();
  assert.equal(outcome.ok, false);
  assert.equal(outcome.navigate, null);
  assert.equal(flow.snapshot().view, 'login');
  assert.equal(storage.getStorageSync('userRole'), undefined);
});

test('改密成功后注销并回到登录，不进入首页', async () => {
  const calls = [];
  const storage = memoryStorage({ remembered_password: '123456', loginPersistent: true });
  const flow = session.createAuthFlow({
    storage,
    timeoutMs: 200,
    callFunction(name, data) {
      calls.push({ name, data });
      if (name === 'userLogin') {
        return Promise.resolve({
          success: true,
          mustChangePassword: true,
          data: { _id: 'admin-1', role: 'admin' }
        });
      }
      if (name === 'changeUserPassword') return Promise.resolve({ success: true });
      if (name === 'logout') return Promise.resolve({ success: true });
      return Promise.resolve({ success: false, code: 'UNAUTHENTICATED', message: '请重新登录' });
    }
  });
  flow.setPrivacy('settled');
  await flow.login({ loginType: 'studentId', studentId: 'A10001', password: 'temporary-1' });
  const outcome = await flow.submitPasswordChange({
    currentPassword: 'temporary-1',
    newPassword: 'fresh-password',
    confirmPassword: 'fresh-password'
  });
  assert.equal(outcome.ok, true);
  assert.equal(outcome.mustRelogin, true);
  assert.equal(flow.snapshot().view, 'login');
  assert.equal(flow.snapshot().pendingNavigation, null);
  const changeCall = calls.find((item) => item.name === 'changeUserPassword');
  assert.deepEqual(Object.keys(changeCall.data).sort(), ['currentPassword', 'newPassword']);
  assert.equal(calls.some((item) => item.name === 'logout'), true);
  assert.equal(storage.getStorageSync('remembered_password'), undefined);
});

test('页面切换和隐私未完成时丢弃过期登录结果', async () => {
  let release;
  const pending = new Promise((resolve) => {
    release = resolve;
  });
  const storage = memoryStorage();
  const flow = session.createAuthFlow({
    storage,
    timeoutMs: 500,
    callFunction: () => pending
  });
  flow.setPrivacy('settled');
  const first = flow.login({ loginType: 'phone', phone: '13800138000', password: 'secret-pass' });
  flow.setAlive(false);
  release(userResult('admin'));
  const firstResult = await first;
  assert.equal(firstResult.ignored, true);
  assert.equal(flow.snapshot().pendingNavigation, null);

  let releasePrivacy;
  const privacyPending = new Promise((resolve) => {
    releasePrivacy = resolve;
  });
  const privacyFlow = session.createAuthFlow({
    storage: memoryStorage({ userRole: 'admin' }),
    timeoutMs: 500,
    callFunction: () => privacyPending
  });
  privacyFlow.setPrivacy('settled');
  const second = privacyFlow.login({ loginType: 'phone', phone: '13800138000', password: 'secret-pass' });
  privacyFlow.setPrivacy('required');
  releasePrivacy(userResult('student'));
  const secondResult = await second;
  assert.equal(secondResult.ignored, true);
  assert.equal(privacyFlow.snapshot().pendingNavigation, null);
  assert.equal(privacyFlow.login({ loginType: 'phone', phone: '13800138000', password: 'secret-pass' }).then ? true : false, true);
  const blocked = await privacyFlow.login({ loginType: 'phone', phone: '13800138000', password: 'secret-pass' });
  assert.equal(blocked.reason, 'privacy');
});

test('登录超时不导航', async () => {
  const flow = session.createAuthFlow({
    storage: memoryStorage({ userRole: 'student', loginPersistent: true }),
    timeoutMs: 20,
    callFunction: () => new Promise(() => {})
  });
  flow.setPrivacy('settled');
  const outcome = await flow.login({ loginType: 'phone', phone: '13800138000', password: 'secret-pass' });
  assert.equal(outcome.timeout, true);
  assert.equal(outcome.navigate, null);
  assert.equal(flow.snapshot().pendingNavigation, null);
});

test('临时密码只返回给本次弹窗，不写入本地', () => {
  const storage = memoryStorage();
  const result = {
    success: true,
    data: { userId: 'user-8', temporaryPassword: 'Temp-pass-1', password: 'Temp-pass-1' }
  };
  const notice = session.acknowledgeTemporaryPassword(storage, result);
  const dialog = session.temporaryPasswordDialog(result);
  assert.equal(notice.shown, true);
  assert.equal(notice.persisted, false);
  assert.equal(dialog.password, 'Temp-pass-1');
  assert.equal(storage.getStorageSync('temporaryPassword'), undefined);
  assert.equal(JSON.stringify(storage.data).includes('Temp-pass-1'), false);
  const missing = session.temporaryPasswordDialog({ success: true, data: { newPassword: '123456' } });
  assert.equal(missing.password, '');
});

test('退出登录失败时仍清除本地明文和永久登录标记', async () => {
  const storage = memoryStorage({
    remembered_password: '123456',
    remembered_phone: '13800138000',
    loginPersistent: true,
    userInfo: { phone: '13800138000', password: '123456' }
  });
  const outcome = await session.endClientSession(() => Promise.reject(new Error('network')), storage, 200);
  assert.equal(outcome.cleared, true);
  assert.equal(storage.getStorageSync('remembered_password'), undefined);
  assert.equal(storage.getStorageSync('remembered_phone'), undefined);
  assert.equal(storage.getStorageSync('loginPersistent'), undefined);
  assert.equal(storage.getStorageSync('userInfo'), undefined);
});

test('PASSWORD_CHANGE_REQUIRED 进入改密，普通改密校验拒绝过短密码', async () => {
  const flow = session.createAuthFlow({
    storage: memoryStorage(),
    timeoutMs: 200,
    callFunction: () => Promise.resolve({
      success: false,
      code: 'PASSWORD_CHANGE_REQUIRED',
      message: '请先修改密码'
    })
  });
  flow.setPrivacy('settled');
  const outcome = await flow.restore();
  assert.equal(outcome.mustChangePassword, true);
  const invalid = await flow.submitPasswordChange({
    currentPassword: 'temporary-1',
    newPassword: 'short',
    confirmPassword: 'short'
  });
  assert.equal(invalid.ok, false);
  assert.equal(invalid.mustRelogin, false);
});
