// 辅导员端管理中心
const app = getApp();
const session = require('../../../utils/session');
const { appName } = require('../../../config/app-info');

Page({
  data: {
    userInfo: {
      name: '加载中...',
      department: '正在获取信息...',
    },
    isLoadingUserInfo: false // 防止重复调用
  },

  onLoad() {
    console.log('🏠 管理中心页面加载');
    // 页面加载时先尝试快速获取，如果失败则延迟重试
    this.getUserInfoWithRetry();
  },

  onShow() {
    console.log('🏠 管理中心页面显示');
    // 页面显示时静默获取用户信息，确保数据最新，但不显示错误提示
    this.getUserInfo(true);
  },

  // 带重试机制的用户信息获取
  async getUserInfoWithRetry() {
    const actor = await session.requireRole(app, 'teacher');
    if (!actor) {
      this.setData({ isLoadingUserInfo: false });
      return;
    }
    this.getUserInfo(true);
  },

  checkBasicUserInfo() {
    const user = app.globalData.userInfo;
    return !!(user && user.role === 'teacher' && (user._id || user.id || user.userId));
  },

  // 获取用户信息
  async getUserInfo(silent = false) {
    // 防止重复调用
    if (this.data.isLoadingUserInfo) {
      console.log('用户信息正在加载中，跳过重复调用');
      return;
    }
    
    this.setData({ isLoadingUserInfo: true });
    
    try {
      let userInfo = await session.requireRole(app, 'teacher');
      
      // 如果仍然没有用户信息，但是在静默模式下，可能是首次登录还没完成
      if (!userInfo && silent) {
        console.log('🔄 静默模式下未找到用户信息，可能是首次登录，跳过处理');
        this.setData({ isLoadingUserInfo: false });
        return;
      }
      
      if (!userInfo) {
        console.warn('无法获取用户信息');
        
        // 尝试刷新用户信息，明确指定教师角色
        try {
          const refreshed = await app.refreshUserInfo('teacher');
          if (refreshed) {
            console.log('管理中心：用户信息刷新成功');
            userInfo = app.globalData.userInfo;
          }
        } catch (refreshError) {
          console.warn('管理中心：刷新用户信息失败', refreshError);
        }
        
        // 如果仍然没有用户信息
        if (!userInfo) {
          if (!silent) {
            // 非静默模式下，给用户更友好的提示
            wx.showModal({
              title: '获取用户信息',
              content: '正在获取您的用户信息，请稍等片刻...',
              showCancel: false,
              success: () => {
                // 给用户一些时间，然后重试
                setTimeout(() => {
                  this.getUserInfoWithRetry(0);
                }, 1000);
              }
            });
          }
          this.setData({ isLoadingUserInfo: false });
          return;
        }
      }
      
      if (userInfo.role !== 'teacher') {
        console.error('🚨 管理中心严重错误：当前用户不是教师，角色', userInfo.role);
        wx.showModal({
          title: '账号错误',
          content: '当前登录的不是教师账号，请重新登录教师账号',
          showCancel: false,
          success: () => {
            wx.reLaunch({
              url: '/pages/login/login'
            });
          }
        });
        this.setData({ isLoadingUserInfo: false });
        return;
      }
      
      // 获取用户ID，优先使用教师相关的ID
      const userId = userInfo._id || userInfo.id;
      
      if (!userId) {
        console.warn('用户ID不存在');
        
        // 尝试刷新用户信息，明确指定教师角色
        try {
          const refreshed = await app.refreshUserInfo('teacher');
          if (refreshed) {
            console.log('管理中心：用户ID刷新成功，重新获取');
            this.setData({ isLoadingUserInfo: false });
            this.getUserInfo(true); // 静默重试
            return;
          }
        } catch (refreshError) {
          console.warn('管理中心：刷新用户ID失败:', refreshError);
        }
        
        // 只在非静默模式下显示错误提示
        if (!silent) {
          wx.showModal({
            title: '用户信息获取',
            content: '用户信息不完整，正在尝试重新获取...',
            showCancel: false,
            success: () => {
              // 重新尝试获取
              setTimeout(() => {
                this.getUserInfoWithRetry(0);
              }, 1000);
            }
          });
        }
        this.setData({ isLoadingUserInfo: false });
        return;
      }
      
      const res = await wx.cloud.callFunction({
        name: 'getUserInfo',
        data: { 
          userId: userId,
          requiredRole: 'teacher'  // 明确要求查询教师信息
        }
      });
      
      if (res.result && res.result.success) {
        // 更新用户信息
        this.setData({ 
          userInfo: {
            name: res.result.data.name || '未设置姓名',
            department: res.result.data.department || '未设置学院',
          }
        });
        
        if (app.globalData.userInfo) {
          app.setUserInfo(session.toPublicUser(Object.assign({}, app.globalData.userInfo, {
            name: res.result.data.name,
            department: res.result.data.department
          })));
        }
        
        // 成功获取用户信息后重置加载状态
        this.setData({ isLoadingUserInfo: false });
        
        // 如果是首次成功获取用户信息，显示欢迎提示
        const isFirstSuccess = this.data.userInfo.name === '加载中..';
        if (isFirstSuccess && !silent) {
          wx.showToast({
            title: `欢迎${res.result.data.name}！`,
            icon: 'success',
            duration: 2000
          });
        }
      } else {
        console.error('🚨 管理中心：getUserInfo云函数调用失败', res.result);
        
        // 检查是否是角色不匹配错误
        if (res.result && res.result.message && res.result.message.includes('角色不匹配')) {
          wx.showModal({
            title: '账号角色错误',
            content: res.result.message + '\n请重新登录正确的教师账号',
            showCancel: false,
            success: () => {
              wx.reLaunch({
                url: '/pages/login/login'
              });
            }
          });
          this.setData({ isLoadingUserInfo: false });
          return;
        }
        
        // 如果获取失败，尝试刷新用户信息，明确指定教师角色
        try {
          const refreshed = await app.refreshUserInfo('teacher');
          if (refreshed) {
            console.log('用户信息刷新成功，重新获取');
            // 刷新成功后，重新调用获取用户信息
            this.setData({ isLoadingUserInfo: false });
            this.getUserInfo(silent); // 保持静默模式
            return;
          }
        } catch (refreshError) {
          console.warn('刷新用户信息失败:', refreshError);
        }
        
        if (!silent) {
          wx.showToast({
            title: '获取用户信息失败，请稍后重试',
            icon: 'none'
          });
        }
        this.setData({ isLoadingUserInfo: false });
      }
    } catch (error) {
      console.error('获取用户信息失败:', error);
      
      // 网络错误时也尝试刷新用户信息
      try {
        const refreshed = await app.refreshUserInfo();
        if (refreshed) {
          console.log('网络错误后刷新成功，重新获取');
          this.setData({ isLoadingUserInfo: false });
          this.getUserInfo(silent); // 保持静默模式
          return;
        }
      } catch (refreshError) {
        console.warn('网络错误后刷新失败:', refreshError);
      }
      
      if (!silent) {
        wx.showToast({
          title: '网络错误，请稍后重试',
          icon: 'none'
        });
      }
      this.setData({ isLoadingUserInfo: false });
    }
  },

  // 导航到学生管理页
  navigateToStudents() {
    wx.navigateTo({
      url: '/pages/teacher/students/students'
    });
  },

  // 导航到寝室标记管理页
  navigateToDormitoryTags() {
    wx.navigateTo({
      url: '/pages/teacher/dormitory-tags/dormitory-tags'
    });
  },

  // 导航到寝室列表页
  navigateToDormitoryList() {
    wx.navigateTo({
      url: '/pages/teacher/dormitory-list/dormitory-list'
    });
  },

  // 导航到寝室检查页
  navigateToInspection() {
    wx.navigateTo({
      url: '/pages/teacher/inspection/inspection'
    });
  },

  // 导航到问题处理页
  navigateToProblems() {
    wx.showToast({ title: '功能已移除', icon: 'none' });
  },

  // 导航到数据统计页
  navigateToStatistics() {
    wx.navigateTo({
      url: '/pages/teacher/statistics/statistics'
    });
  },

  // 导航到设置页
  navigateToSettings() {
    wx.navigateTo({
      url: '/pages/teacher/settings/settings'
    });
  },

  // 快速操作：导入学生名单
  quickImportStudents() {
    wx.navigateTo({
      url: '/pages/teacher/students/students?action=import'
    });
  },

  // 快速操作：添加寝室标记
  quickAddDormitoryTag() {
    wx.navigateTo({
      url: '/pages/teacher/dormitory-tags/dormitory-tags?action=add'
    });
  },

  // 快速操作：开始检查
  quickStartInspection() {
    wx.navigateTo({
      url: '/pages/teacher/inspection/inspection?action=start'
    });
  },

  // 快速操作：查看待处理问题
  quickViewProblems() {
    wx.showToast({ title: '功能已移除', icon: 'none' });
  },

  // 下拉刷新
  onPullDownRefresh() {
    wx.stopPullDownRefresh();
  },

  // 分享
  onShareAppMessage() {
    return {
      title: `${appName} - 辅导员端`,
      path: '/pages/login/login'
    };
  }
});