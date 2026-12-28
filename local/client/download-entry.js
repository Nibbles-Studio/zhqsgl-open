'use strict';

const { createLocalDownload, classifyDownloadUrl } = require('./download-core.js');
const config = require('./config.js');

function copyBytes(bytes) {
  if (bytes instanceof ArrayBuffer) return bytes;
  if (!ArrayBuffer.isView(bytes)) throw new Error('本机文件下载失败');
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength));
  return copy.buffer;
}

function request(options) {
  let target;
  try {
    target = classifyDownloadUrl(config.baseUrl, options && options.url);
  } catch (error) {
    return Promise.reject(error);
  }
  return new Promise((resolve, reject) => {
    wx.request({
      url: target.url,
      method: 'GET',
      header: { 'X-Local-Key': config.token },
      responseType: 'arraybuffer',
      redirect: 'manual',
      timeout: 30000,
      success(res) {
        resolve({
          statusCode: res.statusCode,
          data: res.data,
          headers: (res && (res.header || res.headers)) || {}
        });
      },
      fail(err) {
        const error = new Error((err && err.errMsg) || '本机文件下载失败');
        error.errMsg = (err && err.errMsg) || 'downloadFile:fail';
        reject(error);
      }
    });
  });
}

function writeTempFile(bytes, extension) {
  const root = wx.env && typeof wx.env.USER_DATA_PATH === 'string' ? wx.env.USER_DATA_PATH : '';
  if (!root || /[\u0000-\u0020\\]/.test(root) || root.includes('..')) {
    return Promise.reject(new Error('没有可用的本地临时目录'));
  }
  if (typeof extension !== 'string' || !/^\.(xlsx|xls|pdf|png|jpg|doc|docx|ppt|pptx)$/.test(extension)) {
    return Promise.reject(new Error('无法判断文件类型，已拒绝保存'));
  }
  const name = `local-download-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}${extension}`;
  const filePath = `${root.replace(/\/+$/, '')}/${name}`;
  let data;
  try {
    data = copyBytes(bytes);
  } catch (error) {
    return Promise.reject(error);
  }
  return new Promise((resolve, reject) => {
    wx.getFileSystemManager().writeFile({
      filePath,
      data,
      success() {
        resolve(filePath);
      },
      fail(err) {
        const error = new Error((err && err.errMsg) || '保存下载文件失败');
        error.errMsg = (err && err.errMsg) || 'downloadFile:fail';
        reject(error);
      }
    });
  });
}

module.exports = createLocalDownload({
  baseUrl: config.baseUrl,
  token: config.token,
  request,
  writeTempFile
});
