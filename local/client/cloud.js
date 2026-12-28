'use strict';

const SPOOFED_DATA_KEYS = ['actor', 'openid', 'OPENID', 'openId'];

function normalizeBaseUrl(value) {
  if (typeof value !== 'string') {
    throw new Error('本地服务地址无效');
  }
  const trimmed = value.trim();
  if (!trimmed || /[\u0000-\u0020]/.test(trimmed)) {
    throw new Error('本地服务地址无效');
  }
  const bare = trimmed.replace(/\/+$/, '');
  const match = /^http:\/\/127\.0\.0\.1:([1-9][0-9]{0,4})$/.exec(bare);
  const port = match ? Number(match[1]) : 0;
  if (!match || port < 1 || port > 65535) {
    throw new Error('本地服务只允许 http://127.0.0.1 上的端口，例如 http://127.0.0.1:37891');
  }
  return `http://127.0.0.1:${port}`;
}

function assertToken(token) {
  if (typeof token !== 'string' || token.length < 16 || /[\r\n\0]/.test(token)) {
    throw new Error('本地密钥无效');
  }
  return token;
}

function normalizeError(scope, error) {
  const message = error && (error.message || error.errMsg) ? String(error.message || error.errMsg) : '本地服务请求失败';
  const err = new Error(message);
  err.code = error && error.code ? error.code : 'LOCAL_HTTP';
  err.errMsg = error && error.errMsg ? error.errMsg : `cloud.${scope}:fail ${message}`;
  if (error && error.statusCode) err.statusCode = error.statusCode;
  return err;
}

function settle(promise, options, scope) {
  const opts = options && typeof options === 'object' ? options : {};
  const task = Promise.resolve(promise).then(
    (value) => {
      if (typeof opts.success === 'function') opts.success(value);
      if (typeof opts.complete === 'function') opts.complete(value);
      return value;
    },
    (error) => {
      const err = normalizeError(scope, error);
      if (typeof opts.fail === 'function') opts.fail(err);
      if (typeof opts.complete === 'function') opts.complete(err);
      return Promise.reject(err);
    }
  );
  if (typeof opts.success === 'function' || typeof opts.fail === 'function' || typeof opts.complete === 'function') {
    task.catch(() => {});
  }
  return task;
}

function plainData(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  const copy = {};
  Object.keys(value).forEach((key) => {
    if (SPOOFED_DATA_KEYS.indexOf(key) === -1) copy[key] = value[key];
  });
  return copy;
}

function localDbError() {
  const message = '本地开发模式不开放小程序端直接读写数据库，请通过云函数访问';
  const error = new Error(message);
  error.code = 'LOCAL_DB_UNAVAILABLE';
  error.errMsg = `cloud.database:fail ${message}`;
  return error;
}

function commandValue(operator, args) {
  return { operator, operands: Array.prototype.slice.call(args) };
}

function createCommand() {
  const names = [
    'eq', 'neq', 'lt', 'lte', 'gt', 'gte', 'in', 'nin', 'and', 'or', 'not',
    'exists', 'mod', 'all', 'size', 'elemMatch', 'set', 'inc', 'mul', 'min',
    'max', 'remove', 'push', 'pop', 'shift', 'unshift'
  ];
  const command = {};
  names.forEach((name) => {
    command[name] = function commandOp() {
      return commandValue(name, arguments);
    };
  });
  return command;
}

function createQuery() {
  const query = {
    where() { return query; },
    orderBy() { return query; },
    limit() { return query; },
    skip() { return query; },
    field() { return query; },
    doc() { return query; },
    get(options) { return settle(Promise.reject(localDbError()), options, 'database'); },
    update(options) { return settle(Promise.reject(localDbError()), options, 'database'); },
    remove(options) { return settle(Promise.reject(localDbError()), options, 'database'); },
    count(options) { return settle(Promise.reject(localDbError()), options, 'database'); },
    add(options) { return settle(Promise.reject(localDbError()), options, 'database'); },
    watch(options) {
      const error = localDbError();
      if (options && typeof options.onError === 'function') options.onError(error);
      return { close() {} };
    }
  };
  return query;
}

function createDatabase() {
  const command = createCommand();
  return {
    command,
    collection() {
      return createQuery();
    },
    serverDate(options) {
      const offset = options && options.offset ? options.offset : 0;
      return { $date: Date.now() + offset };
    },
    RegExp(options) {
      return { regexp: options && options.regexp, options: options && options.options };
    }
  };
}

function parseBody(data) {
  if (typeof data === 'string') {
    try {
      return JSON.parse(data);
    } catch (error) {
      return {};
    }
  }
  return data || {};
}

function fileIdOf(item) {
  if (typeof item === 'string') return item;
  if (item && typeof item.fileID === 'string') return item.fileID;
  return '';
}

function isLocalUrl(baseUrl, value) {
  if (typeof value !== 'string' || !value) return false;
  if (value.startsWith('/')) return true;
  return value === baseUrl || value.startsWith(`${baseUrl}/`);
}

function absoluteLocalUrl(baseUrl, value) {
  if (!isLocalUrl(baseUrl, value)) return '';
  if (value.startsWith('/')) return baseUrl + value;
  return value;
}

function createCloud(options) {
  const settings = options || {};
  const baseUrl = normalizeBaseUrl(settings.baseUrl);
  const token = assertToken(settings.token);
  const request = settings.request;
  const readFileBase64 = settings.readFileBase64;
  const downloadToTemp = settings.downloadToTemp;
  if (typeof request !== 'function') {
    throw new Error('本地请求函数无效');
  }

  function headers() {
    return {
      'content-type': 'application/json',
      'X-Local-Key': token
    };
  }

  async function post(pathname, body, scope) {
    const url = baseUrl + pathname;
    if (!isLocalUrl(baseUrl, url)) {
      throw normalizeError(scope, new Error('拒绝访问非本机开发服务'));
    }
    let response;
    try {
      response = await request({
        url,
        method: 'POST',
        headers: headers(),
        body
      });
    } catch (error) {
      throw normalizeError(scope, error);
    }
    const status = response && response.statusCode;
    const data = parseBody(response && response.data);
    if (!(status >= 200 && status < 300)) {
      const message = data && data.message ? String(data.message) : `本地服务响应 ${status || 0}`;
      const error = new Error(message);
      error.statusCode = status;
      error.code = data && data.code ? data.code : 'LOCAL_HTTP';
      throw normalizeError(scope, error);
    }
    return data;
  }

  function callFunction(options) {
    const opts = options || {};
    const task = (async () => {
      if (!opts.name || typeof opts.name !== 'string') {
        throw normalizeError('callFunction', new Error('云函数名称无效'));
      }
      const payload = await post('/call', {
        name: opts.name,
        data: plainData(opts.data)
      }, 'callFunction');
      if (!payload || !Object.prototype.hasOwnProperty.call(payload, 'result')) {
        throw normalizeError('callFunction', new Error('本地服务返回缺少 result'));
      }
      return {
        errMsg: 'cloud.callFunction:ok',
        result: payload.result
      };
    })();
    return settle(task, opts, 'callFunction');
  }

  function uploadFile(options) {
    const opts = options || {};
    const task = (async () => {
      if (!opts.cloudPath || typeof opts.cloudPath !== 'string') {
        throw normalizeError('uploadFile', new Error('cloudPath 无效'));
      }
      if (!opts.filePath || typeof opts.filePath !== 'string') {
        throw normalizeError('uploadFile', new Error('filePath 无效'));
      }
      if (typeof readFileBase64 !== 'function') {
        throw normalizeError('uploadFile', new Error('当前环境不能读取本地文件'));
      }
      const base64 = await readFileBase64(opts.filePath);
      if (typeof base64 !== 'string') {
        throw normalizeError('uploadFile', new Error('读取本地文件失败'));
      }
      const payload = await post('/upload', {
        cloudPath: opts.cloudPath,
        base64
      }, 'uploadFile');
      if (!payload || typeof payload.fileID !== 'string' || !payload.fileID) {
        throw normalizeError('uploadFile', new Error('本地服务返回缺少 fileID'));
      }
      return {
        errMsg: 'cloud.uploadFile:ok',
        fileID: payload.fileID,
        statusCode: 200
      };
    })();
    return settle(task, opts, 'uploadFile');
  }

  function sanitizeFileList(fileList) {
    return (Array.isArray(fileList) ? fileList : []).map((item) => {
      const fileID = item && item.fileID ? item.fileID : fileIdOf(item);
      const tempFileURL = absoluteLocalUrl(baseUrl, item && item.tempFileURL);
      if (!fileID || !tempFileURL) {
        return {
          fileID,
          tempFileURL: '',
          status: 1,
          errMsg: 'cloud.file:fail 拒绝非本机文件地址'
        };
      }
      return {
        fileID,
        tempFileURL,
        status: 0,
        errMsg: 'ok'
      };
    });
  }

  function getTempFileURL(options) {
    const opts = options || {};
    const task = (async () => {
      const ids = (Array.isArray(opts.fileList) ? opts.fileList : []).map(fileIdOf).filter(Boolean);
      const payload = await post('/file-url', { fileList: ids }, 'getTempFileURL');
      return {
        errMsg: 'cloud.getTempFileURL:ok',
        fileList: sanitizeFileList(payload.fileList)
      };
    })();
    return settle(task, opts, 'getTempFileURL');
  }

  function deleteFile(options) {
    const opts = options || {};
    const task = (async () => {
      const ids = (Array.isArray(opts.fileList) ? opts.fileList : []).map(fileIdOf).filter(Boolean);
      const payload = await post('/delete', { fileList: ids }, 'deleteFile');
      const fileList = Array.isArray(payload.fileList)
        ? payload.fileList
        : ids.map((fileID) => ({ fileID, status: 0 }));
      return {
        errMsg: 'cloud.deleteFile:ok',
        fileList
      };
    })();
    return settle(task, opts, 'deleteFile');
  }

  function downloadFile(options) {
    const opts = options || {};
    const task = (async () => {
      if (!opts.fileID || typeof opts.fileID !== 'string') {
        throw normalizeError('downloadFile', new Error('fileID 无效'));
      }
      const listed = await getTempFileURL({ fileList: [opts.fileID] });
      const first = listed.fileList && listed.fileList[0];
      if (!first || !first.tempFileURL) {
        throw normalizeError('downloadFile', new Error('没有可用的本机文件地址'));
      }
      if (typeof downloadToTemp !== 'function') {
        throw normalizeError('downloadFile', new Error('当前环境不能下载本机文件'));
      }
      const saved = await downloadToTemp({
        url: first.tempFileURL,
        headers: { 'X-Local-Key': token }
      });
      if (!saved || !saved.tempFilePath) {
        throw normalizeError('downloadFile', new Error('本机文件下载失败'));
      }
      return {
        errMsg: 'cloud.downloadFile:ok',
        tempFilePath: saved.tempFilePath,
        statusCode: saved.statusCode || 200
      };
    })();
    return settle(task, opts, 'downloadFile');
  }

  return {
    init(options) {
      return settle(Promise.resolve({ errMsg: 'cloud.init:ok' }), options, 'init');
    },
    callFunction,
    uploadFile,
    getTempFileURL,
    deleteFile,
    downloadFile,
    database: createDatabase
  };
}

module.exports = {
  normalizeBaseUrl,
  assertToken,
  createCloud
};
