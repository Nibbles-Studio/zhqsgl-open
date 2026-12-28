'use strict';

const crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const { resetDemoData } = require('./bootstrap');
const { ensurePrivateDir, readRestricted, redact, resolveLocalRoot, writeRestricted } = require('./restricted-file');
const { createLocalServer } = require('./server');

const DEFAULT_PORT = 37891;
const OPENID_PATTERN = /^odev_[A-Za-z0-9_-]{16,80}$/;
const KEY_PATTERN = /^[A-Za-z0-9_-]{32,128}$/;

let secrets = [];

function say(text) {
  process.stdout.write(`${redact(String(text), secrets)}\n`);
}

function helpText() {
  return [
    '本地寝室小程序',
    '',
    '  node local/start.js start',
    '  node local/start.js stop',
    '  node local/start.js restart',
    '  node local/start.js reset',
    '',
    '默认只监听 127.0.0.1:37891。start 会准备云函数共享模块、初始化虚构演示库，',
    '并生成仅本机可导入的小程序副本。stop 只结束本启动程序记录的进程。',
    'reset 删除本地演示数据和口令文件，不连接云端，也不改远程数据。',
    '重复 start 不会覆盖已有用户。口令只写在 .local/demo-accounts.json。',
    '',
    '  --port <端口>       测试时可改为 0，由系统分配。小程序客户端只认 37891。',
    '  --local-root <目录>  默认是仓库 .local。',
    '  --no-miniapp        不生成微信开发者工具副本。',
    '  --no-open           生成副本但不调用开发者工具。',
    '  --no-prepare        跳过云函数共享模块准备。',
    '  --no-start          只与 reset 合用，清除后不重新启动。',
    ''
  ].join('\n');
}

function parseArgs(argv) {
  const args = {
    command: 'start',
    port: DEFAULT_PORT,
    localRoot: '',
    repoRoot: path.resolve(__dirname, '..'),
    miniapp: true,
    open: true,
    prepare: true,
    noStart: false,
    help: false
  };
  const list = argv.slice();
  if (list[0] === '--help' || list[0] === '-h') {
    args.help = true;
    return args;
  }
  if (list[0] && !list[0].startsWith('--')) args.command = list.shift();
  const commands = new Set(['start', 'stop', 'restart', 'reset', 'help']);
  if (!commands.has(args.command)) throw new Error('命令只能是 start、stop、restart 或 reset');
  for (let index = 0; index < list.length; index += 1) {
    const token = list[index];
    if (token === '--help' || token === '-h') args.help = true;
    else if (token === '--no-miniapp') args.miniapp = false;
    else if (token === '--no-open') args.open = false;
    else if (token === '--no-prepare') args.prepare = false;
    else if (token === '--no-start') args.noStart = true;
    else if (token === '--port') {
      const value = Number(list[index + 1]);
      index += 1;
      if (!Number.isInteger(value) || value < 0 || value > 65535) throw new Error('端口无效');
      args.port = value;
    } else if (token === '--local-root') {
      const value = list[index + 1];
      index += 1;
      if (!value || value.startsWith('--')) throw new Error('缺少 --local-root 目录');
      args.localRoot = value;
    } else {
      throw new Error(`不能识别的参数 ${token}`);
    }
  }
  if (args.noStart && args.command !== 'reset') throw new Error('--no-start 只能与 reset 一起使用');
  args.localRoot = resolveLocalRoot(args.repoRoot, args.localRoot);
  return args;
}

function commandOf(pid) {
  try {
    return execFileSync('ps', ['-p', String(pid), '-ww', '-o', 'command='], { encoding: 'utf8' }).trim();
  } catch (error) {
    return '';
  }
}

function isAlive(pid) {
  try {
    process.kill(pid, 0);
  } catch (error) {
    return false;
  }
  const stat = commandOf(pid);
  if (!stat || stat === '<defunct>' || /(^|\s)Z/.test(processState(pid))) return false;
  return true;
}

function processState(pid) {
  try {
    return execFileSync('ps', ['-p', String(pid), '-o', 'stat='], { encoding: 'utf8' }).trim();
  } catch (error) {
    return '';
  }
}

function isOurProcess(pid) {
  const command = commandOf(pid);
  const marker = `${path.sep}local${path.sep}start.js`;
  if (!command.includes(marker) && !command.includes('local/start.js')) return false;
  return /(?:^|[\s"'])(?:\S*[/\\])?node(?:\.exe)?(?:\s|$)/.test(command);
}

function pidFile(localRoot) {
  return path.join(localRoot, 'server.json');
}

function readServerRecord(localRoot) {
  const file = pidFile(localRoot);
  if (!fs.existsSync(file)) return null;
  let record;
  try {
    record = JSON.parse(readRestricted(file).toString('utf8'));
  } catch (error) {
    throw new Error('本地服务记录无法识别，没有覆盖它');
  }
  if (!record || !Number.isInteger(record.pid) || record.pid <= 0) {
    throw new Error('本地服务记录无法识别，没有覆盖它');
  }
  return record;
}

function clearPid(localRoot) {
  const file = pidFile(localRoot);
  if (!fs.existsSync(file)) return;
  try {
    const record = JSON.parse(readRestricted(file).toString('utf8'));
    if (record && record.pid === process.pid) fs.unlinkSync(file);
  } catch (error) {
    /* 记录已经消失或无法读取时不覆盖其他进程 */
  }
}

function waitDead(pid, timeoutMs) {
  const started = Date.now();
  return new Promise((resolve) => {
    const timer = setInterval(() => {
      if (!isAlive(pid) || Date.now() - started >= timeoutMs) {
        clearInterval(timer);
        resolve(!isAlive(pid));
      }
    }, 100);
  });
}

async function stopRecordedServer(localRoot) {
  let record;
  try {
    record = readServerRecord(localRoot);
  } catch (error) {
    throw error;
  }
  if (!record) return { stopped: false, message: '没有正在运行的本地服务' };
  if (!isAlive(record.pid)) {
    fs.unlinkSync(pidFile(localRoot));
    return { stopped: false, message: '本地服务已经停止' };
  }
  if (!isOurProcess(record.pid)) {
    throw new Error('服务记录指向其他进程，没有结束它');
  }
  process.kill(record.pid, 'SIGTERM');
  let exited = await waitDead(record.pid, 5000);
  if (!exited) {
    process.kill(record.pid, 'SIGKILL');
    exited = await waitDead(record.pid, 2000);
  }
  if (!exited) throw new Error('本地服务没有在限定时间内停止');
  if (fs.existsSync(pidFile(localRoot))) fs.unlinkSync(pidFile(localRoot));
  return { stopped: true, message: '本地服务已停止' };
}

function loadOrCreate(file, pattern, create, label) {
  if (fs.existsSync(file)) {
    const text = readRestricted(file).toString('utf8').trim();
    if (!pattern.test(text)) throw new Error(`${label}无法识别，没有覆盖它`);
    fs.chmodSync(file, 0o600);
    return text;
  }
  const value = create();
  writeRestricted(file, `${value}\n`);
  return value;
}

function prepareFunctions(repoRoot) {
  const script = path.join(repoRoot, 'scripts', 'prepare-cloud.js');
  if (!fs.existsSync(script)) throw new Error('缺少 scripts/prepare-cloud.js，云函数共享模块还不能准备。');
  const { prepareCloud } = require(script);
  const results = prepareCloud({ root: repoRoot });
  const problems = results.filter((item) => item.status !== 'present' && item.status !== 'appended');
  if (problems.length) throw new Error('云函数保护层未就绪，已停止启动。');
  return results.length;
}

function pauseIfInteractive() {
  if (!process.stdin.isTTY || !process.stdout.isTTY) return Promise.resolve();
  process.stdout.write('按回车关闭此窗口。\n');
  return new Promise((resolve) => {
    process.stdin.resume();
    process.stdin.once('data', () => resolve());
  });
}

function printDirectory(directory) {
  say('可登录的虚构账号如下。口令不在此处显示，只在演示口令文件里：');
  for (const account of directory) {
    const workId = account.workId ? `  学工号 ${account.workId}` : '';
    say(`  ${account.role}  ${account.name}  手机号 ${account.phone}${workId}`);
  }
}

async function openMiniapp(repoRoot, key, shouldOpen) {
  try {
    const { prepareMiniapp } = require('./miniapp');
    const projectDir = await prepareMiniapp({
      baseUrl: 'http://127.0.0.1:37891',
      token: key,
      rootDir: repoRoot
    });
    say(`本地小程序目录：${projectDir}`);
    if (!shouldOpen) {
      say('未自动打开微信开发者工具。可在工具里导入上面的目录，AppID 使用 touristappid。');
      return;
    }
    const { openProject } = require('./devtools');
    const opened = await openProject(projectDir);
    if (opened && opened.message) say(opened.message);
    if (opened && Array.isArray(opened.steps)) {
      for (const step of opened.steps) say(step);
    }
  } catch (error) {
    say(`本地小程序副本没有准备好：${error && error.message ? error.message : '未知错误'}`);
    say('本地服务仍在运行。');
  }
}

async function launch(args) {
  ensurePrivateDir(args.localRoot);
  if (args.prepare) {
    const count = prepareFunctions(args.repoRoot);
    say(`已准备 ${count} 个云函数的本地共享模块。`);
  }
  const key = loadOrCreate(
    path.join(args.localRoot, 'local.key'),
    KEY_PATTERN,
    () => crypto.randomBytes(32).toString('base64url'),
    '本地密钥文件'
  );
  secrets.push(key);
  const openid = loadOrCreate(
    path.join(args.localRoot, 'dev-openid'),
    OPENID_PATTERN,
    () => `odev_${crypto.randomBytes(24).toString('base64url')}`,
    '本地开发身份文件'
  );
  const accountsFile = path.join(args.localRoot, 'demo-accounts.json');
  const service = await createLocalServer({
    dataDir: path.join(args.localRoot, 'data'),
    accountsFile,
    port: args.port,
    key,
    openid,
    functionsRoot: path.join(args.repoRoot, 'cloudfunctions')
  });
  writeRestricted(pidFile(args.localRoot), `${JSON.stringify({
    pid: process.pid,
    port: service.port,
    startedAt: new Date().toISOString()
  })}\n`);
  let shuttingDown = false;
  const shutdown = () => {
    if (shuttingDown) return;
    shuttingDown = true;
    clearPid(args.localRoot);
    const finish = () => {
      try { say('本地服务已停止。'); } catch (error) { /* 输出管道不可写时仍然退出 */ }
      process.exit(0);
    };
    const force = setTimeout(finish, 500);
    service.stop().finally(() => {
      clearTimeout(force);
      finish();
    });
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);

  const bootstrapResult = service.bootstrapResult || {};
  if (bootstrapResult.wroteAccounts) {
    say('已写入虚构的管理员、辅导员和学生，以及查寝和整改样例。');
  } else {
    say('沿用已有本地演示数据，没有覆盖用户记录。');
  }
  if (bootstrapResult.samples && bootstrapResult.samples.warning) say(bootstrapResult.samples.warning);
  say(`本地服务已启动：http://127.0.0.1:${service.port}`);
  say('只接受本机访问。每个请求都要带本次进程的本地密钥，不能从请求里传身份或角色。');
  say(`演示口令文件：${accountsFile}`);
  say('该文件权限限于当前用户。终端、日志和正式小程序包都不写口令。');
  if (bootstrapResult.directory) printDirectory(bootstrapResult.directory);
  say('同一时间只有一个模拟微信身份。换账号请先退出，再登录另一个角色。');
  say('按 Ctrl+C 停止。另一个终端可执行启动脚本的 stop、restart 或 reset。');

  if (args.miniapp) {
    if (service.port !== DEFAULT_PORT) {
      say('当前端口不是 37891，已跳过本地小程序副本。客户端只连接 http://127.0.0.1:37891。');
    } else {
      await openMiniapp(args.repoRoot, key, args.open);
    }
  }
  await new Promise(() => {});
}

async function main(argv) {
  const args = parseArgs(argv || []);
  if (args.help || args.command === 'help') {
    process.stdout.write(`${helpText()}\n`);
    return 0;
  }
  if (args.command === 'stop') {
    const result = await stopRecordedServer(args.localRoot);
    say(result.message);
    return 0;
  }
  if (args.command === 'restart' || args.command === 'reset') {
    const result = await stopRecordedServer(args.localRoot);
    say(result.message);
  }
  if (args.command === 'reset') {
    ensurePrivateDir(args.localRoot);
    resetDemoData(args.localRoot);
    say('已清除本地演示数据和口令文件。没有连接云端。');
    if (args.noStart) return 0;
  }
  if (args.command === 'start') {
    const record = readServerRecord(args.localRoot);
    if (record && isAlive(record.pid)) {
      if (!isOurProcess(record.pid)) throw new Error('服务记录指向其他进程，没有结束它，也没有启动第二个服务');
      say(`本地服务已在运行：http://127.0.0.1:${record.port || DEFAULT_PORT}`);
      say('没有启动第二个进程。需要重新装载时请执行 restart。');
      await pauseIfInteractive();
      return 0;
    }
    if (record && fs.existsSync(pidFile(args.localRoot))) fs.unlinkSync(pidFile(args.localRoot));
  }
  await launch(args);
  return 0;
}

if (require.main === module) {
  main(process.argv.slice(2)).catch((error) => {
    const message = redact(error && error.message ? error.message : '启动失败', secrets);
    process.stderr.write(`${message}\n`);
    process.exit(1);
  });
}

module.exports = {
  main,
  parseArgs
};
