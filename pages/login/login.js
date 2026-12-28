// pages/login/login.js
const app = getApp();
const session = require('../../utils/session');
const { appName } = require('../../config/app-info');

const EMPTY_CHANGE_FORM = {
  currentPassword: '',
  newPassword: '',
  confirmPassword: ''
};

Page({
  data: {
    appName,
    viewMode: 'login',
    loginType: 'phone',
    phone: '',
    studentId: '',
    password: '',
    loginLoading: false,
    changingPassword: false,
    canLogin: false,
    changeForm: Object.assign({}, EMPTY_CHANGE_FORM),
    passwordHint: session.PASSWORD_HINT,
    showPrivacyModal: false
  },

  onLoad() {
    this._alive = true;
    this._navigating = false;
    this._suppressRestore = false;
    session.clearLegacyStorage(session.wxStorage());
    app.clearLocalSession();
    this._flow = session.createAuthFlow({
      callFunction: (name, data) => session.callCloud(name, data),
      storage: session.wxStorage(),
      timeoutMs: session.CLOUD_CALL_TIMEOUT_MS
    });
    this.checkPrivacyAuth();
  },

  showPrivacyGate() {
    if (!this._alive || !this._flow) return;
    this._flow.setPrivacy('required');
    this._navigating = false;
    this.setData({ showPrivacyModal: true });
  },

  onShow() {
    if (!this._alive || this._suppressRestore || !this._flow) return;
    const privacy = this._flow.snapshot().privacy;
    if (app.globalData.privacyBlocked || privacy === 'required') {
      this.setData({ showPrivacyModal: true });
      return;
    }
    if (privacy !== 'settled') return;
    this.restoreSession();
  },

  onUnload() {
    this._alive = false;
    if (this._flow) this._flow.setAlive(false);
  },

  checkPrivacyAuth() {
    if (!wx.getPrivacySetting) {
      this._flow.setPrivacy('settled');
      this.restoreSession();
      return;
    }
    wx.getPrivacySetting({
      success: (res) => {
        if (!this._alive) return;
        if (res.needAuthorization) {
          app.globalData.privacyBlocked = true;
          this._flow.setPrivacy('required');
          this.setData({ showPrivacyModal: true });
          return;
        }
        app.globalData.privacyBlocked = false;
        this._flow.setPrivacy('settled');
        this.restoreSession();
      },
      fail: () => {
        if (!this._alive) return;
        app.globalData.privacyBlocked = true;
        this._flow.setPrivacy('required');
        this.setData({ showPrivacyModal: true });
      }
    });
  },

  async restoreSession() {
    if (!this._flow || this._suppressRestore) return;
    const outcome = await this._flow.restore();
    this.applyOutcome(outcome, { keepChangeForm: true, quiet: true });
  },

  applyOutcome(outcome, options) {
    if (!outcome || outcome.ignored || !this._alive) return;
    const opts = options || {};
    if (outcome.timeout) {
      if (this._flow.snapshot().privacy !== 'required') {
        wx.showToast({ title: outcome.message || '请求超时，请稍后重试', icon: 'none' });
      }
      return;
    }
    if (outcome.mustChangePassword || outcome.view === 'change_password') {
      const patch = {
        viewMode: 'changePassword',
        loginLoading: false,
        password: ''
      };
      if (!opts.keepChangeForm || this.data.viewMode !== 'changePassword') {
        patch.changeForm = Object.assign({}, EMPTY_CHANGE_FORM);
      }
      this.setData(patch);
      return;
    }
    if (outcome.navigate) {
      const path = this._flow.consumeNavigation();
      if (!path || this._navigating || this._flow.snapshot().privacy !== 'settled') return;
      this._navigating = true;
      app.setUserInfo(outcome.user);
      app.globalData.hasLogin = true;
      app.globalData.loginPersistent = false;
      app.globalData.mustChangePassword = false;
      wx.reLaunch({ url: path });
      return;
    }
    if (!opts.quiet && outcome.message) {
      wx.showToast({ title: outcome.message, icon: 'none' });
    }
  },

  onLoginTypeChange(e) {
    const loginType = e.detail.value;
    this.setData({
      loginType,
      phone: '',
      studentId: '',
      password: '',
      canLogin: false
    });
  },

  onPhoneChange(e) {
    this.setData({ phone: e.detail.value });
    this.checkCanLogin();
  },

  onStudentIdChange(e) {
    this.setData({ studentId: e.detail.value });
    this.checkCanLogin();
  },

  onPasswordChange(e) {
    this.setData({ password: e.detail.value });
    this.checkCanLogin();
  },

  checkCanLogin() {
    const check = session.validateLoginInput({
      loginType: this.data.loginType,
      phone: this.data.phone,
      studentId: this.data.studentId,
      password: this.data.password
    });
    this.setData({ canLogin: check.ok });
  },

  login() {
    if (!this.data.canLogin || this.data.loginLoading || this.data.viewMode !== 'login') return;
    this.performLogin();
  },

  async performLogin() {
    const check = session.validateLoginInput(this.data);
    if (!check.ok) {
      wx.showToast({ title: check.message, icon: 'none' });
      return;
    }
    this._suppressRestore = true;
    this.setData({ loginLoading: true });
    const outcome = await this._flow.login({
      loginType: this.data.loginType,
      phone: this.data.phone,
      studentId: this.data.studentId,
      password: this.data.password
    });
    this._suppressRestore = false;
    if (!this._alive) return;
    this.setData({ loginLoading: false, password: '' });
    this.applyOutcome(outcome);
  },

  onChangeCurrent(e) {
    this.setData({ 'changeForm.currentPassword': e.detail.value });
  },

  onChangeNew(e) {
    this.setData({ 'changeForm.newPassword': e.detail.value });
  },

  onChangeConfirm(e) {
    this.setData({ 'changeForm.confirmPassword': e.detail.value });
  },

  async submitPasswordChange() {
    if (this.data.changingPassword || this.data.viewMode !== 'changePassword') return;
    this._suppressRestore = true;
    this.setData({ changingPassword: true });
    const outcome = await this._flow.submitPasswordChange(this.data.changeForm);
    this._suppressRestore = false;
    if (!this._alive) return;
    this.setData({ changingPassword: false });
    if (!outcome || outcome.ignored) return;
    if (!outcome.ok) {
      wx.showToast({ title: outcome.message || '修改失败', icon: 'none' });
      return;
    }
    app.clearLocalSession();
    this.setData({
      viewMode: 'login',
      password: '',
      canLogin: false,
      changeForm: Object.assign({}, EMPTY_CHANGE_FORM)
    });
    wx.showToast({ title: '密码已更新，请重新登录', icon: 'none' });
  },

  logoutFromChange() {
    wx.showModal({
      title: '退出登录',
      content: '退出后需要重新登录。未完成改密前不能进入系统。',
      success: (res) => {
        if (res.confirm) this.finishLogout();
      }
    });
  },

  async finishLogout() {
    this._suppressRestore = true;
    if (this._flow) this._flow.invalidate();
    await app.logout({ redirect: false });
    this._suppressRestore = false;
    if (!this._alive) return;
    this._navigating = false;
    this.setData({
      viewMode: 'login',
      password: '',
      phone: '',
      studentId: '',
      canLogin: false,
      loginLoading: false,
      changingPassword: false,
      changeForm: Object.assign({}, EMPTY_CHANGE_FORM)
    });
  },

  handleAgreePrivacyAuthorization() {
    app.globalData.privacyBlocked = false;
    app.resolvePrivacy(true);
    this.setData({ showPrivacyModal: false });
    if (this._flow) this._flow.setPrivacy('settled');
    this.restoreSession();
  },

  handlePrivacyReject() {
    this.setData({ showPrivacyModal: false });
    app.resolvePrivacy(false);
    if (this._flow) this._flow.setPrivacy('required');
    setTimeout(() => {
      if (!this._alive) return;
      wx.showModal({
        title: '提示',
        content: '您需要同意隐私政策才能使用本小程序。',
        confirmText: '重新确认',
        cancelText: '退出',
        success: (res) => {
          if (!this._alive) return;
          if (res.confirm) {
            app.globalData.privacyBlocked = true;
            this._flow.setPrivacy('required');
            this.setData({ showPrivacyModal: true });
          }
        }
      });
    }, 300);
  },

  viewPrivacyPolicy() {
    wx.openPrivacyContract({
      fail: () => {
        wx.showToast({ title: '打开失败，请稍后重试', icon: 'none' });
      }
    });
  },

  forgotPassword() {
    wx.showModal({
      title: '忘记密码',
      content: '请联系管理员逐人重置。重置后会得到只显示一次的临时密码，登录后必须立即修改。',
      showCancel: false,
      confirmText: '知道了'
    });
  }
});
