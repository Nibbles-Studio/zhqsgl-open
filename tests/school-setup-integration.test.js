'use strict';

const { describe, test, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');

const { prepareCloud } = require('../scripts/prepare-cloud');
const { prepareMiniapp } = require('../local/miniapp');
const { auditComponents } = require('../local/client/components');
const { initialize, createMemoryStore } = require('../database/init-lib');
const { ADMIN_ACL } = require('../database/schema');
const { hashPassword } = require('../server/shared/password');
const { createHost, waitUntil } = require('./support/local-host');
const runtime = require('./support/local-runtime');

prepareCloud({ root: runtime.repo });

const HOMES = {
  admin: '/pages/admin/dashboard/dashboard',
  teacher: '/pages/teacher/home/home',
  student: '/pages/student/home/home'
};
const SETTINGS = 'pages/admin/settings/settings';
const DEMO_ROOM = 'DEMO-1-101';
const DEMO_PASSWORD = 'Phase3Demo9x';
const ADMIN_INPUT = {
  name: '沈验收',
  phone: '13900001111',
  password: 'CorrectHorse9'
};

const state = {
  ready: false,
  secrets: [DEMO_PASSWORD, ADMIN_INPUT.password],
  accounts: [],
  logs: [],
  preservedListener: ''
};

function cleanEnv(extra) {
  return Object.assign({
    PATH: process.env.PATH || '',
    HOME: process.env.HOME || '',
    TMPDIR: process.env.TMPDIR || os.tmpdir(),
    LANG: process.env.LANG || 'C'
  }, extra || {});
}

function input(value) {
  return { detail: { value } };
}

function indexed(index, field, value) {
  return { currentTarget: { dataset: { index, field } }, detail: { value } };
}

function request(options) {
  return new Promise((resolve, reject) => {
    const payload = options.body === undefined ? null : Buffer.from(JSON.stringify(options.body));
    const headers = Object.assign({}, options.headers || {});
    if (options.key) headers['x-local-key'] = options.key;
    if (payload) {
      headers['content-type'] = 'application/json';
      headers['content-length'] = String(payload.length);
    }
    const req = http.request({
      hostname: '127.0.0.1',
      port: state.port,
      method: options.method || 'GET',
      path: options.path,
      headers
    }, (res) => {
      const chunks = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('end', () => {
        const raw = Buffer.concat(chunks).toString('utf8');
        let json = null;
        try {
          json = JSON.parse(raw);
        } catch (error) {
          json = null;
        }
        resolve({ status: res.statusCode, json, raw });
      });
    });
    req.on('error', reject);
    req.end(payload || undefined);
  });
}

function hiddenOutput() {
  const server = state.session ? `${state.session.text()}\n${state.session.errorText()}` : '';
  return [server, state.logs.join('\n'), JSON.stringify(state.host ? state.host.calls : [])].join('\n');
}

function serverLog() {
  const live = state.session ? `${state.session.text()}\n${state.session.errorText()}` : '';
  return `${live}\n${state.logs.join('\n')}`;
}

function businessLog(text) {
  const kept = [];
  let banner = false;
  String(text || '').split('\n').forEach((line) => {
    if (line.includes('可登录的虚构账号如下')) {
      banner = true;
      return;
    }
    if (banner) {
      if (/^\s+(admin|teacher|student)\s/.test(line)) return;
      banner = false;
    }
    kept.push(line);
  });
  return kept.join('\n');
}

function assertNoPersonalInfo(text) {
  const raw = businessLog(text);
  const found = [];
  state.accounts.forEach((account) => {
    [
      ['手机号', account.phone],
      ['姓名', account.name],
      ['学工号', account.studentId],
      ['学工号', account.teacherId],
      ['学工号', account.workId]
    ].forEach((pair) => {
      const value = pair[1];
      if (typeof value !== 'string' || !value || !raw.includes(value)) return;
      const redacted = raw.split(value).join(`[${pair[0]}]`);
      const line = redacted.split('\n').find((item) => item.includes(`[${pair[0]}]`)) || '';
      found.push(`${pair[0]}：${line.trim().slice(0, 160)}`);
    });
  });
  if (raw.includes('scrypt$')) found.push('口令哈希');
  if (found.length) throw new Error(`服务日志含有个人信息。${found.join('；')}`);
}

function readStoredSchool() {
  const db = JSON.parse(fs.readFileSync(path.join(state.localRoot, 'data', 'db.json'), 'utf8'));
  const collection = db.collections && db.collections.school_config;
  assert.equal(Boolean(collection && collection.exists), true);
  assert.deepEqual(collection.order, ['school']);
  const row = collection.docs.school;
  assert.equal(row && row._id, 'school');
  return row;
}

async function callCloud(name, data) {
  const response = await state.host.wx.cloud.callFunction({ name, data: data || {} });
  return response && response.result;
}

async function readConfig() {
  const result = await callCloud('getSchoolConfig', {});
  assert.equal(result && result.success, true, result && result.message);
  return result.data;
}

function rememberAccounts() {
  const accounts = runtime.readAccounts(path.join(state.localRoot, 'demo-accounts.json'));
  accounts.forEach((account) => state.secrets.push(account.password));
  state.accounts = accounts;
  const key = fs.readFileSync(path.join(state.localRoot, 'local.key'), 'utf8').trim();
  state.secrets.push(key);
  state.key = key;
}

function accountOf(role, studentId) {
  const account = runtime.accountBy(state.accounts, role, studentId);
  assert.ok(account, `${role} 演示账号不存在`);
  return account;
}

async function boot() {
  if (state.ready) return;
  state.preservedListener = runtime.listenerPid(37891);
  state.localRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'school-setup-e2e-'));
  state.copyDir = fs.mkdtempSync(path.join(os.tmpdir(), 'school-setup-copy-'));
  state.session = await runtime.startCommand(state.localRoot);
  state.port = state.session.port;
  assert.equal(state.port > 0 && state.port < 65536, true);
  assert.notEqual(state.port, 37891);
  if (state.preservedListener) assert.notEqual(runtime.listenerPid(37891), '');
  rememberAccounts();
  state.copyDir = await prepareMiniapp({
    baseUrl: `http://127.0.0.1:${state.port}`,
    token: state.key,
    rootDir: runtime.repo,
    outputDir: state.copyDir
  });
  state.host = createHost();
  state.host.install();
  const cloud = require(path.join(state.copyDir, 'local-adapter/cloud.js'));
  state.host.attachCloud(cloud);
  require(path.join(state.copyDir, 'app.js'));
  await state.host.app().onLaunch();
  [
    ['pages/login/login', 'pages/login/login.js'],
    ['pages/admin/dashboard/dashboard', 'pages/admin/dashboard/dashboard.js'],
    ['pages/admin/users/users', 'pages/admin/users/users.js'],
    [SETTINGS, 'pages/admin/settings/settings.js'],
    ['pages/teacher/home/home', 'pages/teacher/home/home.js'],
    ['pages/teacher/settings/settings', 'pages/teacher/settings/settings.js'],
    ['pages/teacher/inspection-assign/inspection-assign', 'pages/teacher/inspection-assign/inspection-assign.js'],
    ['pages/teacher/inspection-execute/inspection-execute', 'pages/teacher/inspection-execute/inspection-execute.js'],
    ['pages/teacher/dormitory-list/dormitory-list', 'pages/teacher/dormitory-list/dormitory-list.js'],
    ['pages/student/home/home', 'pages/student/home/home.js'],
    ['pages/student/report-menu/report-menu', 'pages/student/report-menu/report-menu.js']
  ].forEach((item) => state.host.load(item[0], path.join(state.copyDir, item[1])));
  state.ready = true;
}

async function shutdown() {
  if (state.host) state.host.closeAll();
  if (state.session) state.logs.push(`${state.session.text()}\n${state.session.errorText()}`);
  if (state.localRoot && fs.existsSync(state.localRoot)) runtime.stopCommand(state.localRoot);
  if (state.session && state.session.child && state.session.child.exitCode === null) {
    state.session.child.kill('SIGKILL');
    await runtime.waitExit(state.session.child, 5000).catch(() => {});
  }
  const temporary = fs.realpathSync(os.tmpdir());
  [state.localRoot, state.copyDir].forEach((dir) => {
    if (!dir || !fs.existsSync(dir)) return;
    const real = fs.realpathSync(dir);
    if (real !== temporary && !real.startsWith(`${temporary}${path.sep}`)) {
      throw new Error('拒绝删除临时目录以外的数据');
    }
    fs.rmSync(real, { recursive: true, force: true });
  });
  state.localRoot = '';
  state.copyDir = '';
  state.session = null;
  state.ready = false;
}

async function logout() {
  state.host.resetUi();
  state.host.closeAll();
  await state.host.app().logout({ redirect: false, silent: true });
}

async function loginWith(account) {
  state.host.resetUi();
  const page = await state.host.open('pages/login/login');
  if (state.host.navigations.length) {
    return {
      restored: true,
      url: state.host.navigations[state.host.navigations.length - 1].url,
      page
    };
  }
  page.setData({ loginType: 'phone', phone: account.phone, studentId: '', password: account.password });
  page.checkCanLogin();
  assert.equal(page.data.canLogin, true, '登录页拒绝了虚构账号');
  page.login();
  return waitUntil(() => {
    if (page.data.loginLoading) return null;
    const nav = state.host.navigations[state.host.navigations.length - 1];
    if (nav) return { url: nav.url, page };
    if (page.data.viewMode === 'changePassword') return { change: true, page };
    if (state.host.toasts.length) return { toast: state.host.toasts[state.host.toasts.length - 1], page };
    return null;
  }, 20000, '登录没有完成');
}

async function ensureRole(role, studentId) {
  await logout();
  const account = accountOf(role, studentId);
  const outcome = await loginWith(account);
  assert.equal(outcome.url, HOMES[role], outcome.toast || `${role} 没有进入首页`);
  return account;
}

function assertStep(page) {
  const ok = page.nextStep();
  assert.equal(ok, true, page.data.stepError || '向导步骤没有通过');
}

function fillSetup(page) {
  page.onSchoolNameChange(input('青岚示范学校'));
  page.onCollegeChange(indexed(0, '', '青岚书院'));
  page.onCollegeChange(indexed(1, '', '临溪书院'));
  while (page.data.draft.colleges.length > 2) {
    page.removeCollege(indexed(page.data.draft.colleges.length - 1));
  }
  assertStep(page);
  page.addBuilding();
  page.onBuildingChange(indexed(0, 'campus', '钱湖'));
  page.onBuildingChange(indexed(0, 'name', '01'));
  page.addBuilding();
  page.onBuildingChange(indexed(1, 'campus', '回龙'));
  page.onBuildingChange(indexed(1, 'name', '02'));
  page.addBuilding();
  page.onBuildingChange(indexed(2, 'campus', ''));
  page.onBuildingChange(indexed(2, 'name', 'A栋'));
  assertStep(page);
  assert.equal(page.data.draft.inspection.scoringEnabled, false);
  page.onIssueChange(indexed(0, 'deduction', '0'));
  assertStep(page);
  assert.equal(page.data.draft.notifications.taskTemplateId, '');
  assert.equal(page.data.draft.notifications.problemTemplateId, '');
  assertStep(page);
  assert.equal(page.data.preview.scoringText, '不计分');
  assert.deepEqual(page.data.preview.buildings.map((item) => item.label), ['钱湖 01', '回龙 02', 'A栋']);
}

async function savedConfig() {
  const data = await readConfig();
  assert.equal(data.configured, true);
  return data;
}

function runInit(args, env) {
  return spawnSync(process.execPath, ['database/init.js'].concat(args), {
    cwd: runtime.repo,
    encoding: 'utf8',
    env: cleanEnv(env),
    timeout: 60000
  });
}

test('新库演练不写云，已有学校配置再次初始化不被覆盖', async () => {
  const dry = runInit([], {});
  assert.equal(dry.status, 0, dry.stderr || dry.stdout);
  const dryJson = JSON.parse(dry.stdout);
  assert.equal(dryJson.applied, false);
  assert.equal(dryJson.mode, 'dry-run');
  assert.equal(dryJson.target, 'memory');
  assert.equal(dryJson.collections.some((item) => item.name === 'school_config' && item.action === 'ensure'), true);
  assert.equal(dryJson.permissions.some((item) => item.name === 'school_config' && item.acl === ADMIN_ACL), true);
  assert.equal(dry.stdout.includes('scrypt$'), false);
  assert.equal(dry.stdout.includes(DEMO_PASSWORD), false);

  const demo = runInit(['--demo'], { STURGEON_DEMO_PASSWORD: DEMO_PASSWORD });
  assert.equal(demo.status, 0, demo.stderr || demo.stdout);
  const demoJson = JSON.parse(demo.stdout);
  assert.equal(demoJson.applied, true);
  assert.equal(demoJson.target, 'memory');
  assert.equal(demoJson.collections.some((item) => item.name === 'school_config' && item.action === 'created'), true);
  assert.equal(demoJson.permissions.some((item) => item.name === 'school_config' && item.acl === ADMIN_ACL), true);
  assert.equal(demo.stdout.includes(DEMO_PASSWORD), false);
  assert.equal(demo.stdout.includes('scrypt$'), false);
  assert.equal(JSON.stringify(demoJson).includes('schoolName'), false);

  const store = createMemoryStore();
  const created = await initialize({
    mode: 'apply',
    target: 'memory',
    store,
    admin: ADMIN_INPUT,
    hashPassword,
    enableDemoSeed: false,
    env: {},
    now: () => 1700000000000
  });
  assert.equal(created.applied, true);
  assert.equal(created.collections.some((item) => item.name === 'school_config' && item.action === 'created'), true);
  assert.equal(store.snapshot().school_config.acl, ADMIN_ACL);
  assert.equal(store.snapshot().school_config.docs.length, 0);

  const existing = {
    _id: 'school',
    version: 4,
    config: {
      schoolName: '已有学校',
      colleges: ['旧学院'],
      buildings: [{ campus: '钱湖', name: '01' }]
    },
    password: 'legacy-plain'
  };
  await store.insert('school_config', existing);
  const again = await initialize({
    mode: 'apply',
    target: 'memory',
    store,
    admin: ADMIN_INPUT,
    hashPassword: async () => 'unused-hash',
    enableDemoSeed: false,
    env: {},
    now: () => 1700000000001
  });
  assert.equal(again.collections.some((item) => item.name === 'school_config' && item.action === 'exists'), true);
  const rows = store.snapshot().school_config.docs;
  assert.equal(rows.length, 1);
  assert.equal(rows[0].version, 4);
  assert.equal(rows[0].config.schoolName, '已有学校');
  assert.equal(rows[0].config.buildings[0].name, '01');
  assert.equal(rows[0].password, 'legacy-plain');
  assert.equal(JSON.stringify(created).includes(ADMIN_INPUT.password), false);
  assert.equal(JSON.stringify(again).includes('legacy-plain'), false);
});

describe('学校配置本地联调', { concurrency: 1, timeout: 180000 }, () => {
  after(async () => {
    await shutdown();
    runtime.assertHidden(hiddenOutput(), state.secrets);
    assertNoPersonalInfo(serverLog());
    if (state.host) assert.equal(state.host.responseHasHash(), false);
    if (state.preservedListener) {
      assert.equal(runtime.listenerPid(37891), state.preservedListener);
    }
  });

  test('临时端口、新库空配置、小程序副本路由和组件', async () => {
    await boot();
    const missing = await request({ method: 'GET', path: '/health' });
    assert.equal(missing.status, 401);
    const health = await request({ method: 'GET', path: '/health', key: state.key });
    assert.equal(health.status, 200);
    assert.equal(health.json.mode, 'local');
    const listening = runtime.lsof(['-nP', '-iTCP:' + state.port, '-sTCP:LISTEN']);
    assert.match(listening, new RegExp(`127\\.0\\.0\\.1:${state.port}`));
    assert.equal(listening.includes('0.0.0.0:'), false);

    const project = JSON.parse(fs.readFileSync(path.join(state.copyDir, 'project.config.json'), 'utf8'));
    assert.equal(project.appid, 'touristappid');
    assert.equal(project.cloudfunctionRoot, undefined);
    const app = JSON.parse(fs.readFileSync(path.join(state.copyDir, 'app.json'), 'utf8'));
    assert.equal(app.pages.includes('pages/admin/settings/settings'), true);
    ['js', 'wxml', 'json', 'wxss'].forEach((ext) => {
      assert.equal(fs.existsSync(path.join(state.copyDir, `pages/admin/settings/settings.${ext}`)), true);
    });
    const settingsJson = JSON.parse(fs.readFileSync(path.join(state.copyDir, 'pages/admin/settings/settings.json'), 'utf8'));
    ['t-button', 't-input', 't-switch', 't-steps', 't-step-item'].forEach((tag) => {
      assert.equal(Boolean(settingsJson.usingComponents[tag]), true, tag);
    });
    const audit = auditComponents(state.copyDir);
    assert.deepEqual(audit.unresolved, []);
    assert.equal(audit.globalComponents.includes('t-button'), true);

    const db = JSON.parse(fs.readFileSync(path.join(state.localRoot, 'data', 'db.json'), 'utf8'));
    const school = db.collections && db.collections.school_config;
    assert.equal(Boolean(school && school.exists), true);
    assert.deepEqual(school.docs, {});
  });

  test('未配置时原流程继续，默认不计分，消息不发送', async () => {
    await boot();
    await ensureRole('admin');
    const dashboard = await state.host.open('pages/admin/dashboard/dashboard');
    await waitUntil(() => dashboard.data.schoolSetup && dashboard.data.schoolSetup.state === 'unconfigured', 15000, '管理员首页没有显示未配置');
    await waitUntil(() => state.host.calls.some((item) => item.name === 'getAdminStats' && item.ok), 15000, '未配置时管理员统计没有成功');
    assert.match(dashboard.data.schoolSetup.message, /仍可继续使用/);
    state.host.closeAll();

    const users = await state.host.open('pages/admin/users/users');
    await waitUntil(() => users.data.schoolConfigStatus, 15000, '账户管理没有读取学校配置');
    assert.match(users.data.schoolConfigStatus, /尚未配置/);
    assert.equal(users.data.departmentOptions.some((item) => item.value === '计算机学院'), true);
    assert.equal(users.data.loading === false || Array.isArray(users.data.departmentOptions), true);
    state.host.closeAll();

    await ensureRole('teacher');
    const teacherHome = await state.host.open('pages/teacher/home/home');
    await waitUntil(() => state.host.calls.some((item) => item.name === 'getTeacherStatistics' && item.ok), 15000, '未配置时教师首页没有成功');
    assert.equal(teacherHome.data.userInfo.role, 'teacher');
    state.host.closeAll();

    const execute = await state.host.open('pages/teacher/inspection-execute/inspection-execute', { dormitoryNumber: DEMO_ROOM });
    await waitUntil(() => execute.data.issueRule && execute.data.issueRule.status === 'unconfigured', 15000, '未配置时查寝页没有沿用原标签');
    assert.equal(execute.data.scoringEnabled, false);
    assert.equal(execute.data.issueRule.allowSubmit, true);
    assert.equal(execute.data.scorePreview.blocked, false);
    assert.equal(execute.data.issueTypes.length, 7);
    state.host.closeAll();

    const assigned = await callCloud('assignInspectionTasks', {
      assignments: [{
        studentId: 'S-DEMO-0001',
        dormitoryNumber: DEMO_ROOM,
        description: '未配置验收'
      }]
    });
    assert.equal(assigned.success, true, assigned.message);
    assert.equal(assigned.data.notificationSent, false);
    assert.equal(assigned.data.notificationCode, 'NOT_CONFIGURED');

    const forged = await callCloud('sendSubscriptionMessage', {
      notice: 'task',
      templateId: 'HackerTemplate',
      studentIds: ['S-DEMO-0001']
    });
    assert.equal(forged.success, false);
    assert.match(forged.message, /订阅消息只能由云函数内部调用/);

    const saved = await callCloud('saveInspectionResult', {
      inspectionData: {
        dormitoryNumber: DEMO_ROOM,
        totalScore: 86,
        issues: [],
        photos: [],
        overallNotes: '未配置沿用原分数',
        status: 'completed'
      }
    });
    assert.equal(saved.success, true, saved.message);
    assert.equal(saved.data.totalScore, 86);
    assert.equal(saved.data.notificationSent, false);

    await ensureRole('student', 'S-DEMO-0001');
    const report = await state.host.open('pages/student/report-menu/report-menu');
    await waitUntil(() => report.data.schoolConfigMode === 'missing', 15000, '学生上报页没有说明未配置');
    assert.equal(report.data.taskSubscribeEnabled, false);
    assert.equal(report.data.problemSubscribeEnabled, false);
    assert.match(report.data.subscribeStepContent, /不影响上报和查寝/);
    const unread = await readConfig();
    assert.equal(unread.configured, false);
    assert.equal(unread.version, 0);
    assert.equal(unread.config, null);
    const denied = await callCloud('saveSchoolConfig', {
      version: 0,
      role: 'admin',
      config: { schoolName: '学生越权' }
    });
    assert.equal(denied.success, false);
    assert.match(denied.message, /没有权限/);
    const still = await readConfig();
    assert.equal(still.configured, false);
  });

  test('管理员向导保存、再次编辑、版本冲突，师生只能读', async () => {
    await boot();
    await ensureRole('admin');
    const dashboard = await state.host.open('pages/admin/dashboard/dashboard');
    await waitUntil(() => dashboard.data.schoolSetup && dashboard.data.schoolSetup.state === 'unconfigured', 15000, '仪表盘没有显示未配置');
    dashboard.navigateToSettings();
    assert.equal(state.host.navigations.some((item) => item.url === '/pages/admin/settings/settings'), true);
    const wizard = await state.host.open(SETTINGS);
    await waitUntil(() => wizard.data.loaded && wizard.data.mode === 'setup', 15000, '向导没有进入首次配置');
    assert.equal(wizard.data.canWrite, true);
    assert.equal(wizard.data.version, 0);
    assert.equal(wizard.data.draft.inspection.scoringEnabled, false);
    fillSetup(wizard);
    const first = await wizard.save();
    assert.equal(first.ok, true, wizard.data.statusBanner && wizard.data.statusBanner.message);
    assert.equal(first.version, 1);
    assert.equal(wizard.data.saved, true);
    assert.match(wizard.data.successMessage, /导入学生/);
    const blocked = await wizard.save();
    assert.equal(blocked.code, 'ALREADY_SAVED');
    wizard.openUserImport();
    assert.equal(state.host.navigations.some((item) => item.url === '/pages/admin/users/users?openImport=1'), true);
    const importer = await state.host.open('pages/admin/users/users', { openImport: '1' });
    await waitUntil(() => importer.data.batchImportVisible === true, 15000, 'openImport=1 没有打开批量导入界面');
    assert.equal(importer.data.importStep, 0);
    assert.deepEqual(importer.data.importFiles, []);
    assert.deepEqual(importer.data.importPreviewData, []);

    const stored = await savedConfig();
    assert.equal(stored.version, 1);
    assert.equal(stored.config.schoolName, '青岚示范学校');
    assert.deepEqual(stored.config.colleges, ['青岚书院', '临溪书院']);
    assert.deepEqual(stored.config.buildings, [
      { campus: '钱湖', name: '01' },
      { campus: '回龙', name: '02' },
      { campus: '', name: 'A栋' }
    ]);
    assert.equal(stored.config.inspection.scoringEnabled, false);
    assert.equal(stored.config.inspection.issueTypes[0].deduction, 0);
    assert.equal(stored.config.notifications.taskTemplateId, '');
    assert.equal(stored.config.notifications.problemTemplateId, '');
    assert.equal(stored.config.password, undefined);

    const duplicate = structuredClone(stored.config);
    duplicate.password = 'hidden-pass';
    duplicate.buildings.unshift({ campus: '钱湖', name: '01' });
    const deduped = await callCloud('saveSchoolConfig', { version: stored.version, config: duplicate });
    assert.equal(deduped.success, true, deduped.message);
    assert.equal(deduped.data.version, 2);
    assert.equal(deduped.data.config.password, undefined);
    assert.deepEqual(deduped.data.config.buildings, [
      { campus: '钱湖', name: '01' },
      { campus: '回龙', name: '02' },
      { campus: '', name: 'A栋' }
    ]);

    const selector = await callCloud('saveSchoolConfig', {
      version: 2,
      collection: 'users',
      config: deduped.data.config
    });
    assert.equal(selector.success, false);
    assert.match(selector.message, /没有权限/);

    state.host.closeAll();
    const editor = await state.host.open(SETTINGS);
    await waitUntil(() => editor.data.loaded && editor.data.version === 2, 15000, '再次编辑没有读到版本 2');
    assert.equal(editor.data.mode, 'edit');
    assert.equal(editor.data.draft.buildings[0].name, '01');
    editor.onScoringChange(input(true));
    editor.onIssueChange(indexed(0, 'deduction', '20'));
    editor.onIssueChange(indexed(0, 'name', '地面有灰'));
    const revised = await editor.save();
    assert.equal(revised.ok, true, editor.data.statusBanner && editor.data.statusBanner.message);
    assert.equal(revised.version, 3);
    const revisedData = await savedConfig();
    assert.equal(revisedData.config.inspection.scoringEnabled, true);
    assert.equal(revisedData.config.inspection.issueTypes[0].name, '地面有灰');
    assert.equal(revisedData.config.inspection.issueTypes[0].deduction, 20);
    assert.equal(revisedData.config.buildings[0].name, '01');

    state.host.closeAll();
    const left = await state.host.open(SETTINGS);
    const right = await state.host.open(SETTINGS);
    await waitUntil(() => left.data.loaded && right.data.loaded && left.data.version === 3 && right.data.version === 3, 15000, '两个编辑页没有读到同一版本');
    const beforeRace = readStoredSchool();
    assert.equal(beforeRace.version, 3);
    assert.equal(beforeRace.config.schoolName, '青岚示范学校');
    left.onSchoolNameChange(input('青岚甲校'));
    right.onSchoolNameChange(input('青岚乙校'));
    const raced = await Promise.all([left.save(), right.save()]);
    const winners = raced.filter((item) => item.ok);
    const losers = raced.filter((item) => !item.ok);
    assert.equal(winners.length, 1, JSON.stringify(raced));
    assert.equal(losers.length, 1);
    assert.equal(losers[0].code, 'VERSION_CONFLICT');
    assert.equal(left.data.canWrite && right.data.canWrite, false);
    assert.equal([left, right].some((page) => page.data.statusBanner && page.data.statusBanner.kind === 'conflict'), true);
    const settled = await savedConfig();
    const afterRace = readStoredSchool();
    assert.equal(settled.version, 4);
    assert.equal(afterRace.version, beforeRace.version + 1);
    assert.equal(['青岚甲校', '青岚乙校'].includes(afterRace.config.schoolName), true);
    assert.equal(settled.config.schoolName, afterRace.config.schoolName);
    const loserName = afterRace.config.schoolName === '青岚甲校' ? '青岚乙校' : '青岚甲校';
    assert.equal(JSON.stringify(afterRace).includes(loserName), false);
    assert.deepEqual(afterRace.config.colleges, beforeRace.config.colleges);
    assert.deepEqual(afterRace.config.buildings, beforeRace.config.buildings);
    assert.deepEqual(afterRace.config.inspection, beforeRace.config.inspection);
    const staleConfig = structuredClone(afterRace.config);
    staleConfig.schoolName = '青岚冲突未写入';
    const stale = await callCloud('saveSchoolConfig', {
      version: beforeRace.version,
      config: staleConfig
    });
    assert.equal(stale.success, false);
    assert.equal(stale.code, 'VERSION_CONFLICT');
    assert.deepEqual(readStoredSchool(), afterRace);
    assert.equal(JSON.stringify(readStoredSchool()).includes('青岚冲突未写入'), false);

    state.host.closeAll();
    const users = await state.host.open('pages/admin/users/users');
    await waitUntil(() => users.data.schoolLabel, 15000, '账户管理没有用上已保存学校');
    assert.equal(users.data.schoolConfigStatus, '');
    assert.deepEqual(users.data.departmentOptions.map((item) => item.value), ['青岚书院', '临溪书院']);

    const moved = await callCloud('batchUpdateDormitories', {
      students: [{ phone: accountOf('student', 'S-DEMO-0002').phone, newDormitory: '01-201' }]
    });
    assert.equal(moved.success, true, moved.message);
    assert.equal(moved.data.successCount, 1, JSON.stringify(moved.data && moved.data.failedDetails));

    await ensureRole('teacher');
    const teacherSettings = await state.host.open('pages/teacher/settings/settings');
    await waitUntil(() => teacherSettings.data.departmentNames && teacherSettings.data.departmentNames.includes('青岚书院'), 15000, '教师设置没有用上学院');
    assert.equal(teacherSettings.data.taskSubscribeEnabled, false);
    assert.equal(teacherSettings.data.problemSubscribeEnabled, false);
    assert.match(teacherSettings.data.taskSubscribeHint, /未配置该消息模板/);
    state.host.closeAll();

    const assign = await state.host.open('pages/teacher/inspection-assign/inspection-assign');
    await waitUntil(() => assign.data.collegeOptions && assign.data.collegeOptions.some((item) => item.value === '临溪书院'), 15000, '任务分配没有用上学院');
    assert.equal(assign.data.schoolConfigStatus, '');
    assert.equal(assign.data.collegeOptions[0].value, 'all');
    state.host.closeAll();

    const dorms = await state.host.open('pages/teacher/dormitory-list/dormitory-list');
    await waitUntil(() => Array.isArray(dorms.data.buildings) && dorms.data.buildings.includes('钱湖01号楼'), 20000, '楼栋筛选没有保留前导零和校区');
    assert.equal(dorms.data.buildingMapping['钱湖01号楼'], '01');
    assert.equal(dorms.data.buildings.includes('1号楼'), false);
    assert.equal(dorms.data.buildings.includes('回龙1号楼'), false);
    assert.equal(dorms.data.buildings.includes('回龙01号楼'), false);
    const filters = await callCloud('getDormitoryFilterOptions', {});
    assert.equal(filters.success, true, filters.message);
    assert.equal(filters.data.buildingMapping['01号楼'], '01');
    assert.equal(Object.keys(filters.data.buildingMapping).some((name) => name.includes('回龙') || name === '1号楼'), false);
    state.host.closeAll();

    const scoredPage = await state.host.open('pages/teacher/inspection-execute/inspection-execute', { dormitoryNumber: '01-201' });
    await waitUntil(() => scoredPage.data.scoringEnabled === true, 15000, '查寝页没有打开可选扣分');
    assert.equal(scoredPage.data.issueRule.allowSubmit, true);
    const dust = scoredPage.data.issueTypes.find((item) => item.id === 'hygiene_poor');
    assert.equal(dust.deduction, 20);
    state.host.closeAll();

    const scored = await callCloud('saveInspectionResult', {
      inspectionData: {
        dormitoryNumber: '01-201',
        totalScore: 1,
        issues: [{ id: 'hygiene_poor', name: '客户端名称', deduction: 99 }],
        photos: [],
        overallNotes: '按学校扣分',
        status: 'completed',
        ruleVersion: settled.version
      }
    });
    assert.equal(scored.success, true, scored.message);
    assert.equal(scored.data.totalScore, 80);
    assert.equal(scored.data.notificationSent, false);

    const secondTask = await callCloud('assignInspectionTasks', {
      assignments: [{
        studentId: 'S-DEMO-0002',
        dormitoryNumber: '01-201',
        description: '模板留空'
      }]
    });
    assert.equal(secondTask.success, true, secondTask.message);
    assert.equal(secondTask.data.notificationSent, false);
    assert.equal(secondTask.data.notificationCode, 'TEMPLATE_DISABLED');

    const teacherWrite = await callCloud('saveSchoolConfig', {
      version: 4,
      config: settled.config
    });
    assert.equal(teacherWrite.success, false);
    assert.match(teacherWrite.message, /没有权限/);
    const teacherRead = await readConfig();
    assert.equal(teacherRead.version, 4);
    assert.equal(teacherRead.config.schoolName, settled.config.schoolName);

    await ensureRole('student', 'S-DEMO-0001');
    const report = await state.host.open('pages/student/report-menu/report-menu');
    await waitUntil(() => report.data.schoolConfigMode === 'ready', 15000, '学生页没有读到已配置学校');
    assert.equal(report.data.schoolLabel, settled.config.schoolName);
    assert.equal(report.data.taskSubscribeEnabled, false);
    assert.match(report.data.subscribeStepContent, /不影响上报和查寝/);
    const studentWrite = await callCloud('saveSchoolConfig', {
      version: 4,
      role: 'admin',
      config: settled.config
    });
    assert.equal(studentWrite.success, false);
    assert.match(studentWrite.message, /没有权限/);
    const finalRead = await readConfig();
    assert.equal(finalRead.version, 4);
    assert.equal(finalRead.config.buildings[0].name, '01');
    assert.equal(finalRead.config.inspection.scoringEnabled, true);
  });
});
