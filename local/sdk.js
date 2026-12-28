'use strict';

const path = require('node:path');
const { AsyncLocalStorage } = require('node:async_hooks');

const { LocalDatabaseError, unavailableError, expose } = require('./sdk/errors');
const { isPlainObject } = require('./sdk/values');
const { resolveDataDir, ensureDir } = require('./sdk/fsutil');
const { createDatabase } = require('./sdk/database');
const { FileStore } = require('./sdk/files');

const LOCAL_SDK_SUPPORT = {
  supported: [
    'collection、doc、where、field、orderBy、skip、limit、get、count、add（含批量）、set、update、remove、createCollection',
    'db.command 的 eq、neq、gt、gte、lt、lte、in、nin、exists、and、or，以及字段上的 gte().and(lte())',
    '查询里的 $and、$or、点路径、数组包含、db.RegExp 和原生 RegExp',
    '更新指令 set、remove、inc、mul、push、pull、addToSet，以及对象上的点路径写入',
    'serverDate、Date 的原子持久化和重启恢复',
    '聚合 match、group、sort、skip、limit、count、end，以及 $.eq、neq、gt、gte、lt、lte、cond、sum、avg、first、last、min、max、push、addToSet、literal',
    'getWXContext、runAs、cloud.now、cloud.callFunction（由 setInvoker 执行并保持 OPENID，内部调用的 SOURCE 含 scf）',
    'uploadFile、downloadFile、getTempFileURL、deleteFile、fileUrl、readDownload。临时地址是 /files/<ticket>'
  ],
  unsupported: [
    '地理位置、mod、all、elemMatch、size、not、nor、pop、shift、unshift、pullAll',
    '聚合 lookup、unwind、project、replaceRoot、bucket、sample、addFields 和 $$ 系统变量',
    'field 的点路径投影、push 的 position/slice、不带 where 的整表更新或删除',
    'get/update/remove 超过 1000 条时直接拒绝，不会悄悄截断或只改一部分',
    '微信开放接口和订阅消息：调用即报错，不会向外发送',
    '把 cloudPath、fileID 或票据当成磁盘路径读取数据目录以外的文件'
  ],
  differences: [
    '云函数 get 默认 100 条、最多 1000 条；count 返回精确总数',
    '聚合不套用微信端默认条数上限，结果超过 100000 条才拒绝',
    '不存在的 doc.remove 返回 removed 0；不存在的 doc.get 和 doc.update 会抛错',
    '集合不存在时 get/count/update/remove/aggregate 抛 errCode -502005',
    '临时链接默认 2 小时，内容只落在 dataDir/blobs，cloudPath 只作记录',
    'ENV 固定为 local。两个同时存活的 createCloud 即使指向同一目录也不共享内存'
  ]
};

function appendScf(source) {
  const parts = String(source || '').split(',').map((item) => item.trim()).filter(Boolean);
  if (!parts.includes('wx_client')) parts.unshift('wx_client');
  if (!parts.includes('scf')) parts.push('scf');
  return parts.join(',');
}

function cloneCallData(data) {
  if (data === undefined) return {};
  if (data === null || typeof data !== 'object') return data;
  try {
    return structuredClone(data);
  } catch (error) {
    throw new LocalDatabaseError('云函数参数无法复制，已拒绝调用');
  }
}

function fileListOf(options) {
  if (!options || !Array.isArray(options.fileList)) {
    throw new LocalDatabaseError('fileList 必须是数组');
  }
  return options.fileList;
}

function openApiTrap() {
  const trap = function localOpenApi() {
    throw unavailableError();
  };
  return new Proxy(trap, {
    get(_target, prop) {
      if (prop === 'then') return undefined;
      return openApiTrap();
    },
    apply() {
      throw unavailableError();
    }
  });
}

function createCloud(options) {
  const dataDir = options && options.dataDir;
  const root = resolveDataDir(dataDir);
  ensureDir(root);
  const als = new AsyncLocalStorage();
  const getContext = () => als.getStore() || { openid: '', source: '' };
  const { database } = createDatabase(path.join(root, 'db.json'), getContext);
  const files = new FileStore(root);
  let invoker = null;

  function getWXContext() {
    const current = getContext();
    return {
      OPENID: current.openid || '',
      APPID: '',
      UNIONID: '',
      ENV: 'local',
      SOURCE: current.source || ''
    };
  }

  async function callFunction(call) {
    if (!isPlainObject(call) || typeof call.name !== 'string' || !/^[A-Za-z0-9_-]{1,80}$/.test(call.name)) {
      throw new LocalDatabaseError('云函数名称无效');
    }
    if (typeof invoker !== 'function') {
      throw new LocalDatabaseError('本地未注册云函数调用，不会访问微信云');
    }
    const data = cloneCallData(call.data);
    const parent = getContext();
    const result = await als.run(
      { openid: parent.openid || '', source: appendScf(parent.source || 'wx_client') },
      () => invoker(call.name, data)
    );
    return { result, errMsg: 'cloud.callFunction:ok' };
  }

  const cloud = expose({
    DYNAMIC_CURRENT_ENV: 'local',
    init() {
      return cloud;
    },
    database() {
      return database;
    },
    getWXContext,
    now() {
      return Date.now();
    },
    callFunction,
    async uploadFile(request) {
      if (!isPlainObject(request)) throw new LocalDatabaseError('uploadFile 参数无效');
      return files.upload(request.cloudPath, request.fileContent);
    },
    async downloadFile(request) {
      if (!isPlainObject(request)) throw new LocalDatabaseError('downloadFile 参数无效');
      const fileContent = await files.readFile(request.fileID);
      return { fileContent, statusCode: 200 };
    },
    async getTempFileURL(request) {
      const fileList = [];
      for (const item of fileListOf(request)) {
        const fileID = typeof item === 'string' ? item : (item && item.fileID);
        const maxAge = isPlainObject(item) ? item.maxAge : undefined;
        try {
          if (typeof fileID !== 'string') throw new LocalDatabaseError('fileID 无效');
          fileList.push({ fileID, tempFileURL: await files.fileUrl(fileID, maxAge), status: 0 });
        } catch (error) {
          fileList.push({
            fileID: typeof fileID === 'string' ? fileID : '',
            tempFileURL: '',
            status: -1,
            errMsg: error && error.message ? error.message : '文件不存在'
          });
        }
      }
      return { fileList };
    },
    async deleteFile(request) {
      const fileList = [];
      for (const item of fileListOf(request)) {
        const fileID = typeof item === 'string' ? item : (item && item.fileID);
        fileList.push(await files.remove(fileID));
      }
      return { fileList };
    },
    get openapi() {
      return openApiTrap();
    }
  }, 'cloud');

  function runAs(openid, callback) {
    if (typeof callback !== 'function') throw new LocalDatabaseError('runAs 需要回调');
    if (openid != null && typeof openid !== 'string') throw new LocalDatabaseError('openid 必须是字符串');
    const text = openid == null ? '' : openid.trim();
    if (text.includes('\0')) throw new LocalDatabaseError('openid 无效');
    return als.run({ openid: text, source: 'wx_client' }, callback);
  }

  function setInvoker(fn) {
    if (typeof fn !== 'function') throw new LocalDatabaseError('setInvoker 需要函数');
    invoker = fn;
  }

  return {
    cloud,
    runAs,
    setInvoker,
    fileUrl(fileID) {
      return files.fileUrl(fileID);
    },
    readDownload(ticket) {
      return files.readDownload(ticket);
    }
  };
}

module.exports = {
  createCloud,
  LOCAL_SDK_SUPPORT
};
