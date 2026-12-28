// app.js
const networkFix = require('./utils/network-fix');
const session = require('./utils/session');

App({
  onLaunch() {
    networkFix.setupNetworkErrorHandler();

    if (!wx.cloud) {
      console.error('请使用 2.2.3 或以上的基础库以使用云能力');
    } else {
      wx.cloud.init({
        env: 'YOUR_CLOUD_ENV_ID',
        traceUser: true,
      });
    }

    this.clearLocalSession();
    this.bindPrivacyGate();
  },

  onShow() {
    const pages = getCurrentPages();
    const route = pages.length ? pages[pages.length - 1].route : '';
    if (!route || route === 'pages/login/login') return;
    this.confirmSession({ notify: true });
  },

  globalData: {
    userInfo: null,
    userRole: null,
    dormitoryInfo: null,
    hasLogin: false,
    loginPersistent: false,
    mustChangePassword: false,
    privacyBlocked: false,
    lastLoginCheck: null
  },

  setUserInfo(userInfo) {
    const safe = session.toPublicUser(userInfo);
    this.globalData.userInfo = safe;
    this.globalData.userRole = safe ? safe.role : null;
    this.globalData.hasLogin = !!safe;
    this.globalData.loginPersistent = false;
  },

  clearLocalSession() {
    session.clearLegacyStorage(session.wxStorage());
    this.globalData.userInfo = null;
    this.globalData.userRole = null;
    this.globalData.hasLogin = false;
    this.globalData.loginPersistent = false;
    this.globalData.mustChangePassword = false;
    this.globalData.lastLoginCheck = null;
    this._sessionFlight = null;
  },

  bindPrivacyGate() {
    if (!wx.onNeedPrivacyAuthorization) return;
    wx.onNeedPrivacyAuthorization((resolve) => {
      this.globalData.privacyBlocked = true;
      this._privacyResolve = resolve;
      const pages = getCurrentPages();
      const page = pages.length ? pages[pages.length - 1] : null;
      if (page && typeof page.showPrivacyGate === 'function') {
        page.showPrivacyGate();
        return;
      }
      if (!page || page.route !== 'pages/login/login') {
        this._redirectToLogin();
      }
    });
  },

  resolvePrivacy(agreed) {
    const resolve = this._privacyResolve;
    this._privacyResolve = null;
    this.globalData.privacyBlocked = !agreed;
    if (typeof resolve === 'function') {
      resolve(agreed
        ? { buttonId: 'agree-privacy-btn', event: 'agree' }
        : { event: 'disagree' });
    }
  },

  _isLoginRoute() {
    const pages = getCurrentPages();
    if (!pages.length) return true;
    return pages[pages.length - 1].route === 'pages/login/login';
  },

  _redirectToLogin() {
    if (this._redirectingLogin || this._isLoginRoute()) return;
    this._redirectingLogin = true;
    wx.reLaunch({
      url: '/pages/login/login',
      complete: () => {
        this._redirectingLogin = false;
      }
    });
  },

  _applyMemory(user) {
    const safe = user ? session.toPublicUser(user) : null;
    session.clearLegacyStorage(session.wxStorage());
    this.globalData.userInfo = safe;
    this.globalData.userRole = safe ? safe.role : null;
    this.globalData.hasLogin = !!safe;
    this.globalData.loginPersistent = false;
    this.globalData.mustChangePassword = false;
    this.globalData.lastLoginCheck = Date.now();
    if (safe) {
      wx.setStorageSync('userInfo', safe);
    }
  },

  _fetchSession() {
    if (!this._sessionFlight) {
      this._sessionFlight = session.callCloud('getSession', {}).finally(() => {
        this._sessionFlight = null;
      });
    }
    return this._sessionFlight;
  },

  async confirmSession(options) {
    const opts = options || {};
    if (this.globalData.privacyBlocked) {
      if (opts.redirect !== false) this._redirectToLogin();
      return {
        ok: false,
        code: 'PRIVACY',
        message: '请先同意隐私政策',
        user: null,
        mustChangePassword: false
      };
    }

    let raw;
    try {
      raw = await this._fetchSession();
    } catch (error) {
      const timeout = session.isTimeoutError(error);
      if (timeout && opts.notify !== false && !this._timeoutNotified) {
        this._timeoutNotified = true;
        wx.showToast({ title: '会话确认超时，请稍后重试', icon: 'none' });
        setTimeout(() => {
          this._timeoutNotified = false;
        }, 3000);
      }
      return {
        ok: false,
        timeout,
        code: timeout ? 'TIMEOUT' : 'UNAUTHENTICATED',
        message: timeout ? '会话确认超时，请稍后重试' : '无法确认登录状态，请重新登录',
        user: null,
        mustChangePassword: false
      };
    }

    const auth = session.interpretAuthResult(raw);
    if (auth.mustChangePassword) {
      this._applyMemory(null);
      this.globalData.mustChangePassword = true;
      if (opts.redirect !== false) this._redirectToLogin();
      return auth;
    }
    if (!session.canEnterApp(auth)) {
      this._applyMemory(null);
      if (opts.redirect !== false) this._redirectToLogin();
      return auth;
    }
    if (opts.role && auth.user.role !== opts.role) {
      this._applyMemory(null);
      if (opts.redirect !== false) this._redirectToLogin();
      return {
        ok: false,
        code: 'FORBIDDEN',
        message: '当前账号无权访问该页面',
        user: null,
        mustChangePassword: false
      };
    }
    this._applyMemory(auth.user);
    return auth;
  },

  async logout(options) {
    const opts = options || {};
    if (opts.silent !== true) {
      wx.showLoading({ title: '退出中...', mask: true });
    }
    try {
      await session.endClientSession(
        (name, data) => session.callCloud(name, data),
        session.wxStorage()
      );
    } finally {
      this.clearLocalSession();
      if (opts.silent !== true) wx.hideLoading();
    }
    if (opts.redirect !== false) {
      wx.reLaunch({ url: '/pages/login/login' });
    }
  },

  login(_userInfo, callback) {
    if (typeof callback === 'function') callback(false, '请使用登录页完成登录');
  },

  async refreshUserInfo(requiredRole) {
    const auth = await this.confirmSession({
      role: requiredRole || undefined,
      redirect: false,
      notify: false
    });
    if (!auth || !auth.ok || !auth.user || auth.mustChangePassword) return false;
    if (requiredRole && auth.user.role !== requiredRole) return false;
    try {
      const result = await session.callCloud('getUserInfo', { userId: auth.user._id });
      if (result && result.success && result.data) {
        const merged = session.toPublicUser(Object.assign({}, auth.user, result.data));
        if (merged && (!requiredRole || !merged.role || merged.role === requiredRole)) {
          this._applyMemory(merged);
        }
      }
    } catch (error) {
      void error;
    }
    return !!this.globalData.userInfo;
  }
});
