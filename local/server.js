'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const Module = require('node:module');
const path = require('node:path');

const { createCloud } = require('./sdk');
const { bindCloud } = require('./sdk-binding');
const { bootstrapLocalDemo } = require('./bootstrap');

const HOST = '127.0.0.1';
const MAX_CALL_BYTES = 2 * 1024 * 1024;
const MAX_UPLOAD_BYTES = 28 * 1024 * 1024;
const MAX_FILE_BYTES = 20 * 1024 * 1024;
const MAX_FILE_LIST = 20;
const FUNCTION_NAME = /^[A-Za-z][A-Za-z0-9_]{0,63}$/;
const TICKET_NAME = /^[A-Za-z0-9_-]{20,128}$/;
const SHIM_PATH = path.join(__dirname, 'wx-server-sdk.js');

const IDENTITY_KEYS = new Set([
  'actor',
  'operator',
  'operatorId',
  'operatorStudentId',
  'operatorDepartment',
  'operatorRole',
  'operatorName',
  'currentUser',
  'currentUserId',
  'currentRole',
  'caller',
  'callerId',
  'callerRole',
  'userRole',
  'openid',
  'openId',
  '_openid',
  'OPENID',
  'unionid',
  'UNIONID',
  'passwordHash',
  'authVersion'
]);

let resolverInstalled = false;

function installLocalSdkResolver() {
  if (resolverInstalled) return;
  const original = Module._resolveFilename;
  Module._resolveFilename = function resolveLocalSdk(request, ...rest) {
    if (request === 'wx-server-sdk') return SHIM_PATH;
    return original.call(this, request, ...rest);
  };
  resolverInstalled = true;
}

function httpFail(status, code, message) {
  const error = new Error(message);
  error.statusCode = status;
  error.code = code;
  error.publicMessage = message;
  return error;
}

function isLoopbackAddress(address) {
  return address === '127.0.0.1' || address === '::ffff:127.0.0.1' || address === '::1';
}

function keysMatch(left, right) {
  const actual = crypto.createHash('sha256').update(String(left)).digest();
  const expected = crypto.createHash('sha256').update(String(right)).digest();
  return crypto.timingSafeEqual(actual, expected);
}

function functionIndex(functionsRoot, name) {
  if (typeof name !== 'string' || !FUNCTION_NAME.test(name)) return null;
  let root;
  try {
    root = fs.realpathSync(functionsRoot);
  } catch (error) {
    return null;
  }
  const indexPath = path.join(root, name, 'index.js');
  let stat;
  try {
    stat = fs.lstatSync(indexPath);
  } catch (error) {
    return null;
  }
  if (stat.isSymbolicLink() || !stat.isFile()) return null;
  const real = fs.realpathSync(indexPath);
  if (path.relative(root, real) !== path.join(name, 'index.js')) return null;
  return real;
}

function loadMain(functionsRoot, name) {
  const indexPath = functionIndex(functionsRoot, name);
  if (!indexPath) return null;
  const loaded = require(indexPath);
  if (!loaded || typeof loaded.main !== 'function') return null;
  return loaded.main;
}

function stripIdentity(value, depth) {
  if (depth > 20) throw httpFail(400, 'BAD_REQUEST', '请求数据嵌套过深');
  if (Array.isArray(value)) return value.map((item) => stripIdentity(item, depth + 1));
  if (!value || typeof value !== 'object') return value;
  const proto = Object.getPrototypeOf(value);
  if (proto !== Object.prototype && proto !== null) return null;
  const output = {};
  for (const key of Object.keys(value)) {
    if (IDENTITY_KEYS.has(key) || key === '__proto__' || key === 'constructor' || key === 'prototype') continue;
    output[key] = stripIdentity(value[key], depth + 1);
  }
  return output;
}

function sendJson(res, status, body) {
  let payload;
  try {
    payload = Buffer.from(JSON.stringify(body));
  } catch (error) {
    status = 500;
    payload = Buffer.from(JSON.stringify({ code: 'LOCAL_ERROR', message: '本地服务处理失败' }));
  }
  if (res.headersSent || res.writableEnded) return;
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': payload.length,
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
    'x-frame-options': 'DENY'
  });
  res.end(payload);
}

function readBody(req, max) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    let failed = false;
    req.on('data', (chunk) => {
      if (failed) return;
      size += chunk.length;
      if (size > max) {
        failed = true;
        reject(httpFail(413, 'PAYLOAD_TOO_LARGE', '请求体过大'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (!failed) resolve(Buffer.concat(chunks));
    });
    req.on('error', (error) => {
      if (!failed) reject(error);
    });
  });
}

function parseObject(buffer) {
  let value;
  try {
    value = JSON.parse(buffer.toString('utf8'));
  } catch (error) {
    throw httpFail(400, 'BAD_JSON', '请求体不是有效的 JSON');
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw httpFail(400, 'BAD_JSON', '请求体必须是 JSON 对象');
  }
  return stripIdentity(value, 0);
}

function decodeBase64(value) {
  if (typeof value !== 'string' || value.length === 0 || value.length > MAX_UPLOAD_BYTES) {
    throw httpFail(400, 'BAD_FILE', '文件内容无效');
  }
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(value)) {
    throw httpFail(400, 'BAD_FILE', '文件内容必须是 base64');
  }
  const buffer = Buffer.from(value, 'base64');
  if (buffer.length === 0 || buffer.length > MAX_FILE_BYTES) {
    throw httpFail(400, 'BAD_FILE', '文件超过 20MB 或内容为空');
  }
  if (buffer.toString('base64').replace(/=+$/, '') !== value.replace(/=+$/, '')) {
    throw httpFail(400, 'BAD_FILE', '文件内容无效');
  }
  return buffer;
}

function rejectLocal(error) {
  if (error && error.statusCode) throw error;
  if (error && error.name === 'LocalDatabaseError') {
    throw httpFail(400, 'REJECTED', String(error.message || '请求被拒绝').slice(0, 200));
  }
  throw error;
}

function fileIdsOf(body) {
  if (!body || !Array.isArray(body.fileList)) throw httpFail(400, 'BAD_REQUEST', 'fileList 必须是数组');
  if (body.fileList.length > MAX_FILE_LIST) throw httpFail(400, 'BAD_REQUEST', '单次文件数量过多');
  return body.fileList.map((item) => {
    if (typeof item === 'string') return item;
    if (item && typeof item.fileID === 'string') return item.fileID;
    return '';
  });
}

function assertAuthorized(req, key) {
  const header = req.headers['x-local-key'];
  if (typeof header !== 'string' || header.length === 0 || header.length > 256 || !keysMatch(header, key)) {
    throw httpFail(401, 'LOCAL_UNAUTHORIZED', '本地密钥无效');
  }
}

function rawPathOf(url) {
  const raw = String(url || '').split('?')[0];
  if (!raw.startsWith('/') || raw.includes('..') || raw.includes('\\') || raw.includes('%') || raw.includes('\0')) {
    throw httpFail(400, 'BAD_PATH', '请求路径无效');
  }
  return raw;
}

async function handleRequest(req, res, state) {
  const remote = req.socket && req.socket.remoteAddress;
  if (!isLoopbackAddress(remote)) throw httpFail(403, 'LOCAL_FORBIDDEN', '拒绝非本机来源');
  const port = state.server.address().port;
  if (req.headers.host !== `${HOST}:${port}`) throw httpFail(403, 'LOCAL_FORBIDDEN', '拒绝非本机来源');
  if (req.headers.origin !== undefined && req.headers.origin !== `http://${HOST}:${port}`) {
    throw httpFail(403, 'LOCAL_FORBIDDEN', '拒绝非本机来源');
  }
  assertAuthorized(req, state.key);
  const rawPath = rawPathOf(req.url);
  const method = req.method || 'GET';

  if (method === 'GET' && rawPath === '/health') {
    sendJson(res, 200, { ok: true, service: 'sturgeon-local', mode: 'local' });
    return;
  }

  const fileMatch = method === 'GET' ? /^\/files\/([A-Za-z0-9_-]{20,128})$/.exec(rawPath) : null;
  if (fileMatch) {
    if (!TICKET_NAME.test(fileMatch[1])) throw httpFail(404, 'NOT_FOUND', '文件不存在或已过期');
    const bytes = await state.cloudApi.readDownload(fileMatch[1]);
    if (!bytes) throw httpFail(404, 'NOT_FOUND', '文件不存在或已过期');
    if (res.headersSent || res.writableEnded) return;
    res.writeHead(200, {
      'content-type': 'application/octet-stream',
      'content-length': bytes.length,
      'cache-control': 'no-store',
      'content-disposition': 'attachment',
      'x-content-type-options': 'nosniff'
    });
    res.end(bytes);
    return;
  }

  if (method !== 'POST') throw httpFail(405, 'METHOD_NOT_ALLOWED', '请求方法不被接受');
  const max = rawPath === '/upload' ? MAX_UPLOAD_BYTES : MAX_CALL_BYTES;
  const declared = req.headers['content-length'];
  if (declared !== undefined && (!/^\d+$/.test(declared) || Number(declared) > max)) {
    throw httpFail(413, 'PAYLOAD_TOO_LARGE', '请求体过大');
  }
  const type = String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
  if (type !== 'application/json') throw httpFail(400, 'BAD_REQUEST', '请求必须使用 application/json');
  const body = parseObject(await readBody(req, max));

  if (rawPath === '/call') {
    if (typeof body.name !== 'string' || !FUNCTION_NAME.test(body.name)) {
      throw httpFail(404, 'NOT_FOUND', '云函数不存在');
    }
    const data = Object.prototype.hasOwnProperty.call(body, 'data') ? body.data : {};
    if (!data || typeof data !== 'object' || Array.isArray(data)) {
      throw httpFail(400, 'BAD_REQUEST', '云函数参数必须是对象');
    }
    const main = loadMain(state.functionsRoot, body.name);
    if (!main) throw httpFail(404, 'NOT_FOUND', '云函数不存在');
    let result;
    try {
      result = await state.cloudApi.runAs(state.openid, () => main(stripIdentity(data, 0), {}));
    } catch (error) {
      if (error && error.statusCode) throw error;
      sendJson(res, 500, { code: 'CALL_FAILED', message: '云函数执行失败' });
      return;
    }
    sendJson(res, 200, { result: result === undefined ? null : result });
    return;
  }

  if (rawPath === '/upload') {
    if (typeof body.cloudPath !== 'string') throw httpFail(400, 'BAD_REQUEST', 'cloudPath 无效');
    const fileContent = decodeBase64(body.base64);
    let saved;
    try {
      saved = await state.cloudApi.cloud.uploadFile({ cloudPath: body.cloudPath, fileContent });
    } catch (error) {
      rejectLocal(error);
    }
    sendJson(res, 200, { fileID: saved.fileID });
    return;
  }

  if (rawPath === '/file-url') {
    let listed;
    try {
      listed = await state.cloudApi.cloud.getTempFileURL({ fileList: fileIdsOf(body) });
    } catch (error) {
      rejectLocal(error);
    }
    const fileList = (listed.fileList || []).map((item) => ({
      fileID: item.fileID || '',
      tempFileURL: item.status === 0 ? item.tempFileURL : '',
      status: item.status === 0 ? 0 : -1
    }));
    sendJson(res, 200, { fileList });
    return;
  }

  if (rawPath === '/delete') {
    let removed;
    try {
      removed = await state.cloudApi.cloud.deleteFile({ fileList: fileIdsOf(body) });
    } catch (error) {
      rejectLocal(error);
    }
    sendJson(res, 200, { fileList: removed.fileList || [] });
    return;
  }

  throw httpFail(404, 'NOT_FOUND', '路径不存在');
}

function listen(server, port) {
  return new Promise((resolve, reject) => {
    const onError = (error) => {
      server.off('listening', onListening);
      if (error && error.code === 'EADDRINUSE') {
        reject(new Error(`${HOST}:${port} 已被占用。本程序不会结束不属于本地服务的进程。请释放端口，或确认后执行 restart。`));
        return;
      }
      reject(error);
    };
    const onListening = () => {
      server.off('error', onError);
      const address = server.address();
      if (!address || address.address !== HOST) {
        server.close(() => reject(new Error('本地服务只监听 127.0.0.1')));
        return;
      }
      resolve(address);
    };
    server.once('error', onError);
    server.once('listening', onListening);
    server.listen(port, HOST);
  });
}

async function createLocalServer(options) {
  const settings = options || {};
  if (settings.host && settings.host !== HOST) {
    throw new Error('本地服务只监听 127.0.0.1');
  }
  const port = settings.port === undefined ? 37891 : settings.port;
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error('端口无效');
  if (!settings.dataDir) throw new Error('缺少本地数据目录');
  if (typeof settings.key !== 'string' || settings.key.length < 32) throw new Error('本地密钥无效');
  if (typeof settings.openid !== 'string' || !settings.openid.startsWith('odev_')) throw new Error('本地开发身份无效');
  const functionsRoot = settings.functionsRoot;
  if (!functionsRoot || !fs.existsSync(functionsRoot)) throw new Error('找不到云函数目录');

  installLocalSdkResolver();
  const cloudApi = settings.cloudApi || createCloud({ dataDir: settings.dataDir });
  bindCloud(cloudApi.cloud);
  let bootstrapResult = null;
  if (settings.bootstrap !== false) {
    bootstrapResult = await bootstrapLocalDemo({
      cloud: cloudApi.cloud,
      accountsFile: settings.accountsFile
    });
  }
  // 内部调用已经在 AsyncLocalStorage 里。再 runAs 会把 SOURCE 重置为 wx_client，丢掉 scf。
  cloudApi.setInvoker(async (name, data) => {
    const main = loadMain(functionsRoot, name);
    if (!main) throw new Error('云函数不存在');
    const payload = data && typeof data === 'object' && !Array.isArray(data) ? data : {};
    return main(payload, {});
  });

  const state = {
    cloudApi,
    functionsRoot,
    key: settings.key,
    openid: settings.openid,
    server: null
  };
  const server = http.createServer((req, res) => {
    handleRequest(req, res, state).catch((error) => {
      const status = error && error.statusCode ? error.statusCode : 500;
      const message = status >= 500 ? '本地服务处理失败' : (error.publicMessage || '请求无效');
      if (status === 413) res.once('finish', () => req.destroy());
      sendJson(res, status, { code: error && error.code ? error.code : 'LOCAL_ERROR', message });
    });
  });
  server.requestTimeout = 60 * 1000;
  server.headersTimeout = 10 * 1000;
  server.timeout = 60 * 1000;
  server.keepAliveTimeout = 5 * 1000;
  state.server = server;
  const address = await listen(server, port);
  return {
    host: address.address,
    port: address.port,
    key: settings.key,
    openid: settings.openid,
    cloudApi,
    bootstrapResult,
    stop() {
      return new Promise((resolve) => {
        if (typeof server.closeIdleConnections === 'function') server.closeIdleConnections();
        if (typeof server.closeAllConnections === 'function') server.closeAllConnections();
        server.close(() => resolve());
      });
    }
  };
}

module.exports = {
  MAX_CALL_BYTES,
  createLocalServer,
  functionIndex,
  installLocalSdkResolver,
  isLoopbackAddress
};
