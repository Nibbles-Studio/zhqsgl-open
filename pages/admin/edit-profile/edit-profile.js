// pages/admin/edit-profile/edit-profile.js
const session = require('../../../utils/session');

Page({
  data: {
    userInfo: {
      username: '',
      name: '',
      phone: '',
      department: '',
      position: '',
      bio: '',
      twoFactorAuth: false,
      smsNotification: false,
      systemNotification: true
    },
    saving: false,
    changePasswordVisible: false,
    changingPassword: false,
    passwordForm: {
      currentPassword: '',
      newPassword: '',
      confirmPassword: ''
    }
  },

  onLoad() {
    this.loadUserInfo();
  },

  // 返回上一页
  goBack() {
    wx.navigateBack();
  },

  // 加载用户信息
  async loadUserInfo() {
    const actor = await session.requireRole(getApp(), 'admin');
    if (!actor) return;
    this.setData({
      userInfo: Object.assign({}, this.data.userInfo, session.toPublicUser(actor))
    });
  },


  // 表单输入处理
  onUsernameChange(e) {
    this.setData({
      'userInfo.username': e.detail.value
    });
  },

  onNameChange(e) {
    this.setData({
      'userInfo.name': e.detail.value
    });
  },

  // 邮箱字段已移除

  onPhoneChange(e) {
    this.setData({
      'userInfo.phone': e.detail.value
    });
  },

  onDepartmentChange(e) {
    this.setData({
      'userInfo.department': e.detail.value
    });
  },

  onPositionChange(e) {
    this.setData({
      'userInfo.position': e.detail.value
    });
  },

  onBioChange(e) {
    this.setData({
      'userInfo.bio': e.detail.value
    });
  },

  // 开关控制
  onTwoFactorAuthChange(e) {
    this.setData({
      'userInfo.twoFactorAuth': e.detail.value
    });
  },

  // 邮件通知开关已移除

  onSmsNotificationChange(e) {
    this.setData({
      'userInfo.smsNotification': e.detail.value
    });
  },

  onSystemNotificationChange(e) {
    this.setData({
      'userInfo.systemNotification': e.detail.value
    });
  },

  // 修改密码相关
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

  onChangePasswordVisibleChange(e) {
    this.setData({
      changePasswordVisible: e.detail.visible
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

  cancelChangePassword() {
    this.setData({
      changePasswordVisible: false
    });
  },

  confirmChangePassword() {
    const check = session.validatePasswordChange(this.data.passwordForm);
    if (!check.ok) {
      wx.showToast({ title: check.message, icon: 'none' });
      return;
    }
    this.setData({ changingPassword: true });
    this.changeUserPassword();
  },

  async changeUserPassword() {
    try {
      const result = await session.callCloud(
        'changeUserPassword',
        session.buildChangePasswordRequest(this.data.passwordForm)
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

  // 验证表单
  validateForm() {
    const { name, phone } = this.data.userInfo;

    if (!name.trim()) {
      wx.showToast({
        title: '请输入姓名',
        icon: 'none'
      });
      return false;
    }

    // 邮箱字段校验已移除

    if (!phone.trim()) {
      wx.showToast({
        title: '请输入手机号',
        icon: 'none'
      });
      return false;
    }

    // 手机号格式验证
    const phoneRegex = /^1[3-9]\d{9}$/;
    if (!phoneRegex.test(phone)) {
      wx.showToast({
        title: '手机号格式不正确',
        icon: 'none'
      });
      return false;
    }

    return true;
  },

  // 保存个人资料
  saveProfile() {
    if (!this.validateForm()) {
      return;
    }

    this.setData({
      saving: true
    });

    // 调用云函数保存用户信息
    this.saveUserInfoToCloud();
  },

  // 保存用户信息到云数据库
  async saveUserInfoToCloud() {
    try {
      const actor = await session.requireRole(getApp(), 'admin');
      if (!actor) {
        this.setData({ saving: false });
        return;
      }
      const result = await wx.cloud.callFunction({
        name: 'updateUserInfo',
        data: {
          userId: actor._id,
          userInfo: session.toPublicUser(this.data.userInfo)
        }
      });

      this.setData({
        saving: false
      });

      if (result.result && result.result.success) {
        getApp().setUserInfo(session.toPublicUser(this.data.userInfo));
        
        wx.showToast({
          title: '保存成功',
          icon: 'success'
        });

        // 延迟返回上一页
        setTimeout(() => {
          wx.navigateBack();
        }, 1500);
      } else {
        throw new Error(result.result?.message || '保存失败');
      }
    } catch (error) {
      console.error('保存用户信息失败:', error);
      this.setData({
        saving: false
      });
      wx.showToast({
        title: error.message || '保存失败',
        icon: 'error'
      });
    }
  },

  // 取消编辑
  cancel() {
    wx.showModal({
      title: '确认取消',
      content: '确定要取消编辑吗？未保存的修改将丢失。',
      success: (res) => {
        if (res.confirm) {
          wx.navigateBack();
        }
      }
    });
  }
});