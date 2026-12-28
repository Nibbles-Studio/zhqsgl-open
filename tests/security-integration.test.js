'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');
const { execFileSync } = require('node:child_process');
const { describe, test, before, after } = require('node:test');

const { prepareCloud } = require('../scripts/prepare-cloud');
const { createMemoryStore, initialize } = require('../database/init-lib');
const passwordLib = require('../server/shared/password');
const roles = require('../server/shared/roles');
const sessionLib = require('../server/shared/session');
const { createMemoryCloud } = require('./support/memory-cloud');
const audit = require('./support/repo-audit');

const ROOT = path.resolve(__dirname, '..');
const ADMIN_PASSWORD = 'Audit-pass-01';
const NEW_PASSWORD = 'Student-pass-2';
const HANDLERS = [
  'userLogin',
  'getSession',
  'logout',
  'changeUserPassword',
  'addUser',
  'resetUserPassword',
  'batchImportUsers',
  'getUserInfo',
  'getDormitoryInfo',
  'getRoommates',
  'semesterDataReset',
  'cleanEmptyDormitoryTags',
  'deleteUser'
];
const CLOUD_KEY = Symbol.for('sturgeon.securityIntegration.cloud');
const TRACKER_KEY = Symbol.for('sturgeon.securityIntegration.tracker');
const IDENTITY_KEYS = [
  'actor', 'operator', 'operatorId', 'operatorRole', 'openid', 'openId',
  '_openid', 'OPENID', 'passwordHash', 'currentUserId'
];
const SECRET_KEYS = ['password', 'passwordHash', 'temporaryPassword', 'currentPassword', 'newPassword'];

prepareCloud({ root: ROOT });

function loadHandlers(cloud) {
  const iso = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'security-integration-')));
  const sdkFile = path.join(iso, 'wx-server-sdk.js');
  fs.writeFileSync(
    sdkFile,
    "'use strict';\nmodule.exports = globalThis[Symbol.for('sturgeon.securityIntegration.cloud')];\n"
  );
  for (const name of HANDLERS) {
    const source = path.join(ROOT, 'cloudfunctions', name);
    const dir = path.join(iso, name);
    fs.mkdirSync(path.join(dir, '_shared'), { recursive: true });
    fs.copyFileSync(path.join(source, 'index.js'), path.join(dir, 'index.js'));
    for (const fileName of fs.readdirSync(path.join(source, '_shared'))) {
      if (!fileName.endsWith('.js')) continue;
      fs.copyFileSync(path.join(source, '_shared', fileName), path.join(dir, '_shared', fileName));
    }
  }
  globalThis[CLOUD_KEY] = cloud;
  const original = Module._resolveFilename;
  Module._resolveFilename = function resolve(request, parent, isMain, options) {
    if (
      request === 'wx-server-sdk'
      && parent
      && typeof parent.filename === 'string'
      && parent.filename.startsWith(iso + path.sep)
    ) {
      return sdkFile;
    }
    return original.call(this, request, parent, isMain, options);
  };
  try {
    const loaded = {};
    for (const name of HANDLERS) loaded[name] = require(path.join(iso, name, 'index.js'));
    return { iso, loaded };
  } finally {
    Module._resolveFilename = original;
  }
}

function writeObservedGuard(file, realGuardPath) {
  const source = [
    "'use strict';",
    'const real = require(' + JSON.stringify(realGuardPath) + ');',
    'function protect(name, cloud, handler) {',
    '  const tracker = globalThis[Symbol.for(\'sturgeon.securityIntegration.tracker\')];',
    '  if (!tracker || typeof handler !== \'function\') return real.protect(name, cloud, handler);',
    '  tracker.handlers[name] = handler;',
    '  const observed = async function observedHandler(event, context, actor) {',
    '    tracker.invocations.push({',
    '      name: name,',
    '      event: event,',
    '      actorId: actor && actor._id ? String(actor._id) : \'\',',
    '      actorRole: actor && actor.role ? String(actor.role) : \'\'',
    '    });',
    '    return handler(event, context, actor);',
    '  };',
    '  return real.protect(name, cloud, observed);',
    '}',
    'module.exports = { protect: protect, sanitizeResult: real.sanitizeResult };',
    ''
  ].join('\n');
  fs.writeFileSync(file, source);
}

function copyFunctionSources(name, destRoot) {
  const source = path.join(ROOT, 'cloudfunctions', name);
  const dir = path.join(destRoot, name);
  fs.mkdirSync(dir, { recursive: true });
  for (const entry of fs.readdirSync(source)) {
    if (entry === 'node_modules' || entry === 'package.json' || entry === 'package-lock.json') continue;
    const from = path.join(source, entry);
    if (fs.statSync(from).isDirectory()) {
      if (entry !== '_shared') continue;
      const sharedDir = path.join(dir, '_shared');
      fs.mkdirSync(sharedDir, { recursive: true });
      for (const fileName of fs.readdirSync(from)) {
        if (!fileName.endsWith('.js')) continue;
        fs.copyFileSync(path.join(from, fileName), path.join(sharedDir, fileName));
      }
      continue;
    }
    if (entry.endsWith('.js')) fs.copyFileSync(from, path.join(dir, entry));
  }
}

function loadObservedHandlers(cloud, tracker) {
  const iso = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'security-observed-')));
  const sdkFile = path.join(iso, 'wx-server-sdk.js');
  fs.writeFileSync(sdkFile, "'use strict';\nmodule.exports = globalThis[Symbol.for('sturgeon.securityIntegration.cloud')];\n");
  const xlsxFile = path.join(iso, 'xlsx.js');
  fs.writeFileSync(xlsxFile, [
    "'use strict';",
    'function workbook() { return { SheetNames: [], Sheets: {} }; }',
    'module.exports = {',
    '  utils: {',
    '    book_new: workbook,',
    '    aoa_to_sheet() { return {}; },',
    '    book_append_sheet() {},',
    '    sheet_to_json() { return []; },',
    '    decode_range() { return { s: { r: 0, c: 0 }, e: { r: 0, c: 0 } }; },',
    '    encode_cell() { return "A1"; }',
    '  },',
    '  read: workbook,',
    '  write() { return Buffer.alloc(0); }',
    '};',
    ''
  ].join('\n'));
  const nodeXlsxFile = path.join(iso, 'node-xlsx.js');
  fs.writeFileSync(nodeXlsxFile, "'use strict';\nmodule.exports = { default: { parse() { return []; }, build() { return Buffer.alloc(0); } } };\n");
  const guardFile = path.join(iso, 'observing-guard.js');
  writeObservedGuard(guardFile, path.join(ROOT, 'server/shared/guard.js'));
  const names = audit.listFunctions(ROOT);
  for (const name of names) {
    copyFunctionSources(name, iso);
    fs.writeFileSync(
      path.join(iso, name, '_shared', 'guard.js'),
      "'use strict';\nmodule.exports = require(" + JSON.stringify(guardFile) + ');\n'
    );
  }
  globalThis[CLOUD_KEY] = cloud;
  globalThis[TRACKER_KEY] = tracker;
  const original = Module._resolveFilename;
  Module._resolveFilename = function resolve(request, parent, isMain, options) {
    const parentFile = parent && typeof parent.filename === 'string' ? parent.filename : '';
    const inside = parentFile.startsWith(iso + path.sep);
    if (inside && request === 'wx-server-sdk') return sdkFile;
    if (inside && request === 'xlsx') return xlsxFile;
    if (inside && request === 'node-xlsx') return nodeXlsxFile;
    return original.call(this, request, parent, isMain, options);
  };
  const failures = [];
  const loaded = {};
  try {
    for (const name of names) {
      try {
        loaded[name] = require(path.join(iso, name, 'index.js'));
      } catch (error) {
        failures.push(name + ': ' + (error && error.message ? error.message : String(error)));
      }
    }
  } finally {
    Module._resolveFilename = original;
  }
  return { iso, loaded, failures, names };
}

function gitCheckEnv() {
  const user = path.join(os.tmpdir(), 'school-setup-empty-gitconfig');
  const system = path.join(os.tmpdir(), 'school-setup-empty-gitconfig-system');
  if (!fs.existsSync(user)) fs.writeFileSync(user, '');
  if (!fs.existsSync(system)) fs.writeFileSync(system, '');
  return Object.assign({}, process.env, {
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: user,
    GIT_CONFIG_SYSTEM: system
  });
}

function checkIgnore(cwd, spec) {
  return execFileSync('git', ['-c', 'core.excludesFile=', 'check-ignore', '-v', '--', spec], {
    cwd,
    encoding: 'utf8',
    env: gitCheckEnv()
  });
}

function withIgnoreRepo(gitignoreText, run) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'school-ignore-'));
  const real = fs.realpathSync(dir);
  const temporary = fs.realpathSync(os.tmpdir());
  if (real !== temporary && !real.startsWith(`${temporary}${path.sep}`)) {
    throw new Error('临时忽略仓库不在临时目录');
  }
  try {
    execFileSync('git', ['init', '-q'], { cwd: dir, env: gitCheckEnv(), stdio: 'pipe' });
    fs.writeFileSync(path.join(dir, '.git', 'info', 'exclude'), '');
    fs.writeFileSync(path.join(dir, '.gitignore'), gitignoreText);
    return run(dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

function assertNoSecrets(value, label) {
  const text = JSON.stringify(value);
  assert.equal(text.includes('passwordHash'), false, label);
  assert.equal(text.includes('scrypt$'), false, label);
  if (value && value.data && typeof value.data === 'object') {
    for (const key of SECRET_KEYS) {
      if (key === 'temporaryPassword') continue;
      assert.equal(Object.hasOwn(value.data, key), false, label + ' ' + key);
    }
  }
}

describe('源码与部署清单', () => {
  test('每个云函数只有一行同名守卫，并保留云初始化', () => {
    assert.deepEqual(audit.guardReport(ROOT), []);
  });

  test('每个云函数目录都能独立带上共享模块', () => {
    assert.deepEqual(audit.deployReport(ROOT), []);
  });

  test('没有云函数读取 event.actor', () => {
    assert.deepEqual(audit.eventActorHits(ROOT), []);
  });

  test('每个云函数都有明确角色声明，页面调用的函数都有目录', () => {
    const report = audit.policyReport(ROOT, roles);
    assert.deepEqual({
      undeclared: report.undeclared,
      missingDir: report.missingDir,
      calledButDenied: report.calledButDenied,
      calledButMissing: report.calledButMissing
    }, {
      undeclared: [],
      missingDir: [],
      calledButDenied: [],
      calledButMissing: []
    });
  });

  test('页面不再直接打开数据库，初始化把集合收成仅管理端', async () => {
    assert.deepEqual(audit.directDatabaseHits(ROOT), []);
    const store = createMemoryStore();
    const report = await initialize({
      mode: 'dry-run',
      target: 'memory',
      env: {},
      store
    });
    assert.equal(report.applied, false);
    assert.ok(report.permissions.every((item) => item.acl === 'ADMINONLY'));
  });

  test('客户端存储键不含口令或令牌', () => {
    const keys = audit.storageKeys(ROOT);
    const blocked = keys.filter((key) => /password|token|secret/i.test(key));
    assert.deepEqual(blocked, []);
    const login = fs.readFileSync(path.join(ROOT, 'pages/login/login.js'), 'utf8');
    assert.equal(login.includes('remembered_password'), false);
    assert.equal(login.includes('123456'), false);
  });

  test('仓库文本里没有真实密钥，也没有旧学院名', () => {
    assert.deepEqual(audit.secretHits(ROOT), []);
    assert.deepEqual(audit.schoolNameHits(ROOT), []);
    const project = JSON.parse(fs.readFileSync(path.join(ROOT, 'project.config.json'), 'utf8'));
    assert.equal(project.appid, 'touristappid');
    assert.equal(fs.existsSync(path.join(ROOT, 'images/school-logo.png')), false);
  });

  test('共享副本被忽略，不进入小程序包', () => {
    const spec = 'cloudfunctions/userLogin/_shared/guard.js';
    const sourceIgnore = fs.readFileSync(path.join(ROOT, '.gitignore'), 'utf8');
    assert.match(sourceIgnore, /cloudfunctions\/\*\*\/_shared\//);
    withIgnoreRepo(sourceIgnore, (dir) => {
      assert.match(checkIgnore(dir, spec), /_shared/);
    });
    const withoutRule = sourceIgnore.split('\n').filter((line) => !line.includes('_shared')).join('\n');
    assert.equal(withoutRule.includes('_shared'), false);
    withIgnoreRepo(withoutRule, (dir) => {
      assert.throws(() => checkIgnore(dir, spec), (error) => error && error.status === 1);
    });
    if (fs.existsSync(path.join(ROOT, '.git'))) {
      assert.match(checkIgnore(ROOT, spec), /_shared/);
    }
    const pack = JSON.parse(fs.readFileSync(path.join(ROOT, 'project.config.json'), 'utf8'));
    const values = (pack.packOptions.ignore || []).map((item) => item.value);
    for (const folder of ['server', 'scripts', 'tests', 'database', 'docs', 'local']) {
      assert.equal(values.includes(folder), true, folder);
    }
  });

  test('学生导入模板非空，必填列有映射，选填别名不必出现在模板里', () => {
    const report = audit.studentImportContract(ROOT);
    assert.ok(report.template.length > 0);
    assert.ok(report.required.length >= 2);
    assert.deepEqual(report.missingRequired, []);
    assert.deepEqual(report.unmapped, []);
    for (const name of report.required) {
      assert.equal(report.template.includes(name), true, name);
      assert.equal(report.readHeaders.includes(name), true, name);
    }
    for (const extra of report.extraReads) {
      assert.equal(report.template.includes(extra), false, extra);
      assert.equal(report.missingRequired.includes(extra), false, extra);
    }
  });

  test('建号和重置请求不对口令字段开口', () => {
    const users = fs.readFileSync(path.join(ROOT, 'pages/admin/users/users.js'), 'utf8');
    const markup = fs.readFileSync(path.join(ROOT, 'pages/admin/users/users.wxml'), 'utf8');
    const importer = fs.readFileSync(path.join(ROOT, 'cloudfunctions/batchImportUsers/index.js'), 'utf8');
    assert.match(users, /buildResetPasswordRequest\(this\.data\.selectedUser\)/);
    assert.match(users, /buildAccountPayload\(userToSave, isEditMode\)/);
    assert.equal(markup.includes('customPassword'), false);
    assert.equal(markup.includes('resetType'), false);
    assert.equal(users.includes('customPassword'), false);
    assert.equal(users.includes('resetType'), false);
    assert.match(importer, /status:\s*'未激活'/);
    assert.equal(importer.includes('passwordHash'), false);
    assert.equal(importer.includes('password:'), false);
    const scope = fs.readFileSync(path.join(ROOT, 'server/shared/scope.js'), 'utf8');
    const fields = scope.slice(scope.indexOf('const ADD_USER_FIELDS'), scope.indexOf('const SEMESTER_COLLECTIONS'));
    assert.equal(fields.includes("'status'"), false);
    assert.equal(users.includes("status: '正常'"), false);
    assert.match(users, /displayAccountStatus/);
    assert.match(markup, /displayStatus/);
    assert.match(markup, /onStatusFilterChange/);
  });
});

describe('空库上的账号与权限链路', { concurrency: false, timeout: 180000 }, () => {
  const cloud = createMemoryCloud();
  const quiet = {};
  let loaded;
  let iso;
  let adminId;
  let teacherId;
  let teacherTemp;
  let studentId;
  let outsiderId;
  let studentTemp;
  let studentPhone;

  function call(name, event) {
    return loaded[name].main(event || {}, {});
  }

  function users() {
    return cloud.snapshot().users || [];
  }

  function userById(id) {
    return users().find((item) => item._id === id);
  }

  function sessions() {
    return cloud.snapshot().auth_sessions || [];
  }

  before(async () => {
    quiet.log = console.log;
    quiet.warn = console.warn;
    quiet.error = console.error;
    console.log = () => {};
    console.warn = () => {};
    console.error = () => {};

    const opened = loadHandlers(cloud);
    loaded = opened.loaded;
    iso = opened.iso;
    assert.equal(cloud.state.initCount, HANDLERS.length);
    for (const name of HANDLERS) {
      assert.equal(loaded[name].main.name, 'protectedCall', name);
      assert.equal(loaded[name].main.length, 2, name);
    }

    const store = createMemoryStore();
    const report = await initialize({
      mode: 'apply',
      target: 'memory',
      env: {
        STURGEON_ADMIN_NAME: '验收管理员',
        STURGEON_ADMIN_PHONE: '13900008001',
        STURGEON_ADMIN_PASSWORD: ADMIN_PASSWORD
      },
      store
    });
    assert.equal(report.applied, true);
    assert.equal(report.target, 'memory');
    assert.equal(JSON.stringify(report).includes(ADMIN_PASSWORD), false);
    const picture = store.snapshot();
    for (const bucket of Object.values(picture)) {
      if (bucket.created) assert.equal(bucket.acl, 'ADMINONLY');
    }
    const admins = picture.users.docs.filter((item) => item.role === 'admin');
    assert.equal(admins.length, 1);
    const admin = admins[0];
    adminId = admin._id;
    assert.equal(admin.mustChangePassword, false);
    assert.equal(admin.authVersion, 0);
    assert.equal(admin.status, '正常');
    assert.equal(Object.hasOwn(admin, 'password'), false);
    assert.match(admin.passwordHash, /^scrypt\$/);
    assert.equal(await passwordLib.verifyPassword(ADMIN_PASSWORD, admin.passwordHash), true);
    for (const [name, bucket] of Object.entries(picture)) {
      if (!bucket.created) continue;
      await cloud.importDocs(name, bucket.docs);
    }
  });

  after(() => {
    console.log = quiet.log;
    console.warn = quiet.warn;
    console.error = quiet.error;
    delete globalThis[CLOUD_KEY];
    if (iso) fs.rmSync(iso, { recursive: true, force: true });
  });

  test('管理员登录、建号、临时口令强制改密、退出后再登录', async () => {
    cloud.setOpenId('');
    const blocked = await call('getSession', {
      actor: { _id: adminId, role: 'admin' }
    });
    assert.equal(blocked.code, 'UNAUTHENTICATED');
    assert.equal(sessions().length, 0);

    cloud.setOpenId('openid-admin');
    const login = await call('userLogin', {
      phone: '13900008001',
      password: ADMIN_PASSWORD,
      actor: { _id: 'forged', role: 'admin' },
      passwordHash: 'forged'
    });
    assert.equal(login.success, true, login.message);
    assert.equal(login.mustChangePassword, false);
    assert.equal(login.data._id, adminId);
    assert.equal(login.data.id, adminId);
    assert.equal(login.data.userId, adminId);
    assert.equal(login.data.role, 'admin');
    assertNoSecrets(login, 'admin login');

    const session = await call('getSession', {});
    assert.equal(session.success, true);
    assert.deepEqual(session.data, login.data);

    const teacher = await call('addUser', {
      name: '李老师',
      phone: '13700008002',
      role: 'teacher',
      teacherId: 'T2026001',
      college: '计算机学院',
      password: 'should-not-store'
    });
    assert.equal(teacher.success, true, teacher.message);
    teacherId = teacher.data.userId;
    teacherTemp = teacher.data.temporaryPassword;
    assert.equal(typeof teacher.data.temporaryPassword, 'string');
    assert.ok(teacher.data.temporaryPassword.length >= 10);
    const teacherRow = userById(teacherId);
    assert.equal(teacherRow.role, 'teacher');
    assert.equal(teacherRow.status, 'active');
    assert.equal(teacherRow.authVersion, 0);
    assert.equal(teacherRow.mustChangePassword, true);
    assert.equal(Object.hasOwn(teacherRow, 'password'), false);
    assert.equal(await passwordLib.verifyPassword(teacher.data.temporaryPassword, teacherRow.passwordHash), true);

    const student = await call('addUser', {
      name: '陈同学',
      phone: '13800008003',
      role: 'student',
      studentId: 'S2026001',
      teacherId,
      dormitoryNumber: '3-201',
      college: '计算机学院',
      className: '计算机一班',
      gender: '男'
    });
    assert.equal(student.success, true, student.message);
    studentId = student.data.userId;
    studentTemp = student.data.temporaryPassword;
    studentPhone = '13800008003';
    const studentRow = userById(studentId);
    assert.equal(studentRow.mustChangePassword, true);
    assert.equal(studentRow.teacherId, teacherId);
    assert.equal(studentRow.dormitoryNumber, '3-201');
    assert.equal(Object.hasOwn(studentRow, 'password'), false);

    const outsider = await call('addUser', {
      name: '周同学',
      phone: '13800008004',
      role: 'student',
      studentId: 'S2026002',
      teacherId: 'other-teacher',
      dormitoryNumber: '4-101',
      college: '计算机学院'
    });
    assert.equal(outsider.success, true, outsider.message);
    outsiderId = outsider.data.userId;

    const duplicate = await call('addUser', {
      name: '重复手机号',
      phone: '13800008003',
      role: 'student',
      studentId: 'S2026999'
    });
    assert.equal(duplicate.success, false);
    assert.equal(users().filter((item) => item.phone === '13800008003').length, 1);

    cloud.setOpenId('openid-student');
    const tempLogin = await call('userLogin', { phone: studentPhone, password: studentTemp });
    assert.equal(tempLogin.success, true, tempLogin.message);
    assert.equal(tempLogin.mustChangePassword, true);
    assert.equal(tempLogin.data.mustChangePassword, true);
    assertNoSecrets(tempLogin, 'temp login');
    const tempSession = sessions().find((item) => item.userId === studentId);
    assert.equal(tempSession.temporary, true);
    assert.equal(tempSession.openid, 'openid-student');
    assert.equal(tempSession.authVersion, 0);
    assert.ok(tempSession.expiresAt - tempSession.issuedAt <= 15 * 60 * 1000);

    const beforeBusiness = cloud.snapshot();
    const blockedInfo = await call('getUserInfo', {});
    const blockedRoom = await call('getDormitoryInfo', { studentId });
    const blockedClean = await call('semesterDataReset', {
      action: 'execute',
      confirmation: '删除学期数据',
      startDate: '2026-01-01',
      endDate: '2026-01-31',
      collection: 'inspections'
    });
    assert.equal(blockedInfo.code, 'PASSWORD_CHANGE_REQUIRED');
    assert.equal(blockedRoom.code, 'PASSWORD_CHANGE_REQUIRED');
    assert.equal(blockedClean.code, 'PASSWORD_CHANGE_REQUIRED');
    assert.deepEqual(cloud.snapshot(), beforeBusiness);

    const still = await call('getSession', {});
    assert.equal(still.success, true);
    assert.equal(still.mustChangePassword, true);

    const changed = await call('changeUserPassword', {
      currentPassword: studentTemp,
      newPassword: NEW_PASSWORD,
      userId: outsiderId
    });
    assert.equal(changed.success, true, changed.message);
    assert.equal(changed.mustChangePassword, false);
    const changedRow = userById(studentId);
    assert.equal(changedRow.authVersion, 1);
    assert.equal(changedRow.mustChangePassword, false);
    assert.equal(Object.hasOwn(changedRow, 'temporaryPasswordExpiresAt'), false);
    assert.equal(Object.hasOwn(changedRow, 'password'), false);
    assert.equal(await passwordLib.verifyPassword(NEW_PASSWORD, changedRow.passwordHash), true);
    assert.equal(sessions().some((item) => item.userId === studentId), false);

    const oldLogin = await call('userLogin', { phone: studentPhone, password: studentTemp });
    assert.equal(oldLogin.success, false);
    assert.equal(oldLogin.code, 'INVALID_CREDENTIALS');

    const again = await call('userLogin', { phone: studentPhone, password: NEW_PASSWORD });
    assert.equal(again.success, true, again.message);
    assert.equal(again.mustChangePassword, false);
    assert.equal(again.data.role, 'student');
    const fresh = sessions().find((item) => item.userId === studentId);
    assert.equal(fresh.temporary, false);
    assert.equal(fresh.authVersion, 1);

    const ended = await call('logout', {});
    assert.deepEqual(ended, { success: true, message: '已退出登录' });
    const gone = await call('getSession', {});
    assert.equal(gone.code, 'UNAUTHENTICATED');
    assert.equal(sessions().some((item) => item.userId === studentId), false);

    const returned = await call('userLogin', { studentId: 'S2026001', password: NEW_PASSWORD });
    assert.equal(returned.success, true, returned.message);
    assert.equal(returned.data._id, studentId);
  });

  test('教师和学生只能访问自己的数据，失败操作不写库', async () => {
    await cloud.database().collection('dormitories').add({
      data: {
        _id: 'dorm-3201',
        dormitoryNumber: '3-201',
        roomNumber: '3-201',
        building: '3号楼',
        buildingName: '3号楼',
        students: [{ _id: studentId, name: '陈同学', studentId: 'S2026001' }]
      }
    });
    await cloud.database().collection('inspections').add({
      data: {
        _id: 'inspection-keep',
        dormitoryNumber: '3-201',
        createTime: new Date('2026-01-15T00:00:00+08:00'),
        totalScore: 90
      }
    });
    await cloud.database().collection('dormitory_tags').add({
      data: { _id: 'tag-keep', teacherId, name: '待清理标记' }
    });

    cloud.setOpenId('openid-student');
    const self = await call('getUserInfo', {});
    assert.equal(self.success, true, self.message);
    assert.equal(self.data._id, studentId);
    assert.equal(self.data.studentId, 'S2026001');
    assertNoSecrets(self, 'student self');

    const room = await call('getDormitoryInfo', { includeMembers: true });
    assert.equal(room.success, true, room.message || room.code);
    assert.equal(room.data.number, '3-201');
    assert.equal(JSON.stringify(room).includes('passwordHash'), false);

    const mates = await call('getRoommates', { openid: 'forged-openid', userId: studentId });
    assert.equal(mates.success, true, mates.message || mates.code);
    assert.equal(mates.data.roomNumber, '3-201');
    assert.equal(mates.data.members.some((item) => item.studentId === 'S2026001'), true);
    assert.equal(JSON.stringify(mates).includes('passwordHash'), false);

    const beforeDeny = cloud.snapshot();
    const crossInfo = await call('getUserInfo', { userId: outsiderId });
    const crossRoom = await call('getDormitoryInfo', { studentId: 'S2026002' });
    const clean = await call('semesterDataReset', {
      action: 'execute',
      confirmation: '删除学期数据',
      startDate: '2026-01-01',
      endDate: '2026-01-31',
      collection: 'inspections'
    });
    const tags = await call('cleanEmptyDormitoryTags', { teacherId });
    const remove = await call('deleteUser', { userId: outsiderId, operatorId: adminId });
    const create = await call('addUser', {
      name: '学生越权建号',
      phone: '13800008005',
      role: 'student',
      studentId: 'S2026005'
    });
    assert.equal(crossInfo.code, 'FORBIDDEN');
    assert.equal(crossRoom.code, 'FORBIDDEN');
    assert.equal(clean.code, 'FORBIDDEN');
    assert.equal(tags.code, 'FORBIDDEN');
    assert.equal(remove.code, 'FORBIDDEN');
    assert.equal(create.code, 'FORBIDDEN');
    assert.deepEqual(cloud.snapshot(), beforeDeny);
  });

  test('教师改密后可看自己的学生，不能看其他学生或清理数据', async () => {
    cloud.setOpenId('openid-teacher');
    const usersBefore = cloud.snapshot().users;
    const sessionsBefore = cloud.snapshot().auth_sessions;
    const wrong = await call('userLogin', { phone: '13700008002', password: 'not-the-temp' });
    assert.equal(wrong.code, 'INVALID_CREDENTIALS');
    assert.deepEqual(cloud.snapshot().users, usersBefore);
    assert.deepEqual(cloud.snapshot().auth_sessions, sessionsBefore);
    assert.ok((cloud.snapshot().auth_attempts || []).length >= 1);

    const tempLogin = await call('userLogin', { phone: '13700008002', password: teacherTemp });
    assert.equal(tempLogin.success, true, tempLogin.message);
    assert.equal(tempLogin.mustChangePassword, true);
    const blocked = await call('getUserInfo', { userId: studentId });
    assert.equal(blocked.code, 'PASSWORD_CHANGE_REQUIRED');

    const changed = await call('changeUserPassword', {
      currentPassword: teacherTemp,
      newPassword: 'Teacher-pass-2'
    });
    assert.equal(changed.success, true, changed.message);
    assert.equal(sessions().some((item) => item.userId === teacherId), false);
    assert.equal(userById(teacherId).mustChangePassword, false);
    assert.equal(Object.hasOwn(userById(teacherId), 'password'), false);

    const again = await call('userLogin', { phone: '13700008002', password: 'Teacher-pass-2' });
    assert.equal(again.success, true, again.message);
    assert.equal(again.mustChangePassword, false);
    const self = await call('getUserInfo', {});
    assert.equal(self.success, true, self.message);
    assert.equal(self.data._id, teacherId);
    assertNoSecrets(self, 'teacher self');

    const own = await call('getUserInfo', { userId: studentId });
    assert.equal(own.success, true, own.message);
    assert.equal(own.data._id, studentId);
    assert.equal(own.data.studentId, 'S2026001');
    assertNoSecrets(own, 'teacher student');

    await cloud.database().collection('dormitory_tag_records').add({
      data: { _id: 'tag-own', teacherId, dormitoryNumber: '9-901', name: '空标记' }
    });
    await cloud.database().collection('dormitory_tag_records').add({
      data: { _id: 'tag-foreign', teacherId: 'other-teacher', dormitoryNumber: '8-801', name: '他人标记' }
    });

    const before = cloud.snapshot();
    const other = await call('getUserInfo', { userId: outsiderId });
    const clean = await call('semesterDataReset', {
      action: 'execute',
      confirmation: '删除学期数据',
      startDate: '2026-01-01',
      endDate: '2026-01-31',
      collection: 'inspections'
    });
    const forgedClean = await call('cleanEmptyDormitoryTags', { teacherId: 'other-teacher' });
    const reset = await call('resetUserPassword', { userId: studentId, newPassword: 'Teacher-pick-1' });
    assert.equal(other.code, 'FORBIDDEN');
    assert.equal(clean.code, 'FORBIDDEN');
    assert.equal(forgedClean.code, 'FORBIDDEN');
    assert.equal(reset.code, 'FORBIDDEN');
    assert.deepEqual(cloud.snapshot(), before);

    const cleaned = await call('cleanEmptyDormitoryTags', {});
    assert.equal(cleaned.success, true, cleaned.message);
    assert.equal(cleaned.deletedCount, 1);
    const tagRows = cloud.snapshot().dormitory_tag_records || [];
    assert.equal(tagRows.some((item) => item._id === 'tag-own'), false);
    assert.equal(tagRows.some((item) => item._id === 'tag-foreign'), true);
    assert.equal((cloud.snapshot().inspections || []).some((item) => item._id === 'inspection-keep'), true);
    assert.equal(userById(studentId).passwordHash, before.users.find((item) => item._id === studentId).passwordHash);
  });

  test('重置使旧会话失效，明文口令不能登录', async () => {
    const previousHash = userById(studentId).passwordHash;
    cloud.setOpenId('openid-admin');
    const adminSession = await call('getSession', {});
    assert.equal(adminSession.success, true, adminSession.message);

    const reset = await call('resetUserPassword', {
      userId: studentId,
      password: 'custom-should-ignore',
      newPassword: 'custom-should-ignore'
    });
    assert.equal(reset.success, true, reset.message);
    assert.equal(Object.keys(reset.data).includes('temporaryPassword'), true);
    assert.equal(reset.data.temporaryPassword === NEW_PASSWORD, false);
    const resetRow = userById(studentId);
    assert.equal(resetRow.mustChangePassword, true);
    assert.equal(resetRow.authVersion, 2);
    assert.notEqual(resetRow.passwordHash, previousHash);
    assert.equal(Object.hasOwn(resetRow, 'password'), false);
    assert.equal(await passwordLib.verifyPassword(reset.data.temporaryPassword, resetRow.passwordHash), true);

    cloud.setOpenId('openid-student');
    const stale = await call('getSession', {});
    assert.equal(stale.code, 'UNAUTHENTICATED');
    assert.equal(sessions().some((item) => item.userId === studentId), false);
    const oldPassword = await call('userLogin', { phone: studentPhone, password: NEW_PASSWORD });
    assert.equal(oldPassword.code, 'INVALID_CREDENTIALS');
    const withTemp = await call('userLogin', { phone: studentPhone, password: reset.data.temporaryPassword });
    assert.equal(withTemp.success, true, withTemp.message);
    assert.equal(withTemp.mustChangePassword, true);

    cloud.setOpenId('openid-legacy');
    await cloud.database().collection('users').add({
      data: {
        _id: 'legacy-plain',
        role: 'student',
        status: 'active',
        authVersion: 0,
        mustChangePassword: false,
        name: '旧账号',
        phone: '13800008009',
        studentId: 'S2026009',
        password: 'legacy-plain-1'
      }
    });
    const plain = await call('userLogin', { phone: '13800008009', password: 'legacy-plain-1' });
    assert.equal(plain.success, false);
    assert.equal(plain.code, 'INVALID_CREDENTIALS');
    assert.equal(userById('legacy-plain').password, 'legacy-plain-1');
    assert.equal(sessions().some((item) => item.userId === 'legacy-plain'), false);

    cloud.setOpenId('openid-admin');
    const cleared = await call('resetUserPassword', { userId: 'legacy-plain' });
    assert.equal(cleared.success, true, cleared.message);
    assert.equal(Object.hasOwn(userById('legacy-plain'), 'password'), false);
    assert.equal(userById('legacy-plain').mustChangePassword, true);
    assert.match(userById('legacy-plain').passwordHash, /^scrypt\$/);
  });

  test('守卫按策略拦住未登录、跨角色和伪造身份，抽出的处理函数只接受本人', async () => {
    const tracker = { handlers: Object.create(null), invocations: [] };
    let opened;
    try {
      opened = loadObservedHandlers(cloud, tracker);
      assert.deepEqual(opened.failures, []);
      assert.ok(opened.names.length >= 100);
      const retired = ['login', 'userRegister', 'resetStudentPassword', 'generateVerificationCode', 'verifyCode'];
      for (const name of retired) assert.equal(opened.names.includes(name), true, name);
      for (const name of opened.names) {
        assert.equal(typeof tracker.handlers[name], 'function', name);
        assert.equal(opened.loaded[name].main.name, 'protectedCall', name);
        assert.equal(opened.loaded[name].main.length, 2, name);
      }

      for (const id of [adminId, teacherId, studentId]) {
        await cloud.database().collection('users').doc(id).update({
          data: { mustChangePassword: false, status: 'active' }
        });
        cloud.setOpenId('openid-observed-' + id);
        await sessionLib.issueSession(cloud, userById(id));
      }

      const forged = {
        actor: { _id: 'forged-admin', role: 'admin' },
        operatorId: 'forged-admin',
        operatorRole: 'admin',
        openid: 'forged-openid',
        openId: 'forged-openid',
        _openid: 'forged-openid',
        passwordHash: 'forged-hash',
        userId: 'forged-user',
        studentId: 'forged-student',
        teacherId: 'forged-teacher',
        currentUserId: 'forged-user'
      };
      const actors = {
        admin: { openid: 'openid-observed-' + adminId, id: adminId },
        teacher: { openid: 'openid-observed-' + teacherId, id: teacherId },
        student: { openid: 'openid-observed-' + studentId, id: studentId }
      };

      function seal() {
        return users().map((item) => [
          item._id,
          item.passwordHash || '',
          item.authVersion,
          item.status,
          item.role,
          Object.hasOwn(item, 'password')
        ]).sort((left, right) => String(left[0]).localeCompare(String(right[0])));
      }

      async function invoke(name, event) {
        tracker.invocations.length = 0;
        const before = seal();
        const result = await opened.loaded[name].main(event, {});
        return { result, invocations: tracker.invocations.slice(), before };
      }

      function assertUntouched(record, label) {
        assert.deepEqual(seal(), record.before, label);
      }

      function assertNoIdentity(event, label) {
        for (const key of IDENTITY_KEYS) {
          assert.equal(Object.hasOwn(event || {}, key), false, label + ' ' + key);
        }
        const text = JSON.stringify(event || {});
        assert.equal(text.includes('forged-admin'), false, label);
        assert.equal(text.includes('forged-openid'), false, label);
        assert.equal(text.includes('forged-hash'), false, label);
      }

      cloud.setOpenId('');
      cloud.state.source = 'wx_client';
      for (const name of opened.names) {
        const policy = roles.getPolicy(name);
        const record = await invoke(name, forged);
        assertUntouched(record, name + ' 未登录');
        if (policy.kind === 'public') {
          assert.equal(record.invocations.length, 1, name);
          assert.equal(record.invocations[0].actorId, '', name);
          assertNoIdentity(record.invocations[0].event, name);
          assert.equal(record.result.success, false, name);
          continue;
        }
        assert.equal(record.invocations.length, 0, name + ' 未登录仍进入处理函数');
        assert.equal(record.result.success, false, name);
        if (policy.kind === 'session' || policy.kind === 'business') {
          assert.equal(record.result.code, 'UNAUTHENTICATED', name);
        } else {
          assert.equal(record.result.code, 'FORBIDDEN', name);
          if (policy.kind === 'retired') assert.equal(record.result.message, '该入口已停用', name);
        }
      }

      for (const role of ['admin', 'teacher', 'student']) {
        cloud.setOpenId(actors[role].openid);
        const alive = await opened.loaded.getSession.main({}, {});
        assert.equal(alive.success, true, role);
        assert.equal(alive.data._id, actors[role].id, role);
        for (const name of opened.names) {
          const policy = roles.getPolicy(name);
          const blockedKind = policy.kind === 'retired' || policy.kind === 'deny' || policy.kind === 'internal';
          const crossRole = policy.kind === 'business'
            && (!Array.isArray(policy.roles) || !policy.roles.includes(role));
          if (!blockedKind && !crossRole) continue;
          const record = await invoke(name, forged);
          assert.equal(record.invocations.length, 0, role + ' ' + name);
          assert.equal(record.result.code, 'FORBIDDEN', role + ' ' + name);
          assertUntouched(record, role + ' ' + name);
        }
      }

      cloud.state.source = 'wx_client,scf';
      cloud.setOpenId('');
      const internal = await invoke('sendSubscriptionMessage', forged);
      assert.equal(internal.invocations.length, 1);
      assert.equal(internal.invocations[0].actorId, '');
      assertNoIdentity(internal.invocations[0].event, 'internal');
      assert.equal(internal.result.success, false);
      assertUntouched(internal, 'internal');
      cloud.state.source = 'wx_client';

      cloud.setOpenId(actors.student.openid);
      const sessionView = await invoke('getSession', forged);
      assert.equal(sessionView.result.success, true);
      assert.equal(sessionView.invocations.length, 1);
      assert.equal(sessionView.invocations[0].actorId, studentId);
      assertNoIdentity(sessionView.invocations[0].event, 'getSession');
      assert.equal(sessionView.result.data._id, studentId);
      assert.equal(sessionView.result.data.role, 'student');

      const passwordAttempt = await invoke('changeUserPassword', forged);
      assert.equal(passwordAttempt.invocations.length, 1);
      assert.equal(passwordAttempt.invocations[0].actorId, studentId);
      assertNoIdentity(passwordAttempt.invocations[0].event, 'changeUserPassword');
      assert.equal(passwordAttempt.result.success, false);
      assertUntouched(passwordAttempt, 'changeUserPassword');

      const selfInfo = await invoke('getUserInfo', {});
      assert.equal(selfInfo.result.success, true, selfInfo.result.message);
      assert.equal(selfInfo.invocations.length, 1);
      assert.equal(selfInfo.invocations[0].actorId, studentId);
      assert.equal(selfInfo.invocations[0].event.userId, studentId);
      assert.equal(selfInfo.result.data._id, studentId);
      assertNoSecrets(selfInfo.result, 'observed self');

      const crossInfo = await invoke('getUserInfo', forged);
      assert.equal(crossInfo.invocations.length, 0);
      assert.equal(crossInfo.result.code, 'FORBIDDEN');
      assertUntouched(crossInfo, 'cross info');

      const directInfo = await tracker.handlers.getUserInfo(
        { userId: outsiderId, actor: { _id: studentId, role: 'admin' } },
        {},
        userById(studentId)
      );
      assert.equal(directInfo.success, false);
      const ownDirect = await tracker.handlers.getUserInfo({}, {}, userById(studentId));
      assert.equal(ownDirect.success, true);
      assert.equal(ownDirect.data._id, studentId);

      const foreignRoom = await invoke('getDormitoryInfo', { studentId: 'S2026002', includeMembers: true });
      assert.equal(foreignRoom.invocations.length, 0);
      assert.equal(foreignRoom.result.code, 'FORBIDDEN');
      assertUntouched(foreignRoom, 'foreign room');

      const ownRoom = await invoke('getDormitoryInfo', { includeMembers: true });
      assert.equal(ownRoom.result.success, true, ownRoom.result.message || ownRoom.result.code);
      assert.equal(ownRoom.invocations.length, 1);
      assert.equal(ownRoom.invocations[0].event.studentId, studentId);
      assert.equal(ownRoom.result.data.number, '3-201');
      const roomAgain = await tracker.handlers.getDormitoryInfo(
        ownRoom.invocations[0].event,
        {},
        userById(studentId)
      );
      assert.equal(roomAgain.success, true);
      assert.equal(roomAgain.data.number, '3-201');

      const foreignMates = await invoke('getRoommates', { userId: outsiderId, openid: 'forged-openid' });
      assert.equal(foreignMates.invocations.length, 0);
      assert.equal(foreignMates.result.code, 'FORBIDDEN');
      assertUntouched(foreignMates, 'foreign mates');

      cloud.setOpenId(actors.teacher.openid);
      const ownStudent = await invoke('getUserInfo', { userId: studentId });
      assert.equal(ownStudent.result.success, true, ownStudent.result.message);
      assert.equal(ownStudent.invocations.length, 1);
      assert.equal(ownStudent.invocations[0].actorId, teacherId);
      assert.equal(ownStudent.result.data._id, studentId);
      assertNoSecrets(ownStudent.result, 'teacher student');
      const otherStudent = await invoke('getUserInfo', { userId: outsiderId, teacherId: 'other-teacher' });
      assert.equal(otherStudent.invocations.length, 0);
      assert.equal(otherStudent.result.code, 'FORBIDDEN');
      const forgedClean = await invoke('cleanEmptyDormitoryTags', { teacherId: 'other-teacher' });
      assert.equal(forgedClean.invocations.length, 0);
      assert.equal(forgedClean.result.code, 'FORBIDDEN');
      assertUntouched(forgedClean, 'forged clean');

      cloud.setOpenId(actors.student.openid);
      const studentAdd = await invoke('addUser', {
        name: '越权建号',
        phone: '13800008077',
        role: 'admin',
        actor: { _id: adminId, role: 'admin' }
      });
      assert.equal(studentAdd.invocations.length, 0);
      assert.equal(studentAdd.result.code, 'FORBIDDEN');
      assertUntouched(studentAdd, 'student add');
      const directAdd = await tracker.handlers.addUser({
        name: '越权建号',
        phone: '13800008077',
        role: 'student',
        studentId: 'S2026077',
        actor: { _id: adminId, role: 'admin' }
      }, {}, userById(studentId));
      assert.notEqual(directAdd.success, true);
      assert.equal(users().some((item) => item.phone === '13800008077'), false);

      const studentDelete = await invoke('deleteUser', {
        userId: outsiderId,
        operatorId: adminId,
        actor: { _id: adminId, role: 'admin' }
      });
      assert.equal(studentDelete.invocations.length, 0);
      assert.equal(studentDelete.result.code, 'FORBIDDEN');
      assert.equal(Boolean(userById(outsiderId)), true);
      const directDelete = await tracker.handlers.deleteUser({
        userId: outsiderId,
        operatorId: studentId
      }, {}, userById(studentId));
      assert.notEqual(directDelete.success, true);
      assert.equal(Boolean(userById(outsiderId)), true);

      const hashBeforeReset = userById(studentId).passwordHash;
      const directReset = await tracker.handlers.resetUserPassword({
        userId: studentId,
        newPassword: 'Student-pick-9',
        password: 'Student-pick-9'
      }, {}, userById(studentId));
      assert.notEqual(directReset.success, true);
      assert.equal(userById(studentId).passwordHash, hashBeforeReset);

      cloud.setOpenId(actors.admin.openid);
      const created = await invoke('addUser', {
        name: '韩同学',
        phone: '13800008077',
        role: 'student',
        studentId: 'S2026077',
        college: '计算机学院',
        password: 'should-not-store',
        status: '正常',
        actor: { _id: 'forged-admin', role: 'admin' }
      });
      assert.equal(created.result.success, true, created.result.message);
      assert.equal(created.invocations.length, 1);
      assert.equal(created.invocations[0].actorId, adminId);
      assert.equal(Object.hasOwn(created.invocations[0].event, 'status'), false);
      assert.equal(Object.hasOwn(created.invocations[0].event, 'password'), false);
      assert.equal(Object.hasOwn(created.invocations[0].event, 'actor'), false);
      const createdRow = userById(created.result.data.userId);
      assert.equal(createdRow.status, 'active');
      assert.equal(createdRow.mustChangePassword, true);
      assert.equal(Object.hasOwn(createdRow, 'password'), false);
      assert.equal(await passwordLib.verifyPassword(created.result.data.temporaryPassword, createdRow.passwordHash), true);

      const ended = await invoke('logout', forged);
      assert.equal(ended.result.success, true);
      assert.equal(ended.invocations[0].actorId, adminId);
      assertNoIdentity(ended.invocations[0].event, 'logout');
      assert.equal(sessions().some((item) => item.openid === actors.admin.openid), false);
      assert.equal(sessions().some((item) => item.userId === studentId), true);
    } finally {
      cloud.state.source = 'wx_client';
      delete globalThis[TRACKER_KEY];
      if (opened) fs.rmSync(opened.iso, { recursive: true, force: true });
    }
  });
});
