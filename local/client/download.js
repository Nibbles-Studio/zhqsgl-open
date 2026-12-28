'use strict';

const { normalizeBaseUrl, assertToken } = require('./cloud.js');

const TICKET_PATH = /^\/files\/([A-Za-z0-9_-]{20,128})$/;
const SAFE_EXTENSION = /^\.(xlsx|xls|pdf|png|jpg|doc|docx|ppt|pptx)$/;

function downloadError(message) {
  const error = new Error(message);
  error.code = 'LOCAL_DOWNLOAD';
  error.errMsg = `downloadFile:fail ${message}`;
  return error;
}

function classifyDownloadUrl(baseUrl, raw) {
  const origin = normalizeBaseUrl(baseUrl);
  if (typeof raw !== 'string' || !raw || raw !== raw.trim() || /[\u0000-\u0020\\]/.test(raw)) {
    throw downloadError('下载地址无效');
  }
  if (raw.includes('%') || raw.includes('?') || raw.includes('#') || raw.includes('..')) {
    throw downloadError('拒绝非本机文件地址');
  }
  let pathname = '';
  if (raw.startsWith('/')) {
    if (!raw.startsWith('/files/')) throw downloadError('拒绝非本机文件地址');
    pathname = raw;
  } else if (raw.startsWith(`${origin}/`)) {
    pathname = raw.slice(origin.length);
  } else {
    throw downloadError('拒绝非本机文件地址');
  }
  const match = TICKET_PATH.exec(pathname);
  if (!match) throw downloadError('拒绝非本机文件地址');
  return { url: `${origin}${pathname}`, ticket: match[1] };
}

function headerValue(headers, name) {
  if (!headers || typeof headers !== 'object') return '';
  const wanted = name.toLowerCase();
  const keys = Object.keys(headers);
  for (let i = 0; i < keys.length; i += 1) {
    if (keys[i].toLowerCase() === wanted) {
      const value = headers[keys[i]];
      if (Array.isArray(value)) return value.join(',');
      return value == null ? '' : String(value);
    }
  }
  return '';
}

function extensionFromName(name) {
  if (typeof name !== 'string' || !name || name.length > 180) return '';
  const base = name.split(/[/\\]/).pop();
  const match = /^[A-Za-z0-9_-]{1,120}\.([A-Za-z0-9]{1,8})$/.exec(base);
  if (!match) return '';
  const extension = `.${match[1].toLowerCase() === 'jpeg' ? 'jpg' : match[1].toLowerCase()}`;
  return SAFE_EXTENSION.test(extension) ? extension : '';
}

function extensionFromDisposition(value) {
  const star = /filename\*=(?:UTF-8''|)([^;\s]+)/i.exec(value || '');
  if (star) {
    let decoded = star[1].replace(/^"(.*)"$/, '$1');
    try {
      decoded = decodeURIComponent(decoded);
    } catch (error) {
      decoded = '';
    }
    const fromStar = extensionFromName(decoded);
    if (fromStar) return fromStar;
  }
  const plain = /filename="([^"]+)"/i.exec(value || '') || /filename=([^;\s]+)/i.exec(value || '');
  return plain ? extensionFromName(plain[1]) : '';
}

function hasAscii(bytes, end, text) {
  const size = text.length;
  if (size === 0 || end < size) return false;
  const first = text.charCodeAt(0);
  const last = end - size;
  for (let i = 0; i <= last; i += 1) {
    if (bytes[i] !== first) continue;
    let matched = true;
    for (let j = 1; j < size; j += 1) {
      if (bytes[i + j] !== text.charCodeAt(j)) {
        matched = false;
        break;
      }
    }
    if (matched) return true;
  }
  return false;
}

function extensionFromBytes(bytes) {
  if (!bytes || typeof bytes.length !== 'number' || bytes.length < 4) return '';
  if (bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46) return '.pdf';
  if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return '.png';
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return '.jpg';
  if (!(bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04)) return '';
  const end = bytes.length > 1024 * 1024 ? 1024 * 1024 : bytes.length;
  if (hasAscii(bytes, end, 'spreadsheetml') || hasAscii(bytes, end, 'xl/workbook.xml')) return '.xlsx';
  if (hasAscii(bytes, end, 'wordprocessingml') || hasAscii(bytes, end, 'word/document.xml')) return '.docx';
  if (hasAscii(bytes, end, 'presentationml') || hasAscii(bytes, end, 'ppt/presentation.xml')) return '.pptx';
  return '';
}

function chooseExtension(url, headers, bytes) {
  const fromBytes = extensionFromBytes(bytes);
  if (fromBytes) return fromBytes;
  const fromHeader = extensionFromDisposition(headerValue(headers, 'content-disposition'));
  if (fromHeader) return fromHeader;
  const pathname = typeof url === 'string' ? url.split('?')[0].split('#')[0] : '';
  return extensionFromName(pathname);
}

function asBytes(data) {
  if (data instanceof ArrayBuffer) return new Uint8Array(data);
  if (ArrayBuffer.isView(data)) {
    return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  }
  throw downloadError('本机文件下载失败');
}

function settle(promise, options) {
  const opts = options && typeof options === 'object' ? options : {};
  const task = Promise.resolve(promise).then(
    (value) => {
      if (typeof opts.success === 'function') opts.success(value);
      if (typeof opts.complete === 'function') opts.complete(value);
      return value;
    },
    (error) => {
      const err = error && error.errMsg ? error : downloadError(error && error.message ? error.message : '本机文件下载失败');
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

function createLocalDownload(options) {
  const settings = options || {};
  const baseUrl = normalizeBaseUrl(settings.baseUrl);
  const token = assertToken(settings.token);
  const request = settings.request;
  const writeTempFile = settings.writeTempFile;
  if (typeof request !== 'function' || typeof writeTempFile !== 'function') {
    throw new Error('本机下载函数无效');
  }

  function downloadFile(callOptions) {
    const opts = callOptions || {};
    const task = (async () => {
      const target = classifyDownloadUrl(baseUrl, opts.url);
      let response;
      try {
        response = await request({
          url: target.url,
          method: 'GET',
          headers: { 'X-Local-Key': token },
          redirect: 'manual'
        });
      } catch (error) {
        throw downloadError(error && error.message ? error.message : '本机文件下载失败');
      }
      const status = response && response.statusCode;
      if (status >= 300 && status < 400) {
        throw downloadError('本地文件地址被重定向，已停止，不会继续请求');
      }
      if (!(status >= 200 && status < 300)) {
        throw downloadError('本机文件下载失败');
      }
      const bytes = asBytes(response.data);
      if (bytes.length === 0) throw downloadError('本机文件下载失败');
      const extension = chooseExtension(target.url, response.headers, bytes);
      if (!SAFE_EXTENSION.test(extension)) throw downloadError('无法判断文件类型，已拒绝保存');
      const saved = await writeTempFile(bytes, extension);
      if (typeof saved !== 'string' || !saved.endsWith(extension) || saved.includes('..') || saved.includes('\\')) {
        throw downloadError('本机文件下载失败');
      }
      return {
        tempFilePath: saved,
        statusCode: status,
        errMsg: 'downloadFile:ok',
        fileType: extension.slice(1)
      };
    })();
    return settle(task, opts);
  }

  return downloadFile;
}

module.exports = {
  classifyDownloadUrl,
  chooseExtension,
  createLocalDownload
};
