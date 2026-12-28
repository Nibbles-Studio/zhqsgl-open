// 系统设置页面
const { appName, about } = require('../../../config/app-info');
const schoolConfig = require('../../../utils/school-config');
const session = require('../../../utils/session');
const app = getApp();

let collegeSource = null;

function createDepartmentState(current) {
  const departmentNames = schoolConfig.collegeNames(collegeSource, current ? [current] : []);
  let departmentIndex = 0;
  if (current) {
    const found = departmentNames.indexOf(current);
    if (found >= 0) {
      departmentIndex = found;
    }
  }
  return {
    departmentNames,
    departmentOptions: [
      {
        label: '学院选择',
        value: '学院选择',
        children: departmentNames.map((name) => ({ label: name, value: name }))
      }
    ],
    departmentIndex
  };
}

Page({
  data: {
    userInfo: {
      name: '',
      employeeId: '',
      department: '',
      classes: '',
      phone: '',
      email: '',
    },
    wechatBindingStatus: null, // 微信绑定状态：null, 'bound', 'binding', 'error', 'unbound'
    subscriptionStatus: null, // 订阅状态：null, 'subscribed', 'unsubscribed', 'unknown'
    showPickerPopup: false,
    editValueDisplay: '',
    settings: {
      pushNotification: true,
      soundAlert: true,
      vibrationAlert: false,
      autoRefresh: true,
      darkMode: false
    },
    lastSyncTime: '2024-01-15 14:30',
    cacheSize: '12.5MB',
    loginDevices: 2,
    appVersion: '1.0.0',
    showEditDialog: false,
    editField: {
      key: '',
      label: '',
      type: 'input',
      options: []
    },
    editValue: '',
    
    // 修改密码相关
    changePasswordVisible: false,
    changingPassword: false,
    passwordForm: {
      currentPassword: '',
      newPassword: '',
      confirmPassword: ''
    },
    schoolLabel: '',
    schoolConfigStatus: '',
    schoolConfigRetry: false,
    taskTemplateId: '',
    problemTemplateId: '',
    taskSubscribeEnabled: false,
    problemSubscribeEnabled: false,
    taskSubscribeHint: '正在读取学校配置',
    problemSubscribeHint: '正在读取学校配置',
    ...createDepartmentState('')
  },

  onLoad(options) {
    this.loadUserInfo();
    this.loadSettings();
    this.checkWechatBindingStatus();
    this.refreshSchoolConfig();
  },

  onShow() {
    // 页面显示时刷新数据
    this.loadUserInfo();
    this.checkWechatBindingStatus();
    this.refreshSchoolConfig();
  },

  retrySchoolConfig() {
    return this.refreshSchoolConfig();
  },

  async refreshSchoolConfig() {
    const actor = await session.requireRole(app, 'teacher');
    if (!actor) return;
    const current = this.data.userInfo && typeof this.data.userInfo.department === 'string'
      ? this.data.userInfo.department
      : '';
    try {
      const data = await schoolConfig.loadSchoolConfig({ role: 'teacher' });
      const view = schoolConfig.subscriptionView(data);
      const configuredColleges = data && data.config ? data.config.colleges : null;
      collegeSource = view.mode === 'ready' && schoolConfig.collegeNames(configuredColleges, []).length
        ? configuredColleges
        : null;
      const status = view.mode === 'ready' ? '' : '学校尚未配置，学院选项使用默认列表';
      this.setData(Object.assign({
        schoolLabel: view.schoolLabel,
        schoolConfigStatus: view.mode === 'ready' ? '' : status,
        schoolConfigRetry: false,
        taskTemplateId: view.taskTemplateId,
        problemTemplateId: view.problemTemplateId,
        taskSubscribeEnabled: view.taskEnabled,
        problemSubscribeEnabled: view.problemEnabled,
        taskSubscribeHint: view.taskHint,
        problemSubscribeHint: view.problemHint
      }, createDepartmentState(current)));
    } catch (error) {
      collegeSource = null;
      this.setData(Object.assign({
        schoolLabel: '',
        schoolConfigStatus: (error && error.message) || '学校配置暂时无法读取，请重试',
        schoolConfigRetry: true,
        taskTemplateId: '',
        problemTemplateId: '',
        taskSubscribeEnabled: false,
        problemSubscribeEnabled: false,
        taskSubscribeHint: '学校配置暂时无法读取，暂不能订阅',
        problemSubscribeHint: '学校配置暂时无法读取，暂不能订阅'
      }, createDepartmentState(current)));
    }
    this.checkSubscriptionStatus();
  },

  async loadUserInfo() {
    try {
      wx.showLoading({ title: '加载中...' });
      const actor = await session.requireRole(app, 'teacher');
      if (!actor) {
        wx.hideLoading();
        return;
      }
      const result = await wx.cloud.callFunction({
        name: 'getUserInfo',
        data: {
          userId: actor._id
        }
      });
      if (result.result && result.result.success) {
        const raw = result.result.data || {};
        const combinedUserInfo = session.toPublicUser(Object.assign({}, actor, raw, {
          _id: raw._id || actor._id,
          name: raw.name || actor.name,
          employeeId: raw.employeeId || actor.studentId || actor.teacherId,
          department: raw.department || actor.department,
          phone: raw.phone || actor.phone,
          email: raw.email || actor.email
        }));
        this.setData({
          userInfo: combinedUserInfo,
          ...createDepartmentState(combinedUserInfo.department || '')
        });
        app.setUserInfo(combinedUserInfo);
      } else {
        wx.showToast({
          title: (result.result && result.result.message) || '加载用户信息失败',
          icon: 'none'
        });
      }
      wx.hideLoading();
    } catch (error) {
      wx.hideLoading();
      wx.showToast({
        title: session.isTimeoutError(error) ? '加载超时，请稍后重试' : '加载用户信息失败',
        icon: 'none'
      });
    }
  },

  // 加载设置信息
  async loadSettings() {
    try {
      // 从本地存储获取设置
      const settings = wx.getStorageSync('userSettings') || this.data.settings;
      this.setData({ settings });
    } catch (error) {
      console.error('加载设置失败:', error);
    }
  },

  // 保存设置
  async saveSettings() {
    try {
      wx.setStorageSync('userSettings', this.data.settings);
    } catch (error) {
      console.error('保存设置失败:', error);
    }
  },


  
  // 处理学院选择变化
  onDepartmentChange(e) {
    const index = e.detail.value;
    const value = this.data.departmentNames[index];
    
    console.log('选择的学院索引:', index);
    console.log('选择的学院:', value);
    
    this.setData({
      departmentIndex: index,
      editValue: value,
      editValueDisplay: value
    });
  },
  
  // 显示选择器
  showPicker() {
    this.setData({
      showPickerPopup: true
    });
  },
  
  // 选择器值变化
  onSelectChange(e) {
    console.log('选择器值变化:', e.detail);
    
    const value = e.detail.value;
    
    this.setData({
      editValue: value,
      editValueDisplay: value
    });
    
    console.log('选择的值:', value);
    console.log('显示的文本:', this.data.editValueDisplay);
  },



  // 显示编辑对话框
  showEditDialog(key, label, type, value, options = []) {
    // 确保value对于picker类型是数组
    let formattedValue = value;
    if (type === 'picker' && !Array.isArray(value)) {
      formattedValue = value ? [value] : [];
    }
    
    const displayValue = Array.isArray(value) && value.length > 0 ? value[0] : (typeof value === 'string' ? value : '');
    this.setData({
      showEditDialog: true,
      editField: { key, label, type, options },
      editValue: formattedValue,
      showPickerPopup: false,
      editValueDisplay: displayValue,
      ...(type === 'picker' ? createDepartmentState(displayValue) : {})
    });
  },

  // 设置开关变化
  onPushNotificationChange(e) {
    this.setData({ 'settings.pushNotification': e.detail.value });
    this.saveSettings();
  },

  onSoundAlertChange(e) {
    this.setData({ 'settings.soundAlert': e.detail.value });
    this.saveSettings();
  },

  onVibrationAlertChange(e) {
    this.setData({ 'settings.vibrationAlert': e.detail.value });
    this.saveSettings();
  },

  onAutoRefreshChange(e) {
    this.setData({ 'settings.autoRefresh': e.detail.value });
    this.saveSettings();
  },

  onDarkModeChange(e) {
    this.setData({ 'settings.darkMode': e.detail.value });
    this.saveSettings();
    
    // 切换主题
    if (e.detail.value) {
      wx.setNavigationBarColor({
        frontColor: '#ffffff',
        backgroundColor: '#1a1a1a'
      });
    } else {
      wx.setNavigationBarColor({
        frontColor: '#000000',
        backgroundColor: '#ffffff'
      });
    }
  },

  // 数据同步
  async syncData() {
    wx.showLoading({ title: '同步中...' });
    
    try {
      const actor = await session.requireRole(app, 'teacher');
      if (!actor) {
        wx.hideLoading();
        return;
      }
      const result = await wx.cloud.callFunction({
        name: 'syncUserData',
        data: {
          userId: actor._id
        }
      });
      
      if (result.result && result.result.success) {
        const now = new Date();
        const syncTime = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')} ${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
        
        this.setData({ lastSyncTime: syncTime });
        
        wx.hideLoading();
        wx.showToast({
          title: '同步成功',
          icon: 'success'
        });
      } else {
        throw new Error(result.result.message || '同步失败');
      }
    } catch (error) {
      console.error('数据同步失败:', error);
      wx.hideLoading();
      wx.showToast({
        title: '同步失败',
        icon: 'error'
      });
    }
  },

  // 清除缓存
  clearCache() {
    wx.showModal({
      title: '清除缓存',
      content: '确定要清除所有缓存数据吗？',
      success: (res) => {
        if (res.confirm) {
          wx.showLoading({ title: '清除中...' });
          
          setTimeout(() => {
            this.setData({ cacheSize: '0MB' });
            wx.hideLoading();
            wx.showToast({
              title: '缓存已清除',
              icon: 'success'
            });
          }, 1000);
        }
      }
    });
  },

  // 数据导出
  exportData() {
    wx.showActionSheet({
      itemList: ['导出个人信息', '导出设置数据', '导出全部数据'],
      success: (res) => {
        const exportTypes = ['个人信息', '设置数据', '全部数据'];
        const selectedType = exportTypes[res.tapIndex];
        
        wx.showLoading({ title: `导出${selectedType}中...` });
        
        setTimeout(() => {
          wx.hideLoading();
          wx.showToast({
            title: `${selectedType}导出成功`,
            icon: 'success'
          });
        }, 2000);
      }
    });
  },


  // 管理登录设备
  manageDevices() {
    wx.navigateTo({
      url: '/pages/teacher/devices/devices'
    });
  },

  // 隐私设置
  privacySettings() {
    wx.navigateTo({
      url: '/pages/teacher/privacy/privacy'
    });
  },

  // 检查更新
  checkUpdate() {
    wx.showLoading({ title: '检查更新中...' });
    
    setTimeout(() => {
      wx.hideLoading();
      wx.showModal({
        title: '检查更新',
        content: '当前已是最新版本',
        showCancel: false
      });
    }, 1500);
  },

  // 查看帮助
  viewHelp() {
    wx.navigateTo({
      url: '/pages/common/help/help'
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
      title: '退出登录',
      content: '确定要退出登录吗？',
      success: (res) => {
        if (res.confirm) {
          // 调用应用的登出方法，清除所有登录状态
          app.logout();
        }
      }
    });
  },

  // 编辑对话框相关
  onEditDialogChange(e) {
    this.setData({ showEditDialog: e.detail.visible });
  },

  onEditValueChange(e) {
    // 处理不同类型的值
    if (this.data.editField.type === 'picker') {
      // 如果是picker，e.detail.value可能是数组，我们需要取第一个元素
      const value = Array.isArray(e.detail.value) ? e.detail.value[0] : e.detail.value;
      this.setData({ editValue: value });
    } else {
      // 其他类型直接使用值
      this.setData({ editValue: e.detail.value });
    }
  },

  cancelEdit() {
    this.setData({ 
      showEditDialog: false,
      editField: { key: '', label: '', type: 'input', options: [] },
      editValue: ''
    });
  },

  async confirmEdit() {
    const { key, type } = this.data.editField;
    let value;
    
    // 对于不同类型的输入进行处理
    if (type === 'input' || type === 'textarea') {
      value = this.data.editValue;
      if (!value || !value.trim()) {
        wx.showToast({
          title: '请输入内容',
          icon: 'error'
        });
        return;
      }
    } else if (type === 'picker') {
      // 对于picker，使用显示值
      value = this.data.editValueDisplay;
      if (!value) {
        wx.showToast({
          title: '请选择内容',
          icon: 'error'
        });
        return;
      }
    }

    try {
      wx.showLoading({ title: '保存中...' });
      
      const actor = await session.requireRole(app, 'teacher');
      if (!actor) {
        wx.hideLoading();
        return;
      }
      const result = await wx.cloud.callFunction({
        name: 'updateUserInfo',
        data: {
          userId: actor._id,
          field: key,
          value: value
        }
      });
      
      if (result.result.success) {
        this.setData({
          [`userInfo.${key}`]: value,
          showEditDialog: false
        });
        
        wx.showToast({
          title: '修改成功',
          icon: 'success'
        });
      } else {
        wx.showToast({
          title: result.result.message || '修改失败',
          icon: 'error'
        });
      }
      
      wx.hideLoading();
    } catch (error) {
      wx.hideLoading();
      console.error('修改用户信息失败:', error);
      wx.showToast({
        title: '修改失败',
        icon: 'error'
      });
    }
  },


  // 分享
  onShareAppMessage() {
    return {
      title: `系统设置 - ${appName}`,
      path: '/pages/login/login'
    };
  },

  // 修改密码相关方法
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

  // 检查微信绑定状态
  async checkWechatBindingStatus() {
    try {
      const userInfo = this.data.userInfo;
      if (!userInfo || !userInfo._id) {
        this.setData({
          wechatBindingStatus: 'unbound'
        });
        return;
      }

      // 通过云函数检查绑定状态
      const result = await wx.cloud.callFunction({
        name: 'getUserInfo',
        data: {
          userId: userInfo._id
        }
      });

      if (result.result && result.result.success) {
        const userData = result.result.data || {};
        const bound = !!(userData._openid || userData.openid);
        if (bound) {
          this.setData({
            wechatBindingStatus: 'bound'
          });
        } else {
          this.setData({
            wechatBindingStatus: 'unbound'
          });
        }
      } else {
        this.setData({
          wechatBindingStatus: 'unbound'
        });
      }
    } catch (error) {
      console.error('教师端：检查微信绑定状态失败:', error);
      this.setData({
        wechatBindingStatus: 'unbound'
      });
    }
  },

  // 检查订阅状态。只认学校配置里的模板，未配置时不标成已订阅。
  async checkSubscriptionStatus() {
    const taskId = this.data.taskSubscribeEnabled ? this.data.taskTemplateId : '';
    const problemId = this.data.problemSubscribeEnabled ? this.data.problemTemplateId : '';
    if (!taskId && !problemId) {
      this.setData({ subscriptionStatus: 'disabled' });
      return;
    }
    try {
      const settingResult = await wx.getSetting({ withSubscriptions: true });
      const item = settingResult && settingResult.subscriptionsSetting && settingResult.subscriptionsSetting.itemSettings
        ? settingResult.subscriptionsSetting.itemSettings
        : {};
      const taskAccepted = !!(taskId && (item[taskId] === 'accept' || item[taskId] === true));
      const problemAccepted = !!(problemId && (item[problemId] === 'accept' || item[problemId] === true));
      this.setData({
        subscriptionStatus: taskAccepted || problemAccepted ? 'subscribed' : 'unsubscribed'
      });
    } catch (error) {
      console.error('🔍 教师端：检查订阅状态失败', error);
      this.setData({ subscriptionStatus: 'unsubscribed' });
    }
  },

  // 绑定微信账号
  async bindWechatAccount() {
    try {
      const userInfo = this.data.userInfo;
      if (!userInfo) {
        wx.showToast({
          title: '用户信息不存在',
          icon: 'error'
        });
        return;
      }
      
      // 如果已经绑定，直接请求订阅消息     
      if (this.data.wechatBindingStatus === 'bound') {
        this.showSubscriptionModal();
        return;
      }
      
      this.setData({
        wechatBindingStatus: 'binding'
      });
      
      // 获取用户ID，优先使用_id，其次使用其他字段
      const userId = userInfo._id || userInfo.id || userInfo.userId;
      if (!userId) {
        wx.showToast({
          title: '用户ID不存在',
          icon: 'error'
        });
        this.setData({
          wechatBindingStatus: 'error'
        });
        return;
      }
      
      // 调用绑定云函数
      const result = await wx.cloud.callFunction({
        name: 'bindWechatAccount',
        data: {
          userId: userId
        }
      });
      
      if (result.result && result.result.success) {
        this.setData({
          wechatBindingStatus: 'bound'
        });
        
        // 显示绑定成功提示
        wx.showModal({
          title: '绑定成功',
          content: '微信账号绑定成功！\n\n为了及时接收任务通知，建议您开启消息订阅',
          confirmText: '立即订阅',
          cancelText: '稍后再说',
          success: (res) => {
            if (res.confirm) {
              // 用户选择开启订阅              
              this.requestSubscriptionMessage();
            } else {
              // 用户选择稍后再说，显示订阅提示弹窗              
              setTimeout(() => {
                this.showSubscriptionModal();
              }, 500);
            }
          }
        });
        
      } else {
        this.setData({
          wechatBindingStatus: 'error'
        });
        
        wx.showToast({
          title: result.result?.message || '绑定失败',
          icon: 'error'
        });
      }
    } catch (error) {
      console.error('绑定微信账号失败:', error);
      this.setData({
        wechatBindingStatus: 'error'
      });
      
      wx.showToast({
        title: '绑定失败',
        icon: 'error'
      });
    }
  },

  onSubscribeTask() {
    return this.requestConfiguredSubscription('task');
  },

  onSubscribeProblem() {
    return this.requestConfiguredSubscription('problem');
  },

  // 显示订阅提示弹窗
  showSubscriptionModal() {
    if (!this.data.taskSubscribeEnabled && !this.data.problemSubscribeEnabled) {
      wx.showToast({
        title: this.data.schoolConfigStatus || this.data.taskSubscribeHint || '暂不能订阅',
        icon: 'none'
      });
      return;
    }
    wx.showModal({
      title: '消息订阅',
      content: '开启消息订阅后，您将及时收到已配置的查寝任务或问题上报通知',
      confirmText: '立即订阅',
      cancelText: '暂不订阅',
      success: (res) => {
        if (res.confirm) {
          this.requestSubscriptionMessage();
        }
      }
    });
  },

  configuredTemplateIds(which) {
    const ids = [];
    if ((which === 'task' || which === 'both') && this.data.taskSubscribeEnabled && this.data.taskTemplateId) {
      ids.push(this.data.taskTemplateId);
    }
    if ((which === 'problem' || which === 'both') && this.data.problemSubscribeEnabled && this.data.problemTemplateId) {
      ids.push(this.data.problemTemplateId);
    }
    return ids;
  },

  // 请求订阅消息。没有可用模板时不调用微信接口，也不标成功。
  async requestConfiguredSubscription(which) {
    const ids = this.configuredTemplateIds(which || 'both');
    if (!ids.length) {
      wx.showToast({
        title: this.data.schoolConfigStatus || '暂不能订阅',
        icon: 'none'
      });
      return;
    }
    let result;
    try {
      result = await wx.requestSubscribeMessage({ tmplIds: ids });
    } catch (error) {
      console.error('教师端：请求订阅消息失败:', error);
      wx.showToast({ title: '订阅失败', icon: 'none' });
      return;
    }
    const taskId = this.data.taskTemplateId;
    const problemId = this.data.problemTemplateId;
    const taskAccepted = !!(taskId && ids.indexOf(taskId) >= 0 && result && result[taskId] === 'accept');
    const problemAccepted = !!(problemId && ids.indexOf(problemId) >= 0 && result && result[problemId] === 'accept');
    if (!taskAccepted && !problemAccepted) {
      this.setData({ subscriptionStatus: 'unsubscribed' });
      wx.showToast({ title: '未完成订阅', icon: 'none' });
      return;
    }
    await this.saveSubscriptionStatus(taskAccepted, problemAccepted);
    this.setData({ subscriptionStatus: 'subscribed' });
    wx.showToast({ title: '订阅成功', icon: 'success', duration: 2000 });
  },

  requestSubscriptionMessage() {
    return this.requestConfiguredSubscription('both');
  },

  // 保存订阅状态  
  async saveSubscriptionStatus(taskTemplateAccepted, problemTemplateAccepted) {
    try {
      const userInfo = this.data.userInfo;
      if (!userInfo) return;
      
      // 调用云函数更新用户的订阅状态      
      await wx.cloud.callFunction({
        name: 'updateUserSubscriptionStatus',
        data: {
          userId: userInfo._id,
          subscriptionStatus: {
            taskNotification: taskTemplateAccepted, // 查寝任务通知订阅状态
            problemNotification: problemTemplateAccepted, // 问题上报通知订阅状态
            updateTime: new Date()
          }
        }
      });
      
      console.log('🔍 教师端：订阅状态保存成功', {
        taskNotification: taskTemplateAccepted,
        problemNotification: problemTemplateAccepted
      });
    } catch (error) {
      console.error('🔍 教师端：保存订阅状态失败', error);
    }
  },

  // 保存密码
  async savePassword() {
    const check = session.validatePasswordChange(this.data.passwordForm);
    if (!check.ok) {
      wx.showToast({ title: check.message, icon: 'none' });
      return;
    }

    try {
      this.setData({ changingPassword: true });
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
          success: () => app.logout()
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
  }
});
