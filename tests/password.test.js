'use strict';

const { describe, test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const Module = require('node:module');
const crypto = require('node:crypto');

const originalResolve = Module._resolveFilename;
const originalNow = Date.now;
const originalEqual = crypto.timingSafeEqual;
const { copySharedSources } = require('../scripts/prepare-cloud.js');
const passwordPath = path.resolve(__dirname, '../server/shared/password.js');
const repoRoot = path.resolve(__dirname, '..');
const sharedDir = path.join(repoRoot, 'server', 'shared');
const ownedFunctions = [
  'userLogin',
  'changeUserPassword',
  'resetUserPassword',
  'addUser',
  'batchImportUsers',
  'userRegister',
  'resetStudentPassword',
  'login',
  'generateVerificationCode',
  'verifyCode'
];
for (const name of ownedFunctions) {
  copySharedSources(sharedDir, path.join(repoRoot, 'cloudfunctions', name, '_shared'));
}

const fakeSdk = path.resolve(__dirname, '__wx_server_sdk_mock__.js');
const fakeScope = path.resolve(__dirname, '__scope_stub__.js');
const fakeXlsx = path.resolve(__dirname, '__xlsx_mock__.js');

const state = {
  openid: 'openid-test',
  dbCalls: 0,
  userQueries: [],
  importRows: [],
  xlsxReads: 0
};

const tables = {
  users: new Map(),
  auth_attempts: new Map(),
  auth_sessions: new Map()
};
let seq = 1;

function matches(doc, query) {
  for (const key of Object.keys(query || {})) {
    const expected = query[key];
    const actual = doc[key];
    if (expected && typeof expected === 'object' && expected.__op === 'in') {
      if (!expected.values.includes(actual)) return false;
    } else if (actual !== expected) return false;
  }
  return true;
}

function collection(name) {
  if (!tables[name]) tables[name] = new Map();
  return {
    where(query) {
      if (name === 'users') state.userQueries.push(query);
      let max = 100;
      const api = {
        limit(count) {
          max = count;
          return api;
        },
        field() {
          return api;
        },
        async get() {
          const data = [];
          for (const doc of tables[name].values()) {
            if (matches(doc, query) && data.length < max) data.push({ ...doc });
          }
          return { data };
        }
      };
      return api;
    },
    doc(id) {
      return {
        async get() {
          const doc = tables[name].get(id);
          if (!doc) {
            const error = new Error('document not found');
            throw error;
          }
          return { data: { ...doc } };
        },
        async update({ data }) {
          const doc = tables[name].get(id);
          if (!doc) throw new Error('document not found');
          for (const [key, value] of Object.entries(data || {})) {
            if (value && typeof value === 'object' && value.__op === 'remove') delete doc[key];
            else doc[key] = value;
          }
          return { stats: { updated: 1 } };
        },
        async remove() {
          tables[name].delete(id);
          return { stats: { removed: 1 } };
        }
      };
    },
    async add({ data }) {
      const id = data && typeof data._id === 'string' ? data._id : `id_${seq++}`;
      const doc = { ...data, _id: id };
      tables[name].set(id, doc);
      return { _id: id };
    }
  };
}

const db = {
  collection,
  command: {
    in(values) {
      return { __op: 'in', values: [...values] };
    },
    remove() {
      return { __op: 'remove' };
    }
  },
  serverDate() {
    return new Date();
  }
};

const cloud = {
  DYNAMIC_CURRENT_ENV: 'test-env',
  init() {},
  database() {
    state.dbCalls += 1;
    return db;
  },
  getWXContext() {
    return { OPENID: state.openid, UNIONID: 'union-test' };
  }
};

const xlsx = {
  read() {
    state.xlsxReads += 1;
    return { SheetNames: ['Sheet1'], Sheets: { Sheet1: {} } };
  },
  utils: {
    sheet_to_json() {
      return state.importRows;
    }
  }
};

function seed(filename, exports) {
  const module = new Module(filename);
  module.filename = filename;
  module.loaded = true;
  module.exports = exports;
  require.cache[filename] = module;
}

seed(fakeSdk, cloud);
seed(fakeScope, {
  async scopeEvent(name, event) {
    return { ...event, scoped: name };
  }
});
seed(fakeXlsx, xlsx);
Module._resolveFilename = function resolve(request, parent, isMain, options) {
  if (request === 'wx-server-sdk') return fakeSdk;
  if (request === './scope' || request === './scope.js') return fakeScope;
  if (request === 'xlsx') return fakeXlsx;
  return originalResolve.call(this, request, parent, isMain, options);
};

const password = require(passwordPath);
const userLogin = require('../cloudfunctions/userLogin/index.js');
const changeUserPassword = require('../cloudfunctions/changeUserPassword/index.js');
const resetUserPassword = require('../cloudfunctions/resetUserPassword/index.js');
const addUser = require('../cloudfunctions/addUser/index.js');
const batchImportUsers = require('../cloudfunctions/batchImportUsers/index.js');
const userRegister = require('../cloudfunctions/userRegister/index.js');
const legacyLogin = require('../cloudfunctions/login/index.js');
const resetStudentPassword = require('../cloudfunctions/resetStudentPassword/index.js');
const generateVerificationCode = require('../cloudfunctions/generateVerificationCode/index.js');
const verifyCode = require('../cloudfunctions/verifyCode/index.js');

const realSession = require('../server/shared/session.js');
const admin = {
  _id: 'admin-1',
  role: 'admin',
  status: 'active',
  mustChangePassword: false,
  authVersion: 0,
  name: '管理员',
  phone: '13900000000'
};
const spoofActor = { _id: 'spoof-admin', role: 'admin', status: 'active', mustChangePassword: false };

function call(fn, event) {
  return fn.main(event, {}, spoofActor);
}

async function signIn(user, openid = `wx-${user._id}`) {
  state.openid = openid;
  await realSession.issueSession(cloud, user);
  return openid;
}

function sessionsFor(openid) {
  return [...tables.auth_sessions.values()].filter((row) => row.openid === openid);
}

function resetState() {
  for (const table of Object.values(tables)) table.clear();
  seq = 1;
  state.openid = 'openid-test';
  state.dbCalls = 0;
  state.userQueries = [];
  state.importRows = [];
  state.xlsxReads = 0;
  Date.now = originalNow;
  crypto.timingSafeEqual = originalEqual;
}

async function addRecord(data) {
  return db.collection('users').add({ data });
}

describe('账号口令', { concurrency: false, timeout: 180000 }, () => {
  beforeEach(() => {
    resetState();
  });

  afterEach(() => {
    Date.now = originalNow;
    crypto.timingSafeEqual = originalEqual;
  });

  test('哈希使用固定 scrypt 参数、独立盐，并且能校验', async () => {
    const plain = 'correct-horse';
    const first = await password.hashPassword(plain);
    const second = await password.hashPassword(plain);
    assert.equal(first.includes(plain), false);
    assert.notEqual(first, second);
    for (const hash of [first, second]) {
      const parts = hash.split('$');
      assert.deepEqual(parts.slice(0, 5), ['scrypt', '32768', '8', '3', '32']);
      assert.equal(Buffer.from(parts[5], 'base64url').length, 16);
      assert.equal(Buffer.from(parts[6], 'base64url').length, 32);
      assert.equal(await password.verifyPassword(plain, hash), true);
    }
    assert.equal(await password.verifyPassword('other-horse', first), false);
    assert.equal(await password.verifyPassword(plain, first.replace('$32768$', '$16384$')), false);
    assert.equal(await password.verifyPassword(plain, '1234567890'), false);
    assert.equal(await password.verifyPassword(plain, null), false);
  });

  test('校验走 timingSafeEqual，并拒绝超短、超长和非字符串口令', async () => {
    let compared = 0;
    crypto.timingSafeEqual = function timingSafeEqual(left, right) {
      compared += 1;
      return originalEqual(left, right);
    };
    const hash = await password.hashPassword('long-enough');
    assert.equal(await password.verifyPassword('long-enough', hash), true);
    assert.equal(await password.verifyPassword('long-enough', 'scrypt$1$1$1$1$aa$bb'), false);
    assert.ok(compared >= 2);
    await assert.rejects(() => password.hashPassword('short'), { code: 'PASSWORD_POLICY' });
    await assert.rejects(() => password.hashPassword('a'.repeat(129)), { code: 'PASSWORD_POLICY' });
    await assert.rejects(() => password.hashPassword(12345678901), { code: 'PASSWORD_POLICY' });
    assert.equal(password.passwordPolicyMessage('a'.repeat(10)), '');
    assert.equal(password.passwordPolicyMessage('a'.repeat(128)), '');
  });

  test('临时口令是高熵随机值，24 小时后到期，版本号按整数递增', () => {
    const first = password.generateTemporaryPassword();
    const second = password.generateTemporaryPassword();
    assert.notEqual(first, second);
    assert.match(first, /^[A-Za-z0-9_-]{24}$/);
    assert.equal(password.passwordPolicyMessage(first), '');
    assert.equal(password.temporaryPasswordDeadline(1000), 1000 + 24 * 60 * 60 * 1000);
    assert.equal(password.nextAuthVersion({ authVersion: 0 }), 1);
    assert.equal(password.nextAuthVersion({ authVersion: 4 }), 5);
    assert.equal(password.nextAuthVersion({}), 1);
  });

  test('手机号登录建立当前 OPENID 的会话，且不回传口令', async () => {
    state.openid = 'wx-user-a';
    const passwordHash = await password.hashPassword('student-pass');
    await addRecord({
      _id: 'student-1',
      role: 'student',
      status: 'active',
      phone: '13800138000',
      studentId: 'S10001',
      teacherId: 'T100',
      name: '学生甲',
      passwordHash,
      authVersion: 0,
      mustChangePassword: false
    });
    const result = await call(userLogin, {
      phone: '13800138000',
      password: 'student-pass',
      actor: { role: 'admin' }
    });
    assert.equal(result.success, true);
    assert.equal(result.mustChangePassword, false);
    assert.equal(result.data.role, 'student');
    assert.equal(result.data.userId, 'student-1');
    const sessions = sessionsFor('wx-user-a');
    assert.equal(sessions.length, 1);
    assert.equal(sessions[0].openid, 'wx-user-a');
    assert.equal(sessions[0].userId, 'student-1');
    assert.equal(sessions[0].passwordHash, undefined);
    assert.equal(result.data.password, undefined);
    assert.equal(result.data.passwordHash, undefined);
    assert.equal(JSON.stringify(result).includes('student-pass'), false);
    assert.equal(JSON.stringify(result).includes(passwordHash), false);
    assert.equal(JSON.stringify(sessions[0]).includes(passwordHash), false);
  });

  test('辅导员工号不会登录到引用该工号的学生', async () => {
    const teacherHash = await password.hashPassword('teacher-pass');
    const studentHash = await password.hashPassword('student-pass');
    await addRecord({
      _id: 'teacher-1',
      role: 'teacher',
      status: '正常',
      phone: '13800138001',
      studentId: 'T100',
      teacherId: 'T100',
      passwordHash: teacherHash,
      authVersion: 2,
      mustChangePassword: false
    });
    await addRecord({
      _id: 'student-2',
      role: 'student',
      status: 'active',
      phone: '13800138002',
      studentId: 'S100',
      teacherId: 'T100',
      passwordHash: studentHash,
      authVersion: 0
    });
    const result = await call(userLogin, { studentId: 'T100', password: 'teacher-pass' });
    assert.equal(result.success, true);
    assert.equal(result.data._id, 'teacher-1');
    assert.equal(result.data.role, 'teacher');
    const student = await call(userLogin, { studentId: 'S100', password: 'student-pass' });
    assert.equal(student.success, true);
    assert.equal(student.data._id, 'student-2');
    assert.equal(state.userQueries.some((query) => query.role === 'student' && query.teacherId), false);
    assert.equal(state.userQueries.some((query) => query.teacherId && !query.role), false);
  });

  test('查询对象、数组和多字段会被拒绝，且不查询用户表', async () => {
    await call(userLogin, { phone: { $gt: '' }, password: 'student-pass' });
    await call(userLogin, { studentId: ['S100'], password: 'student-pass' });
    await call(userLogin, { phone: '13800138000', studentId: 'S100', password: 'student-pass' });
    assert.equal(state.userQueries.length, 0);
  });

  test('未知账号、错误口令和旧明文使用同一句失败提示', async () => {
    await addRecord({
      _id: 'legacy-1',
      role: 'student',
      status: 'active',
      phone: '13800138003',
      password: '1234567890'
    });
    const missing = await call(userLogin, { phone: '13800138009', password: 'student-pass' });
    const legacy = await call(userLogin, { phone: '13800138003', password: '1234567890' });
    const wrong = await call(userLogin, { phone: '13800138003', password: 'student-pass' });
    assert.deepEqual(
      [missing.code, legacy.code, wrong.code],
      ['INVALID_CREDENTIALS', 'INVALID_CREDENTIALS', 'INVALID_CREDENTIALS']
    );
    assert.equal(missing.message, legacy.message);
    assert.equal(legacy.message, wrong.message);
    assert.equal(tables.users.get('legacy-1').password, '1234567890');
    const blob = JSON.stringify([...tables.auth_attempts.values()]);
    assert.equal(blob.includes('13800138003'), false);
    assert.equal(blob.includes('1234567890'), false);
    assert.equal(blob.includes('student-pass'), false);
  });

  test('连续失败 5 次后临时锁定，窗口过后可以恢复', async () => {
    let now = 1_700_000_000_000;
    Date.now = () => now;
    const passwordHash = await password.hashPassword('student-pass');
    await addRecord({
      _id: 'student-3',
      role: 'student',
      status: 'active',
      phone: '13800138004',
      passwordHash,
      authVersion: 0
    });
    for (let attempt = 0; attempt < 4; attempt += 1) {
      const failed = await call(userLogin, { phone: '13800138004', password: 'wrong-password' });
      assert.equal(failed.code, 'INVALID_CREDENTIALS');
    }
    const fifth = await call(userLogin, { phone: '13800138004', password: 'wrong-password' });
    assert.equal(fifth.code, 'RATE_LIMITED');
    const queriesBefore = state.userQueries.length;
    const locked = await call(userLogin, { phone: '13800138004', password: 'student-pass' });
    assert.equal(locked.code, 'RATE_LIMITED');
    assert.equal(state.userQueries.length, queriesBefore);
    now += 15 * 60 * 1000 + 1;
    const restored = await call(userLogin, { phone: '13800138004', password: 'student-pass' });
    assert.equal(restored.success, true);
  });

  test('未激活且无哈希的导入账号不会暴露账号状态', async () => {
    await addRecord({
      _id: 'pending-1',
      role: 'student',
      status: '未激活',
      phone: '13800138005',
      mustChangePassword: true,
      authVersion: 0
    });
    const result = await call(userLogin, { phone: '13800138005', password: 'student-pass' });
    assert.equal(result.code, 'INVALID_CREDENTIALS');
    assert.equal(result.message, '账号或密码错误');
  });

  test('临时口令过期、停用账号和非微信环境会按约定拒绝', async () => {
    let now = 1_700_000_000_000;
    Date.now = () => now;
    const passwordHash = await password.hashPassword('temp-password-1');
    await addRecord({
      _id: 'temp-1',
      role: 'teacher',
      status: 'active',
      teacherId: 'T200',
      passwordHash,
      mustChangePassword: true,
      temporaryPasswordExpiresAt: now + 1000,
      authVersion: 1
    });
    now += 1001;
    const expired = await call(userLogin, { studentId: 'T200', password: 'temp-password-1' });
    assert.equal(expired.code, 'TEMPORARY_PASSWORD_EXPIRED');
    await addRecord({
      _id: 'banned-1',
      role: 'student',
      status: '禁用',
      phone: '13800138006',
      passwordHash,
      authVersion: 0
    });
    const banned = await call(userLogin, { phone: '13800138006', password: 'temp-password-1' });
    assert.equal(banned.code, 'FORBIDDEN');
    const callsBefore = state.dbCalls;
    state.openid = '';
    const noWx = await call(userLogin, { phone: '13800138006', password: 'temp-password-1' });
    assert.equal(noWx.code, 'UNAUTHENTICATED');
    assert.equal(state.dbCalls, callsBefore);
  });

  test('用户只能修改自己的口令，成功后旧会话和旧口令失效', async () => {
    const currentHash = await password.hashPassword('current-pass');
    const self = {
      _id: 'self-1',
      role: 'student',
      status: 'active',
      phone: '13900139000',
      password: '1234567890',
      passwordHash: currentHash,
      authVersion: 3,
      mustChangePassword: true,
      temporaryPasswordExpiresAt: Date.now() + 24 * 60 * 60 * 1000
    };
    await addRecord(self);
    await addRecord({
      _id: 'other-1',
      role: 'teacher',
      status: 'active',
      passwordHash: currentHash,
      authVersion: 1
    });
    const openid = await signIn(self);
    const reused = await call(changeUserPassword, {
      userId: 'other-1',
      currentPassword: 'current-pass',
      newPassword: 'current-pass'
    });
    assert.equal(reused.success, false);
    assert.equal(reused.message, '新密码不能与当前密码相同');
    assert.equal(tables.users.get('other-1').authVersion, 1);

    const changed = await call(changeUserPassword, {
      userId: 'other-1',
      actor: { _id: 'other-1', role: 'admin' },
      currentPassword: 'current-pass',
      newPassword: 'brand-new-pass'
    });
    assert.equal(changed.success, true);
    assert.equal(changed.mustChangePassword, false);
    assert.equal(sessionsFor(openid).length, 0);
    const stored = tables.users.get('self-1');
    assert.equal(stored.authVersion, 4);
    assert.equal(stored.mustChangePassword, false);
    assert.equal(Object.prototype.hasOwnProperty.call(stored, 'password'), false);
    assert.equal(Object.prototype.hasOwnProperty.call(stored, 'temporaryPasswordExpiresAt'), false);
    assert.equal(await password.verifyPassword('current-pass', stored.passwordHash), false);
    assert.equal(await password.verifyPassword('brand-new-pass', stored.passwordHash), true);
    assert.equal(tables.users.get('other-1').authVersion, 1);

    const oldLogin = await call(userLogin, { phone: '13900139000', password: 'current-pass' });
    assert.equal(oldLogin.code, 'INVALID_CREDENTIALS');
    const newLogin = await call(userLogin, { phone: '13900139000', password: 'brand-new-pass' });
    assert.equal(newLogin.success, true);
    assert.equal(newLogin.mustChangePassword, false);
    assert.equal(newLogin.data.userId, 'self-1');
  });

  test('没有会话或账号停用时不能改密，明文旧口令也不能当作当前口令', async () => {
    const self = {
      _id: 'self-2',
      role: 'student',
      status: 'active',
      authVersion: 0,
      mustChangePassword: false,
      password: '1234567890'
    };
    await addRecord(self);
    const missing = await call(changeUserPassword, {
      currentPassword: '1234567890',
      newPassword: 'brand-new-pass',
      actor: { _id: 'self-2', role: 'student', status: 'active' }
    });
    assert.equal(missing.code, 'UNAUTHENTICATED');
    await signIn(self);
    const rejected = await call(changeUserPassword, {
      currentPassword: '1234567890',
      newPassword: 'brand-new-pass',
      actor: { _id: 'spoof-admin', role: 'admin' }
    });
    assert.equal(rejected.message, '当前密码不正确');
    assert.equal(tables.users.get('self-2').password, '1234567890');
  });

  test('管理员重置只发放临时口令，并清理旧明文、激活未开通账号', async () => {
    let now = 1_800_000_000_000;
    Date.now = () => now;
    await addRecord(admin);
    await addRecord({
      _id: 'import-1',
      role: 'student',
      status: '未激活',
      phone: '13800138007',
      studentId: 'S300',
      password: '123456',
      authVersion: 0
    });
    await signIn(admin);
    const result = await call(resetUserPassword, {
      userId: 'import-1',
      resetType: 'default',
      customPassword: '1234567890abc',
      password: 'abcdefghijk',
      actor: spoofActor
    });
    assert.equal(result.success, true);
    assert.equal(typeof result.data.temporaryPassword, 'string');
    assert.equal(result.data.temporaryPasswordExpiresAt, now + password.TEMP_PASSWORD_TTL_MS);
    assert.equal(result.newPassword, undefined);
    const stored = tables.users.get('import-1');
    assert.equal(stored.status, 'active');
    assert.equal(stored.authVersion, 1);
    assert.equal(stored.mustChangePassword, true);
    assert.equal(Object.prototype.hasOwnProperty.call(stored, 'password'), false);
    assert.equal(await password.verifyPassword(result.data.temporaryPassword, stored.passwordHash), true);
    assert.equal(await password.verifyPassword('1234567890abc', stored.passwordHash), false);
    assert.equal(await password.verifyPassword('123456', stored.passwordHash), false);
    assert.equal(sessionsFor('wx-admin-1').length, 1);

    state.openid = 'wx-import-login';
    const login = await call(userLogin, {
      studentId: 'S300',
      password: result.data.temporaryPassword
    });
    assert.equal(login.success, true);
    assert.equal(login.mustChangePassword, true);
    assert.equal(login.data.userId, 'import-1');
  });

  test('非管理员、自定义口令和停用状态不能被重置绕过', async () => {
    const teacherUser = {
      _id: 'teacher-9',
      role: 'teacher',
      status: 'active',
      mustChangePassword: false,
      authVersion: 0,
      phone: '13900000009'
    };
    await addRecord(admin);
    await addRecord(teacherUser);
    await addRecord({
      _id: 'banned-2',
      role: 'teacher',
      status: '禁用',
      teacherId: 'T300',
      authVersion: 2
    });
    await signIn(teacherUser);
    const teacher = await call(resetUserPassword, {
      userId: 'banned-2',
      actor: { _id: 'admin-1', role: 'admin' }
    });
    assert.equal(teacher.code, 'FORBIDDEN');
    assert.equal(tables.users.get('banned-2').authVersion, 2);

    await signIn(admin);
    tables.users.get('admin-1').mustChangePassword = true;
    const mustChange = await call(resetUserPassword, { userId: 'banned-2' });
    assert.equal(mustChange.code, 'PASSWORD_CHANGE_REQUIRED');
    tables.users.get('admin-1').mustChangePassword = false;

    const badId = await call(resetUserPassword, { userId: { $gt: '' } });
    assert.equal(badId.message, '用户参数不正确');
    assert.equal(state.userQueries.length, 0);
    const reset = await call(resetUserPassword, {
      userId: 'banned-2',
      customPassword: '1234567890abc'
    });
    assert.equal(tables.users.get('banned-2').status, '禁用');
    assert.equal(tables.users.get('banned-2').authVersion, 3);
    const login = await call(userLogin, {
      studentId: 'T300',
      password: reset.data.temporaryPassword
    });
    assert.equal(login.code, 'FORBIDDEN');

    await addRecord({ _id: 'locked-1', role: 'student', status: '锁定', phone: '13800138201', authVersion: 1 });
    await addRecord({ _id: 'inactive-1', role: 'student', status: 'inactive', phone: '13800138202', authVersion: 1 });
    await addRecord({
      _id: 'pending-1',
      role: 'student',
      status: 'pending',
      phone: '13800138203',
      studentId: 'P300',
      authVersion: 4
    });
    const locked = await call(resetUserPassword, { userId: 'locked-1' });
    const inactive = await call(resetUserPassword, { userId: 'inactive-1' });
    const pending = await call(resetUserPassword, { userId: 'pending-1' });
    assert.equal(locked.success, true);
    assert.equal(inactive.success, true);
    assert.equal(pending.success, true);
    assert.equal(tables.users.get('locked-1').status, '锁定');
    assert.equal(tables.users.get('locked-1').authVersion, 2);
    assert.equal(tables.users.get('inactive-1').status, 'inactive');
    assert.equal(tables.users.get('inactive-1').authVersion, 2);
    assert.equal(tables.users.get('pending-1').status, 'active');
    assert.equal(tables.users.get('pending-1').authVersion, 5);
    state.openid = 'wx-locked-login';
    const lockedLogin = await call(userLogin, {
      phone: '13800138201',
      password: locked.data.temporaryPassword
    });
    assert.equal(lockedLogin.code, 'FORBIDDEN');
    state.openid = 'wx-pending-login';
    const pendingLogin = await call(userLogin, {
      studentId: 'P300',
      password: pending.data.temporaryPassword
    });
    assert.equal(pendingLogin.success, true);
    assert.equal(pendingLogin.mustChangePassword, true);
    assert.equal(pendingLogin.data.userId, 'pending-1');
  });

  test('管理员添加用户时写入临时口令哈希，忽略调用方提供的口令和权限身份', async () => {
    const teacherUser = {
      _id: 'teacher-9',
      role: 'teacher',
      status: 'active',
      mustChangePassword: false,
      authVersion: 0,
      phone: '13900000009'
    };
    await addRecord(admin);
    await addRecord(teacherUser);
    await signIn(admin);
    const created = await call(addUser, {
      name: '新学生',
      phone: '13800138008',
      role: 'student',
      studentId: 'S800',
      teacherId: 'counselor-doc',
      teacherName: '辅导员乙',
      department: '计算机学院',
      password: '1234567890',
      passwordHash: 'scrypt$injected',
      status: '正常',
      operatorId: 'teacher-9',
      actor: spoofActor
    });
    assert.equal(created.success, true);
    assert.match(created.data.temporaryPassword, /^[A-Za-z0-9_-]{24}$/);
    const stored = tables.users.get(created.userId);
    assert.equal(stored.status, 'active');
    assert.equal(stored.authVersion, 0);
    assert.equal(stored.mustChangePassword, true);
    assert.equal(stored.teacherId, 'counselor-doc');
    assert.equal(stored.department, '计算机学院');
    assert.equal(Object.prototype.hasOwnProperty.call(stored, 'password'), false);
    assert.equal(await password.verifyPassword(created.data.temporaryPassword, stored.passwordHash), true);
    assert.equal(await password.verifyPassword('1234567890', stored.passwordHash), false);
    assert.equal(JSON.stringify(stored).includes('大数据与软件工程学院'), false);

    await signIn(teacherUser);
    const denied = await call(addUser, {
      name: '越权',
      phone: '13800138018',
      role: 'admin',
      operatorId: 'admin-1',
      actor: admin
    });
    assert.equal(denied.code, 'FORBIDDEN');
    await signIn(admin);
    const duplicate = await call(addUser, {
      name: '重复',
      phone: '13800138008',
      role: 'student',
      studentId: 'S801'
    });
    assert.equal(duplicate.message, '该手机号已被注册');
  });

  test('批量导入不写密码，状态为未激活，并保留空学院', async () => {
    state.importRows = [
      {
        姓名: '张三',
        手机号: '13800138111',
        学号: '20210001',
        角色: '学生',
        状态: '正常',
        密码: '123456',
        学院: ''
      },
      {
        姓名: '李四',
        手机号: '13800138112',
        工号: 'T900',
        角色: '辅导员',
        学院: '计算机学院',
        密码: '123456'
      }
    ];
    const denied = await call(batchImportUsers, { fileData: 'Zg==', parseOnly: true, actor: spoofActor });
    assert.equal(denied.code, 'UNAUTHENTICATED');
    assert.equal(state.xlsxReads, 0);
    assert.equal(tables.users.size, 0);

    await addRecord(admin);
    await signIn(admin);
    const preview = await call(batchImportUsers, { fileData: 'Zg==', parseOnly: true });
    assert.equal(preview.success, true);
    assert.equal(preview.data[0].name, '张三');
    assert.equal(preview.data[1].role, '辅导员');
    assert.equal(tables.users.size, 1);

    const imported = await call(batchImportUsers, { fileData: 'Zg==' });
    assert.equal(imported.success, true);
    assert.equal(imported.importedCount, 2);
    const users = [...tables.users.values()].filter((user) => user._id !== 'admin-1');
    assert.equal(users.length, 2);
    for (const user of users) {
      assert.equal(user.status, '未激活');
      assert.equal(user.authVersion, 0);
      assert.equal(user.mustChangePassword, true);
      assert.equal(Object.prototype.hasOwnProperty.call(user, 'password'), false);
      assert.equal(Object.prototype.hasOwnProperty.call(user, 'passwordHash'), false);
      assert.equal(JSON.stringify(user).includes('123456'), false);
      assert.equal(JSON.stringify(user).includes('大数据与软件工程学院'), false);
    }
    const teacher = users.find((user) => user.role === 'teacher');
    assert.equal(teacher.department, '计算机学院');
    assert.equal(teacher.teacherId, 'T900');
    const student = users.find((user) => user.role === 'student');
    assert.equal(student.department, '');
  });

  test('旧注册、绕路登录、旧重置和核验码入口都明确失败且不写库', async () => {
    await addRecord({ _id: 'keep-1', role: 'student', password: '1234567890', status: 'active' });
    const calls = [
      call(userRegister, { phone: '13800138000', studentId: 'S1', realName: '甲', password: 'student-pass', role: 'admin' }),
      call(legacyLogin, { role: 'admin', userInfo: { nickName: '甲' } }),
      call(resetStudentPassword, { studentId: 'S1', newPassword: 'student-pass', actor: admin }),
      call(generateVerificationCode, {}),
      call(verifyCode, { code: '1234' })
    ];
    const results = await Promise.all(calls);
    for (const result of results) {
      assert.equal(result.success, false);
      assert.equal(result.code, 'FORBIDDEN');
      assert.equal(result.message, '该入口已停用');
    }
    assert.equal(state.dbCalls, 0);
    assert.equal(tables.users.get('keep-1').password, '1234567890');
    assert.equal(results.some((result) => JSON.stringify(result).includes('student-pass')), false);
    assert.equal(results.some((result) => JSON.stringify(result).includes('1234')), false);
  });
});
