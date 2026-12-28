'use strict';

const { describe, test, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');

const { findDevtoolsCli, manualSteps } = require('../local/devtools');
const { prepareMiniapp } = require('../local/miniapp');
const { createHost, waitUntil } = require('./support/local-host');
const runtime = require('./support/local-runtime');

const HOMES = {
  admin: '/pages/admin/dashboard/dashboard',
  teacher: '/pages/teacher/home/home',
  student: '/pages/student/home/home'
};

const state = {
  ready: false,
  secrets: [],
  accounts: [],
  logs: [],
  consoleText: [],
  devtools: { found: false, opened: false, blocked: '' },
  officialApp: fs.readFileSync(path.join(runtime.repo, 'app.js'))
};

const originalConsole = {
  log: console.log,
  info: console.info,
  warn: console.warn,
  error: console.error,
  debug: console.debug
};

function renderLog(args) {
  return args.map((item) => {
    try {
      return JSON.stringify(item, (key, value) => {
        if (/password|token|secret|localkey|x-local-key/i.test(key)) return '[redacted]';
        return value;
      });
    } catch (error) {
      return '[unreadable]';
    }
  }).join(' ');
}

function captureConsole() {
  Object.keys(originalConsole).forEach((key) => {
    console[key] = (...args) => {
      state.consoleText.push(renderLog(args));
    };
  });
}

function restoreConsole() {
  Object.keys(originalConsole).forEach((key) => {
    console[key] = originalConsole[key];
  });
}

function hiddenOutput() {
  const server = state.session ? `${state.session.text()}\n${state.session.errorText()}` : '';
  return [server, state.logs.join('\n'), state.consoleText.join('\n'), JSON.stringify(state.host ? state.host.calls : [])]
    .join('\n')
    .replace(/scrypt\$\S*/g, '[redacted-hash]');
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

function rememberAccounts() {
  const accounts = runtime.readAccounts(path.join(state.localRoot, 'demo-accounts.json'));
  accounts.forEach((account) => state.secrets.push(account.password));
  state.accounts = accounts;
  const key = fs.readFileSync(path.join(state.localRoot, 'local.key'), 'utf8').trim();
  state.secrets.push(key);
  state.key = key;
}

async function boot() {
  if (state.ready) return;
  state.preservedListener = runtime.listenerPid(37891);
  state.localRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'sturgeon-e2e-'));
  state.copyDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sturgeon-e2e-copy-'));
  captureConsole();
  try {
    await bootReady();
  } catch (error) {
    await shutdown();
    throw error;
  }
}

async function bootReady() {
  state.session = await runtime.startCommand(state.localRoot);
  state.port = state.session.port;
  assert.equal(state.port > 0 && state.port < 65536, true);
  if (state.preservedListener) assert.notEqual(state.port, 37891);
  rememberAccounts();
  const guard = path.join(runtime.repo, 'cloudfunctions/userLogin/_shared/guard.js');
  assert.equal(fs.existsSync(guard), true, '云函数共享模块尚未准备');
  assert.equal(runtime.privateBits(path.join(state.localRoot, 'local.key')), 0);
  assert.equal(runtime.privateBits(path.join(state.localRoot, 'demo-accounts.json')), 0);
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
    ['pages/teacher/home/home', 'pages/teacher/home/home.js'],
    ['pages/student/home/home', 'pages/student/home/home.js'],
    ['pages/admin/users/users', 'pages/admin/users/users.js'],
    ['pages/teacher/inspection-assign/inspection-assign', 'pages/teacher/inspection-assign/inspection-assign.js'],
    ['pages/student/inspection/inspection', 'pages/student/inspection/inspection.js'],
    ['pages/teacher/inspection-detail/inspection-detail', 'pages/teacher/inspection-detail/inspection-detail.js']
  ].forEach((item) => state.host.load(item[0], path.join(state.copyDir, item[1])));
  state.ready = true;
}

function noteDefect(defects, condition, message) {
  if (!condition) defects.push(message);
}

function businessStamp(localRoot) {
  const parsed = JSON.parse(fs.readFileSync(path.join(localRoot, 'data', 'db.json'), 'utf8'));
  const names = ['users', 'dormitories', 'inspections', 'rectifications', 'inspection_stu'];
  const stamp = {};
  names.forEach((name) => {
    const collection = parsed.collections && parsed.collections[name];
    const order = collection && Array.isArray(collection.order) ? collection.order : [];
    stamp[name] = order.join(',');
  });
  return JSON.stringify(stamp);
}

function listedRooms(result) {
  const data = result && result.data ? result.data : {};
  return []
    .concat(data.recentInspections || [], data.historyInspections || [], data.rectificationList || [])
    .map((item) => item && item.dormitoryNumber)
    .filter((room) => typeof room === 'string' && room);
}

async function callCloud(name, data) {
  const response = await state.host.wx.cloud.callFunction({ name, data: data || {} });
  return response && response.result;
}

async function logout() {
  state.host.resetUi();
  await state.host.app().logout({ redirect: false, silent: true });
}

async function loginWith(account, mode) {
  state.host.resetUi();
  const page = await state.host.open('pages/login/login');
  if (state.host.navigations.length) {
    return {
      restored: true,
      url: state.host.navigations[state.host.navigations.length - 1].url,
      page
    };
  }
  const workId = account.studentId || account.teacherId;
  page.setData(mode === 'workId'
    ? { loginType: 'studentId', studentId: workId, phone: '', password: account.password }
    : { loginType: 'phone', phone: account.phone, studentId: '', password: account.password });
  page.checkCanLogin();
  if (!page.data.canLogin) return { rejected: true, page };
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
  const account = runtime.accountBy(state.accounts, role, studentId);
  const outcome = await loginWith(account, 'phone');
  assert.equal(outcome.url, HOMES[role], outcome.toast || `${role} 没有进入首页`);
  return account;
}

async function shutdown() {
  state.host && state.host.closeAll();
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

describe('本地小程序联调', { concurrency: 1, timeout: 180000 }, () => {
  after(async () => {
    await shutdown();
    runtime.assertHidden(hiddenOutput(), state.secrets);
    restoreConsole();
    assert.equal(fs.readFileSync(path.join(runtime.repo, 'app.js')).equals(state.officialApp), true);
    if (state.preservedListener) {
      assert.equal(runtime.listenerPid(37891), state.preservedListener);
    }
  });

  test('本机脚本、端口和开发者工具门槛', async () => {
    const version = spawnSync(process.execPath, ['-v'], { encoding: 'utf8' });
    assert.equal(version.status, 0, version.stderr);
    assert.match(version.stdout, /^v(\d+)/);
    assert.ok(Number(version.stdout.slice(1).split('.')[0]) >= 18);
    assert.equal(fs.statSync(runtime.commandFile).mode & 0o111, 0o111);
    const syntax = spawnSync('bash', ['-n', runtime.commandFile], { encoding: 'utf8' });
    assert.equal(syntax.status, 0, syntax.stderr);
    const help = spawnSync(process.execPath, [runtime.startScript, '--help'], { encoding: 'utf8', cwd: os.tmpdir() });
    assert.equal(help.status, 0, help.stderr);
    assert.match(help.stdout, /127\.0\.0\.1:37891/);
    assert.equal(help.stdout.includes('scrypt$'), false);
    state.devtools.steps = manualSteps(path.join(runtime.repo, '.local-wechat'));
    if (process.env.STURGEON_E2E_DEVTOOLS !== '1') {
      state.devtools.blocked = '默认不打开微信开发者工具。需要官方界面时设置 STURGEON_E2E_DEVTOOLS=1';
      return;
    }
    const cli = findDevtoolsCli();
    state.devtools.found = !!cli;
    if (!cli) {
      state.devtools.blocked = '没有找到已签名的微信开发者工具命令行';
      return;
    }
    const login = spawnSync(cli.cliPath, ['islogin', '--lang', 'zh'], { encoding: 'utf8', timeout: 8000 });
    const text = `${login.stdout || ''}\n${login.stderr || ''}`;
    if (login.error || /服务端口|未登录|请先登录|"login"\s*:\s*false/.test(text) || !/"login"\s*:\s*true|已登录/.test(text)) {
      state.devtools.blocked = '命令行需要登录或开启服务端口';
      state.devtools.detail = text.replace(/\s+/g, ' ').slice(0, 180);
      return;
    }
    state.devtools.loggedIn = true;
    state.devtools.cliPath = cli.cliPath;
  });

  test('启动脚本、回环服务和独立前端副本', async () => {
    await boot();
    const record = runtime.readServer(state.localRoot);
    const listening = runtime.lsof(['-nP', '-a', '-p', String(record.pid), '-iTCP', '-sTCP:LISTEN']);
    assert.match(listening, new RegExp(`127\\.0\\.0\\.1:${state.port}(?:\\s|$)`));
    assert.equal(listening.includes('*:' ) || listening.includes('0.0.0.0:'), false);
    const remote = runtime.remoteAddresses(runtime.lsof(['-nP', '-a', '-p', String(record.pid), '-iTCP', '-sTCP:ESTABLISHED']));
    remote.forEach((address) => assert.equal(address, '127.0.0.1'));
    const command = spawnSync('ps', ['-p', String(record.pid), '-ww', '-o', 'command='], { encoding: 'utf8' });
    assert.equal(command.stdout.includes(process.execPath), true);
    assert.match(command.stdout, /local\/start\.js/);
    if (state.preservedListener) assert.equal(runtime.listenerPid(37891), state.preservedListener);

    const missing = await request({ method: 'GET', path: '/health' });
    assert.equal(missing.status, 401);
    const health = await request({ method: 'GET', path: '/health', key: state.key });
    assert.equal(health.status, 200);
    assert.equal(health.json.mode, 'local');
    assert.equal(health.raw.includes(state.key), false);
    const evil = await request({
      method: 'GET',
      path: '/health',
      key: state.key,
      headers: { host: 'api.weixin.qq.com' }
    });
    assert.equal(evil.status, 403);

    const copyApp = fs.readFileSync(path.join(state.copyDir, 'app.js'), 'utf8');
    assert.equal(copyApp.includes('wx.cloud'), false);
    assert.equal(copyApp.includes(state.key), false);
    assert.match(copyApp, /__localCloud/);
    const project = JSON.parse(fs.readFileSync(path.join(state.copyDir, 'project.config.json'), 'utf8'));
    assert.equal(project.appid, 'touristappid');
    assert.equal(project.cloudfunctionRoot, undefined);
    const sessionSource = fs.readFileSync(path.join(state.copyDir, 'utils/session.js'), 'utf8');
    assert.match(sessionSource, /__localCloud\.callFunction/);
    assert.equal(fs.readFileSync(path.join(runtime.repo, 'utils/session.js'), 'utf8').includes('__localCloud'), false);
    const { normalizeBaseUrl } = require(path.join(state.copyDir, 'local-adapter/cloud-core.js'));
    assert.equal(normalizeBaseUrl('http://127.0.0.1:37891'), 'http://127.0.0.1:37891');
    assert.throws(() => normalizeBaseUrl('https://api.weixin.qq.com'), /127\.0\.0\.1/);
    assert.throws(() => normalizeBaseUrl('http://10.0.0.1:37891'), /127\.0\.0\.1/);
    assert.equal(fs.existsSync(path.join(state.copyDir, 'pages/admin/dashboard/dashboard.js')), true);
    assert.equal(fs.existsSync(path.join(state.copyDir, 'pages/teacher/home/home.js')), true);
    assert.equal(fs.existsSync(path.join(state.copyDir, 'pages/student/home/home.js')), true);

    if (state.devtools.loggedIn && state.devtools.cliPath) {
      const opened = spawnSync(state.devtools.cliPath, ['open', '--project', state.copyDir, '--lang', 'zh'], {
        encoding: 'utf8',
        timeout: 20000
      });
      const text = `${opened.stdout || ''}\n${opened.stderr || ''}`;
      state.devtools.opened = opened.status === 0 && !/请先登录|服务端口/.test(text);
      state.devtools.detail = text.replace(/\s+/g, ' ').slice(0, 180);
      if (!state.devtools.opened) state.devtools.blocked = '官方命令行没有完成导入或编译';
    }
  });

  test('三角色经登录页进入各自首页，退出后可以恢复会话', async () => {
    await boot();
    const admin = await ensureRole('admin');
    const dashboard = await state.host.open('pages/admin/dashboard/dashboard');
    await waitUntil(() => state.host.calls.some((item) => item.name === 'getAdminStats'), 15000, '管理员首页没有请求统计');
    const stats = state.host.calls.filter((item) => item.name === 'getAdminStats').pop();
    assert.equal(stats.ok, true, stats.message);
    assert.equal(dashboard.data.userInfo.role, 'admin');
    assert.equal(state.host.navigations.some((item) => item.url === '/pages/login/login'), false);
    state.host.closeAll();

    await ensureRole('teacher');
    const teacherHome = await state.host.open('pages/teacher/home/home');
    await waitUntil(() => state.host.calls.some((item) => item.name === 'getTeacherStatistics'), 15000, '教师首页没有请求统计');
    const teacherStats = state.host.calls.filter((item) => item.name === 'getTeacherStatistics').pop();
    assert.equal(teacherStats.ok, true, teacherStats.message);
    assert.equal(teacherHome.data.userInfo.role, 'teacher');
    state.host.closeAll();

    const student = await ensureRole('student', 'S-DEMO-0001');
    assert.equal(student.studentId, 'S-DEMO-0001');
    state.host.closeAll();

    state.host.resetUi();
    state.host.app().clearLocalSession();
    const restored = await state.host.open('pages/login/login');
    await waitUntil(() => (
      state.host.navigations.some((item) => item.url === HOMES.student) || restored.data.viewMode === 'changePassword'
    ), 15000, '清掉本地内存后，登录页没有从服务端会话恢复学生首页');
    assert.equal(restored.data.viewMode === 'changePassword', false);
    assert.equal(state.host.navigations.some((item) => item.url === HOMES.student), true, '清掉本地内存后，登录页没有从服务端会话恢复学生首页');

    await logout();
    state.host.resetUi();
    const loggedOutMark = state.host.calls.length;
    const loggedOut = await state.host.open('pages/login/login');
    await waitUntil(() => state.host.calls.slice(loggedOutMark).some((item) => item.name === 'getSession'), 15000, '退出后登录页没有向服务确认会话');
    assert.equal(state.host.navigations.length, 0);
    assert.equal(loggedOut.data.viewMode, 'login');
    const gone = await callCloud('getSession', {});
    assert.equal(gone.code, 'UNAUTHENTICATED');

    const defects = [];
    const teacher = runtime.accountBy(state.accounts, 'teacher');
    const blocked = await loginWith(teacher, 'workId');
    noteDefect(defects, blocked.rejected !== true && blocked.url === HOMES.teacher, '登录页没有用演示学工号 T-DEMO-0001 进入教师首页。');
    if (blocked.url) await logout();
    const byWorkId = await loginWith(student, 'workId');
    noteDefect(defects, byWorkId.rejected !== true && byWorkId.url === HOMES.student, '登录页没有用演示学号 S-DEMO-0001 进入学生首页。');
    assert.equal(defects.length, 0, defects.join(' '));
    void admin;
  });

  test('学生寝室、教师任务和整改链路，以及越权被拒绝', async () => {
    await boot();
    await ensureRole('student', 'S-DEMO-0001');
    state.host.resetUi();
    const studentHome = await state.host.open('pages/student/home/home');
    await waitUntil(() => {
      const info = studentHome.data.dormitoryInfo;
      return info && info.number === 'DEMO-1-101' && Array.isArray(info.inspections) && info.inspections.length >= 1;
    }, 15000, '学生首页没有加载本人寝室 DEMO-1-101');
    assert.equal(state.host.navigations.some((item) => item.url === '/pages/login/login'), false, '学生首页被退回登录页');
    const inspectionId = studentHome.data.dormitoryInfo.inspections[0].id;
    assert.equal(typeof inspectionId, 'string');
    const defects = [];

    state.host.resetUi();
    const inspection = await state.host.open('pages/student/inspection/inspection');
    await waitUntil(() => state.host.calls.some((item) => item.name === 'getStudentInspections'), 15000, '学生检查页没有请求记录');
    const inspections = state.host.calls.filter((item) => item.name === 'getStudentInspections').pop();
    assert.equal(inspections.ok, true, inspections.message);
    const ownList = await callCloud('getStudentInspections', {});
    assert.equal(ownList.success, true, ownList && (ownList.message || ownList.code));
    const ownRooms = listedRooms(ownList);
    assert.ok(ownRooms.includes('DEMO-1-101'));
    ownRooms.forEach((room) => assert.equal(room, 'DEMO-1-101'));
    const beforeOtherRoom = businessStamp(state.localRoot);
    const otherRoom = await callCloud('getStudentInspections', { dormitoryNumber: 'DEMO-9-909' });
    assert.equal(otherRoom.code, 'FORBIDDEN');
    assert.equal(businessStamp(state.localRoot), beforeOtherRoom);
    const beforeOtherStudent = businessStamp(state.localRoot);
    const otherStudent = await callCloud('getStudentInspections', {
      studentId: 'S-NOT-SELF',
      dormitoryNumber: 'DEMO-1-101'
    });
    assert.equal(otherStudent.code, 'FORBIDDEN');
    assert.equal(businessStamp(state.localRoot), beforeOtherStudent);

    inspection.setData({
      currentRectification: { id: inspectionId, inspectionId },
      rectificationForm: {
        inspectionId,
        description: '地面纸屑已清理（虚构联调）',
        photos: [{ fileID: 'cloud://local/e2e-rectification' }],
        completedTime: ''
      }
    });
    const mark = state.host.calls.length;
    await inspection.submitRectification();
    await waitUntil(() => (
      state.host.calls.slice(mark).some((item) => item.name === 'submitRectification') || state.host.toasts.length > 0
    ), 15000, '整改页没有提交也没有提示');
    const pageCall = state.host.calls.slice(mark).reverse().find((item) => item.name === 'submitRectification');
    const toast = state.host.toasts[state.host.toasts.length - 1] || '';
    assert.equal(pageCall && pageCall.ok, true, pageCall ? `${pageCall.code} ${pageCall.message}` : (toast || '整改页没有调用云函数'));
    const rectificationId = pageCall.ref;
    assert.equal(typeof rectificationId, 'string');
    assert.equal(rectificationId.length > 0, true);
    state.host.closeAll();

    const spoofed = await callCloud('getSession', { role: 'admin', openid: 'attacker', actor: { role: 'admin' } });
    assert.equal(spoofed.data.role, 'student');
    const forbiddenAdmin = await callCloud('addUser', {
      name: '越权',
      role: 'admin',
      phone: '19800000000',
      studentId: 'E2EDENY'
    });
    assert.equal(forbiddenAdmin.code, 'FORBIDDEN');
    const forbiddenStats = await callCloud('getAdminStats', {});
    assert.equal(forbiddenStats.code, 'FORBIDDEN');
    state.host.resetUi();
    const denyMark = state.host.calls.length;
    await state.host.open('pages/admin/dashboard/dashboard');
    await waitUntil(() => (
      state.host.navigations.some((item) => item.url === '/pages/login/login')
      || state.host.calls.slice(denyMark).some((item) => item.name === 'getAdminStats')
    ), 15000, '学生打开管理员首页没有完成鉴权');
    assert.equal(state.host.navigations.some((item) => item.url === '/pages/login/login'), true, 'pages/admin/dashboard/dashboard.js 在学生会话下没有退回登录页');
    state.host.closeAll();

    await ensureRole('teacher');
    const beforeTeacherRead = businessStamp(state.localRoot);
    const teacherRead = await callCloud('getStudentInspections', {});
    assert.equal(teacherRead.code, 'FORBIDDEN');
    assert.equal(businessStamp(state.localRoot), beforeTeacherRead);
    state.host.resetUi();
    await state.host.open('pages/teacher/inspection-assign/inspection-assign');
    await waitUntil(() => state.host.calls.some((item) => item.name === 'getBatchList'), 15000, '教师任务页没有请求批次');
    const teacherId = state.host.app().globalData.userInfo._id;
    const listed = await callCloud('getBatchList', {
      assignedBy: 'teacher',
      teacherId,
      page: 1,
      pageSize: 20,
      statusFilter: 'all'
    });
    const assigned = await callCloud('getTeacherAssignedTasks', { teacherId });
    const legacy = await callCloud('getTeacherTasks', { teacherOpenid: 'attacker' });
    assert.equal(assigned.code, 'FORBIDDEN');
    assert.equal(legacy.code, 'FORBIDDEN');
    if (!listed.success) {
      defects.push(`cloudfunctions/getBatchList/index.js 或 local/sdk 聚合失败：${listed.message || listed.code}`);
    } else {
      const batches = listed.data && listed.data.batches;
      noteDefect(defects, Array.isArray(batches) && batches.length > 0, 'local/bootstrap.js 写入的虚构 inspection_stu 没有 batchId。cloudfunctions/getBatchList/index.js 只用 batchId 非空的记录聚合成批次，pages/teacher/inspection-assign/inspection-assign.js 只读这个列表，所以页面看不到该任务。');
    }
    state.host.closeAll();

    const detail = state.host.create('pages/teacher/inspection-detail/inspection-detail');
    detail.setData({
      reviewForm: { status: 'approved', notes: '虚构联调通过' },
      inspectionDetail: { rectification: { _id: rectificationId } },
      userInfo: state.host.app().globalData.userInfo
    });
    const reviewMark = state.host.calls.length;
    await detail.submitReview();
    const review = state.host.calls.slice(reviewMark).reverse().find((item) => item.name === 'submitRectificationReview');
    assert.equal(review && review.ok, true, review ? `${review.code} ${review.message}` : '教师审核页没有调用云函数');
    const teacherForbidden = await callCloud('resetUserPassword', { userId: teacherId });
    assert.equal(teacherForbidden.code, 'FORBIDDEN');
    assert.equal(defects.length, 0, defects.join(' '));
    void inspection;
  });

  test('管理员新建和重置都会强制改密，重启后数据仍在', async () => {
    await boot();
    await ensureRole('admin');
    const phone = `198${crypto.randomInt(10000000, 99999999)}`;
    const studentId = `E2E${crypto.randomBytes(3).toString('hex')}`;
    const users = state.host.create('pages/admin/users/users');
    const before = state.host.calls.length;
    users._doSaveUser({
      name: '联调新生',
      phone,
      role: 'student',
      studentId,
      college: '示范学院'
    }, false);
    await waitUntil(() => {
      const call = state.host.calls.slice(before).find((item) => item.name === 'addUser');
      return call && users.data.saving === false ? call : null;
    }, 30000, '管理员新建用户没有返回');
    const created = state.host.calls.slice(before).find((item) => item.name === 'addUser');
    assert.equal(created.ok, true, created.message);
    const temporary = state.host.takeTemporaryPassword();
    assert.equal(temporary.length >= 10, true);
    state.secrets.push(temporary);
    state.host.closeAll();

    await logout();
    const mustChange = await loginWith({ phone, password: temporary }, 'phone');
    assert.equal(mustChange.change, true, mustChange.toast || '临时密码没有停在改密页');
    const next = crypto.randomBytes(18).toString('base64url');
    state.secrets.push(next);
    mustChange.page.setData({
      changeForm: { currentPassword: temporary, newPassword: next, confirmPassword: next }
    });
    mustChange.page.submitPasswordChange();
    await waitUntil(() => mustChange.page.data.changingPassword === false && (
      mustChange.page.data.viewMode === 'login' || state.host.toasts.length > 0
    ), 30000, '临时密码修改没有完成');
    assert.equal(mustChange.page.data.viewMode, 'login');
    const stale = await loginWith({ phone, password: temporary }, 'phone');
    assert.equal(stale.url, undefined);
    const relogin = await loginWith({ phone, password: next }, 'phone');
    assert.equal(relogin.url, HOMES.student);

    await ensureRole('admin');
    const resetPage = state.host.create('pages/admin/users/users');
    resetPage.setData({ selectedUser: { _id: created.userId } });
    const resetMark = state.host.calls.length;
    resetPage.confirmResetPassword();
    await waitUntil(() => state.host.calls.slice(resetMark).some((item) => item.name === 'resetUserPassword' && resetPage.data && true), 30000, '重置密码没有返回');
    const reset = state.host.calls.slice(resetMark).find((item) => item.name === 'resetUserPassword');
    assert.equal(reset.ok, true, reset.message);
    const resetPassword = state.host.takeTemporaryPassword();
    assert.equal(resetPassword.length >= 10 && resetPassword !== temporary, true);
    state.secrets.push(resetPassword);
    state.host.closeAll();

    await logout();
    const resetLogin = await loginWith({ phone, password: resetPassword }, 'phone');
    assert.equal(resetLogin.change, true, resetLogin.toast || '重置后的临时密码没有强制改密');
    const finalPassword = crypto.randomBytes(18).toString('base64url');
    state.secrets.push(finalPassword);
    resetLogin.page.setData({
      changeForm: {
        currentPassword: resetPassword,
        newPassword: finalPassword,
        confirmPassword: finalPassword
      }
    });
    resetLogin.page.submitPasswordChange();
    await waitUntil(() => resetLogin.page.data.viewMode === 'login' && resetLogin.page.data.changingPassword === false, 30000, '重置后的改密没有完成');
    const finalLogin = await loginWith({ phone, password: finalPassword }, 'phone');
    assert.equal(finalLogin.url, HOMES.student);

    const preserved = runtime.readAccounts(path.join(state.localRoot, 'demo-accounts.json'));
    const admin = runtime.accountBy(state.accounts, 'admin');
    const preservedAdmin = runtime.accountBy(preserved, 'admin');
    assert.equal(preservedAdmin.password === admin.password, true);
    state.logs.push(`${state.session.text()}\n${state.session.errorText()}`);
    const stopped = runtime.stopCommand(state.localRoot);
    assert.equal(stopped.status, 0, runtime.redact(stopped.stderr, state.secrets).slice(0, 180));
    runtime.assertHidden(stopped.stdout + stopped.stderr, state.secrets);
    assert.equal(await runtime.waitExit(state.session.child), 0);
    state.session = await runtime.startCommand(state.localRoot, state.port);
    const dbFile = path.join(state.localRoot, 'data', 'db.json');
    assert.equal(fs.readFileSync(dbFile, 'utf8').includes(phone), true);
    assert.equal(fs.readFileSync(dbFile, 'utf8').includes(finalPassword), false);
    const afterRestart = await loginWith({ phone, password: finalPassword }, 'phone');
    assert.equal(afterRestart.url, HOMES.student);
    await logout();
    const adminAgain = await loginWith(admin, 'phone');
    assert.equal(adminAgain.url, HOMES.admin);
    const remote = runtime.remoteAddresses(runtime.lsof(['-nP', '-a', '-p', String(runtime.readServer(state.localRoot).pid), '-iTCP', '-sTCP:ESTABLISHED']));
    remote.forEach((address) => assert.equal(address, '127.0.0.1'));
  });

  test('本地服务日志不写出用户文档中的口令哈希', () => {
    const server = [
      state.logs.join('\n'),
      state.session ? state.session.text() : '',
      state.session ? state.session.errorText() : ''
    ].join('\n');
    assert.equal(server.includes('scrypt$'), false, 'cloudfunctions/getDormitoryInfo、getInspectionStatistics、getStudentCadres 把整份用户文档写进本地服务标准输出');
    assert.equal(!state.host || state.host.responseHasHash() === false, true, '云函数响应里带有口令哈希');
  });
});
