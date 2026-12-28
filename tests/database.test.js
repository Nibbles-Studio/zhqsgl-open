'use strict';

const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { createHash } = require('node:crypto');

const {
  COLLECTIONS,
  INDEXES,
  DYNAMIC_COLLECTIONS,
  CLIENT_DIRECT_COLLECTIONS,
  ENV_VARS,
  ADMIN_ACL,
} = require('../database/schema');
const {
  InitError,
  createMemoryStore,
  initialize,
  initLocalDemo,
  demoDirectory,
  parseArgs,
  resolveDemoSeed,
} = require('../database/init-lib');
const { createCloudBaseStore } = require('../database/cloudbase-store');

const ADMIN = {
  name: '张管理',
  phone: '13812345678',
  password: 'CorrectHorse9',
};

function stubHash(plain) {
  return 'stub$sha256$' + createHash('sha256').update(String(plain)).digest('hex');
}

function applyOptions(store, extra) {
  return Object.assign({
    mode: 'apply',
    target: 'memory',
    store,
    admin: ADMIN,
    hashPassword: stubHash,
    enableDemoSeed: false,
    now: () => 1700000000000,
    env: {},
  }, extra);
}

function docs(store, name) {
  const bucket = store.snapshot()[name];
  return bucket ? bucket.docs : [];
}

test('空库初始化创建集合、索引、仅管理端权限、角色和首位管理员', async () => {
  const store = createMemoryStore();
  const result = await initialize(applyOptions(store));
  assert.equal(result.ok, true);
  assert.equal(result.applied, true);
  assert.equal(result.admin.action, 'created');
  assert.equal(result.admin.mustChangePassword, false);
  assert.equal(result.admin.authVersion, 0);
  assert.equal(docs(store, 'users').length, 1);
  assert.equal(docs(store, 'roles').length, 3);
  assert.equal(Object.keys(store.snapshot()).length, COLLECTIONS.length);

  const admin = docs(store, 'users')[0];
  assert.equal(admin.role, 'admin');
  assert.equal(admin.status, '正常');
  assert.equal(admin.authVersion, 0);
  assert.equal(admin.mustChangePassword, false);
  assert.equal(Object.prototype.hasOwnProperty.call(admin, 'password'), false);
  assert.equal(Object.prototype.hasOwnProperty.call(admin, 'temporaryPasswordExpiresAt'), false);
  assert.equal(admin.passwordHash, stubHash(ADMIN.password));
  assert.equal(admin.passwordHash.includes(ADMIN.password), false);
  assert.equal(JSON.stringify(result).includes(ADMIN.password), false);
  assert.equal(JSON.stringify(result).includes(admin.passwordHash), false);

  const adminRole = docs(store, 'roles').find((item) => item.code === 'admin');
  assert.equal(admin.roleId, adminRole._id);
  assert.ok(adminRole.permissions.includes('user:update'));
  assert.ok(adminRole.permissions.includes('user:delete'));

  for (const item of COLLECTIONS) {
    assert.equal(store.snapshot()[item.name].acl, ADMIN_ACL);
  }
  assert.ok(store.snapshot().users.indexes.some((item) => item.name === 'idx_users_phone' && item.unique));
  assert.ok(store.snapshot().auth_sessions.indexes.some((item) => item.name === 'idx_auth_sessions_openid'));
  assert.equal(docs(store, 'init_meta')[0].key, 'bootstrap');
  assert.equal(result.demoSeed.enabled, false);
  assert.equal(docs(store, 'users').some((item) => item.role === 'student'), false);
});

test('第二次运行不重复管理员、角色和引导标记', async () => {
  const store = createMemoryStore();
  await initialize(applyOptions(store));
  const before = store.snapshot();
  const second = await initialize(applyOptions(store, { hashPassword: async () => 'should-not-be-used' }));
  assert.equal(second.ok, true);
  assert.equal(second.admin.action, 'skipped-existing');
  assert.equal(second.admin.userId, before.users.docs[0]._id);
  assert.deepEqual(store.snapshot().users.docs, before.users.docs);
  assert.deepEqual(store.snapshot().roles.docs, before.roles.docs);
  assert.equal(store.snapshot().init_meta.docs.length, 1);
  assert.ok(second.indexes.every((item) => item.action === 'exists'));
  assert.ok(second.roles.every((item) => item.action === 'skipped-existing'));
});

test('已有管理员时拒绝覆盖姓名、手机号和口令哈希', async () => {
  const store = createMemoryStore();
  await store.ensureCollection('users');
  await store.insert('users', {
    _id: 'admin-existing',
    role: 'admin',
    name: '原来的管理员',
    phone: '13900001111',
    passwordHash: 'old-hash',
    authVersion: 3,
    status: '正常',
    password: 'legacy-plain',
  });
  const result = await initialize(applyOptions(store, {
    admin: { name: '新名字', phone: '13812345678', password: ADMIN.password },
  }));
  assert.equal(result.ok, true);
  assert.equal(result.admin.action, 'skipped-existing');
  const users = docs(store, 'users');
  assert.equal(users.length, 1);
  assert.equal(users[0].name, '原来的管理员');
  assert.equal(users[0].phone, '13900001111');
  assert.equal(users[0].passwordHash, 'old-hash');
  assert.equal(users[0].authVersion, 3);
  assert.equal(users[0].password, 'legacy-plain');
});

test('手机号已被其他人占用时拒绝改成管理员', async () => {
  const store = createMemoryStore();
  await store.ensureCollection('users');
  await store.insert('users', {
    _id: 'student-1',
    role: 'student',
    name: '陈同学',
    phone: ADMIN.phone,
    status: '正常',
  });
  await assert.rejects(
    () => initialize(applyOptions(store)),
    (error) => error instanceof InitError && error.code === 'ADMIN_PHONE_CONFLICT'
  );
  const users = docs(store, 'users');
  assert.equal(users.length, 1);
  assert.equal(users[0].role, 'student');
  assert.equal(users[0].name, '陈同学');
  assert.equal(store.snapshot().roles, undefined);
});

test('缺少参数、弱口令和无效手机号都不写入', async () => {
  for (const admin of [
    { name: '', phone: ADMIN.phone, password: ADMIN.password },
    { name: ADMIN.name, phone: '', password: ADMIN.password },
    { name: ADMIN.name, phone: ADMIN.phone, password: '' },
    { name: ADMIN.name, phone: ADMIN.phone, password: 'short1' },
    { name: ADMIN.name, phone: ADMIN.phone, password: 'password123' },
    { name: ADMIN.name, phone: '12345', password: ADMIN.password },
  ]) {
    const store = createMemoryStore();
    await assert.rejects(
      () => initialize(applyOptions(store, { admin })),
      (error) => error instanceof InitError && error.ok === false
    );
    assert.deepEqual(store.snapshot(), {});
  }
});

test('演练只读存储，不调用哈希', async () => {
  const store = createMemoryStore();
  await store.ensureCollection('users');
  await store.insert('users', { _id: 'keep', role: 'student', name: '保持不变', phone: '13700001111' });
  const before = store.snapshot();
  let hashed = 0;
  const result = await initialize(applyOptions(store, {
    mode: 'dry-run',
    enableDemoSeed: true,
    demoPassword: ADMIN.password,
    hashPassword: async () => {
      hashed += 1;
      return 'nope';
    },
  }));
  assert.equal(result.applied, false);
  assert.equal(result.demoSeed.enabled, true);
  assert.equal(result.demoSeed.login.accounts.length, 4);
  assert.equal(result.message.includes('没有写入'), true);
  assert.equal(hashed, 0);
  assert.deepEqual(store.snapshot(), before);
  assert.equal(JSON.stringify(result).includes(ADMIN.password), false);
  assert.equal(JSON.stringify(result).includes('passwordHash'), false);
});

test('没有管理员资料时演练不报告已创建', async () => {
  const store = createMemoryStore();
  const result = await initialize({
    mode: 'dry-run',
    target: 'memory',
    store,
    env: {},
    admin: {},
  });
  assert.equal(result.ok, true);
  assert.equal(result.applied, false);
  assert.equal(result.readyToApply, false);
  assert.equal(result.admin.action, 'missing-parameters');
  assert.deepEqual(result.admin.missing, [
    ENV_VARS.adminName,
    ENV_VARS.adminPhone,
    ENV_VARS.adminPassword,
  ]);
});

test('真实环境确认不一致或缺少凭据时不接触存储', async () => {
  let calls = 0;
  const store = {
    async ensureCollection() {
      calls += 1;
    },
    async findUsersByRole() {
      calls += 1;
      return [];
    },
  };
  await assert.rejects(
    () => initialize({
      mode: 'apply',
      target: 'cloudbase',
      targetEnvId: 'env-a',
      confirmEnvId: 'env-b',
      credentials: { secretId: 'sid', secretKey: 'skey' },
      env: {},
      store,
      admin: ADMIN,
      hashPassword: stubHash,
    }),
    (error) => error.code === 'CONFIRMATION_REQUIRED'
  );
  await assert.rejects(
    () => initialize({
      mode: 'apply',
      target: 'cloudbase',
      targetEnvId: 'env-a',
      confirmEnvId: 'env-a',
      env: { [ENV_VARS.envId]: 'env-other' },
      credentials: { secretId: 'sid', secretKey: 'skey' },
      store,
      admin: ADMIN,
      hashPassword: stubHash,
    }),
    (error) => error.code === 'ENV_MISMATCH'
  );
  await assert.rejects(
    () => initialize({
      mode: 'apply',
      target: 'cloudbase',
      targetEnvId: 'env-a',
      confirmEnvId: 'env-a',
      env: {},
      credentials: {},
      store,
      admin: ADMIN,
      hashPassword: stubHash,
    }),
    (error) => error.code === 'CREDENTIALS_MISSING'
  );
  assert.equal(calls, 0);
});

test('虚构师生和寝室只在显式演示时写入，且只存哈希', async () => {
  assert.equal(resolveDemoSeed({ mode: 'apply', env: { STURGEON_ENABLE_DEMO_SEED: '1' } }), false);
  assert.equal(resolveDemoSeed({
    mode: 'apply',
    env: { STURGEON_ENABLE_DEMO_SEED: '1', STURGEON_ENV_KIND: 'demo' },
  }), true);
  assert.equal(resolveDemoSeed({ mode: 'demo', env: {} }), true);
  assert.equal(resolveDemoSeed({ mode: 'demo', env: {}, enableDemoSeed: false }), false);

  const store = createMemoryStore();
  const result = await initialize(applyOptions(store, {
    mode: 'demo',
    enableDemoSeed: true,
    demoPassword: ADMIN.password,
  }));
  assert.equal(result.demoSeed.enabled, true);
  const users = docs(store, 'users');
  assert.equal(users.length, 4);
  const teacher = users.find((item) => item.role === 'teacher');
  const students = users.filter((item) => item.role === 'student');
  const dorm = docs(store, 'dormitories')[0];
  assert.equal(students.length, 2);
  assert.equal(teacher.status, '正常');
  assert.equal(teacher.mustChangePassword, false);
  assert.equal(teacher.authVersion, 0);
  assert.equal(teacher.teacherId, 'T-DEMO-0001');
  assert.equal(teacher.passwordHash, stubHash(ADMIN.password));
  assert.equal(Object.prototype.hasOwnProperty.call(teacher, 'password'), false);
  for (const student of students) {
    assert.equal(student.teacherId, teacher._id);
    assert.equal(student.dormitoryId, dorm._id);
    assert.equal(student.dormitoryNumber, 'DEMO-1-101');
    assert.equal(student.status, '正常');
    assert.equal(student.mustChangePassword, false);
    assert.equal(student.passwordHash, stubHash(ADMIN.password));
    assert.equal(Object.prototype.hasOwnProperty.call(student, 'password'), false);
  }
  assert.equal(dorm.teachers[0].teacherId, teacher._id);
  assert.equal(dorm.dormitoryId, 'DEMO-1-101');
  assert.equal(dorm.dormitoryNumber, 'DEMO-1-101');
  assert.equal(JSON.stringify(result).includes(ADMIN.password), false);
  assert.equal(JSON.stringify(result).includes('passwordHash'), false);

  const hashes = users.map((item) => item.passwordHash);
  const again = await initialize(applyOptions(store, {
    mode: 'demo',
    enableDemoSeed: true,
    demoPassword: 'short',
  }));
  assert.equal(docs(store, 'users').length, 4);
  assert.deepEqual(docs(store, 'users').map((item) => item.passwordHash), hashes);
  assert.ok(again.demoSeed.skipped.includes('teacher'));
  assert.ok(again.demoSeed.skipped.includes('dormitory'));
});

test('缺少演示密码时不写入，已有非演示用户时不改写', async () => {
  const empty = createMemoryStore();
  await assert.rejects(
    () => initialize(applyOptions(empty, { mode: 'demo', enableDemoSeed: true })),
    (error) => error instanceof InitError && error.code === 'MISSING_PARAMETERS'
  );
  assert.deepEqual(empty.snapshot(), {});

  const bare = createMemoryStore();
  await assert.rejects(
    () => initLocalDemo({ store: bare, now: () => 1700000000000 }),
    (error) => error instanceof InitError && error.code === 'MISSING_PARAMETERS'
  );
  assert.deepEqual(bare.snapshot(), {});

  const occupied = createMemoryStore();
  await occupied.ensureCollection('users');
  await occupied.insert('users', {
    _id: 'real-teacher',
    role: 'teacher',
    name: '真实辅导员',
    phone: '19900001001',
    status: '正常',
  });
  const skipped = await initialize(applyOptions(occupied, { mode: 'demo', enableDemoSeed: true }));
  assert.ok(skipped.demoSeed.skipped.includes('teacher-phone-exists'));
  const users = docs(occupied, 'users');
  assert.equal(users.find((item) => item._id === 'real-teacher').name, '真实辅导员');
  assert.equal(users.some((item) => item.role === 'student'), false);
  assert.equal(docs(occupied, 'dormitories').length, 0);
});

test('initLocalDemo 让三种身份走同一套真实密码校验', async () => {
  const shared = require('../server/shared/password');
  const password = 'CorrectHorse9';
  const teacherPassword = 'TeacherHorse8';
  const secondStudentPassword = 'StudentHorse7';
  const store = createMemoryStore();
  const result = await initLocalDemo({
    store,
    password,
    passwords: {
      teacher: teacherPassword,
      students: { 'S-DEMO-0002': secondStudentPassword },
    },
    hashPassword: shared.hashPassword,
    now: () => 1700000000000,
  });
  const users = docs(store, 'users');
  const admin = users.find((item) => item.role === 'admin');
  const teacher = users.find((item) => item.role === 'teacher');
  const firstStudent = users.find((item) => item.studentId === 'S-DEMO-0001');
  const secondStudent = users.find((item) => item.studentId === 'S-DEMO-0002');
  const dorm = docs(store, 'dormitories')[0];
  assert.equal(admin.name, '沈示范');
  assert.equal(admin.phone, '19900000001');
  assert.equal(admin.status, '正常');
  assert.equal(admin.mustChangePassword, false);
  assert.equal(admin.authVersion, 0);
  assert.equal(teacher.name, '林示范');
  assert.equal(teacher.teacherId, 'T-DEMO-0001');
  assert.equal(firstStudent.teacherId, teacher._id);
  assert.equal(secondStudent.teacherId, teacher._id);
  assert.equal(firstStudent.dormitoryId, dorm._id);
  assert.equal(dorm.teachers[0].teacherId, teacher._id);
  assert.equal(await shared.verifyPassword(password, admin.passwordHash), true);
  assert.equal(await shared.verifyPassword(teacherPassword, teacher.passwordHash), true);
  assert.equal(await shared.verifyPassword(password, teacher.passwordHash), false);
  assert.equal(await shared.verifyPassword(password, firstStudent.passwordHash), true);
  assert.equal(await shared.verifyPassword(secondStudentPassword, secondStudent.passwordHash), true);
  assert.equal(await shared.verifyPassword('WrongHorse1', admin.passwordHash), false);
  const hashes = [admin.passwordHash, teacher.passwordHash, firstStudent.passwordHash, secondStudent.passwordHash];
  assert.equal(new Set(hashes).size, 4);
  for (const user of users) {
    assert.match(user.passwordHash, /^scrypt\$/);
    assert.equal(Object.prototype.hasOwnProperty.call(user, 'password'), false);
    assert.equal(user.passwordHash.includes(password), false);
  }
  const printed = JSON.stringify(result);
  assert.equal(printed.includes(password), false);
  assert.equal(printed.includes(teacherPassword), false);
  assert.equal(printed.includes(secondStudentPassword), false);
  assert.equal(printed.includes('passwordHash'), false);
  assert.equal(result.demoSeed.login.accounts.length, 4);
  assert.equal(JSON.stringify(demoDirectory()).includes(password), false);

  const again = await initLocalDemo({
    store,
    password: 'AnotherHorse6',
    hashPassword: shared.hashPassword,
    now: () => 1700000000000,
  });
  assert.equal(again.admin.action, 'skipped-existing');
  assert.deepEqual(docs(store, 'users').map((item) => item.passwordHash), hashes);
});

test('已有角色权限不被种子覆盖', async () => {
  const store = createMemoryStore();
  await store.ensureCollection('roles');
  await store.insert('roles', {
    _id: 'role-admin',
    code: 'admin',
    name: '管理员',
    role: 'admin',
    permissions: ['custom-only'],
  });
  await initialize(applyOptions(store));
  const adminRole = docs(store, 'roles').find((item) => item._id === 'role-admin');
  assert.deepEqual(adminRole.permissions, ['custom-only']);
  const admin = docs(store, 'users')[0];
  assert.equal(admin.roleId, 'role-admin');
});

test('共享哈希未就绪时注入替身；未注入且模块不存在则失败', async () => {
  const store = createMemoryStore();
  const result = await initialize(applyOptions(store));
  assert.equal(result.admin.action, 'created');
  assert.match(docs(store, 'users')[0].passwordHash, /^stub\$sha256\$/);

  let shared;
  try {
    shared = require('../server/shared/password');
  } catch (error) {
    shared = null;
  }
  if (shared && typeof shared.hashPassword === 'function') {
    const hashed = await shared.hashPassword(ADMIN.password);
    assert.equal(typeof hashed, 'string');
    assert.notEqual(hashed, ADMIN.password);
    return;
  }

  const empty = createMemoryStore();
  await assert.rejects(
    () => initialize(applyOptions(empty, { hashPassword: undefined })),
    (error) => error.code === 'PASSWORD_HASHER_UNAVAILABLE'
  );
  assert.deepEqual(empty.snapshot(), {});
});

test('集合清单覆盖动态集合名，旧索引字段差异仍有记录', () => {
  const names = new Set(COLLECTIONS.map((item) => item.name));
  for (const item of ['users', 'roles', 'auth_sessions', 'auth_attempts']) {
    assert.equal(names.has(item), true);
  }
  for (const group of DYNAMIC_COLLECTIONS) {
    for (const value of group.values) {
      assert.equal(names.has(value), true, value);
    }
  }
  for (const name of CLIENT_DIRECT_COLLECTIONS) {
    assert.equal(names.has(name), true);
  }
  for (const item of INDEXES) {
    assert.equal(names.has(item.collection), true, item.name);
  }
  const legacyPhone = INDEXES.find((item) => item.name === 'idx_users_phone');
  assert.equal(legacyPhone.fromLegacy, true);
  assert.equal(legacyPhone.unique, true);
  assert.match(legacyPhone.note, /空字符串/);
  const businessId = INDEXES.find((item) => item.name === 'idx_dorm_business_id');
  assert.match(businessId.note, /dormitoryId/);
  const openid = INDEXES.find((item) => item.name === 'idx_users_openid');
  assert.match(openid.note, /openId/);
});

test('命令行参数不接受口令，帮助文本写出环境变量名', () => {
  assert.throws(() => parseArgs(['--password', 'secret']), (error) => error.code === 'CREDENTIALS_MISSING');
  assert.throws(() => parseArgs(['--secret-key', 'secret']), (error) => error.code === 'CREDENTIALS_MISSING');
  const help = fs.readFileSync(path.join(__dirname, '../database/init.js'), 'utf8');
  assert.equal(help.includes('wx-server-sdk'), false);
  assert.equal(help.includes('exports.main'), false);
  const readme = fs.readFileSync(path.join(__dirname, '../database/README.md'), 'utf8');
  assert.match(readme, /STURGEON_ADMIN_NAME/);
  assert.match(readme, /STURGEON_ADMIN_PHONE/);
  assert.match(readme, /STURGEON_ADMIN_PASSWORD/);
  assert.match(readme, /TENCENTCLOUD_SECRETID/);
  assert.match(readme, /TENCENTCLOUD_SECRETKEY/);
  assert.match(readme, /TCB_ENV_ID/);
  const storeSource = fs.readFileSync(path.join(__dirname, '../database/cloudbase-store.js'), 'utf8');
  assert.equal(/require\(['"]wx-server-sdk['"]\)/.test(storeSource), false);
  assert.match(storeSource, /ModifySafeRule/);
  assert.match(storeSource, /createCollectionIfNotExists/);
  assert.match(storeSource, /checkIndexExists/);
  assert.match(storeSource, /CreateIndexes/);
});

test('node database/init.js 演练和缺少参数的演示都不连接云端', () => {
  const root = path.join(__dirname, '..');
  const env = {
    STURGEON_ADMIN_NAME: ADMIN.name,
    STURGEON_ADMIN_PHONE: ADMIN.phone,
    STURGEON_ADMIN_PASSWORD: ADMIN.password,
  };
  const dryRun = spawnSync(process.execPath, ['database/init.js', '--dry-run'], {
    cwd: root,
    env,
    encoding: 'utf8',
  });
  assert.equal(dryRun.status, 0, dryRun.stderr);
  assert.equal(dryRun.stdout.includes(ADMIN.password), false);
  assert.match(dryRun.stdout, /没有连接云端/);
  assert.match(dryRun.stdout, /ADMINONLY/);
  assert.match(dryRun.stdout, /auth_sessions/);
  assert.match(dryRun.stdout, /school_config/);
  const dryJson = JSON.parse(dryRun.stdout);
  assert.equal(dryJson.applied, false);
  assert.equal(dryJson.storage.applied, false);

  const missing = spawnSync(process.execPath, ['database/init.js', '--demo'], {
    cwd: root,
    env: {},
    encoding: 'utf8',
  });
  assert.equal(missing.status, 2);
  const missingJson = JSON.parse(missing.stderr);
  assert.equal(missingJson.ok, false);
  assert.equal(missingJson.applied, false);
  assert.equal(missingJson.code, 'MISSING_PARAMETERS');
  assert.equal(missing.stdout.includes('已写入'), false);

  const refused = spawnSync(process.execPath, ['database/init.js', '--apply', '--env', 'env-a'], {
    cwd: root,
    env,
    encoding: 'utf8',
  });
  assert.notEqual(refused.status, 0);
  const refusedJson = JSON.parse(refused.stderr);
  assert.equal(refusedJson.ok, false);
  assert.equal(refusedJson.applied, false);
  assert.equal(refusedJson.code, 'CONFIRMATION_REQUIRED');
  assert.equal(refused.stdout.includes(ADMIN.password), false);

  const demoPassword = 'CorrectHorse9';
  const demoRun = spawnSync(process.execPath, ['database/init.js', '--demo'], {
    cwd: root,
    env: { STURGEON_DEMO_PASSWORD: demoPassword },
    encoding: 'utf8',
  });
  assert.equal(demoRun.status, 0, demoRun.stderr);
  assert.equal(demoRun.stdout.includes(demoPassword), false);
  assert.equal(demoRun.stderr.includes(demoPassword), false);
  assert.equal(demoRun.stdout.includes('passwordHash'), false);
  const demoJson = JSON.parse(demoRun.stdout);
  assert.equal(demoJson.applied, true);
  assert.equal(demoJson.target, 'memory');
  assert.equal(demoJson.admin.action, 'created');
  assert.equal(demoJson.admin.name, '沈示范');
  assert.equal(demoJson.admin.phone, '19900000001');
  assert.equal(demoJson.admin.mustChangePassword, false);
  assert.ok(demoJson.demoSeed.created.includes('teacher'));
  assert.ok(demoJson.demoSeed.created.includes('dormitory'));
  assert.ok(demoJson.demoSeed.created.includes('S-DEMO-0001'));
  assert.ok(demoJson.demoSeed.created.includes('S-DEMO-0002'));
  assert.equal(demoJson.demoSeed.login.accounts.length, 4);
  assert.match(demoJson.message, /没有连接云端/);
});

test('未安装管理端 SDK 时真实存储工厂失败且不报告成功', () => {
  assert.throws(
    () => createCloudBaseStore({}),
    (error) => error.code === 'CREDENTIALS_MISSING'
  );
  let installed = true;
  try {
    require.resolve('@cloudbase/manager-node');
  } catch (error) {
    installed = false;
  }
  if (installed) return;
  assert.throws(
    () => createCloudBaseStore({
      envId: 'env-test',
      credentials: { secretId: 'sid-example', secretKey: 'skey-example' },
    }),
    (error) => error.code === 'SDK_MISSING' && error.ok === false
  );
});

test('school_config 演练列入计划，正式初始化只建空集合', async () => {
  const dryStore = createMemoryStore();
  const plan = await initialize(applyOptions(dryStore, { mode: 'dry-run' }));
  assert.equal(plan.applied, false);
  assert.equal(plan.collections.some((item) => item.name === 'school_config' && item.action === 'ensure'), true);
  assert.equal(plan.permissions.some((item) => item.name === 'school_config' && item.acl === ADMIN_ACL), true);
  assert.equal(dryStore.snapshot().school_config, undefined);

  const store = createMemoryStore();
  const created = await initialize(applyOptions(store));
  assert.equal(created.collections.some((item) => item.name === 'school_config' && item.action === 'created'), true);
  assert.equal(created.permissions.some((item) => item.name === 'school_config' && item.acl === ADMIN_ACL), true);
  assert.equal(store.snapshot().school_config.acl, ADMIN_ACL);
  assert.equal(docs(store, 'school_config').length, 0);

  const existing = {
    _id: 'school',
    version: 4,
    config: { schoolName: '青岚示范学校' },
    password: 'legacy-plain'
  };
  await store.insert('school_config', existing);
  const second = await initialize(applyOptions(store, { hashPassword: async () => 'unused-hash' }));
  assert.equal(second.collections.some((item) => item.name === 'school_config' && item.action === 'exists'), true);
  const rows = docs(store, 'school_config');
  assert.equal(rows.length, 1);
  assert.equal(rows[0]._id, 'school');
  assert.equal(rows[0].version, 4);
  assert.equal(rows[0].config.schoolName, '青岚示范学校');
  assert.equal(rows[0].password, 'legacy-plain');
  assert.equal(JSON.stringify(second).includes('青岚示范学校'), false);
  assert.equal(JSON.stringify(second).includes('legacy-plain'), false);
});
