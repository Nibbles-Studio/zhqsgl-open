'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, spawnSync } = require('child_process');

const OFFICIAL_DOWNLOAD = 'https://developers.weixin.qq.com/miniprogram/dev/devtools/download.html';
const OFFICIAL_CLI_DOC = 'https://developers.weixin.qq.com/miniprogram/dev/devtools/cli.html';

function manualSteps(projectDir) {
  return [
    `从微信官方页面下载稳定版开发者工具：${OFFICIAL_DOWNLOAD}`,
    '安装到本机「应用程序」或个人「应用程序」目录。不要使用来源不明的安装包。',
    '打开微信开发者工具后用微信扫码登录。本程序不会代扫，也不会代替你同意许可。',
    '如果要使用命令行打开项目，请自行在开发者工具的「设置 -> 安全设置」中开启服务端口。本程序不会修改这项安全设置。',
    `选择「导入项目」，目录选 ${projectDir}。AppID 保持 touristappid（游客/测试号），不要填写真实小程序。`,
    '项目里的合法域名校验已关闭，且没有云开发目录。业务请求只发到本机 127.0.0.1:37891。',
    '先启动本地服务，再点击编译。命令行说明见 ' + OFFICIAL_CLI_DOC,
    '这是与正式小程序缓存隔离的副本。不要上传，不要把该目录合并进正式包。'
  ];
}

function cliCandidates(home) {
  const names = ['wechatwebdevtools.app', '微信开发者工具.app'];
  const roots = [
    '/Applications',
    path.join(home, 'Applications'),
    path.join(home, 'Library/Application Support/zhqsgl-local'),
    path.join(home, '.cache/zhqsgl-local-deps')
  ];
  const relatives = [
    ['Contents', 'MacOS', 'cli'],
    ['Contents', 'Resources', 'app.nw', 'bin', 'cli']
  ];
  const found = [];
  roots.forEach((root) => {
    names.forEach((name) => {
      relatives.forEach((parts) => {
        found.push(path.join(root, name, ...parts));
      });
    });
  });
  return found;
}

function findAppBundle(start) {
  let dir = path.resolve(start);
  if (fs.existsSync(dir) && fs.statSync(dir).isFile()) dir = path.dirname(dir);
  while (dir !== path.dirname(dir)) {
    if (dir.endsWith('.app')) return dir;
    dir = path.dirname(dir);
  }
  return null;
}

function findCli(deps) {
  const candidates = [];
  if (deps.envCli) candidates.push(deps.envCli);
  cliCandidates(deps.home).forEach((item) => candidates.push(item));
  for (const cliPath of candidates) {
    if (!deps.exists(cliPath)) continue;
    const appPath = findAppBundle(cliPath);
    if (appPath) return { cliPath, appPath };
  }
  return null;
}

function findDevtoolsCli() {
  return findCli({
    home: os.homedir(),
    exists: fs.existsSync,
    envCli: process.env.WECHAT_DEVTOOLS_CLI || ''
  });
}

function defaultRun(command, args, timeoutMs) {
  return new Promise((resolve) => {
    let settled = false;
    let stdout = '';
    let stderr = '';
    const child = spawn(command, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      child.kill('SIGTERM');
      resolve({ code: null, stdout, stderr, timedOut: true });
    }, timeoutMs);
    child.stdout.on('data', (chunk) => {
      stdout += chunk.toString('utf8');
    });
    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString('utf8');
    });
    child.on('error', (error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ code: -1, stdout, stderr: `${stderr}${error.message}`, timedOut: false });
    });
    child.on('close', (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ code, stdout, stderr, timedOut: false });
    });
  });
}

function defaultVerify(appPath) {
  const verified = spawnSync('codesign', ['--verify', '--deep', '--strict', appPath], { encoding: 'utf8' });
  if (verified.error || verified.status !== 0) {
    return {
      ok: false,
      reason: (verified.stderr || verified.stdout || (verified.error && verified.error.message) || 'codesign 校验失败').trim()
    };
  }
  const info = spawnSync('codesign', ['-dv', '--verbose=4', appPath], { encoding: 'utf8' });
  const text = `${info.stdout || ''}\n${info.stderr || ''}`;
  if (!/Authority=.*Tencent/i.test(text)) {
    return { ok: false, reason: '签名机构不是腾讯，已拒绝启动' };
  }
  return { ok: true };
}

function result(fields) {
  return Object.assign({
    opened: false,
    manual: true,
    cliPath: null,
    loginRequired: false,
    portRequired: false,
    downloadUrl: OFFICIAL_DOWNLOAD
  }, fields);
}

function loginState(text) {
  if (/服务端口/.test(text)) return 'port';
  if (/"login"\s*:\s*false/.test(text) || /未登录/.test(text)) return 'out';
  if (/"login"\s*:\s*true/.test(text) || /已登录/.test(text)) return 'in';
  return 'unknown';
}

async function openProject(projectDir, options) {
  const opts = options || {};
  const deps = Object.assign({
    platform: process.platform,
    home: os.homedir(),
    exists: fs.existsSync,
    run: defaultRun,
    verify: defaultVerify,
    envCli: process.env.WECHAT_DEVTOOLS_CLI || ''
  }, opts.deps || {});
  const resolved = path.resolve(String(projectDir || ''));
  const steps = manualSteps(resolved);
  if (!resolved || !deps.exists(resolved) || !deps.exists(path.join(resolved, 'project.config.json'))) {
    return result({
      message: '项目目录不存在，或缺少 project.config.json。请先准备本地小程序副本。',
      steps,
      projectDir: resolved
    });
  }
  let config;
  try {
    config = JSON.parse(fs.readFileSync(path.join(resolved, 'project.config.json'), 'utf8'));
  } catch (error) {
    return result({
      message: 'project.config.json 无法读取，不能导入微信开发者工具。',
      steps,
      projectDir: resolved
    });
  }
  if (!config.appid || !config.projectname) {
    return result({
      message: 'project.config.json 缺少 appid 或 projectname，微信开发者工具无法打开该目录。',
      steps,
      projectDir: resolved
    });
  }
  if (deps.platform !== 'darwin') {
    return result({
      message: '当前打开逻辑只支持 macOS 上的微信开发者工具。请在 Mac 上按官方页面下载后手动导入。',
      steps,
      projectDir: resolved
    });
  }
  const found = findCli(deps);
  if (!found) {
    return result({
      message: '没有找到微信开发者工具命令行。请从官方页面下载稳定版，再用「导入项目」打开下面的目录。',
      steps,
      projectDir: resolved
    });
  }
  const signature = deps.verify(found.appPath);
  if (!signature || !signature.ok) {
    return result({
      cliPath: found.cliPath,
      message: `找到的开发者工具没有通过正式代码签名校验，已拒绝启动。${signature && signature.reason ? signature.reason : ''}请从官方页面重新安装。`,
      steps,
      projectDir: resolved
    });
  }
  const login = await deps.run(found.cliPath, ['islogin', '--lang', 'zh'], 10000);
  const loginText = `${login.stdout || ''}\n${login.stderr || ''}`;
  if (loginState(loginText) === 'port') {
    return result({
      cliPath: found.cliPath,
      portRequired: true,
      message: '命令行需要你在微信开发者工具的「设置 -> 安全设置」里自行开启服务端口。本程序不会修改安全设置。开启后可重新打开，或直接在工具里导入项目。',
      steps,
      projectDir: resolved
    });
  }
  const opened = await deps.run(found.cliPath, ['open', '--project', resolved, '--lang', 'zh'], 20000);
  const openText = `${opened.stdout || ''}\n${opened.stderr || ''}`;
  if (loginState(openText) === 'port' || /服务端口/.test(openText)) {
    return result({
      cliPath: found.cliPath,
      portRequired: true,
      message: '开发者工具拒绝了命令行调用，因为服务端口未开启。请自行在「设置 -> 安全设置」中开启，或用菜单导入项目。',
      steps,
      projectDir: resolved
    });
  }
  const needsLogin = loginState(loginText) === 'out' || /请先登录|需要登录/.test(openText);
  if (opened.code === 0 && !/请先登录/.test(openText)) {
    return result({
      opened: true,
      manual: needsLogin,
      loginRequired: needsLogin,
      cliPath: found.cliPath,
      message: needsLogin
        ? '已请求打开项目。预览或上传前需要你在开发者工具里扫码登录，本程序不会代扫。'
        : '已通过微信开发者工具命令行打开本地项目。',
      steps: needsLogin ? steps : [],
      projectDir: resolved
    });
  }
  const detail = openText.trim().slice(0, 400);
  return result({
    loginRequired: needsLogin,
    cliPath: found.cliPath,
    message: `命令行未能打开项目。请按官方方式手动导入。${detail ? `工具输出：${detail}` : ''}`,
    steps,
    projectDir: resolved
  });
}

module.exports = {
  OFFICIAL_DOWNLOAD,
  OFFICIAL_CLI_DOC,
  manualSteps,
  findDevtoolsCli,
  openProject
};
