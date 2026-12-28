'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');
const { describe, test, before, after } = require('node:test');

const ROOT = path.resolve(__dirname, '..');
const SHARED = path.join(ROOT, 'server', 'shared');
const passwordLib = require(path.join(SHARED, 'password.js'));
const sessionLib = require(path.join(SHARED, 'session.js'));
const client = require(path.join(ROOT, 'utils', 'session.js'));

const ROLE_PASSWORD = 'role-pass-01';
const TEMP_PASSWORD = 'temp-pass-01';
const NEW_PASSWORD = 'stable-pass-2';
const FUNCTION_NAMES = ['userLogin', 'getSession', 'changeUserPassword', 'logout'];
const PUBLIC_KEYS = [
  '_id', 'id', 'userId', 'name', 'realName', 'role', 'phone', 'studentId', 'teacherId',
  'employeeId', 'college', 'department', 'dormitoryNumber', 'dormitory', 'building',
  'buildingNumber', 'mustChangePassword'
];
const CLOUD_KEY = Symbol.for('sturgeon.authLifecycle.cloud');

function matches(doc, query) {
  return Object.keys(query || {}).every((key) => doc[key] === query[key]);
}

function createCloud() {
  const tables = {
    users: new Map(),
    auth_sessions: new Map(),
    auth_attempts: new Map()
  };
  let sequence = 1;
  let openid = '';
  const state = { initCount: 0, openid: '' };

  function collection(name) {
    if (!tables[name]) tables[name] = new Map();
    const table = tables[name];
    return {
      where(query) {
        let max = Infinity;
        const api = {
          limit(count) {
            max = count;
            return api;
          },
          async get() {
            const data = [];
            for (const doc of table.values()) {
              if (!matches(doc, query)) continue;
              if (data.length >= max) break;
              data.push({ ...doc });
            }
            return { data };
          }
        };
        return api;
      },
      doc(id) {
        return {
          async get() {
            const doc = table.get(id);
            if (!doc) throw new Error('document not found');
            return { data: { ...doc } };
          },
          async update({ data }) {
            const doc = table.get(id);
            if (!doc) throw new Error('document not found');
            for (const [key, value] of Object.entries(data || {})) {
              if (value && typeof value === 'object' && value.__op === 'remove') delete doc[key];
              else doc[key] = value;
            }
            return { stats: { updated: 1 } };
          },
          async remove() {
            const removed = table.delete(id);
            return { stats: { removed: removed ? 1 : 0 } };
          }
        };
      },
      async add({ data }) {
        const id = data && typeof data._id === 'string' && data._id ? data._id : 'doc_' + sequence;
        if (!data || typeof data._id !== 'string' || !data._id) sequence += 1;
        const doc = { ...data, _id: id };
        table.set(id, doc);
        return { _id: id };
      }
    };
  }

  const database = {
    collection,
    command: {
      remove() {
        return { __op: 'remove' };
      }
    },
    serverDate() {
      return new Date();
    }
  };

  return {
    DYNAMIC_CURRENT_ENV: 'auth-lifecycle-test',
    tables,
    state,
    init() {
      state.initCount += 1;
    },
    database() {
      return database;
    },
    getWXContext() {
      return { OPENID: state.openid, SOURCE: 'wx_client' };
    },
    setOpenId(value) {
      state.openid = value;
      openid = value;
    }
  };
}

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

function assertLoginShape(result, expected) {
  assert.equal(result && result.success, true, 'userLogin ' + ((result && result.code) || (result && result.message) || ''));
  assert.equal(result.message, '登录成功', 'userLogin');
  assert.equal(result.code, undefined, 'userLogin');
  assert.equal(result.mustChangePassword, expected.mustChangePassword === true, 'userLogin');
  assert.deepEqual(Object.keys(result.data).sort(), PUBLIC_KEYS.slice().sort(), 'userLogin publicUser');
  assert.equal(result.data._id, expected._id, 'userLogin');
  assert.equal(result.data.id, expected._id, 'userLogin');
  assert.equal(result.data.userId, expected._id, 'userLogin');
  assert.equal(result.data.role, expected.role, 'userLogin');
  assert.equal(result.data.name, expected.name, 'userLogin');
  assert.equal(result.data.realName, expected.realName || expected.name, 'userLogin');
  assert.equal(result.data.phone, expected.phone || '', 'userLogin');
  assert.equal(result.data.studentId, expected.studentId || '', 'userLogin');
  assert.equal(result.data.teacherId, expected.teacherId || '', 'userLogin');
  assert.equal(result.data.college, expected.college || '', 'userLogin');
  assert.equal(result.data.department, expected.department || '', 'userLogin');
  assert.equal(result.data.dormitoryNumber, expected.dormitoryNumber || '', 'userLogin');
  assert.equal(result.data.dormitory, expected.dormitory || expected.dormitoryNumber || '', 'userLogin');
  assert.equal(result.data.building, expected.building || '', 'userLogin');
  assert.equal(result.data.mustChangePassword, expected.mustChangePassword === true, 'userLogin');
  assert.equal(Object.hasOwn(result.data, 'password'), false, 'guard sanitizeResult');
  assert.equal(Object.hasOwn(result.data, 'passwordHash'), false, 'guard sanitizeResult');
  assert.equal(Object.hasOwn(result.data, 'temporaryPassword'), false, 'guard sanitizeResult');
  const auth = client.interpretAuthResult(result);
  assert.equal(auth.ok, true, 'utils/session interpretAuthResult');
  assert.deepEqual(auth.user, result.data, 'utils/session toPublicUser');
  if (expected.mustChangePassword === true) {
    assert.equal(auth.mustChangePassword, true, 'utils/session');
    assert.deepEqual(client.decideNavigation(auth), {
      action: 'change_password',
      path: '',
      role: expected.role
    }, 'utils/session decideNavigation');
    return auth;
  }
  assert.equal(client.canEnterApp(auth), true, 'utils/session canEnterApp');
  assert.deepEqual(client.decideNavigation(auth), {
    action: 'enter',
    path: client.roleHomePath(expected.role),
    role: expected.role
  }, 'utils/session decideNavigation');
  return auth;
}

const cloud = createCloud();
const calls = [];
const previousWx = global.wx;
const iso = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'auth-lifecycle-')));
const sdkFile = path.join(iso, 'wx-server-sdk.js');

function writeFunction(name) {
  const dir = path.join(iso, name);
  fs.mkdirSync(path.join(dir, '_shared'), { recursive: true });
  fs.copyFileSync(path.join(ROOT, 'cloudfunctions', name, 'index.js'), path.join(dir, 'index.js'));
  for (const fileName of ['guard.js', 'session.js', 'password.js']) {
    const target = path.join(SHARED, fileName);
    fs.writeFileSync(
      path.join(dir, '_shared', fileName),
      "'use strict';\nmodule.exports = require(" + JSON.stringify(target) + ');\n'
    );
  }
}

function loadFunctions() {
  for (const name of FUNCTION_NAMES) writeFunction(name);
  fs.writeFileSync(
    sdkFile,
    "'use strict';\nmodule.exports = globalThis[Symbol.for('sturgeon.authLifecycle.cloud')];\n"
  );
  globalThis[CLOUD_KEY] = cloud;
  const originalResolve = Module._resolveFilename;
  Module._resolveFilename = function resolve(request, parent, isMain, options) {
    if (
      request === 'wx-server-sdk'
      && parent
      && typeof parent.filename === 'string'
      && parent.filename.startsWith(iso + path.sep)
    ) {
      return sdkFile;
    }
    return originalResolve.call(this, request, parent, isMain, options);
  };
  try {
    const loaded = {};
    for (const name of FUNCTION_NAMES) {
      loaded[name] = require(path.join(iso, name, 'index.js'));
    }
    return loaded;
  } finally {
    Module._resolveFilename = originalResolve;
  }
}

const functions = loadFunctions();

global.wx = {
  __authLifecycleMock: true,
  cloud: {
    async callFunction({ name, data }) {
      const handler = functions[name];
      if (!handler || typeof handler.main !== 'function') {
        throw new Error('未知云函数 ' + name);
      }
      const result = await handler.main(data || {}, {});
      calls.push({ name, data: data || {}, result });
      return { result };
    }
  }
};

after(() => {
  fs.rmSync(iso, { recursive: true, force: true });
  delete globalThis[CLOUD_KEY];
  if (previousWx === undefined) delete global.wx;
  else global.wx = previousWx;
});

describe('真实登录链路', { concurrency: false, timeout: 180000 }, () => {
  const people = {
    admin: {
      _id: 'admin-1',
      role: 'admin',
      status: 'active',
      authVersion: 0,
      mustChangePassword: false,
      name: '管理员',
      phone: '13900001001',
      department: '学生处'
    },
    teacher: {
      _id: 'teacher-1',
      role: 'teacher',
      status: 'active',
      authVersion: 0,
      mustChangePassword: false,
      name: '李老师',
      phone: '13700001002',
      teacherId: 'T2026001',
      department: '计算机系'
    },
    student: {
      _id: 'student-1',
      role: 'student',
      status: 'active',
      authVersion: 0,
      mustChangePassword: false,
      name: '陈同学',
      phone: '13800001003',
      studentId: 'S2026001',
      teacherId: 'counselor-1',
      college: '信息学院',
      department: '计算机系',
      dormitoryNumber: '3-201',
      building: '3'
    },
    temp: null
  };

  before(async () => {
    assert.equal(cloud.state.initCount, FUNCTION_NAMES.length, 'wx-server-sdk 隔离失败，云函数没有全部使用虚构 SDK');
    for (const name of FUNCTION_NAMES) {
      assert.equal(functions[name].main.name, 'protectedCall', name + ' guard.protect');
      assert.equal(functions[name].main.length, 2, name + ' 保护层只接受 event 和 context');
      assert.equal(
        require.cache[require.resolve(path.join(SHARED, 'session.js'))].filename,
        path.join(SHARED, 'session.js'),
        'session.js'
      );
    }
    const roleHash = await passwordLib.hashPassword(ROLE_PASSWORD);
    const tempHash = await passwordLib.hashPassword(TEMP_PASSWORD);
    const deadline = passwordLib.temporaryPasswordDeadline();
    people.temp = {
      _id: 'student-temp',
      role: 'student',
      status: 'active',
      authVersion: 0,
      mustChangePassword: true,
      temporaryPasswordExpiresAt: deadline,
      name: '周同学',
      phone: '13800001009',
      studentId: 'S2026009',
      college: '信息学院',
      department: '计算机系',
      dormitoryNumber: '3-201',
      building: '3',
      password: 'leftover-plain',
      passwordHash: tempHash
    };
    for (const person of [people.admin, people.teacher, people.student]) {
      await cloud.database().collection('users').add({ data: { ...person, passwordHash: roleHash } });
    }
    await cloud.database().collection('users').add({ data: { ...people.temp } });
  });

  test('伪造第三参和事件里的身份不能绕过保护层', async () => {
    cloud.setOpenId('openid-spoof');
    const blockedSession = await functions.getSession.main(
      { actor: { _id: 'admin-1', role: 'admin' }, currentRole: 'admin', openid: 'forged-openid' },
      { actor: { _id: 'admin-1', role: 'admin' } },
      { _id: 'admin-1', role: 'admin', status: 'active', mustChangePassword: false }
    );
    assert.equal(blockedSession.success, false, 'getSession guard');
    assert.equal(blockedSession.code, 'UNAUTHENTICATED', 'getSession guard');

    const blockedLogin = await functions.userLogin.main(
      { phone: people.admin.phone, actor: { _id: 'admin-1', role: 'admin' } },
      {},
      { _id: 'admin-1', role: 'admin', status: 'active', mustChangePassword: false }
    );
    assert.equal(blockedLogin.success, false, 'userLogin guard');
    assert.equal(blockedLogin.message, '请输入密码', 'userLogin');
    assert.equal(cloud.tables.auth_sessions.size, 0, 'session');
  });

  test('管理员、教师、学生都能登录，参数和返回符合前端', async () => {
    calls.length = 0;
    const cases = [
      {
        person: people.admin,
        openid: 'openid-admin',
        input: { loginType: 'phone', phone: people.admin.phone, studentId: 'S2026001', password: ROLE_PASSWORD },
        request: {
          phone: people.admin.phone,
          password: ROLE_PASSWORD,
          openid: 'forged-openid',
          openId: 'forged-openid',
          actor: { _id: 'student-1', role: 'student' },
          currentRole: 'student',
          passwordHash: 'forged-hash',
          authVersion: 99
        },
        home: '/pages/admin/dashboard/dashboard'
      },
      {
        person: people.teacher,
        openid: 'openid-teacher',
        input: { loginType: 'studentId', phone: people.teacher.phone, studentId: people.teacher.teacherId, password: ROLE_PASSWORD },
        home: '/pages/teacher/home/home'
      },
      {
        person: people.student,
        openid: 'openid-student',
        input: { loginType: 'studentId', phone: people.student.phone, studentId: people.student.studentId, password: ROLE_PASSWORD },
        home: '/pages/student/home/home'
      }
    ];

    for (const item of cases) {
      const check = client.validateLoginInput(item.input);
      assert.equal(check.ok, true, 'utils/session validateLoginInput ' + item.person.role);
      const built = client.buildLoginRequest(item.input);
      const request = item.request || built;
      if (!item.request) {
        assert.deepEqual(request, item.input.loginType === 'phone'
          ? { phone: item.input.phone, password: ROLE_PASSWORD }
          : { studentId: item.input.studentId, password: ROLE_PASSWORD }, 'utils/session buildLoginRequest');
      }
      cloud.setOpenId(item.openid);
      const result = await client.callCloud('userLogin', request);
      assertLoginShape(result, item.person);
      assert.equal(client.roleHomePath(item.person.role), item.home, 'utils/session roleHomePath');
      const sessionRow = [...cloud.tables.auth_sessions.values()].find((row) => row.userId === item.person._id);
      assert.ok(sessionRow, 'session.issueSession');
      assert.equal(sessionRow.openid, item.openid, 'session 只采用微信 OPENID');
      assert.equal(sessionRow.temporary, false, 'session');
      assert.equal(Object.hasOwn(sessionRow, 'password'), false, 'session');
      assert.equal(Object.hasOwn(sessionRow, 'passwordHash'), false, 'session');

      const restored = await client.callCloud('getSession', {});
      assert.equal(restored.success, true, 'getSession');
      assert.equal(restored.mustChangePassword, false, 'getSession');
      assert.deepEqual(restored.data, result.data, 'getSession publicUser');

      const ended = await client.callCloud('logout', {});
      assert.deepEqual(ended, { success: true, message: '已退出登录' }, 'logout');
      const gone = await client.callCloud('getSession', {});
      assert.equal(gone.success, false, 'logout');
      assert.equal(gone.code, 'UNAUTHENTICATED', 'getSession');
      assert.equal(gone.message, '请先登录', 'getSession');
    }
  });

  test('临时口令登录、恢复、改密、旧会话失效、退出、再登录', async () => {
    calls.length = 0;
    const person = people.temp;
    const openid = 'openid-temp';
    cloud.setOpenId(openid);
    const storage = memoryStorage({
      remembered_password: 'should-clear',
      userToken: 'should-clear'
    });
    const flow = client.createAuthFlow({
      callFunction: (name, data) => client.callCloud(name, data, 20000),
      storage,
      timeoutMs: 20000
    });
    flow.setPrivacy('settled');

    const loginInput = {
      loginType: 'phone',
      phone: person.phone,
      studentId: person.studentId,
      password: TEMP_PASSWORD
    };
    assert.equal(client.validateLoginInput(loginInput).ok, true, 'utils/session validateLoginInput');
    assert.deepEqual(client.buildLoginRequest(loginInput), {
      phone: person.phone,
      password: TEMP_PASSWORD
    }, 'utils/session buildLoginRequest');

    const loggedIn = await flow.login(loginInput);
    assert.equal(loggedIn.ok, true, 'utils/session createAuthFlow login');
    assert.equal(loggedIn.view, 'change_password', 'utils/session');
    assert.equal(loggedIn.mustChangePassword, true, 'userLogin');
    assert.equal(loggedIn.navigate, null, 'utils/session');
    assert.equal(loggedIn.user.role, 'student', 'userLogin');
    assert.equal(loggedIn.user._id, person._id, 'userLogin');
    assert.equal(Object.hasOwn(storage.data, 'remembered_password'), false, 'utils/session clearLegacyStorage');
    assert.equal(Object.hasOwn(storage.data, 'userToken'), false, 'utils/session clearLegacyStorage');

    const loginCall = calls.find((item) => item.name === 'userLogin');
    assert.deepEqual(loginCall.data, { phone: person.phone, password: TEMP_PASSWORD }, 'utils/session callCloud');
    assertLoginShape(loginCall.result, person);
    const issued = [...cloud.tables.auth_sessions.values()];
    assert.equal(issued.length, 1, 'session.issueSession');
    assert.equal(issued[0].openid, openid, 'session');
    assert.equal(issued[0].userId, person._id, 'session');
    assert.equal(issued[0].authVersion, 0, 'session');
    assert.equal(issued[0].temporary, true, 'session');
    assert.ok(issued[0].expiresAt - issued[0].issuedAt <= sessionLib.TEMP_SESSION_TTL_MS, 'session 临时会话');
    assert.equal(Object.hasOwn(issued[0], 'password'), false, 'session');

    const restored = await flow.restore();
    assert.equal(restored.ok, true, 'getSession');
    assert.equal(restored.view, 'change_password', 'utils/session');
    assert.equal(restored.mustChangePassword, true, 'getSession');
    assert.equal(restored.user._id, person._id, 'getSession');
    assert.deepEqual(restored.user, loginCall.result.data, 'getSession');

    const form = {
      currentPassword: TEMP_PASSWORD,
      newPassword: NEW_PASSWORD,
      confirmPassword: NEW_PASSWORD,
      userId: 'someone-else'
    };
    assert.equal(client.validatePasswordChange(form).ok, true, 'utils/session validatePasswordChange');
    assert.deepEqual(client.buildChangePasswordRequest(form), {
      currentPassword: TEMP_PASSWORD,
      newPassword: NEW_PASSWORD
    }, 'utils/session buildChangePasswordRequest');
    const changed = await flow.submitPasswordChange(form);
    assert.equal(changed.ok, true, 'changeUserPassword');
    assert.equal(changed.mustRelogin, true, 'utils/session completePasswordChange');
    assert.equal(changed.message, '密码已更新，请使用新密码重新登录', 'utils/session');
    assert.equal(flow.snapshot().view, 'login', 'utils/session');
    assert.equal(flow.snapshot().user, null, 'utils/session');

    const changeCall = calls.find((item) => item.name === 'changeUserPassword');
    assert.deepEqual(changeCall.data, {
      currentPassword: TEMP_PASSWORD,
      newPassword: NEW_PASSWORD
    }, 'changeUserPassword');
    assert.equal(changeCall.result.success, true, 'changeUserPassword');
    assert.equal(changeCall.result.message, '密码已更新，请重新登录', 'changeUserPassword');
    assert.equal(changeCall.result.mustChangePassword, false, 'changeUserPassword');

    const logoutCall = calls.find((item) => item.name === 'logout');
    assert.deepEqual(logoutCall.data, {}, 'logout');
    assert.equal(logoutCall.result.success, false, 'logout 发生在会话已被改密结束之后');
    assert.equal(logoutCall.result.code, 'UNAUTHENTICATED', 'session.endSession');

    const stored = cloud.tables.users.get(person._id);
    assert.equal(stored.authVersion, 1, 'password.nextAuthVersion');
    assert.equal(stored.mustChangePassword, false, 'changeUserPassword');
    assert.equal(Object.hasOwn(stored, 'temporaryPasswordExpiresAt'), false, 'changeUserPassword');
    assert.equal(Object.hasOwn(stored, 'password'), false, 'changeUserPassword');
    assert.notEqual(stored.passwordHash, people.temp.passwordHash, 'password.hashPassword');
    assert.equal(cloud.tables.auth_sessions.size, 0, 'session.endSession');

    const ended = await client.callCloud('getSession', {});
    assert.equal(ended.success, false, 'getSession');
    assert.equal(ended.code, 'UNAUTHENTICATED', 'session.resolveActor');

    await cloud.database().collection('auth_sessions').add({
      data: {
        openid,
        userId: person._id,
        authVersion: 0,
        issuedAt: Date.now(),
        expiresAt: Date.now() + 60 * 60 * 1000,
        temporary: false
      }
    });
    const stale = await client.callCloud('getSession', {});
    assert.equal(stale.success, false, 'session.resolveActor 旧 authVersion');
    assert.equal(stale.code, 'UNAUTHENTICATED', 'session');
    assert.equal(cloud.tables.auth_sessions.size, 0, 'session 旧会话应被删除');

    const oldLogin = await client.callCloud('userLogin', client.buildLoginRequest(loginInput));
    assert.equal(oldLogin.success, false, 'userLogin');
    assert.equal(oldLogin.code, 'INVALID_CREDENTIALS', 'password.verifyPassword');

    const againInput = {
      loginType: 'studentId',
      phone: person.phone,
      studentId: person.studentId,
      password: NEW_PASSWORD
    };
    assert.equal(client.validateLoginInput(againInput).ok, true, 'utils/session validateLoginInput');
    const again = await flow.login(againInput);
    assert.equal(again.ok, true, 'userLogin');
    assert.equal(again.mustChangePassword, false, 'userLogin');
    assert.equal(again.view, 'enter', 'utils/session');
    assert.equal(again.navigate, '/pages/student/home/home', 'utils/session');
    assert.equal(again.user.role, 'student', 'userLogin');
    assert.equal(again.user.mustChangePassword, false, 'userLogin');
    assert.equal(Object.hasOwn(again.user, 'passwordHash'), false, 'guard sanitizeResult');

    const resumed = await flow.restore();
    assert.equal(resumed.ok, true, 'getSession');
    assert.equal(resumed.mustChangePassword, false, 'getSession');
    assert.equal(resumed.navigate, '/pages/student/home/home', 'utils/session');
    const freshSessions = [...cloud.tables.auth_sessions.values()];
    assert.equal(freshSessions.length, 1, 'session.issueSession');
    assert.equal(freshSessions[0].authVersion, 1, 'session');
    assert.equal(freshSessions[0].temporary, false, 'session');
    assert.equal(freshSessions[0].openid, openid, 'session');
  });
});
