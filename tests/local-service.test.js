'use strict';

const { describe, test, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');

const { bootstrapLocalDemo } = require('../local/bootstrap');
const { resolveLocalRoot } = require('../local/restricted-file');
const { createLocalServer, functionIndex, isLoopbackAddress } = require('../local/server');

const repo = path.resolve(__dirname, '..');
const startScript = path.join(repo, 'local/start.js');
const commandFile = path.join(repo, '启动本地小程序.command');

function privateBits(file) {
  return fs.statSync(file).mode & 0o077;
}

function request(options) {
  return new Promise((resolve, reject) => {
    const payload = options.raw !== undefined
      ? Buffer.from(options.raw)
      : (options.body === undefined ? null : Buffer.from(JSON.stringify(options.body)));
    const headers = Object.assign({}, options.headers || {});
    if (options.key !== undefined) headers['x-local-key'] = options.key;
    if (payload) {
      headers['content-type'] = headers['content-type'] || 'application/json';
      headers['content-length'] = String(payload.length);
    }
    const req = http.request({
      hostname: '127.0.0.1',
      port: options.port,
      method: options.method || 'GET',
      path: options.path,
      headers
    }, (res) => {
      const chunks = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('end', () => {
        const raw = Buffer.concat(chunks);
        let json = null;
        try {
          json = JSON.parse(raw.toString('utf8'));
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

function accountsOf(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8')).accounts;
}

function accountBy(accounts, role, studentId) {
  return accounts.find((item) => item.role === role && (!studentId || item.studentId === studentId));
}

function assertHidden(text, secrets) {
  for (const secret of secrets) {
    if (!secret) continue;
    assert.equal(String(text).includes(secret), false, '输出含有本地口令或密钥');
  }
}

function waitExit(child) {
  if (child.exitCode !== null) return Promise.resolve(child.exitCode);
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('进程没有退出')), 15000);
    child.once('exit', (code) => {
      clearTimeout(timer);
      resolve(code);
    });
  });
}

function startCli(localRoot) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [
      startScript,
      'start',
      '--port', '0',
      '--local-root', localRoot,
      '--no-miniapp',
      '--no-open',
      '--no-prepare'
    ], { cwd: repo, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    let err = '';
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      child.kill('SIGTERM');
      reject(new Error('命令行启动超时'));
    }, 120000);
    child.stdout.on('data', (chunk) => {
      out += chunk.toString('utf8');
      if (!settled && out.includes('本地服务已启动：')) {
        settled = true;
        clearTimeout(timer);
        resolve({
          child,
          text: () => out,
          errorText: () => err
        });
      }
    });
    child.stderr.on('data', (chunk) => {
      err += chunk.toString('utf8');
    });
    child.on('error', (error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(error);
    });
    child.on('exit', (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(new Error(`服务提前退出 ${code}\n${err.slice(0, 300)}`));
    });
  });
}

describe('本地服务边界', () => {
  test('只接受回环地址、独立数据目录和真实云函数入口', () => {
    assert.equal(isLoopbackAddress('127.0.0.1'), true);
    assert.equal(isLoopbackAddress('::ffff:127.0.0.1'), true);
    assert.equal(isLoopbackAddress('::1'), true);
    assert.equal(isLoopbackAddress('192.168.1.8'), false);
    assert.equal(functionIndex(path.join(repo, 'cloudfunctions'), '../server/shared/password'), null);
    assert.equal(functionIndex(path.join(repo, 'cloudfunctions'), 'userLogin/../../password'), null);
    const userLogin = functionIndex(path.join(repo, 'cloudfunctions'), 'userLogin');
    assert.equal(path.basename(path.dirname(userLogin)), 'userLogin');
    assert.throws(() => resolveLocalRoot(repo, '/'), /根目录/);
    assert.throws(() => resolveLocalRoot(repo, repo), /仓库根目录/);
    assert.equal(resolveLocalRoot(repo), path.join(repo, '.local'));
  });

  test('拒绝监听非回环网卡', async () => {
    await assert.rejects(
      () => createLocalServer({
        host: '0.0.0.0',
        dataDir: path.join(os.tmpdir(), 'sturgeon-should-not-create'),
        port: 0,
        key: 'a'.repeat(43),
        openid: 'odev_abcdefghijklmnopqrstuv',
        functionsRoot: path.join(repo, 'cloudfunctions'),
        bootstrap: false
      }),
      /127\.0\.0\.1/
    );
  });

  test('启动脚本可执行，并能在带空格的路径上定位 Node', () => {
    const script = fs.readFileSync(commandFile, 'utf8');
    assert.equal(fs.statSync(commandFile).mode & 0o100, 0o100);
    assert.doesNotMatch(script, /codex-primary-runtime\/dependencies\/node\/bin\/node/);
    assert.doesNotMatch(script, /\$HOME|\.cache/);
    assert.match(script, /command -v node/);
    assert.match(script, /"\$ROOT"/);
    assert.match(script, /"\$NODE"/);
    assert.match(script, /"\$ROOT\/local\/start\.js"/);
    assert.doesNotMatch(script, /\bnpm\b/);
    const syntax = spawnSync('bash', ['-n', commandFile], { encoding: 'utf8' });
    assert.equal(syntax.status, 0, syntax.stderr);
    const help = spawnSync(process.execPath, [startScript, '--help'], { encoding: 'utf8', cwd: repo });
    assert.equal(help.status, 0, help.stderr);
    assert.match(help.stdout, /reset/);
    assert.match(help.stdout, /127\.0\.0\.1:37891/);
    assert.doesNotMatch(help.stdout, /scrypt\$/);
  });

  test('说明文档覆盖无云账号的启动、停止和重置', () => {
    const doc = fs.readFileSync(path.join(repo, 'docs/local-development.md'), 'utf8');
    assert.match(doc, /127\.0\.0\.1:37891/);
    assert.match(doc, /不需要微信云开发账号/);
    assert.match(doc, /demo-accounts\.json/);
    assert.match(doc, /reset/);
    assert.match(doc, /订阅消息/);
    assert.doesNotMatch(doc, /scrypt\$/);
    const source = fs.readFileSync(startScript, 'utf8');
    assert.match(source, /prepareCloud/);
    assert.match(source, /prepareMiniapp/);
    assert.match(source, /openProject/);
  });
});

describe('本地服务与演示库', { concurrency: 1 }, () => {
  const state = {};

  after(async () => {
    if (state.service) await state.service.stop().catch(() => {});
    if (state.child && state.child.exitCode === null) state.child.kill('SIGTERM');
    if (state.dir) fs.rmSync(state.dir, { recursive: true, force: true });
    if (state.cliDir) fs.rmSync(state.cliDir, { recursive: true, force: true });
  });

  test('初次写入三个角色和查寝样例，再次启动不覆盖', { timeout: 180000 }, async () => {
    state.dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sturgeon-local-service-'));
    state.accountsFile = path.join(state.dir, 'demo-accounts.json');
    const guard = path.join(repo, 'cloudfunctions/userLogin/_shared/guard.js');
    assert.equal(fs.existsSync(guard), true, '云函数共享模块尚未准备');
    state.service = await createLocalServer({
      dataDir: path.join(state.dir, 'data'),
      accountsFile: state.accountsFile,
      port: 0,
      key: require('node:crypto').randomBytes(32).toString('base64url'),
      openid: `odev_${require('node:crypto').randomBytes(24).toString('base64url')}`,
      functionsRoot: path.join(repo, 'cloudfunctions'),
      bootstrap: true
    });
    assert.equal(state.service.host, '127.0.0.1');
    assert.notEqual(state.service.port, 37891);
    assert.equal(privateBits(state.dir), 0);
    assert.equal(privateBits(state.accountsFile), 0);
    assert.equal(privateBits(path.join(state.dir, 'data', 'db.json')), 0);
    const accounts = accountsOf(state.accountsFile);
    const passwords = accounts.map((item) => item.password);
    assert.equal(new Set(passwords).size, passwords.length);
    assert.equal(accounts.filter((item) => item.role === 'student').length, 2);
    const dbText = fs.readFileSync(path.join(state.dir, 'data', 'db.json'), 'utf8');
    assert.match(dbText, /scrypt\$/);
    assert.equal(dbText.includes('"password":'), false);
    assertHidden(dbText, passwords);
    const db = state.service.cloudApi.cloud.database();
    const admin = (await db.collection('users').where({ role: 'admin' }).limit(1).get()).data[0];
    await db.collection('users').doc(admin._id).update({ data: { localNote: 'kept-by-restart' } });
    const again = await bootstrapLocalDemo({
      cloud: state.service.cloudApi.cloud,
      accountsFile: state.accountsFile
    });
    assert.equal(again.wroteAccounts, false);
    const stored = await db.collection('users').doc(admin._id).get();
    assert.equal(stored.data.localNote, 'kept-by-restart');
    assert.equal(stored.data.passwordHash, admin.passwordHash);
    assert.equal(stored.data.mustChangePassword, false);
    const inspections = await db.collection('inspections').where({ seed: 'sturgeon-demo' }).limit(10).get();
    const rectifications = await db.collection('rectifications').where({ seed: 'sturgeon-demo' }).limit(10).get();
    assert.equal(inspections.data.length, 1);
    assert.equal(rectifications.data.length, 1);
    assert.equal(rectifications.data[0].status, 'pending');
  });

  test('健康检查、来源限制、身份伪造和真实云函数', { timeout: 180000 }, async () => {
    const port = state.service.port;
    const key = state.service.key;
    const accounts = accountsOf(state.accountsFile);
    const passwords = accounts.map((item) => item.password);
    const admin = accountBy(accounts, 'admin');
    const teacher = accountBy(accounts, 'teacher');
    const student = accountBy(accounts, 'student', 'S-DEMO-0001');

    const missingKey = await request({ port, method: 'GET', path: '/health' });
    assert.equal(missingKey.status, 401);
    const health = await request({ port, key, method: 'GET', path: '/health' });
    assert.equal(health.status, 200);
    assert.deepEqual(Object.keys(health.json).sort(), ['mode', 'ok', 'service']);
    assertHidden(health.raw.toString('utf8'), passwords.concat(key, state.service.openid));

    const evilHost = await request({
      port,
      key,
      method: 'GET',
      path: '/health',
      headers: { host: 'evil.example' }
    });
    assert.equal(evilHost.status, 403);
    const evilOrigin = await request({
      port,
      key,
      method: 'GET',
      path: '/health',
      headers: { origin: 'http://evil.example' }
    });
    assert.equal(evilOrigin.status, 403);

    const badJson = await request({ port, key, method: 'POST', path: '/call', raw: '{' });
    assert.equal(badJson.status, 400);
    const badName = await request({
      port,
      key,
      method: 'POST',
      path: '/call',
      body: { name: '../server/shared/password', data: {} }
    });
    assert.equal(badName.status, 404);
    assertHidden(JSON.stringify(badName.json), passwords);

    const wrong = await request({
      port,
      key,
      method: 'POST',
      path: '/call',
      body: { name: 'userLogin', data: { phone: admin.phone, password: `${admin.password}no` } }
    });
    assert.equal(wrong.status, 200);
    assert.equal(wrong.json.result.success, false);
    assertHidden(JSON.stringify(wrong.json), passwords);

    async function call(name, data) {
      const response = await request({
        port,
        key,
        method: 'POST',
        path: '/call',
        body: { name, data }
      });
      assert.equal(response.status, 200, response.json && response.json.message);
      assertHidden(JSON.stringify(response.json), passwords.concat(key));
      return response.json.result;
    }

    const adminLogin = await call('userLogin', { phone: admin.phone, password: admin.password });
    assert.equal(adminLogin.success, true);
    assert.equal(adminLogin.data.role, 'admin');
    assert.equal(adminLogin.mustChangePassword, false);
    assert.equal(adminLogin.data.passwordHash, undefined);
    const adminSession = await call('getSession', { openid: 'attacker', role: 'admin', actor: { role: 'admin' } });
    assert.equal(adminSession.data.role, 'admin');

    const teacherLogin = await call('userLogin', { studentId: teacher.teacherId, password: teacher.password });
    assert.equal(teacherLogin.success, true);
    assert.equal(teacherLogin.data.role, 'teacher');
    const teacherSession = await call('getSession', {});
    assert.equal(teacherSession.data.role, 'teacher');
    assert.notEqual(teacherSession.data._id, adminLogin.data._id);

    const studentLogin = await call('userLogin', { phone: student.phone, password: student.password });
    assert.equal(studentLogin.success, true);
    assert.equal(studentLogin.data.role, 'student');
    const dorm = await call('getDormitoryInfo', { includeMembers: true });
    assert.equal(dorm.success, true, dorm && dorm.message);
    assert.equal(dorm.data.number, 'DEMO-1-101');
    assert.ok(dorm.data.inspections.length >= 1);
    assert.ok(dorm.data.rectifications.length >= 1);
    const forbidden = await call('addUser', { name: '越权', role: 'admin', phone: '19900009999' });
    assert.equal(forbidden.code, 'FORBIDDEN');
    const spoofed = await call('getSession', { openid: 'attacker', OPENID: 'attacker', role: 'admin' });
    assert.equal(spoofed.data.role, 'student');

    const directMessage = await call('sendSubscriptionMessage', {});
    assert.equal(directMessage.code, 'FORBIDDEN');
    const internal = await state.service.cloudApi.runAs(state.service.openid, () => (
      state.service.cloudApi.cloud.callFunction({ name: 'sendSubscriptionMessage', data: {} })
    ));
    assert.equal(internal.result.message, '参数不完整');

    const loggedOut = await call('logout', {});
    assert.equal(loggedOut.success, true);
    const gone = await call('getSession', {});
    assert.equal(gone.code, 'UNAUTHENTICATED');
  });

  test('云文件只经限时票据下载，并拒绝越界路径', { timeout: 60000 }, async () => {
    const port = state.service.port;
    const key = state.service.key;
    const uploaded = await request({
      port,
      key,
      method: 'POST',
      path: '/upload',
      body: {
        cloudPath: 'inspection-photos/demo.txt',
        base64: Buffer.from('hello-local').toString('base64')
      }
    });
    assert.equal(uploaded.status, 200, uploaded.json && uploaded.json.message);
    assert.match(uploaded.json.fileID, /^cloud:\/\/local\/[a-f0-9]{32}$/);
    const listed = await request({
      port,
      key,
      method: 'POST',
      path: '/file-url',
      body: { fileList: [uploaded.json.fileID] }
    });
    assert.equal(listed.status, 200);
    assert.equal(listed.json.fileList[0].status, 0);
    assert.match(listed.json.fileList[0].tempFileURL, /^\/files\/[A-Za-z0-9_-]{20,128}$/);
    const downloaded = await request({ port, key, method: 'GET', path: listed.json.fileList[0].tempFileURL });
    assert.equal(downloaded.status, 200);
    assert.equal(downloaded.raw.toString('utf8'), 'hello-local');
    const noKey = await request({ port, method: 'GET', path: listed.json.fileList[0].tempFileURL });
    assert.equal(noKey.status, 401);
    const escaped = await request({
      port,
      key,
      method: 'POST',
      path: '/upload',
      body: { cloudPath: '../secrets.txt', base64: Buffer.from('no').toString('base64') }
    });
    assert.equal(escaped.status, 400);
    const traversal = await request({ port, key, method: 'GET', path: '/files/../../etc/passwd' });
    assert.equal(traversal.status, 400);
    const removed = await request({
      port,
      key,
      method: 'POST',
      path: '/delete',
      body: { fileList: [uploaded.json.fileID] }
    });
    assert.equal(removed.status, 200);
    assert.equal(removed.json.fileList[0].status, 0);
  });

  test('过大的请求会被拒绝', { timeout: 30000 }, async () => {
    const status = await new Promise((resolve, reject) => {
      const req = http.request({
        hostname: '127.0.0.1',
        port: state.service.port,
        method: 'POST',
        path: '/call',
        headers: {
          'content-type': 'application/json',
          'x-local-key': state.service.key
        }
      }, (res) => {
        res.resume();
        resolve(res.statusCode);
      });
      req.on('error', () => resolve(413));
      const chunk = Buffer.alloc(256 * 1024, 0x61);
      let sent = 0;
      const pump = () => {
        while (sent < 3 * 1024 * 1024) {
          sent += chunk.length;
          if (!req.write(chunk)) {
            req.once('drain', pump);
            return;
          }
        }
        req.end();
      };
      pump();
      req.setTimeout(10000, () => {
        req.destroy();
        reject(new Error('限制请求体超时'));
      });
    });
    assert.equal(status, 413);
  });

  test('命令行可重复启动、停止和重置，且不泄漏口令', { timeout: 180000 }, async () => {
    state.cliDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sturgeon-local-cli-'));
    const first = await startCli(state.cliDir);
    state.child = first.child;
    const ready = first.text().match(/本地服务已启动：http:\/\/127\.0\.0\.1:(\d+)/);
    assert.ok(ready, first.errorText().slice(0, 300));
    const port = Number(ready[1]);
    const accountsFile = path.join(state.cliDir, 'demo-accounts.json');
    const key = fs.readFileSync(path.join(state.cliDir, 'local.key'), 'utf8').trim();
    const firstAccounts = accountsOf(accountsFile);
    const firstPasswords = firstAccounts.map((item) => item.password);
    assert.equal(privateBits(accountsFile), 0);
    assert.equal(privateBits(path.join(state.cliDir, 'local.key')), 0);
    assertHidden(first.text() + first.errorText(), firstPasswords.concat(key));
    const health = await request({ port, key, method: 'GET', path: '/health' });
    assert.equal(health.status, 200);
    const admin = accountBy(firstAccounts, 'admin');
    const login = await request({
      port,
      key,
      method: 'POST',
      path: '/call',
      body: { name: 'userLogin', data: { phone: admin.phone, password: admin.password } }
    });
    assert.equal(login.status, 200);
    assert.equal(login.json.result.data.role, 'admin');
    assertHidden(JSON.stringify(login.json), firstPasswords.concat(key));
    const hashBefore = fs.readFileSync(path.join(state.cliDir, 'data', 'db.json'), 'utf8');
    const accountsBefore = fs.readFileSync(accountsFile);

    const stopped = spawnSync(process.execPath, [startScript, 'stop', '--local-root', state.cliDir], {
      encoding: 'utf8',
      cwd: repo
    });
    assert.equal(stopped.status, 0, stopped.stderr.slice(0, 300));
    assert.equal(await waitExit(first.child), 0);
    state.child = null;
    assertHidden(stopped.stdout + stopped.stderr, firstPasswords.concat(key));

    const second = await startCli(state.cliDir);
    state.child = second.child;
    assert.equal(fs.readFileSync(accountsFile).equals(accountsBefore), true);
    assert.equal(fs.readFileSync(path.join(state.cliDir, 'data', 'db.json'), 'utf8'), hashBefore);
    assertHidden(second.text() + second.errorText(), firstPasswords.concat(key));
    const stoppedAgain = spawnSync(process.execPath, [startScript, 'stop', '--local-root', state.cliDir], {
      encoding: 'utf8',
      cwd: repo
    });
    assert.equal(stoppedAgain.status, 0, stoppedAgain.stderr.slice(0, 300));
    assert.equal(await waitExit(second.child), 0);
    state.child = null;

    const reset = spawnSync(process.execPath, [startScript, 'reset', '--no-start', '--local-root', state.cliDir], {
      encoding: 'utf8',
      cwd: repo
    });
    assert.equal(reset.status, 0, reset.stderr.slice(0, 300));
    assert.equal(fs.existsSync(path.join(state.cliDir, 'data')), false);
    assert.equal(fs.existsSync(accountsFile), false);
    assertHidden(reset.stdout + reset.stderr, firstPasswords.concat(key));

    const third = await startCli(state.cliDir);
    state.child = third.child;
    const nextReady = third.text().match(/本地服务已启动：http:\/\/127\.0\.0\.1:(\d+)/);
    const nextPort = Number(nextReady[1]);
    const nextAccounts = accountsOf(accountsFile);
    const nextAdmin = accountBy(nextAccounts, 'admin');
    assert.notEqual(nextAdmin.password, admin.password);
    assertHidden(third.text() + third.errorText(), nextAccounts.map((item) => item.password).concat(key, admin.password));
    const fresh = await request({
      port: nextPort,
      key,
      method: 'POST',
      path: '/call',
      body: { name: 'userLogin', data: { phone: nextAdmin.phone, password: nextAdmin.password } }
    });
    assert.equal(fresh.json.result.success, true);
    assert.equal(fresh.json.result.data.role, 'admin');
    const stale = await request({
      port: nextPort,
      key,
      method: 'POST',
      path: '/call',
      body: { name: 'userLogin', data: { phone: admin.phone, password: admin.password } }
    });
    assert.equal(stale.json.result.success, false);
    const stoppedThird = spawnSync(process.execPath, [startScript, 'stop', '--local-root', state.cliDir], {
      encoding: 'utf8',
      cwd: repo
    });
    assert.equal(stoppedThird.status, 0, stoppedThird.stderr.slice(0, 300));
    assert.equal(await waitExit(third.child), 0);
    state.child = null;
  });
});
