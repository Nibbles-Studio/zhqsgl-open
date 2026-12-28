// 管理端 - 我的页面 - TDesign规范版
const { about, appName } = require('../../../config/app-info');
const session = require('../../../utils/session');

Page({
  data: {
    // 用户信息
    userInfo: {
      name: '',
      workId: '',
      department: '',
      role: '',
      email: '',
      phone: '',
      onlineTime: ''
    },
    
    // 系统统计
    systemStats: {
      todayLogin: 3,
      totalOperations: 156,
      lastLoginDays: 15
    },
    
    // 设置状态
    settings: {
      notification: true,
      darkMode: false
    },
    
    // 弹窗状态
    logoutDialogVisible: false,
    profileEditVisible: false,
    changePasswordVisible: false,
    
    // 编辑用户信息
    editUserInfo: {},
    
    // 密码表单
    passwordForm: {
      currentPassword: '',
      newPassword: '',
      confirmPassword: ''
    },
    
    // 部门选项
    departmentOptions: [
      { label: '学生工作处', value: '学生工作处' },
      { label: '后勤管理处', value: '后勤管理处' },
      { label: '教务处', value: '教务处' },
      { label: '保卫处', value: '保卫处' },
      { label: '信息中心', value: '信息中心' }
    ],
    
    // 加载状态
    saving: false,
    changingPassword: false,
    
    // 底部导航栏当前页面
    current: 'profile'
  },

  onLoad() {
    this.loadUserInfo();
    this.loadSystemStats();
  },

  onShow() {
    // 刷新统计数据
    this.loadSystemStats();
  },

  // 加载用户信息
  async loadUserInfo() {
    try {
      const actor = await session.requireRole(getApp(), 'admin');
      if (!actor) return;
      const result = await wx.cloud.callFunction({
        name: 'getUserInfo',
        data: {
          userId: actor._id
        }
      });

      if (result.result && result.result.success) {
        const userInfo = session.toPublicUser(result.result.data) || actor;
        const mappedUserInfo = Object.assign({}, userInfo, {
          workId: userInfo.employeeId || userInfo.teacherId || userInfo.studentId || '',
          name: userInfo.name || '',
          realName: userInfo.realName || userInfo.name || userInfo.username || '',
          department: userInfo.department || userInfo.college || '',
          role: userInfo.role || ''
        });
        this.setData({
          userInfo: mappedUserInfo,
          editUserInfo: Object.assign({}, mappedUserInfo)
        });
      }
    } catch (error) {
      console.error('加载用户信息失败');
      wx.showToast({
        title: '加载用户信息失败',
        icon: 'none'
      });
    }
  },

  // 加载系统统计
  async loadSystemStats() {
    try {
      const actor = await session.requireRole(getApp(), 'admin');
      if (!actor) return;
      const result = await wx.cloud.callFunction({
        name: 'getAdminUserStats',
        data: {
          adminId: actor._id
        }
      });

      if (result.result && result.result.success) {
        this.setData({
          systemStats: result.result.data
        });
      }
    } catch (error) {
      console.error('加载系统统计失败:', error);
      this.setData({
        systemStats: {
          todayLogin: 0,
          totalOperations: 0,
          lastLoginDays: 0
        }
      });
    }
  },

  // 系统管理功能
  goToSystemConfig() {
    wx.showToast({
      title: '系统配置功能开发中',
      icon: 'none'
    });
  },

  goToDataBackup() {
    wx.showToast({
      title: '数据备份功能开发中',
      icon: 'none'
    });
  },

  goToLogManage() {
    wx.showToast({
      title: '日志管理功能已移除',
      icon: 'none'
    });
  },

  goToSecurityAudit() {
    wx.showToast({
      title: '安全审计功能开发中',
      icon: 'none'
    });
  },

  // 个人设置功能
  editProfile() {
    wx.navigateTo({
      url: '/pages/admin/edit-profile/edit-profile',
      fail: (error) => {
        console.error('跳转到个人资料编辑页面失败:', error);
        wx.showToast({
          title: '页面跳转失败',
          icon: 'none'
        });
      }
    });
  },

  changePassword() {
    this.setData({
      changePasswordVisible: true,
      passwordForm: {
        currentPassword: '',
        newPassword: '',
        confirmPassword: ''
      }
    });
  },

  openSchoolSetup() {
    wx.navigateTo({
      url: '/pages/admin/settings/settings',
      fail: () => {
        wx.showToast({
          title: '暂时无法打开学校配置',
          icon: 'none'
        });
      }
    });
  },

  notificationSettings() {
    wx.showToast({
      title: '通知设置功能开发中',
      icon: 'none'
    });
  },

  themeSettings() {
    wx.showToast({
      title: '主题设置功能开发中',
      icon: 'none'
    });
  },

  // 帮助与支持
  viewHelp() {
    wx.showToast({
      title: '使用帮助功能开发中',
      icon: 'none'
    });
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



  aboutSystem() {
    wx.showModal({ ...about });
  },

  // 通知开关切换
  toggleNotification(e) {
    const { value } = e.detail;
    this.setData({
      'settings.notification': value
    });
    
    wx.showToast({
      title: value ? '已开启通知' : '已关闭通知',
      icon: 'success'
    });
  },

  // 退出登录
  showLogoutDialog() {
    this.setData({
      logoutDialogVisible: true
    });
  },

  confirmLogout() {
    this.setData({
      logoutDialogVisible: false
    });
    getApp().logout();
  },

  cancelLogout() {
    this.setData({
      logoutDialogVisible: false
    });
  },

  // 个人资料编辑相关
  onProfileEditVisibleChange(e) {
    if (!e.detail.visible) {
      this.setData({
        profileEditVisible: false
      });
    }
  },

  closeProfileEdit() {
    this.setData({
      profileEditVisible: false
    });
  },


  onNameChange(e) {
    this.setData({
      'editUserInfo.name': e.detail.value
    });
  },

  onWorkIdChange(e) {
    this.setData({
      'editUserInfo.workId': e.detail.value
    });
  },

  onEmailChange(e) {
    this.setData({
      'editUserInfo.email': e.detail.value
    });
  },

  onPhoneChange(e) {
    this.setData({
      'editUserInfo.phone': e.detail.value
    });
  },

  onDepartmentChange(e) {
    this.setData({
      'editUserInfo.department': e.detail.value
    });
  },

  saveProfile() {
    const { editUserInfo } = this.data;
    
    // 表单验证
    if (!editUserInfo.name) {
      wx.showToast({
        title: '请输入姓名',
        icon: 'none'
      });
      return;
    }
    
    if (!editUserInfo.workId) {
      wx.showToast({
        title: '请输入工号',
        icon: 'none'
      });
      return;
    }
    
    if (editUserInfo.email && !this.validateEmail(editUserInfo.email)) {
      wx.showToast({
        title: '邮箱格式不正确',
        icon: 'none'
      });
      return;
    }
    
    if (editUserInfo.phone && !this.validatePhone(editUserInfo.phone)) {
      wx.showToast({
        title: '手机号格式不正确',
        icon: 'none'
      });
      return;
    }
    
    this.setData({
      saving: true
    });
    
    // 保存到云数据库
    this.saveUserInfoToCloud(editUserInfo);
  },

  // 修改密码相关
  onChangePasswordVisibleChange(e) {
    if (!e.detail.visible) {
      this.setData({
        changePasswordVisible: false
      });
    }
  },

  closeChangePassword() {
    this.setData({
      changePasswordVisible: false
    });
  },

  onCurrentPasswordChange(e) {
    this.setData({
      'passwordForm.currentPassword': e.detail.value
    });
  },

  onNewPasswordChange(e) {
    this.setData({
      'passwordForm.newPassword': e.detail.value
    });
  },

  onConfirmPasswordChange(e) {
    this.setData({
      'passwordForm.confirmPassword': e.detail.value
    });
  },

  savePassword() {
    const check = session.validatePasswordChange(this.data.passwordForm);
    if (!check.ok) {
      wx.showToast({ title: check.message, icon: 'none' });
      return;
    }
    this.setData({ changingPassword: true });
    this.changeUserPassword(this.data.passwordForm);
  },

  // 保存用户信息到云数据库
  async saveUserInfoToCloud(editUserInfo) {
    try {
      const app = getApp();
      const result = await wx.cloud.callFunction({
        name: 'updateUserInfo',
        data: {
          userId: app.globalData.userInfo._id || app.globalData.userInfo.id,
          userInfo: editUserInfo
        }
      });

      if (result.result && result.result.success) {
        this.setData({
          userInfo: { ...editUserInfo },
          profileEditVisible: false,
          saving: false
        });
        
        wx.showToast({
          title: '保存成功',
          icon: 'success'
        });
      } else {
        throw new Error(result.result.message || '保存失败');
      }
    } catch (error) {
      console.error('保存用户信息失败:', error);
      this.setData({ saving: false });
      wx.showToast({
        title: '保存失败，请重试',
        icon: 'none'
      });
    }
  },

  // 修改用户密码
  async changeUserPassword(passwordForm) {
    try {
      const result = await session.callCloud(
        'changeUserPassword',
        session.buildChangePasswordRequest(passwordForm)
      );
      this.setData({
        changingPassword: false,
        passwordForm: {
          currentPassword: '',
          newPassword: '',
          confirmPassword: ''
        }
      });
      if (result && result.success) {
        this.setData({ changePasswordVisible: false });
        wx.showModal({
          title: '密码已更新',
          content: '请使用新密码重新登录',
          showCancel: false,
          success: () => getApp().logout()
        });
      } else {
        wx.showToast({
          title: (result && result.message) || '密码修改失败',
          icon: 'none'
        });
      }
    } catch (error) {
      this.setData({ changingPassword: false });
      wx.showToast({
        title: session.isTimeoutError(error) ? '修改密码超时，请稍后重试' : '密码修改失败',
        icon: 'none'
      });
    }
  },

  // 工具方法
  validateEmail(email) {
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    return emailRegex.test(email);
  },

  validatePhone(phone) {
    const phoneRegex = /^1[3-9]\d{9}$/;
    return phoneRegex.test(phone);
  },

  validatePassword(password) {
    return session.validateNewPassword(password).ok;
  },

  // 页面分享
  onShareAppMessage() {
    return {
      title: appName,
      path: '/pages/login/login'
    };
  }
});
