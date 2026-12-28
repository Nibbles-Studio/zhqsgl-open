'use strict';

const { createCloud } = require('./cloud-core.js');
const config = require('./config.js');

function request(options) {
  return new Promise((resolve, reject) => {
    wx.request({
      url: options.url,
      method: options.method,
      data: options.body,
      header: options.headers,
      timeout: 30000,
      success(res) {
        resolve({ statusCode: res.statusCode, data: res.data });
      },
      fail(err) {
        const error = new Error((err && err.errMsg) || '本地服务请求失败');
        error.errMsg = (err && err.errMsg) || 'request:fail';
        reject(error);
      }
    });
  });
}

function readFileBase64(filePath) {
  return new Promise((resolve, reject) => {
    wx.getFileSystemManager().readFile({
      filePath,
      encoding: 'base64',
      success(res) {
        resolve(res.data);
      },
      fail(err) {
        const error = new Error((err && err.errMsg) || '读取本地文件失败');
        error.errMsg = (err && err.errMsg) || 'readFile:fail';
        reject(error);
      }
    });
  });
}

function downloadToTemp(options) {
  return new Promise((resolve, reject) => {
    wx.downloadFile({
      url: options.url,
      header: options.headers,
      timeout: 30000,
      success(res) {
        if (res.statusCode >= 200 && res.statusCode < 300 && res.tempFilePath) {
          resolve({ tempFilePath: res.tempFilePath, statusCode: res.statusCode });
          return;
        }
        const error = new Error('本机文件下载失败');
        error.errMsg = `cloud.downloadFile:fail status ${res.statusCode}`;
        error.statusCode = res.statusCode;
        reject(error);
      },
      fail(err) {
        const error = new Error((err && err.errMsg) || '本机文件下载失败');
        error.errMsg = (err && err.errMsg) || 'cloud.downloadFile:fail';
        reject(error);
      }
    });
  });
}

module.exports = createCloud({
  baseUrl: config.baseUrl,
  token: config.token,
  request,
  readFileBase64,
  downloadToTemp
});
