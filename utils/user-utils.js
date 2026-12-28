// 兼容旧页面的用户工具。登录是否有效只认服务端会话，不从本地存储恢复身份。

function currentApp() {
  if (typeof getApp !== 'function') return null;
  try {
    return getApp();
  } catch (error) {
    return null;
  }
}

function restoreUserLoginState() {
  return null;
}

function isUserLoggedIn() {
  return false;
}

function getCurrentUserInfo() {
  return null;
}

async function validateLoginState() {
  const app = currentApp();
  if (!app || typeof app.confirmSession !== 'function') return false;
  try {
    const auth = await app.confirmSession({ redirect: false, notify: false });
    if (auth && auth.timeout) return false;
    return !!(auth && auth.ok && auth.user && !auth.mustChangePassword);
  } catch (error) {
    return false;
  }
}

function forceReLogin() {
  const app = currentApp();
  if (app && typeof app.logout === 'function') app.logout();
}

module.exports = {
  restoreUserLoginState,
  isUserLoggedIn,
  getCurrentUserInfo,
  validateLoginState,
  forceReLogin
};
