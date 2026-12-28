'use strict';

const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('node:child_process');
const test = require('node:test');

const session = require('../server/shared/session');
const roles = require('../server/shared/roles');
const guard = require('../server/shared/guard');
const prepare = require('../scripts/prepare-cloud');

const ROOT = path.resolve(__dirname, '..');

function createCloud(options = {}) {
  const tables = { users: [], auth_sessions: [] };
  let sequence = 1;
  let openid = options.openid || '';
  let source = options.source == null ? 'wx_client' : options.source;
  let clock = options.now || 1700000000000;

  function rows(name) {
    if (!tables[name]) tables[name] = [];
    return tables[name];
  }

  function collection(name) {
    return {
      async add({ data }) {
        const doc = { ...data };
        if (!doc._id) doc._id = 'gen_' + sequence;
        sequence += 1;
        rows(name).push(doc);
        return { _id: doc._id };
      },
      doc(id) {
        return {
          async get() {
            const found = rows(name).find((row) => row._id === id);
            if (!found) throw new Error('document not found');
            return { data: { ...found } };
          },
          async update({ data }) {
            const found = rows(name).find((row) => row._id === id);
            if (!found) throw new Error('document not found');
            Object.assign(found, data);
            return { stats: { updated: 1 } };
          },
          async remove() {
            const index = rows(name).findIndex((row) => row._id === id);
            if (index >= 0) rows(name).splice(index, 1);
            return { stats: { removed: index >= 0 ? 1 : 0 } };
          }
        };
      },
      where(query) {
        const matched = () => rows(name).filter((row) => {
          return Object.keys(query || {}).every((key) => row[key] === query[key]);
        });
        return {
          async get() {
            return { data: matched().map((row) => ({ ...row })) };
          }
        };
      }
    };
  }

  return {
    tables,
    now() { return clock; },
    setNow(value) { clock = value; },
    setOpenId(value) { openid = value; },
    setSource(value) { source = value; },
    getWXContext() { return { OPENID: openid, SOURCE: source }; },
    database() { return { collection }; }
  };
}

function user(overrides = {}) {
  return {
    _id: 'user-1',
    role: 'student',
    status: 'active',
    authVersion: 0,
    phone: '13800138000',
    studentId: 'S1001',
    teacherId: '',
    name: '测试同学',
    dormitoryNumber: '3-201',
    building: '3',
    mustChangePassword: false,
    password: 'plain-secret',
    passwordHash: 'hash-secret',
    ...overrides
  };
}

async function seed(cloud, record) {
  await cloud.database().collection('users').add({ data: record });
  return record;
}

function allowScope() {
  return {
    async scopeEvent(name, event) {
      return { ...event, scoped: name };
    }
  };
}

const STUBS = new Map();
const STUB_KEY = Symbol.for('sturgeon.guard.test.stubs');
globalThis[STUB_KEY] = STUBS;

function loadGuard(options = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'guard-iso-'));
  fs.copyFileSync(path.join(ROOT, 'server/shared/guard.js'), path.join(dir, 'guard.js'));
  if (options.brokenDeps) {
    const broken = "'use strict';\nthrow new Error('missing shared module');\n";
    fs.writeFileSync(path.join(dir, 'session.js'), broken);
    fs.writeFileSync(path.join(dir, 'roles.js'), broken);
  } else {
    fs.copyFileSync(path.join(ROOT, 'server/shared/session.js'), path.join(dir, 'session.js'));
    fs.copyFileSync(path.join(ROOT, 'server/shared/roles.js'), path.join(dir, 'roles.js'));
  }
  if (options.scope) {
    STUBS.set(dir, options.scope);
    fs.writeFileSync(
      path.join(dir, 'scope.js'),
      `'use strict';\nmodule.exports = globalThis[Symbol.for('sturgeon.guard.test.stubs')].get(${JSON.stringify(dir)});\n`
    );
  }
  return require(path.join(dir, 'guard.js'));
}

test('可用状态只接受 active 和正常', () => {
  assert.equal(session.isActive(user()), true);
  assert.equal(session.isActive(user({ status: '正常' })), true);
  assert.equal(session.isActive(user({ status: ' Active ' })), true);
  for (const status of ['inactive', 'disabled', 'locked', 'deleted', '禁用', '锁定', '删除', '停用', '']) {
    assert.equal(session.isActive(user({ status })), false, status);
  }
  assert.equal(session.isActive(null), false);
});

test('公开资料只保留最小字段并兼容三种 id', () => {
  const profile = session.publicUser(user({
    realName: '李四',
    employeeId: 'T9',
    openid: 'secret-openid',
    temporaryPassword: 'temp',
    token: 'tok'
  }));
  assert.equal(profile._id, 'user-1');
  assert.equal(profile.id, 'user-1');
  assert.equal(profile.userId, 'user-1');
  assert.equal(profile.realName, '李四');
  assert.equal(profile.phone, '13800138000');
  assert.equal(profile.dormitoryNumber, '3-201');
  assert.equal(profile.password, undefined);
  assert.equal(profile.passwordHash, undefined);
  assert.equal(profile.openid, undefined);
  assert.equal(profile.temporaryPassword, undefined);
  assert.equal(profile.token, undefined);
  assert.equal(session.publicUser(null), null);
  assert.equal(session.publicUser({ id: 'legacy', role: 'teacher' }).userId, 'legacy');
});

test('没有可信 OPENID 时不能建立或恢复会话', async () => {
  const cloud = createCloud();
  await seed(cloud, user());
  await assert.rejects(session.issueSession(cloud, user()), (error) => error.code === 'UNAUTHENTICATED');
  assert.equal(await session.resolveActor(cloud), null);
  assert.equal(await session.endSession(cloud), false);
});

test('普通会话维持 12 小时，并且不保存密码', async () => {
  const cloud = createCloud({ openid: 'openid-a' });
  await seed(cloud, user());
  const issued = await session.issueSession(cloud, user());
  assert.equal(issued.expiresAt, cloud.now() + session.SESSION_TTL_MS);
  assert.equal(issued.temporary, false);
  assert.equal(issued.authVersion, 0);
  const stored = cloud.tables.auth_sessions[0];
  assert.equal(stored.password, undefined);
  assert.equal(stored.passwordHash, undefined);
  assert.equal(stored.openid, 'openid-a');

  cloud.setNow(issued.expiresAt - 1);
  const actor = await session.resolveActor(cloud);
  assert.equal(actor._id, 'user-1');
  assert.equal(actor.phone, '13800138000');
  assert.equal(actor.studentId, 'S1001');
  assert.equal(actor.dormitoryNumber, '3-201');
  assert.equal(actor.password, undefined);
  assert.equal(actor.passwordHash, undefined);

  cloud.setNow(issued.expiresAt);
  assert.equal(await session.resolveActor(cloud), null);
});

test('临时会话不超过 15 分钟，也不超过临时凭据期限', async () => {
  const cloud = createCloud({ openid: 'openid-a' });
  const longLived = user({
    mustChangePassword: true,
    temporaryPasswordExpiresAt: cloud.now() + 60 * 60 * 1000
  });
  await seed(cloud, longLived);
  const longIssued = await session.issueSession(cloud, longLived);
  assert.equal(longIssued.temporary, true);
  assert.equal(longIssued.expiresAt, cloud.now() + session.TEMP_SESSION_TTL_MS);

  const deadline = cloud.now() + 5 * 60 * 1000;
  const shortLived = user({
    _id: 'user-2',
    mustChangePassword: true,
    temporaryPasswordExpiresAt: deadline
  });
  await seed(cloud, shortLived);
  cloud.setOpenId('openid-b');
  const shortIssued = await session.issueSession(cloud, shortLived);
  assert.equal(shortIssued.expiresAt, deadline);
  cloud.setNow(deadline);
  assert.equal(await session.resolveActor(cloud), null);

  cloud.setOpenId('openid-c');
  const expired = user({
    _id: 'user-3',
    mustChangePassword: true,
    temporaryPasswordExpiresAt: cloud.now() - 1
  });
  await seed(cloud, expired);
  await assert.rejects(session.issueSession(cloud, expired), (error) => error.code === 'FORBIDDEN');
});

test('同一账号只保留一条当前会话', async () => {
  const cloud = createCloud({ openid: 'openid-a' });
  const first = user();
  const second = user({ _id: 'user-2', role: 'teacher', teacherId: 'T2' });
  await seed(cloud, first);
  await seed(cloud, second);
  await session.issueSession(cloud, first);
  cloud.setOpenId('openid-b');
  await session.issueSession(cloud, first);
  cloud.setOpenId('openid-a');
  assert.equal(await session.resolveActor(cloud), null);
  cloud.setOpenId('openid-b');
  assert.equal((await session.resolveActor(cloud))._id, 'user-1');

  await session.issueSession(cloud, second);
  assert.equal((await session.resolveActor(cloud))._id, 'user-2');
  assert.equal(cloud.tables.auth_sessions.length, 1);
});

test('版本、状态和角色变化会立即使会话失效', async () => {
  const cloud = createCloud({ openid: 'openid-a' });
  await seed(cloud, user({ authVersion: '0' }));
  await session.issueSession(cloud, user({ authVersion: '0' }));
  assert.equal((await session.resolveActor(cloud)).authVersion, '0');

  await cloud.database().collection('users').doc('user-1').update({ data: { authVersion: 1 } });
  assert.equal(await session.resolveActor(cloud), null);

  await cloud.database().collection('users').doc('user-1').update({
    data: { authVersion: 1, status: '锁定' }
  });
  await session.issueSession(cloud, user({ authVersion: 1, status: 'active', role: 'student' })).catch(() => {});
  await cloud.database().collection('users').doc('user-1').update({ data: { status: 'active', authVersion: 1 } });
  await session.issueSession(cloud, user({ authVersion: 1 }));
  await cloud.database().collection('users').doc('user-1').update({ data: { role: 'guest' } });
  assert.equal(await session.resolveActor(cloud), null);

  await cloud.database().collection('users').doc('user-1').update({ data: { role: 'student' } });
  await session.issueSession(cloud, user({ authVersion: 1 }));
  cloud.tables.users.splice(0, cloud.tables.users.length);
  assert.equal(await session.resolveActor(cloud), null);
});

test('停用、未声明和缺少共享模块时都不执行业务', async () => {
  const cloud = createCloud({ openid: 'openid-a' });
  await seed(cloud, user({ role: 'admin', _id: 'admin-1' }));
  await session.issueSession(cloud, user({ role: 'admin', _id: 'admin-1' }));
  let calls = 0;
  const handler = async () => {
    calls += 1;
    return { success: true };
  };
  assert.equal(guard.protect.length, 3);
  const retired = await guard.protect('login', cloud, handler)({}, {});
  const retiredDirectory = await guard.protect('getSystemStats', cloud, handler)({}, {});
  const unknown = await guard.protect('notARealFunction', cloud, handler)({}, {});
  const closed = await loadGuard({ brokenDeps: true }).protect('userLogin', cloud, handler)({}, {});
  assert.equal(retired.code, 'FORBIDDEN');
  assert.equal(retired.message, '该入口已停用');
  assert.equal(retiredDirectory.code, 'FORBIDDEN');
  assert.equal(retiredDirectory.message, '该入口已停用');
  assert.equal(unknown.code, 'FORBIDDEN');
  assert.equal(unknown.message, '没有权限执行此操作');
  assert.equal(closed.code, 'UNAUTHENTICATED');
  for (const [name, policy] of Object.entries(roles.POLICIES)) {
    if (policy.kind !== 'retired') continue;
    const result = await guard.protect(name, cloud, handler)({ role: 'admin' }, {});
    assert.equal(result.code, 'FORBIDDEN', name);
    assert.equal(result.message, '该入口已停用', name);
  }
  assert.equal(calls, 0);
});

test('登录不读取客户端身份，返回值里的密码会被去掉', async () => {
  const cloud = createCloud();
  const original = { phone: '13800138000', password: 'secret', actor: { role: 'admin' } };
  let seen;
  const wrapped = guard.protect('userLogin', cloud, async (event, context, actor) => {
    seen = { event, actor };
    return {
      success: true,
      data: {
        name: '测试',
        password: 'secret',
        passwordHash: 'hash',
        temporaryPassword: 'not-here',
        profile: { token: 'tok' }
      }
    };
  });
  const result = await wrapped(original, { source: 'client' });
  assert.equal(seen.actor, null);
  assert.equal(seen.event.actor, undefined);
  assert.equal(seen.event.password, 'secret');
  assert.equal(original.actor.role, 'admin');
  assert.equal(result.data.password, undefined);
  assert.equal(result.data.passwordHash, undefined);
  assert.equal(result.data.profile.token, undefined);
  assert.equal(result.data.name, '测试');
});

test('改密前只放行会话函数，角色以会话用户为准', async () => {
  const cloud = createCloud({ openid: 'openid-a' });
  const student = user({ mustChangePassword: true, temporaryPasswordExpiresAt: cloud.now() + 10 * 60 * 1000 });
  await seed(cloud, student);
  await session.issueSession(cloud, student);
  let changeSeen;
  const allowed = await guard.protect('changeUserPassword', cloud, async (event, context, actor) => {
    changeSeen = { event, actor };
    return { success: true };
  })({
    currentPassword: 'temporary-1',
    newPassword: 'fresh-password',
    actor: { role: 'admin', _id: 'other' },
    operatorId: 'fake'
  }, {});
  assert.equal(allowed.success, true);
  assert.equal(changeSeen.actor._id, 'user-1');
  assert.equal(changeSeen.event.currentPassword, 'temporary-1');
  assert.equal(changeSeen.event.newPassword, 'fresh-password');
  assert.equal(changeSeen.event.actor, undefined);
  assert.equal(changeSeen.event.operatorId, undefined);

  let called = false;
  const blocked = await loadGuard({ scope: allowScope() }).protect('getUserInfo', cloud, async () => {
    called = true;
    return { success: true };
  })({ role: 'admin', userId: 'admin-1' }, {});
  assert.equal(blocked.code, 'PASSWORD_CHANGE_REQUIRED');
  assert.equal(called, false);

  const sessionResult = await guard.protect('getSession', cloud, async (event, context, actor) => {
    return {
      success: true,
      data: session.publicUser(actor),
      mustChangePassword: actor.mustChangePassword === true
    };
  })({}, {});
  assert.equal(sessionResult.success, true);
  assert.equal(sessionResult.mustChangePassword, true);
  assert.equal(sessionResult.data.userId, 'user-1');
  assert.equal(sessionResult.data.password, undefined);
});

test('未声明范围或范围拒绝时不执行业务', async () => {
  const cloud = createCloud({ openid: 'openid-a' });
  const admin = user({ _id: 'admin-1', role: 'admin' });
  await seed(cloud, admin);
  await session.issueSession(cloud, admin);
  let calls = 0;
  const handler = async () => {
    calls += 1;
    return { success: true };
  };
  const missing = await loadGuard().protect('deleteUser', cloud, handler)({ userId: 'user-9' }, {});
  const rejected = await loadGuard({
    scope: { async scopeEvent() { return null; } }
  }).protect('deleteUser', cloud, handler)({ userId: 'user-9' }, {});
  const thrown = await loadGuard({
    scope: { async scopeEvent() { throw new Error('scope failed'); } }
  }).protect('deleteUser', cloud, handler)({ userId: 'user-9' }, {});
  assert.equal(missing.code, 'FORBIDDEN');
  assert.equal(rejected.code, 'FORBIDDEN');
  assert.equal(thrown.code, 'FORBIDDEN');
  assert.equal(calls, 0);

  let scopeArgs;
  const allowed = await loadGuard({
    scope: {
      async scopeEvent(name, event, actor, gotCloud) {
        scopeArgs = { name, event, actor, gotCloud };
        return { userId: actor._id };
      }
    }
  }).protect('deleteUser', cloud, async (event, context, actor) => {
    return { success: true, event, actorRole: actor.role };
  })({ userId: 'victim', role: 'student', password: 'nope' }, {});
  assert.equal(allowed.success, true);
  assert.equal(allowed.event.userId, 'admin-1');
  assert.equal(allowed.actorRole, 'admin');
  assert.equal(scopeArgs.name, 'deleteUser');
  assert.equal(scopeArgs.actor.role, 'admin');
  assert.equal(scopeArgs.gotCloud, cloud);
  assert.equal(scopeArgs.event.password, undefined);
  assert.equal(scopeArgs.event.role, 'student');
});

test('学生不能调用管理员函数，即使事件里声称自己是管理员', async () => {
  const cloud = createCloud({ openid: 'openid-a' });
  await seed(cloud, user());
  await session.issueSession(cloud, user());
  let calls = 0;
  const result = await loadGuard({ scope: allowScope() }).protect('resetUserPassword', cloud, async () => {
    calls += 1;
    return { success: true, data: { temporaryPassword: 'should-not-run' } };
  })({ actor: { role: 'admin' }, role: 'admin', userId: 'user-1' }, {}, { role: 'admin' });
  assert.equal(result.code, 'FORBIDDEN');
  assert.equal(calls, 0);
});

test('管理员单次临时口令可以返回，其余嵌套凭据会被去掉', async () => {
  const cloud = createCloud({ openid: 'openid-a' });
  const admin = user({ _id: 'admin-1', role: 'admin' });
  await seed(cloud, admin);
  await session.issueSession(cloud, admin);
  const result = await loadGuard({ scope: allowScope() }).protect('resetUserPassword', cloud, async () => {
    return {
      success: true,
      data: {
        temporaryPassword: 'Temp-word-1',
        users: [{ passwordHash: 'hash', name: '甲', token: 'tok' }]
      },
      password: 'plain'
    };
  })({ userId: 'user-1' }, {});
  assert.equal(result.data.temporaryPassword, 'Temp-word-1');
  assert.equal(result.data.users[0].passwordHash, undefined);
  assert.equal(result.data.users[0].token, undefined);
  assert.equal(result.data.users[0].name, '甲');
  assert.equal(result.password, undefined);
});

test('订阅消息只接受云函数内部调用', async () => {
  const cloud = createCloud({ openid: 'openid-a', source: 'wx_client' });
  let calls = 0;
  const handler = async () => {
    calls += 1;
    return { success: true };
  };
  const direct = await guard.protect('sendSubscriptionMessage', cloud, handler)({}, {});
  cloud.setSource('wx_devtools');
  const devtools = await guard.protect('sendSubscriptionMessage', cloud, handler)({}, {});
  cloud.setSource('wx_client,scf');
  const internal = await guard.protect('sendSubscriptionMessage', cloud, handler)({ actor: { role: 'admin' } }, {});
  cloud.setSource('');
  const blank = await guard.protect('sendSubscriptionMessage', cloud, handler)({}, {});
  assert.equal(direct.code, 'FORBIDDEN');
  assert.equal(devtools.code, 'FORBIDDEN');
  assert.equal(blank.code, 'FORBIDDEN');
  assert.equal(internal.success, true);
  assert.equal(calls, 1);
});

test('页面引用过的云函数都有明确策略', () => {
  const directories = new Set(fs.readdirSync(path.join(ROOT, 'cloudfunctions')));
  const known = new Set([
    ...directories,
    'getPageData'
  ]);
  const files = [];
  function walk(dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.name.endsWith('.js')) files.push(full);
    }
  }
  walk(path.join(ROOT, 'pages'));
  walk(path.join(ROOT, 'utils'));
  files.push(path.join(ROOT, 'app.js'));
  const referenced = new Set();
  const pattern = /['"]([A-Za-z][A-Za-z0-9_]*)['"]/g;
  for (const file of files) {
    const text = fs.readFileSync(file, 'utf8');
    for (const match of text.matchAll(pattern)) {
      if (known.has(match[1])) referenced.add(match[1]);
    }
  }
  for (const name of referenced) {
    assert.notEqual(roles.getPolicy(name).kind, 'deny', name);
  }
  assert.equal(roles.getPolicy('login').kind, 'retired');
  assert.equal(roles.getPolicy('userRegister').kind, 'retired');
  assert.equal(roles.getPolicy('resetStudentPassword').kind, 'retired');
  assert.equal(roles.getPolicy('generateVerificationCode').kind, 'retired');
  assert.equal(roles.getPolicy('verifyCode').kind, 'retired');
  assert.deepEqual(roles.getPolicy('addUser').roles, ['admin']);
  assert.deepEqual(roles.getPolicy('resetUserPassword').roles, ['admin']);
  assert.deepEqual(roles.getPolicy('getPageData').roles, ['admin', 'teacher', 'student']);
  assert.deepEqual(roles.getPolicy('getSchoolConfig').roles, ['admin', 'teacher', 'student']);
  assert.deepEqual(roles.getPolicy('saveSchoolConfig').roles, ['admin']);
  assert.equal(roles.getPolicy('sendSubscriptionMessage').kind, 'internal');
  assert.equal(roles.getPolicy('getSystemStats').kind, 'retired');
  assert.equal(roles.getPolicy('fixInspectionStatus').kind, 'retired');
  assert.equal(roles.getPolicy('getRandomDormitory').kind, 'deny');
  assert.equal(roles.getPolicy('sendBatchRectificationReminder').kind, 'deny');
  assert.equal(roles.getPolicy('testAdminStats').kind, 'deny');
  assert.equal(roles.getPolicy('notARealFunction').kind, 'deny');
  for (const name of Object.keys(roles.POLICIES)) {
    const policy = roles.POLICIES[name];
    if (policy.kind !== 'business') continue;
    for (const role of policy.roles) assert.equal(roles.isAllowedRole(role), true, name);
  }
});

test('保护脚本保留 CRLF，可重复执行，缺少共享模块时不改文件', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cloud-prepare-'));
  const functionDir = path.join(root, 'cloudfunctions', 'demo');
  fs.mkdirSync(functionDir, { recursive: true });
  const indexPath = path.join(functionDir, 'index.js');
  const original = Buffer.from('const cloud = require(\'wx-server-sdk\');\r\nexports.main = async () => ({});\r\n', 'utf8');
  fs.writeFileSync(indexPath, original);

  assert.throws(() => prepare.prepareCloud({ root }), /缺少 server\/shared/);
  assert.deepEqual(fs.readFileSync(indexPath), original);

  const sharedDir = path.join(root, 'server', 'shared');
  fs.mkdirSync(sharedDir, { recursive: true });
  for (const name of ['guard.js', 'session.js', 'roles.js']) {
    fs.copyFileSync(path.join(ROOT, 'server', 'shared', name), path.join(sharedDir, name));
  }
  const first = prepare.prepareCloud({ root });
  assert.equal(first[0].status, 'appended');
  const after = fs.readFileSync(indexPath);
  assert.deepEqual(after.subarray(0, original.length), original);
  assert.equal(after.includes('\r\n'), true);
  assert.equal(after.toString('utf8').includes(prepare.guardLine('demo')), true);
  assert.equal(fs.existsSync(path.join(functionDir, '_shared', 'guard.js')), true);

  const second = prepare.prepareCloud({ root });
  assert.equal(second[0].status, 'present');
  assert.deepEqual(fs.readFileSync(indexPath), after);

  const mismatchPath = path.join(root, 'cloudfunctions', 'other', 'index.js');
  fs.mkdirSync(path.dirname(mismatchPath), { recursive: true });
  const mismatchOriginal = Buffer.from(prepare.guardLine('demo') + '\n', 'utf8');
  fs.writeFileSync(mismatchPath, mismatchOriginal);
  const mismatched = prepare.appendGuardLine(mismatchPath, 'other');
  assert.equal(mismatched.status, 'mismatch');
  assert.deepEqual(fs.readFileSync(mismatchPath), mismatchOriginal);
});

test('仓库里的云函数都接上保护入口，会话函数保持约定形态', () => {
  const results = prepare.prepareCloud({ root: ROOT });
  const problems = results.filter((item) => item.status !== 'present' && item.status !== 'appended');
  assert.deepEqual(problems, []);
  const checked = prepare.prepareCloud({ root: ROOT, check: true });
  assert.equal(checked.every((item) => item.status === 'present'), true);

  const command = spawnSync(process.execPath, ['scripts/prepare-cloud.js', '--check'], {
    cwd: ROOT,
    encoding: 'utf8'
  });
  assert.equal(command.status, 0, command.stderr || command.stdout);

  const sampleShared = fs.readFileSync(path.join(ROOT, 'cloudfunctions', 'userLogin', '_shared', 'session.js'), 'utf8');
  assert.equal(sampleShared, fs.readFileSync(path.join(ROOT, 'server', 'shared', 'session.js'), 'utf8'));

  const getSession = fs.readFileSync(path.join(ROOT, 'cloudfunctions', 'getSession', 'index.js'), 'utf8');
  assert.match(getSession, /exports\.main = async \(event, context, actor\)/);
  assert.match(getSession, /publicUser\(actor\)/);
  assert.match(getSession, /mustChangePassword: actor\.mustChangePassword === true/);
  assert.match(getSession, /protect\('getSession', cloud, exports\.main\)/);

  const logout = fs.readFileSync(path.join(ROOT, 'cloudfunctions', 'logout', 'index.js'), 'utf8');
  assert.match(logout, /endSession\(cloud\)/);
  assert.match(logout, /protect\('logout', cloud, exports\.main\)/);

  const ignore = JSON.parse(fs.readFileSync(path.join(ROOT, 'project.config.json'), 'utf8')).packOptions.ignore;
  const ignored = new Set(ignore.map((item) => item.value));
  for (const folder of ['server', 'scripts', 'tests', 'database', 'docs', 'local', '.local', '.local-wechat', '.local-data', 'local/node_modules']) {
    assert.equal(ignored.has(folder), true, folder);
  }
  const suffixes = new Set(ignore.filter((item) => item.type === 'suffix').map((item) => item.value));
  for (const suffix of ['.env', '.db', '.sqlite', '.pem', '.key']) {
    assert.equal(suffixes.has(suffix), true, suffix);
  }

  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  assert.equal(pkg.scripts['dev:local'], 'node local/start.js');
  const gitignore = fs.readFileSync(path.join(ROOT, '.gitignore'), 'utf8');
  const lines = gitignore.split(/\r?\n/).map((line) => line.trim());
  for (const entry of ['.local/', '.local-wechat/', '.local-data/', 'local/node_modules/']) {
    assert.equal(lines.includes(entry), true, entry);
  }
  assert.equal(lines.includes('local/'), false);
  assert.equal(lines.includes('/local/'), false);
});
