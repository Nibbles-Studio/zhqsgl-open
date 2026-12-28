// pages/student/user-info/user-info.js - TDesign规范版
const app = getApp();
const session = require('../../../utils/session');

Page({
  data: {
    userInfo: {}
  },

  onLoad() {
    this._alive = true;
    this._skipShow = true;
    return this.bootstrap();
  },

  onShow() {
    if (this._skipShow) {
      this._skipShow = false;
      return;
    }
    return this.bootstrap();
  },

  onUnload() {
    this._alive = false;
    this._gen = (this._gen || 0) + 1;
  },

  onPullDownRefresh() {
    Promise.resolve(this.bootstrap()).finally(() => {
      wx.stopPullDownRefresh();
    });
  },

  bootstrap() {
    if (this._boot) return this._boot;
    const gen = (this._gen || 0) + 1;
    this._gen = gen;
    this._boot = this._loadScoped(gen).finally(() => {
      this._boot = null;
    });
    return this._boot;
  },

  async _loadScoped(gen) {
    const actor = await session.requireRole(app, 'student');
    if (this._alive === false || gen !== this._gen || !actor) return;
    await this.refreshData(actor, gen);
  },

  formatProfile(raw) {
    const userData = Object.assign({}, session.toPublicUser(raw) || {});
    delete userData._openid;
    delete userData.openid;
    const dormitoryNumber = userData.dormitoryNumber || userData.dormitory;
    if (dormitoryNumber) {
      userData.buildingNumber = String(dormitoryNumber).split('-')[0];
    }
    if (userData.gender !== undefined && userData.gender !== null && userData.gender !== '') {
      const rawGender = userData.gender;
      if (rawGender === 'male' || rawGender === '男' || rawGender === 1 || rawGender === '1') {
        userData.gender = '男';
      } else if (rawGender === 'female' || rawGender === '女' || rawGender === 2 || rawGender === '2') {
        userData.gender = '女';
      } else {
        userData.gender = '未设置';
      }
    }
    const identityParts = [];
    identityParts.push(userData.educationType || userData.identity || '本科生');
    if (userData.isPartyMember) identityParts.push('党员');
    if (userData.isStudentCadre || userData.isCadre) identityParts.push('学生干部');
    if (userData.isZlx) identityParts.push('自理会干部');
    if (userData.isDormitoryLeader || userData.isLeader) identityParts.push('寝室长');
    userData.identityText = identityParts.join('、');
    userData.name = userData.name || '未设置';
    userData.studentId = userData.studentId || '未设置';
    userData.gender = userData.gender || '未设置';
    userData.phone = userData.phone || '未设置';
    userData.className = userData.className || userData.class || '未设置';
    userData.enrollmentYear = userData.enrollmentYear || '未设置';
    userData.teacherName = userData.teacherName || '未分配';
    userData.buildingNumber = userData.buildingNumber || userData.building || '未分配';
    userData.dormitoryNumber = userData.dormitoryNumber || userData.dormitory || '未分配';
    return userData;
  },

  async refreshData(actor, gen) {
    try {
      const res = await wx.cloud.callFunction({
        name: 'getUserInfo',
        data: { requiredRole: 'student' }
      });
      if (this._alive === false || gen !== this._gen) return;
      if (res.result && res.result.success && res.result.data) {
        this.rememberProfile(this.formatProfile(res.result.data));
        return;
      }
      this.rememberProfile(this.formatProfile(actor));
      wx.showToast({
        title: (res.result && res.result.message) || '获取用户信息失败',
        icon: 'none'
      });
    } catch (error) {
      if (this._alive === false || gen !== this._gen) return;
      void error;
      this.rememberProfile(this.formatProfile(actor));
      wx.showToast({
        title: '网络错误，请检查网络连接',
        icon: 'none'
      });
    }
  },

  rememberProfile(userData) {
    this.setData({ userInfo: userData });
    if (typeof app.setUserInfo === 'function') app.setUserInfo(userData);
  },

  goBack() {
    wx.navigateBack();
  }
});
