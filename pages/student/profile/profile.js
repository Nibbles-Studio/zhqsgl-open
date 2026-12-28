// pages/student/profile/profile.js - TDesign规范
const app = getApp();
const session = require('../../../utils/session');
const { about } = require('../../../config/app-info');

Page({
  data: {
    userInfo: {},
    notificationEnabled: true,
    // 密码弹窗相关数据
    showPasswordDialog: false,
    oldPassword: '',
    newPassword: '',
    confirmPassword: '',
    passwordVisible: false,
  },

  onLoad() {
    this.initPageData();
  },

  onShow() {
    this.refreshData();
  },

  // 初始化页面数据
  async initPageData() {
    const userInfo = await session.requireRole(app, 'student');
    if (!userInfo) return;
    this.setData({ userInfo: session.toPublicUser(userInfo) });
    this.refreshUserInfo();
    this.loadUserSettings();
  },

  // 刷新数据
  refreshData() {
    this.refreshUserInfo();
  },

  // 刷新用户信息
  async refreshUserInfo() {
    const actor = await session.requireRole(app, 'student');
    if (!actor) return;

    wx.cloud.callFunction({
      name: 'getUserInfo',
      data: {
        userId: actor._id,
        requiredRole: 'student'
      },
      success: res => {
        if (res.result && res.result.success) {
          const raw = session.toPublicUser(res.result.data) || {};
          raw.name = raw.name || raw.realName || '同学';
          raw.studentId = raw.studentId || '学号未设置';
          raw.dormitoryNumber = raw.dormitoryNumber || raw.dormitory || '未分配寝室';
          raw.college = raw.college || raw.department || '未设置学院';
          this.setData({ userInfo: raw });
          app.setUserInfo(raw);
        }
      },
      fail: err => {
        console.error('学生个人中心获取用户信息失败', err);
      }
    });
  },


  // 加载用户设置
  loadUserSettings() {
    const userInfo = this.data.userInfo || getApp().globalData.userInfo;
    if (!userInfo) {
      console.error('用户信息不存在，无法加载用户设置');
      return;
    }
    
    wx.cloud.callFunction({
      name: 'getUserSettings',
      data: {
        userId: userInfo._id || userInfo.id
      },
      success: res => {
        if (res.result && res.result.success) {
          this.setData({
            notificationEnabled: res.result.data.notificationEnabled !== false
          });
        }
      },
      fail: err => {
        console.error('加载用户设置失败', err);
      }
    });
  },

  // 编辑个人资料
  editProfile() {
    wx.navigateTo({
      url: '/pages/student/edit-profile/edit-profile'
    });
  },

  // 切换通知设置
  toggleNotification(e) {
    const enabled = e.detail.value;
    const userInfo = this.data.userInfo || getApp().globalData.userInfo;
    
    if (!userInfo) {
      console.error('用户信息不存在，无法更新设置');
      return;
    }
    
    this.setData({
      notificationEnabled: enabled
    });

    wx.cloud.callFunction({
      name: 'updateUserSettings',
      data: {
        userId: userInfo._id || userInfo.id,
        settings: {
          notificationEnabled: enabled
        }
      },
      success: res => {
        if (res.result && res.result.success) {
          wx.showToast({
            title: enabled ? '已开启通知' : '已关闭通知',
            icon: 'success'
          });
        } else {
          wx.showToast({
            title: '设置更新失败',
            icon: 'error'
          });
        }
      },
      fail: err => {
        console.error('更新用户设置失败', err);
        wx.showToast({
          title: '设置更新失败',
          icon: 'error'
        });
      }
    });
  },

  // 导航到个人信息页面
  navigateToInfo() {
    wx.navigateTo({
      url: '/pages/student/user-info/user-info'
    });
  },

  // 显示修改密码弹窗
  showPasswordDialog() {
    this.setData({
      showPasswordDialog: true,
      oldPassword: '',
      newPassword: '',
      confirmPassword: '',
      passwordVisible: false
    });
  },

  // 取消修改密码
  cancelChangePassword() {
    this.setData({
      showPasswordDialog: false
    });
  },

  // 确认修改密码
  async confirmChangePassword() {
    const form = {
      currentPassword: this.data.oldPassword,
      newPassword: this.data.newPassword,
      confirmPassword: this.data.confirmPassword
    };
    const check = session.validatePasswordChange(form);
    if (!check.ok) {
      wx.showToast({ title: check.message, icon: 'none' });
      return;
    }

    wx.showLoading({ title: '修改中...', mask: true });
    try {
      const result = await session.callCloud(
        'changeUserPassword',
        session.buildChangePasswordRequest(form)
      );
      wx.hideLoading();
      this.setData({
        oldPassword: '',
        newPassword: '',
        confirmPassword: ''
      });
      if (result && result.success) {
        this.setData({ showPasswordDialog: false });
        wx.showModal({
          title: '密码已更新',
          content: '请使用新密码重新登录',
          showCancel: false,
          success: () => app.logout()
        });
      } else {
        wx.showToast({
          title: (result && result.message) || '密码修改失败',
          icon: 'none'
        });
      }
    } catch (error) {
      wx.hideLoading();
      wx.showToast({
        title: session.isTimeoutError(error) ? '修改密码超时，请稍后重试' : '修改失败，请重试',
        icon: 'none'
      });
    }
  },

  // 原密码输入变化
  onOldPasswordInput(e) {
    this.setData({
      oldPassword: e.detail.value
    });
  },

  // 新密码输入变化
  onNewPasswordInput(e) {
    this.setData({
      newPassword: e.detail.value
    });
  },

  // 确认密码输入变化
  onConfirmPasswordInput(e) {
    this.setData({
      confirmPassword: e.detail.value
    });
  },

  // 切换密码可见性
  togglePasswordVisible(e) {
    this.setData({
      passwordVisible: e.detail.value
    });
  },

  // 导航到我的问题页面
  navigateToProblems() {
    wx.showToast({ title: '功能已移除', icon: 'none' });
  },

  // 导航到历史记录页面
  navigateToHistory() {
    wx.navigateTo({
      url: '/pages/student/inspections/inspections?tab=all'
    });
  },

  // 导航到使用帮助页面
  navigateToHelp() {
    wx.navigateTo({
      url: '/pages/student/help/help'
    });
  },


  // 关于系统
  aboutSystem() {
    wx.showModal({ ...about });
  },

  // 记录反馈行为
  recordFeedbackAction(userType, status) {
    try {
      // 可以在这里记录用户反馈行为，用于统计分析
      console.log(`📊 反馈记录: ${userType} - ${status} - ${new Date().toLocaleString()}`);
    } catch (error) {
      console.warn('记录反馈行为失败:', error);
    }
  },

  

  // 退出登录
  logout() {
    wx.showModal({
      title: '确认退出',
      content: '确定要退出登录吗？退出后需要重新登录。',
      success: (res) => {
        if (res.confirm) {
          // 调用应用的登出方法，清除所有登录状态
          app.logout();
        }
      }
    });
  }
});