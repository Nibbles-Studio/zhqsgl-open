'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { createCloud } = require('../local/client/cloud');
const { rewriteWxCloud, countWxCloudCode, countWxDownloadCode } = require('../local/client/rewrite');
const { prepareMiniapp } = require('../local/miniapp');
const { openProject, findDevtoolsCli, OFFICIAL_DOWNLOAD } = require('../local/devtools');

const TOKEN = 'test-local-key-0123456789abcdef';
const BASE = 'http://127.0.0.1:37891';
const REPO = path.resolve(__dirname, '..');

function cloudWith(handler) {
  const calls = [];
  const cloud = createCloud({
    baseUrl: BASE,
    token: TOKEN,
    request: async (options) => {
      calls.push(options);
      return handler(options);
    },
    readFileBase64: async () => 'aGVsbG8=',
    downloadToTemp: async (options) => {
      calls.push({ download: options });
      return { tempFilePath: 'wxfile://tmp/demo.xlsx', statusCode: 200 };
    }
  });
  return { cloud, calls };
}

test('构建时替换保留字符串和注释，并改写模板表达式里的调用', () => {
  const source = [
    '"use strict";',
    'const kept = "wx.cloud";',
    'const tick = `wx.cloud ${wx.cloud.callFunction({})}`;',
    '// wx.cloud',
    '/* wx.cloud */',
    'wx.cloud.init({ env: "YOUR_CLOUD_ENV_ID" });',
    'notwx.cloud = 1;',
    'wx.cloudy = 1;'
  ].join('\n');
  const rewritten = rewriteWxCloud(source, './local-adapter/cloud.js');
  assert.equal(rewritten.count, 2);
  assert.match(rewritten.code, /require\("\.\/local-adapter\/cloud\.js"\)/);
  assert.match(rewritten.code, /const kept = "wx\.cloud"/);
  assert.match(rewritten.code, /`wx\.cloud \$\{__localCloud\.callFunction\(\{\}\)\}`/);
  assert.match(rewritten.code, /\/\/ wx\.cloud/);
  assert.match(rewritten.code, /\/\* wx\.cloud \*\//);
  assert.match(rewritten.code, /__localCloud\.init/);
  assert.match(rewritten.code, /notwx\.cloud = 1/);
  assert.match(rewritten.code, /wx\.cloudy = 1/);
  assert.equal(countWxCloudCode(rewritten.code), 0);
});

test('云函数调用同时支持 Promise 和回调，且不传递身份', async () => {
  const { cloud, calls } = cloudWith(async (options) => {
    assert.equal(options.url, `${BASE}/call`);
    assert.equal(options.method, 'POST');
    assert.deepEqual(Object.keys(options.headers).sort(), ['X-Local-Key', 'content-type']);
    assert.equal(options.headers['X-Local-Key'], TOKEN);
    assert.equal(options.body.actor, undefined);
    assert.equal(options.body.openid, undefined);
    assert.equal(options.body.role, undefined);
    return {
      statusCode: 200,
      data: '{"result":{"success":true,"data":{"role":"student"},"mustChangePassword":false}}'
    };
  });
  let success = null;
  let complete = null;
  const value = await cloud.callFunction({
    name: 'userLogin',
    data: {
      phone: '13800138000',
      password: 'secret-password',
      actor: 'forged',
      openid: 'forged-openid',
      role: 'admin'
    },
    success(res) { success = res; },
    complete(res) { complete = res; }
  });
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0].body, {
    name: 'userLogin',
    data: {
      phone: '13800138000',
      password: 'secret-password',
      role: 'admin'
    }
  });
  assert.equal(value.result.success, true);
  assert.equal(success.result.data.role, 'student');
  assert.equal(complete.errMsg, 'cloud.callFunction:ok');
});

test('只有失败回调时仍会拒绝 Promise', async () => {
  const { cloud } = cloudWith(async () => ({
    statusCode: 401,
    data: { success: false, code: 'UNAUTHENTICATED', message: '请先登录' }
  }));
  let failed = null;
  const pending = cloud.callFunction({
    name: 'getSession',
    data: {},
    fail(err) { failed = err; }
  });
  await assert.rejects(pending, (error) => {
    assert.equal(error.message, '请先登录');
    assert.equal(error.code, 'UNAUTHENTICATED');
    return true;
  });
  assert.equal(failed.code, 'UNAUTHENTICATED');
});

test('上传、临时地址、下载和删除只走本机接口', async () => {
  const { cloud, calls } = cloudWith(async (options) => {
    if (options.url.endsWith('/upload')) {
      return { statusCode: 200, data: { fileID: 'local-file-1' } };
    }
    if (options.url.endsWith('/file-url')) {
      return {
        statusCode: 200,
        data: {
          fileList: [
            { fileID: 'local-file-1', tempFileURL: '/files/ticket', status: 0 },
            { fileID: 'foreign', tempFileURL: 'https://example.com/a.jpg', status: 0 }
          ]
        }
      };
    }
    if (options.url.endsWith('/delete')) {
      return { statusCode: 200, data: { fileList: [{ fileID: 'local-file-1', status: 0 }] } };
    }
    throw new Error(`意外地址 ${options.url}`);
  });
  const uploaded = await cloud.uploadFile({
    cloudPath: 'inspection-photos/a.jpg',
    filePath: 'wxfile://tmp/a.jpg'
  });
  assert.equal(uploaded.fileID, 'local-file-1');
  assert.deepEqual(calls[0].body, { cloudPath: 'inspection-photos/a.jpg', base64: 'aGVsbG8=' });
  const listed = await cloud.getTempFileURL({ fileList: ['local-file-1', { fileID: 'foreign' }] });
  assert.equal(listed.fileList[0].tempFileURL, `${BASE}/files/ticket`);
  assert.equal(listed.fileList[0].status, 0);
  assert.equal(listed.fileList[1].tempFileURL, '');
  assert.equal(listed.fileList[1].status, 1);
  const downloaded = await cloud.downloadFile({ fileID: 'local-file-1' });
  assert.equal(downloaded.tempFilePath, 'wxfile://tmp/demo.xlsx');
  const downloadCall = calls.find((item) => item.download);
  assert.equal(downloadCall.download.url, `${BASE}/files/ticket`);
  assert.equal(downloadCall.download.headers['X-Local-Key'], TOKEN);
  const removed = await cloud.deleteFile({ fileList: ['local-file-1'] });
  assert.equal(removed.fileList[0].status, 0);
});

test('外部文件地址不会被下载', async () => {
  let downloaded = false;
  const cloud = createCloud({
    baseUrl: `${BASE}/`,
    token: TOKEN,
    request: async () => ({
      statusCode: 200,
      data: { fileList: [{ fileID: 'x', tempFileURL: 'https://evil.example/file', status: 0 }] }
    }),
    downloadToTemp: async () => {
      downloaded = true;
      return { tempFilePath: 'nope' };
    }
  });
  await assert.rejects(cloud.downloadFile({ fileID: 'x' }));
  assert.equal(downloaded, false);
});

test('直接数据库调用失败，命令对象仍可构造', async () => {
  const { cloud } = cloudWith(async () => ({ statusCode: 200, data: { result: null } }));
  const initResult = await cloud.init({ env: 'cloud-env', traceUser: true });
  assert.equal(initResult.errMsg, 'cloud.init:ok');
  const db = cloud.database();
  const marker = db.command.in(['S1001']);
  assert.equal(marker.operator, 'in');
  await assert.rejects(
    db.collection('users').where({ studentId: marker }).field({ _id: true }).skip(0).limit(20).get(),
    (error) => {
      assert.equal(error.code, 'LOCAL_DB_UNAVAILABLE');
      assert.match(error.message, /不开放小程序端直接读写数据库/);
      return true;
    }
  );
});

test('拒绝非本机地址和过短密钥', () => {
  assert.throws(() => createCloud({
    baseUrl: 'https://api.weixin.qq.com',
    token: TOKEN,
    request: async () => ({ statusCode: 200, data: {} })
  }), /127\.0\.0\.1/);
  assert.throws(() => createCloud({
    baseUrl: 'http://localhost:37891',
    token: TOKEN,
    request: async () => ({ statusCode: 200, data: {} })
  }), /127\.0\.0\.1/);
  assert.throws(() => createCloud({
    baseUrl: BASE,
    token: 'short',
    request: async () => ({ statusCode: 200, data: {} })
  }), /本地密钥无效/);
});

test('开发者工具缺失、签名失败或需要手动开启端口时不启动登录', async () => {
  const project = fs.mkdtempSync(path.join(os.tmpdir(), 'zhqsgl-devtools-'));
  fs.writeFileSync(path.join(project, 'project.config.json'), JSON.stringify({
    appid: 'touristappid',
    projectname: '智慧寝室管理小程序-本地'
  }));
  const cli = '/fake/wechatwebdevtools.app/Contents/MacOS/cli';
  try {
    const missing = await openProject(project, {
      deps: {
        platform: 'darwin',
        home: '/nowhere',
        envCli: '',
        exists: (file) => file === project || file === path.join(project, 'project.config.json'),
        run: () => { throw new Error('不应启动'); },
        verify: () => { throw new Error('不应校验'); }
      }
    });
    assert.equal(missing.opened, false);
    assert.equal(missing.manual, true);
    assert.match(missing.message, /官方页面/);
    assert.ok(missing.steps.some((step) => step.includes(OFFICIAL_DOWNLOAD)));
    assert.ok(missing.steps.some((step) => step.includes(project)));

    const calls = [];
    const rejected = await openProject(project, {
      deps: {
        platform: 'darwin',
        home: '/nowhere',
        envCli: cli,
        exists: () => true,
        run: async () => { throw new Error('签名失败时不应启动'); },
        verify: () => ({ ok: false, reason: '签名机构不是腾讯' })
      }
    });
    assert.equal(rejected.opened, false);
    assert.match(rejected.message, /签名/);

    const blocked = await openProject(project, {
      deps: {
        platform: 'darwin',
        home: '/nowhere',
        envCli: cli,
        exists: () => true,
        verify: () => ({ ok: true }),
        run: async (command, args) => {
          calls.push(args);
          return { code: -1, stdout: '', stderr: '请在设置里开启服务端口', timedOut: false };
        }
      }
    });
    assert.equal(blocked.opened, false);
    assert.equal(blocked.portRequired, true);
    assert.deepEqual(calls, [['islogin', '--lang', 'zh']]);
    assert.match(blocked.message, /安全设置/);

    calls.length = 0;
    const opened = await openProject(project, {
      deps: {
        platform: 'darwin',
        home: '/nowhere',
        envCli: cli,
        exists: () => true,
        verify: () => ({ ok: true }),
        run: async (command, args) => {
          calls.push(args);
          if (args[0] === 'islogin') return { code: 0, stdout: '{"login":false}', stderr: '' };
          return { code: 0, stdout: '', stderr: '' };
        }
      }
    });
    assert.equal(opened.opened, true);
    assert.equal(opened.loginRequired, true);
    assert.deepEqual(calls[1], ['open', '--project', project, '--lang', 'zh']);
    assert.equal(calls.some((args) => args[0] === 'login' || args[0] === 'cloud'), false);
    assert.equal(JSON.stringify(calls).includes(TOKEN), false);
  } finally {
    fs.rmSync(project, { recursive: true, force: true });
  }
});

test('本机工具探测只查找，不打开项目', () => {
  const found = findDevtoolsCli();
  if (found) {
    assert.equal(typeof found.cliPath, 'string');
    assert.match(found.appPath, /\.app$/);
  } else {
    assert.equal(found, null);
  }
});

test('prepareMiniapp 生成可导入的隔离副本', { timeout: 120000 }, async () => {
  const output = fs.mkdtempSync(path.join(os.tmpdir(), 'zhqsgl-miniapp-'));
  const sourceBefore = fs.readFileSync(path.join(REPO, 'app.js'));
  const defaultOutput = path.join(REPO, '.local-wechat');
  const defaultExisted = fs.existsSync(defaultOutput);
  try {
    const project = await prepareMiniapp({
      baseUrl: BASE,
      token: TOKEN,
      rootDir: REPO,
      outputDir: output
    });
    assert.equal(project, output);
    assert.equal(fs.readFileSync(path.join(REPO, 'app.js')).equals(sourceBefore), true);
    assert.equal(fs.existsSync(defaultOutput), defaultExisted);

    const app = JSON.parse(fs.readFileSync(path.join(project, 'app.json'), 'utf8'));
    assert.ok(app.pages.length >= 40);
    app.pages.forEach((page) => {
      ['.js', '.wxml', '.json', '.wxss'].forEach((ext) => {
        assert.equal(fs.existsSync(path.join(project, page + ext)), true, page + ext);
      });
    });
    assert.equal(app.usingComponents['t-link'], 'tdesign-miniprogram/link/link');
    assert.equal(app.usingComponents['t-navbar'], 'tdesign-miniprogram/navbar/navbar');
    assert.equal(app.usingComponents['t-pull-down-refresh'], 'tdesign-miniprogram/pull-down-refresh/pull-down-refresh');
    assert.equal(app.usingComponents['t-swipe-cell'], 'tdesign-miniprogram/swipe-cell/swipe-cell');

    const config = JSON.parse(fs.readFileSync(path.join(project, 'project.config.json'), 'utf8'));
    assert.equal(config.appid, 'touristappid');
    assert.equal(config.setting.urlCheck, false);
    assert.equal(config.setting.es6, true);
    assert.equal(Object.hasOwn(config, 'cloudfunctionRoot'), false);
    assert.equal(Object.hasOwn(config, 'cloudfunctionTemplateRoot'), false);
    const privateConfig = JSON.parse(fs.readFileSync(path.join(project, 'project.private.config.json'), 'utf8'));
    assert.equal(privateConfig.setting.urlCheck, false);

    ['cloudfunctions', 'server', 'tests', 'database', 'docs', 'scripts'].forEach((name) => {
      assert.equal(fs.existsSync(path.join(project, name)), false, name);
    });
    const marker = JSON.parse(fs.readFileSync(path.join(project, 'package.json'), 'utf8'));
    assert.equal(marker.scripts, undefined);
    assert.equal(marker.dependencies, undefined);

    const generatedApp = fs.readFileSync(path.join(project, 'app.js'), 'utf8');
    assert.match(generatedApp, /__localCloud\.init/);
    assert.equal(countWxCloudCode(generatedApp), 0);
    const sessionFile = fs.readFileSync(path.join(project, 'utils', 'session.js'), 'utf8');
    assert.match(sessionFile, /__localCloud\.callFunction/);
    assert.equal(countWxCloudCode(sessionFile), 0);
    const uploadFile = fs.readFileSync(path.join(project, 'pages', 'teacher', 'inspection-detail', 'inspection-detail.js'), 'utf8');
    assert.match(uploadFile, /__localCloud\.uploadFile/);
    assert.match(uploadFile, /rectification_photos/);
    const usersCopy = fs.readFileSync(path.join(project, 'pages', 'admin', 'users', 'users.js'), 'utf8');
    assert.match(usersCopy, /__localDownload\(/);
    assert.equal(countWxDownloadCode(usersCopy), 0);
    const adapterCloud = fs.readFileSync(path.join(project, 'local-adapter', 'cloud.js'), 'utf8');
    assert.match(adapterCloud, /wx\.downloadFile\(/);
    assert.equal(adapterCloud.includes('__localDownload'), false);

    function walk(dir, acc) {
      fs.readdirSync(dir).forEach((name) => {
        const full = path.join(dir, name);
        if (fs.statSync(full).isDirectory()) walk(full, acc);
        else acc.push(full);
      });
      return acc;
    }
    const tokenHits = [];
    walk(project, []).forEach((file) => {
      const contents = fs.readFileSync(file);
      if (!contents.includes(Buffer.from(TOKEN))) return;
      tokenHits.push(path.relative(project, file).split(path.sep).join('/'));
    });
    assert.deepEqual(tokenHits, ['local-adapter/config.js']);

    const button = fs.readFileSync(path.join(project, 'miniprogram_npm', 'tdesign-miniprogram', 'button', 'button.js'), 'utf8');
    assert.equal(button.includes('from"tslib"'), false);
    assert.match(button, /miniprogram_npm\/tslib\/index/);
    assert.equal(fs.existsSync(path.join(project, 'miniprogram_npm', 'tdesign-miniprogram', 'link', 'link.js')), true);
    assert.equal(fs.existsSync(path.join(project, 'miniprogram_npm', 'tdesign-miniprogram', 'navbar', 'navbar.js')), true);
    const iconWxss = fs.readFileSync(path.join(project, 'miniprogram_npm', 'tdesign-miniprogram', 'icon', 'icon.wxss'), 'utf8');
    assert.match(iconWxss, /tdesign\.gtimg\.com/);

    const report = JSON.parse(fs.readFileSync(path.join(project, 'local-adapter', 'prepare-report.json'), 'utf8'));
    assert.equal(report.unresolvedComponents.length, 0);
    assert.ok(report.componentsAdded.includes('t-link'));
    assert.ok(report.componentsAdded.includes('t-navbar'));
    const databaseFiles = [];
    function walkJs(dir) {
      fs.readdirSync(dir).forEach((name) => {
        if (name === 'miniprogram_npm' || name === 'local-adapter') return;
        const full = path.join(dir, name);
        if (fs.statSync(full).isDirectory()) walkJs(full);
        else if (name.endsWith('.js') && fs.readFileSync(full, 'utf8').includes('__localCloud.database')) {
          databaseFiles.push(path.relative(project, full).split(path.sep).join('/'));
        }
      });
    }
    walkJs(project);
    assert.deepEqual(report.directDatabaseFiles.slice().sort(), databaseFiles.sort());
    assert.equal(report.tdesign.version, '1.10.1');
    assert.equal(JSON.stringify(report).includes(TOKEN), false);

    const checked = spawnSync(process.execPath, ['--check', path.join(project, 'local-adapter', 'cloud.js')], { encoding: 'utf8' });
    assert.equal(checked.status, 0, checked.stderr);
    const downloadChecked = spawnSync(process.execPath, ['--check', path.join(project, 'local-adapter', 'download.js')], { encoding: 'utf8' });
    assert.equal(downloadChecked.status, 0, downloadChecked.stderr);
    const appCheck = spawnSync(process.execPath, ['--check', path.join(project, 'app.js')], { encoding: 'utf8' });
    assert.equal(appCheck.status, 0, appCheck.stderr);

    const seen = [];
    global.wx = {
      request(options) {
        seen.push(options);
        options.success({ statusCode: 200, data: { result: { success: true, data: { role: 'student' } } } });
      },
      getFileSystemManager() { return { readFile() {} }; },
      downloadFile() {}
    };
    const entry = path.join(project, 'local-adapter', 'cloud.js');
    delete require.cache[require.resolve(entry)];
    delete require.cache[require.resolve(path.join(project, 'local-adapter', 'cloud-core.js'))];
    delete require.cache[require.resolve(path.join(project, 'local-adapter', 'config.js'))];
    const generated = require(entry);
    const login = await generated.callFunction({ name: 'userLogin', data: { phone: '13800138000', password: 'secret' } });
    assert.equal(login.result.success, true);
    assert.equal(seen[0].url, `${BASE}/call`);
    assert.equal(seen[0].header['X-Local-Key'], TOKEN);
    assert.deepEqual(seen[0].data, { name: 'userLogin', data: { phone: '13800138000', password: 'secret' } });
  } finally {
    delete global.wx;
    fs.rmSync(output, { recursive: true, force: true });
  }
});
