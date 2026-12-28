'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const https = require('node:https');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { spawnSync } = require('node:child_process');
const XLSX = require('xlsx');
const { createLocalServer } = require('../local/server');
const { prepareMiniapp } = require('../local/miniapp');
const { rewriteWxDownload, countWxDownloadCode } = require('../local/client/rewrite');
const { classifyDownloadUrl } = require('../local/client/download');

const REPO = path.resolve(__dirname, '..');
const HEADERS = ['姓名', '手机号', '学号', '学院', '班级', '入学年份', '性别', '角色', '身份', '邮箱', '寝室号', '是否党员', '是否学生干部', '是否寝室长'];
const SAMPLE_ROWS = [
  ['示例甲', '13800001001', '0012022001', '计算机学院', '计算机一班', '2022', '男', '学生', '本科生', 'user@example.com', '1-101', '否', '否', '否'],
  ['示例乙', '13800001002', '0012022002', '计算机学院', '计算机一班', '2022', '女', '学生', '研究生', 'user@example.com', '1-102', '是', '否', '否'],
  ['示例丙', '13800001003', '0012022003', '计算机学院', '计算机一班', '2022', '男', '学生', '专升本', 'user@example.com', '1-103', '否', '是', '是']
];
const DOWNLOAD_PAGES = [
  'pages/admin/users/users.js',
  'pages/admin/batch-update/batch-update.js',
  'pages/admin/assign-inspection/assign-inspection.js',
  'pages/teacher/inspection/inspection.js'
];

function digest(value) {
  return crypto.createHash('sha256').update(String(value)).digest('hex');
}

function listen(server) {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve(server.address()));
  });
}

function postCall(port, key, name, data) {
  const body = JSON.stringify({ name, data });
  return new Promise((resolve, reject) => {
    const req = http.request({
      host: '127.0.0.1',
      port,
      path: '/call',
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'content-length': Buffer.byteLength(body),
        'X-Local-Key': key
      }
    }, (res) => {
      const chunks = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('end', () => {
        let parsed;
        try {
          parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        } catch (error) {
          reject(new Error(`云函数响应无法解析，状态 ${res.statusCode}`));
          return;
        }
        if (res.statusCode !== 200 || !parsed || !Object.prototype.hasOwnProperty.call(parsed, 'result')) {
          reject(new Error(parsed && parsed.message ? parsed.message : `云函数请求失败 ${res.statusCode}`));
          return;
        }
        resolve(parsed.result);
      });
    });
    req.on('error', reject);
    req.end(body);
  });
}

function adminLogin(accountsFile) {
  const parsed = JSON.parse(fs.readFileSync(accountsFile, 'utf8'));
  const admin = (parsed.accounts || []).find((item) => item && item.role === 'admin');
  if (!admin || typeof admin.phone !== 'string' || typeof admin.password !== 'string') {
    throw new Error('新的临时演示目录里没有管理员');
  }
  return { phone: admin.phone, password: admin.password };
}

function sheetRows(sheet) {
  return XLSX.utils.sheet_to_json(sheet, { header: 1, raw: false, blankrows: false, defval: '' });
}

function loadIsolatedDownload(adapterDir, wx) {
  const sandbox = vm.createContext({ wx });
  const exposed = vm.runInContext(
    '({ Buffer: typeof Buffer, process: typeof process, require: typeof require })',
    sandbox
  );
  if (exposed.Buffer !== 'undefined' || exposed.process !== 'undefined' || exposed.require !== 'undefined') {
    throw new Error('隔离环境暴露了 Node 全局');
  }
  const root = path.resolve(adapterDir);
  const cache = new Map();
  const loaded = [];
  function localRequire(request) {
    if (typeof request !== 'string' || !request.startsWith('./') || request.includes('..') || request.includes('\\')) {
      const error = new Error('隔离环境拒绝外部模块');
      error.code = 'EXTERNAL_MODULE';
      throw error;
    }
    const name = request.slice(2);
    if (!/^[A-Za-z0-9._-]+$/.test(name)) {
      const error = new Error('隔离环境拒绝外部模块');
      error.code = 'EXTERNAL_MODULE';
      throw error;
    }
    loaded.push(name);
    if (cache.has(name)) return cache.get(name).exports;
    const file = path.resolve(root, name);
    const relative = path.relative(root, file);
    if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) {
      const error = new Error('隔离环境拒绝外部模块');
      error.code = 'EXTERNAL_MODULE';
      throw error;
    }
    const source = fs.readFileSync(file, 'utf8');
    const module = { exports: {} };
    cache.set(name, module);
    const opener = vm.runInContext(
      `(function (require, module, exports) {\n${source}\n})`,
      sandbox,
      { filename: name }
    );
    opener(localRequire, module, module.exports);
    return module.exports;
  }
  return {
    download: localRequire('./download.js'),
    sandbox,
    loaded,
    localRequire
  };
}

function deliverSandboxFile(sandbox, success, octets) {
  vm.runInContext(`(function (success, octets) {
    const copy = new Uint8Array(octets.length);
    for (let index = 0; index < octets.length; index += 1) copy[index] = octets[index] & 255;
    if (!(copy.buffer instanceof ArrayBuffer)) throw new Error('字节不在隔离环境中');
    if (typeof Buffer !== 'undefined' || typeof process !== 'undefined' || typeof require !== 'undefined') {
      throw new Error('隔离环境暴露了 Node 全局');
    }
    success({
      statusCode: 200,
      data: copy.buffer,
      header: { 'content-disposition': 'attachment' }
    });
  })`, sandbox)(success, octets);
}

function readSandboxBytes(sandbox, data) {
  const binary = vm.runInContext(`(function (data) {
    const view = data instanceof ArrayBuffer
      ? new Uint8Array(data)
      : new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
    let text = '';
    for (let index = 0; index < view.length; index += 1) text += String.fromCharCode(view[index]);
    return text;
  })`, sandbox)(data);
  return Buffer.from(binary, 'latin1');
}

function blockEgress() {
  const originals = {
    httpRequest: http.request,
    httpGet: http.get,
    httpsRequest: https.request,
    httpsGet: https.get,
    connect: net.Socket.prototype.connect
  };
  const hits = [];
  function blocked(kind) {
    return function blockedCall() {
      hits.push(kind);
      const error = new Error(`blocked ${kind}`);
      error.code = 'EGRESS_BLOCKED';
      throw error;
    };
  }
  http.request = blocked('http.request');
  http.get = blocked('http.get');
  https.request = blocked('https.request');
  https.get = blocked('https.get');
  net.Socket.prototype.connect = blocked('net.connect');
  return {
    hits,
    restore() {
      http.request = originals.httpRequest;
      http.get = originals.httpGet;
      https.request = originals.httpsRequest;
      https.get = originals.httpsGet;
      net.Socket.prototype.connect = originals.connect;
    }
  };
}

test.describe('本地模板下载', { concurrency: 1 }, () => {
  test('直接 wx.downloadFile 只改写代码，wx.cloud.downloadFile 保持原样', () => {
    const source = [
      '"use strict";',
      'const kept = "wx.downloadFile";',
      'const tick = `wx.downloadFile ${wx.downloadFile({ url: "/files/a" })}`;',
      '// wx.downloadFile',
      '/* wx.downloadFile */',
      'notwx.downloadFile = 1;',
      'wx.downloadFileExtra = 1;',
      'wx.cloud.downloadFile({ fileID: "local" });'
    ].join('\n');
    const rewritten = rewriteWxDownload(source, './local-adapter/download.js');
    assert.equal(rewritten.count, 1);
    assert.match(rewritten.code, /require\("\.\/local-adapter\/download\.js"\)/);
    assert.match(rewritten.code, /const kept = "wx\.downloadFile"/);
    assert.match(rewritten.code, /`wx\.downloadFile \$\{__localDownload\(\{ url: "\/files\/a" \}\)\}`/);
    assert.match(rewritten.code, /\/\/ wx\.downloadFile/);
    assert.match(rewritten.code, /\/\* wx\.downloadFile \*\//);
    assert.match(rewritten.code, /notwx\.downloadFile = 1/);
    assert.match(rewritten.code, /wx\.downloadFileExtra = 1/);
    assert.match(rewritten.code, /wx\.cloud\.downloadFile\(\{ fileID: "local" \}\)/);
    assert.equal(countWxDownloadCode(rewritten.code), 0);
  });

  test('真实本地服务、管理员会话和副本下载方法能取回学生模板', { timeout: 180000 }, async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'zhqsgl-template-'));
    const project = path.join(root, 'miniapp');
    const userData = path.join(root, 'wx-user');
    fs.mkdirSync(userData, { recursive: true });
    const accountsFile = path.join(root, 'accounts.json');
    const sourceUsers = fs.readFileSync(path.join(REPO, 'pages/admin/users/users.js'));
    let service = null;
    let redirectServer = null;
    let egress = null;
    let redirectHits = 0;
    try {
      service = await createLocalServer({
        dataDir: path.join(root, 'data'),
        accountsFile,
        port: 0,
        key: crypto.randomBytes(32).toString('base64url'),
        openid: `odev_${crypto.randomBytes(24).toString('base64url')}`,
        functionsRoot: path.join(REPO, 'cloudfunctions'),
        bootstrap: true
      });
      assert.equal(service.host, '127.0.0.1');
      assert.notEqual(service.port, 0);
      const baseUrl = `http://127.0.0.1:${service.port}`;
      const admin = adminLogin(accountsFile);
      const login = await postCall(service.port, service.key, 'userLogin', {
        phone: admin.phone,
        password: admin.password
      });
      if (!login || login.success !== true || !login.data || login.data.role !== 'admin') {
        throw new Error(`管理员登录未成功：${(login && login.message) || '无结果'}`);
      }
      const created = await postCall(service.port, service.key, 'generateStudentImportTemplate', { type: 'student' });
      if (!created || created.success !== true || !created.data) {
        throw new Error(`生成模板未成功：${(created && created.code) || ''} ${(created && created.message) || ''}`.trim());
      }
      const templateUrl = created.data.templateUrl;
      if (typeof templateUrl !== 'string' || templateUrl.includes(service.key) || !/^\/files\/[A-Za-z0-9_-]{20,128}$/.test(templateUrl)) {
        throw new Error('模板地址不是本机票据路径');
      }

      const output = await prepareMiniapp({
        baseUrl,
        token: service.key,
        rootDir: REPO,
        outputDir: project
      });
      assert.equal(output, project);
      assert.equal(fs.readFileSync(path.join(REPO, 'pages/admin/users/users.js')).equals(sourceUsers), true);
      DOWNLOAD_PAGES.forEach((relative) => {
        const copy = fs.readFileSync(path.join(project, relative), 'utf8');
        assert.match(copy, /__localDownload\(/, relative);
        assert.equal(countWxDownloadCode(copy), 0, relative);
        const syntax = spawnSync(process.execPath, ['--check', path.join(project, relative)], { encoding: 'utf8' });
        assert.equal(syntax.status, 0, syntax.stderr);
      });
      const cloudEntry = fs.readFileSync(path.join(project, 'local-adapter/cloud.js'), 'utf8');
      assert.match(cloudEntry, /wx\.downloadFile\(/);
      assert.equal(cloudEntry.includes('__localDownload'), false);
      const downloadEntry = fs.readFileSync(path.join(project, 'local-adapter/download.js'), 'utf8');
      assert.match(downloadEntry, /redirect:\s*'manual'/);
      assert.match(downloadEntry, /classifyDownloadUrl/);
      const report = JSON.parse(fs.readFileSync(path.join(project, 'local-adapter/prepare-report.json'), 'utf8'));
      assert.equal(report.downloadRewritten.includes('pages/admin/users/users.js'), true);
      assert.equal(JSON.stringify(report).includes(service.key), false);

      const attempts = [];
      function installWx(request) {
        global.wx = {
          env: { USER_DATA_PATH: userData },
          request,
          getFileSystemManager() {
            return {
              writeFile(options) {
                const data = options.data instanceof ArrayBuffer ? Buffer.from(options.data) : Buffer.from(options.data);
                fs.mkdirSync(path.dirname(options.filePath), { recursive: true });
                fs.writeFileSync(options.filePath, data);
                if (typeof options.success === 'function') options.success();
              }
            };
          }
        };
      }
      installWx((options) => {
        attempts.push({
          url: options.url,
          redirect: options.redirect,
          keyDigest: digest(options.header && options.header['X-Local-Key']),
          headerNames: Object.keys(options.header || {}).sort()
        });
        let parsed;
        try {
          parsed = new URL(options.url);
        } catch (error) {
          options.fail({ errMsg: 'request:fail invalid url' });
          return;
        }
        if (parsed.protocol !== 'http:' || parsed.hostname !== '127.0.0.1' || Number(parsed.port) !== service.port) {
          options.fail({ errMsg: 'request:fail blocked host' });
          return;
        }
        if (parsed.username || parsed.password || parsed.search || parsed.hash || parsed.pathname !== templateUrl) {
          options.fail({ errMsg: 'request:fail blocked path' });
          return;
        }
        const req = http.request({
          host: '127.0.0.1',
          port: service.port,
          path: parsed.pathname,
          method: 'GET',
          headers: { 'X-Local-Key': options.header['X-Local-Key'] }
        }, (res) => {
          const chunks = [];
          res.on('data', (chunk) => chunks.push(chunk));
          res.on('end', () => {
            if (res.statusCode >= 300 && res.statusCode < 400) {
              options.success({ statusCode: res.statusCode, data: new ArrayBuffer(0), header: res.headers });
              return;
            }
            const body = Buffer.concat(chunks);
            options.success({
              statusCode: res.statusCode,
              data: body.buffer.slice(body.byteOffset, body.byteOffset + body.byteLength),
              header: res.headers
            });
          });
        });
        req.on('error', (error) => options.fail({ errMsg: `request:fail ${error.message}` }));
        req.end();
      });

      const entry = path.join(project, 'local-adapter/download.js');
      const download = require(entry);
      const saved = await download({ url: templateUrl });
      assert.equal(saved.statusCode, 200);
      assert.equal(saved.errMsg, 'downloadFile:ok');
      assert.equal(saved.fileType, 'xlsx');
      assert.match(saved.tempFilePath, /\.xlsx$/);
      const workbook = XLSX.read(fs.readFileSync(saved.tempFilePath));
      assert.deepEqual(workbook.SheetNames, ['学生数据', '示例']);
      assert.deepEqual(sheetRows(workbook.Sheets['学生数据']), [HEADERS]);
      assert.deepEqual(sheetRows(workbook.Sheets['示例']), [HEADERS, ...SAMPLE_ROWS]);
      assert.equal(attempts.length, 1);
      assert.equal(attempts[0].url, `${baseUrl}${templateUrl}`);
      assert.equal(attempts[0].redirect, 'manual');
      assert.deepEqual(attempts[0].headerNames, ['X-Local-Key']);
      assert.equal(attempts[0].keyDigest, digest(service.key));

      const excel = fs.readFileSync(saved.tempFilePath);
      const octets = new Array(excel.length);
      for (let index = 0; index < excel.length; index += 1) octets[index] = excel[index];
      const coreSource = fs.readFileSync(path.join(project, 'local-adapter/download-core.js'), 'utf8');
      const entrySource = fs.readFileSync(path.join(project, 'local-adapter/download.js'), 'utf8');
      assert.equal(/\bBuffer\b/.test(coreSource), false);
      assert.equal(/\bBuffer\b/.test(entrySource), false);
      assert.equal(coreSource.includes("toString('latin1')") || coreSource.includes('toString("latin1")'), false);
      assert.doesNotMatch(coreSource, /require\((['"])(?!\.\/)/);
      const isolatedCalls = [];
      const isolatedDir = path.join(userData, 'vm');
      fs.mkdirSync(isolatedDir, { recursive: true });
      let isolated = null;
      const isolatedWx = {
        env: { USER_DATA_PATH: isolatedDir },
        request(options) {
          isolatedCalls.push({
            url: options.url,
            redirect: options.redirect,
            keyDigest: digest(options.header && options.header['X-Local-Key']),
            headerNames: Object.keys(options.header || {}).sort()
          });
          deliverSandboxFile(isolated.sandbox, options.success, octets);
        },
        getFileSystemManager() {
          return {
            writeFile(options) {
              const body = readSandboxBytes(isolated.sandbox, options.data);
              fs.mkdirSync(path.dirname(options.filePath), { recursive: true });
              fs.writeFileSync(options.filePath, body);
              if (typeof options.success === 'function') options.success();
            }
          };
        }
      };
      isolated = loadIsolatedDownload(path.join(project, 'local-adapter'), isolatedWx);
      assert.deepEqual(isolated.loaded, ['download.js', 'download-core.js', 'cloud-core.js', 'config.js']);
      assert.throws(() => isolated.localRequire('fs'), (error) => error.code === 'EXTERNAL_MODULE');
      assert.throws(() => isolated.localRequire('node:buffer'), (error) => error.code === 'EXTERNAL_MODULE');
      const isolatedSaved = await isolated.download({ url: templateUrl });
      assert.equal(isolatedSaved.statusCode, 200);
      assert.equal(isolatedSaved.fileType, 'xlsx');
      assert.match(isolatedSaved.tempFilePath, /\.xlsx$/);
      assert.equal(isolatedCalls.length, 1);
      assert.equal(isolatedCalls[0].url, `${baseUrl}${templateUrl}`);
      assert.equal(isolatedCalls[0].redirect, 'manual');
      assert.deepEqual(isolatedCalls[0].headerNames, ['X-Local-Key']);
      assert.equal(isolatedCalls[0].keyDigest, digest(service.key));
      const isolatedWorkbook = XLSX.read(fs.readFileSync(isolatedSaved.tempFilePath));
      assert.deepEqual(isolatedWorkbook.SheetNames, ['学生数据', '示例']);
      assert.deepEqual(sheetRows(isolatedWorkbook.Sheets['学生数据']), [HEADERS]);
      assert.deepEqual(sheetRows(isolatedWorkbook.Sheets['示例']), [HEADERS, ...SAMPLE_ROWS]);
      let isolatedBlocked = 0;
      isolated.sandbox.wx.request = () => {
        isolatedBlocked += 1;
      };
      await assert.rejects(
        isolated.download({ url: `https://example.com/files/${'b'.repeat(43)}` }),
        (error) => {
          assert.match(error.errMsg, /downloadFile:fail/);
          return true;
        }
      );
      assert.equal(isolatedBlocked, 0);

      let callbackSaved = null;
      const callbackTask = download({
        url: `${baseUrl}${templateUrl}`,
        success(res) { callbackSaved = res; }
      });
      assert.equal(typeof callbackTask.then, 'function');
      const callbackResult = await callbackTask;
      assert.equal(callbackSaved.statusCode, 200);
      assert.match(callbackResult.tempFilePath, /\.xlsx$/);
      assert.equal(attempts.length, 2);
      assert.equal(attempts[1].url, `${baseUrl}${templateUrl}`);

      installWx((options) => {
        attempts.push({ url: options.url, redirect: options.redirect });
        const pdf = Buffer.from('%PDF-1.4\n1 0 obj\n');
        options.success({
          statusCode: 200,
          data: pdf.buffer.slice(pdf.byteOffset, pdf.byteOffset + pdf.byteLength),
          header: { 'content-disposition': 'attachment' }
        });
      });
      const pdfSaved = await download({ url: templateUrl });
      assert.match(pdfSaved.tempFilePath, /\.pdf$/);
      assert.equal(pdfSaved.fileType, 'pdf');

      let writes = 0;
      global.wx.request = (options) => {
        attempts.push({ url: options.url });
        const text = Buffer.from('plain-text');
        options.success({
          statusCode: 200,
          data: text.buffer.slice(text.byteOffset, text.byteOffset + text.byteLength),
          header: { 'content-disposition': 'attachment; filename="notes.exe"' }
        });
      };
      global.wx.getFileSystemManager = () => ({
        writeFile() { writes += 1; }
      });
      await assert.rejects(download({ url: templateUrl }), (error) => {
        assert.match(error.errMsg, /无法判断文件类型/);
        return true;
      });
      assert.equal(writes, 0);

      const beforeRedirect = attempts.length;
      global.wx.request = (options) => {
        attempts.push({ url: options.url, redirect: options.redirect });
        options.success({
          statusCode: 302,
          data: new ArrayBuffer(0),
          header: { location: 'https://example.com/steal-key' }
        });
      };
      await assert.rejects(download({ url: templateUrl }), (error) => {
        assert.match(error.errMsg, /不会继续请求/);
        return true;
      });
      assert.equal(attempts.length, beforeRedirect + 1);
      assert.equal(attempts[attempts.length - 1].url, `${baseUrl}${templateUrl}`);

      redirectServer = http.createServer((req, res) => {
        redirectHits += 1;
        res.writeHead(302, { Location: 'https://example.com/steal-key' });
        res.end();
      });
      const redirectAddress = await listen(redirectServer);
      const ticket = 'a'.repeat(43);
      const rejected = [
        `https://example.com/files/${ticket}`,
        `http://example.com/files/${ticket}`,
        `http://localhost:${service.port}/files/${ticket}`,
        `http://0.0.0.0:${service.port}/files/${ticket}`,
        `http://127.0.0.1:${redirectAddress.port}/files/${ticket}`,
        `http://user:pass@127.0.0.1:${service.port}/files/${ticket}`,
        `http://127.0.0.1:${service.port}@example.com/files/${ticket}`,
        `${baseUrl}/files/${ticket}?x=1`,
        `${baseUrl}/files/${ticket}#frag`,
        `/files/${ticket}?x=1`,
        `/files/../${ticket}`,
        `/files/${ticket}/extra`,
        `//example.com/files/${ticket}`,
        `${baseUrl}/health`,
        `cloud://local/${ticket}`,
        'wxfile://tmp/a.xlsx',
        '',
        `${baseUrl}/files/short`,
        `${baseUrl}/files/${ticket}%2e%2e`
      ];
      egress = blockEgress();
      let wxCalls = 0;
      global.wx.request = () => {
        wxCalls += 1;
        throw new Error('wx.request should not run');
      };
      for (const url of rejected) {
        await assert.rejects(download({ url }), (error) => {
          assert.match(error.errMsg, /downloadFile:fail/);
          return true;
        });
        assert.throws(() => classifyDownloadUrl(baseUrl, url));
      }
      assert.equal(wxCalls, 0);
      assert.equal(redirectHits, 0);
      assert.deepEqual(egress.hits, []);
    } finally {
      if (egress) egress.restore();
      delete global.wx;
      if (redirectServer) {
        await new Promise((resolve) => redirectServer.close(() => resolve()));
      }
      if (service) await service.stop().catch(() => {});
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
});
