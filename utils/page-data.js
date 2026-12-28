// 页面数据只通过 getPageData 的命名动作获取。这里不打开数据库，也不附带身份字段。

const BLOCKED_KEYS = {
  action: true,
  actor: true,
  teacherId: true,
  studentId: true,
  role: true,
  openid: true,
  openId: true,
  collection: true,
  where: true,
  query: true,
  doc: true,
  command: true
};

function callPageData(action, payload) {
  if (typeof action !== 'string' || !action) {
    return Promise.reject(new Error('查询范围不正确'));
  }
  const data = { action: action };
  const source = payload && typeof payload === 'object' ? payload : {};
  Object.keys(source).forEach((key) => {
    if (!BLOCKED_KEYS[key]) data[key] = source[key];
  });
  return wx.cloud.callFunction({
    name: 'getPageData',
    data: data
  }).then((res) => {
    const result = res && res.result ? res.result : null;
    if (!result || result.success !== true) {
      const error = new Error((result && result.message) || '加载失败');
      error.code = result && result.code;
      throw error;
    }
    return result.data || {};
  });
}

module.exports = {
  callPageData
};
