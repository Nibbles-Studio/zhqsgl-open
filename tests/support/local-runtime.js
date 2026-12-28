'use strict';

const { spawn, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');

const repo = path.resolve(__dirname, '..', '..');
const nodePath = process.execPath;
const commandFile = path.join(repo, '启动本地小程序.command');
const startScript = path.join(repo, 'local/start.js');

function redact(text, secrets) {
  let output = String(text || '');
  const values = (secrets || []).filter((item) => typeof item === 'string' && item.length >= 6);
  values.sort((left, right) => right.length - left.length);
  for (const secret of values) output = output.split(secret).join('[redacted]');
  return output;
}

function assertHidden(text, secrets) {
  const raw = String(text || '');
  for (const secret of secrets || []) {
    if (!secret) continue;
    if (raw.includes(secret)) {
      throw new Error('输出含有本地口令或密钥');
    }
  }
  if (raw.includes('scrypt$')) {
    throw new Error('输出含有口令哈希。cloudfunctions/getDormitoryInfo、getInspectionStatistics、getStudentCadres 会把整份用户文档写进日志');
  }
}

function readAccounts(file) {
  const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (!parsed || !Array.isArray(parsed.accounts)) throw new Error('演示账号文件无法读取');
  return parsed.accounts;
}

function accountBy(accounts, role, studentId) {
  return accounts.find((item) => item.role === role && (!studentId || item.studentId === studentId));
}

function privateBits(file) {
  return fs.statSync(file).mode & 0o077;
}

function canBind(port) {
  return new Promise((resolve) => {
    const server = http.createServer();
    server.once('error', () => resolve(false));
    server.listen(port, '127.0.0.1', () => {
      server.close(() => resolve(true));
    });
  });
}

function waitExit(child, timeoutMs) {
  if (!child || child.exitCode !== null) return Promise.resolve(child ? child.exitCode : 0);
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('进程没有退出')), timeoutMs || 15000);
    child.once('exit', (code) => {
      clearTimeout(timer);
      resolve(code);
    });
  });
}

function startCommand(localRoot, port) {
  const selected = port === undefined ? '0' : String(port);
  return new Promise((resolve, reject) => {
    const child = spawn(nodePath, [
      startScript,
      'start',
      '--port', selected,
      '--local-root', localRoot,
      '--no-miniapp',
      '--no-open',
      '--no-prepare'
    ], {
      cwd: repo,
      stdio: ['ignore', 'pipe', 'pipe']
    });
    let out = '';
    let err = '';
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      child.kill('SIGTERM');
      reject(new Error('启动脚本超时'));
    }, 120000);
    const finish = (error, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (error) reject(error);
      else resolve(value);
    };
    child.stdout.on('data', (chunk) => {
      out += chunk.toString('utf8');
      const started = out.match(/本地服务已启动：http:\/\/127\.0\.0\.1:(\d+)/);
      if (started) {
        finish(null, {
          child,
          port: Number(started[1]),
          text: () => out,
          errorText: () => err
        });
      }
    });
    child.stderr.on('data', (chunk) => {
      err += chunk.toString('utf8');
    });
    child.on('error', (error) => finish(error));
    child.on('exit', (code) => {
      finish(new Error(`启动脚本提前退出 ${code}: ${err.slice(0, 180)}`));
    });
  });
}

function stopCommand(localRoot) {
  return spawnSync(nodePath, [startScript, 'stop', '--local-root', localRoot], {
    cwd: repo,
    encoding: 'utf8'
  });
}

function listenerPid(port) {
  const text = lsof(['-nP', `-iTCP:${port}`, '-sTCP:LISTEN']);
  const match = text.match(/^[^\n]*\b(\d+)\b/m);
  return match ? match[1] : '';
}

function readServer(localRoot) {
  return JSON.parse(fs.readFileSync(path.join(localRoot, 'server.json'), 'utf8'));
}

function lsof(args) {
  const result = spawnSync('lsof', args, { encoding: 'utf8' });
  return `${result.stdout || ''}\n${result.stderr || ''}`;
}

function remoteAddresses(text) {
  const found = [];
  for (const match of String(text).matchAll(/->(\d+\.\d+\.\d+\.\d+):/g)) found.push(match[1]);
  return found;
}

module.exports = {
  repo,
  nodePath,
  commandFile,
  startScript,
  redact,
  assertHidden,
  readAccounts,
  accountBy,
  privateBits,
  canBind,
  waitExit,
  startCommand,
  stopCommand,
  listenerPid,
  readServer,
  lsof,
  remoteAddresses
};
