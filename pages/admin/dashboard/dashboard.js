// pages/admin/dashboard/dashboard.js
const app = getApp();
const session = require('../../../utils/session');

function emptySchoolSetup() {
  return {
    state: 'pending',
    title: '',
    message: '',
    actionText: '学校配置',
    schoolName: ''
  };
}

function schoolConfigApi() {
  let api;
  try {
    api = require('../../../utils/school-config');
  } catch (error) {
    const wrapped = new Error('学校配置模块不可用');
    wrapped.code = 'MODULE_UNAVAILABLE';
    throw wrapped;
  }
  if (!api || typeof api.loadSchoolConfig !== 'function' || typeof api.defaultConfig !== 'function' || typeof api.saveSchoolConfig !== 'function') {
    const error = new Error('学校配置模块不可用');
    error.code = 'MODULE_UNAVAILABLE';
    throw error;
  }
  return api;
}

function schoolSetupFailure(error) {
  const code = error && error.code ? String(error.code) : '';
  const text = String((error && (error.errMsg || error.message)) || '');
  const offline = ['TIMEOUT', 'NO_CLOUD', 'OFFLINE', 'NETWORK', 'NETWORK_ERROR'].indexOf(code) !== -1
    || /timeout|offline|network|断开连接/i.test(text);
  const permission = code === 'FORBIDDEN' || code === 'UNAUTHENTICATED' || code === 'PASSWORD_CHANGE_REQUIRED' || code === 'SESSION_EXPIRED' || code === 'ACCOUNT_CHANGED';
  let message = '学校配置暂时无法读取。在读取成功前不会写入，原有管理功能仍可使用。';
  if (code === 'ACCOUNT_CHANGED') message = '登录账号已变化，学校配置状态未知。请重试，不要凭空保存。原有管理功能仍可使用。';
  else if (permission) message = '当前会话不能读取学校配置。请使用已修改密码的管理员账号。原有管理功能仍可使用。';
  else if (offline) message = '网络不可用，学校配置状态未知。请联网后重试，不要凭空保存。原有管理功能仍可使用。';
  return {
    state: 'error',
    title: '学校配置状态未知',
    message: message,
    actionText: '查看配置',
    schoolName: ''
  };
}

function interpretSchoolSetup(data) {
  if (data && data.configured === false && (data.config === null || typeof data.config === 'undefined')) {
    return {
      state: 'unconfigured',
      title: '学校尚未完成初始配置',
      message: '请先填写学校、学院、楼栋和查寝问题。账户管理、导入和原有查寝操作仍可继续使用。',
      actionText: '去设置',
      schoolName: ''
    };
  }
  if (data && data.configured === true && data.config && typeof data.config === 'object') {
    const schoolName = typeof data.config.schoolName === 'string' ? data.config.schoolName : '';
    return {
      state: 'configured',
      title: schoolName ? ('已配置：' + schoolName) : '学校配置已完成',
      message: '可以继续修改学校、学院、楼栋、查寝问题和通知模板。',
      actionText: '编辑配置',
      schoolName: schoolName
    };
  }
  return schoolSetupFailure({ code: 'INVALID_CONFIG', message: '学校配置暂时无法读取' });
}

Page({
  data: {
    userInfo: {},
    currentTime: '',
    systemStats: {
      totalBuildings: 0,
      totalDormitories: 0,
      totalStudents: 0,
      totalTeachers: 0
    },
    realtimeData: {
      urgentProblems: 0,
      warnings: 0,
      processingProblems: 0,
      completedToday: 0
    },
    pendingItems: [],
    buildingComparison: [],
    trendData: {
      newProblems: 0,
      solvedProblems: 0,
      solveRate: 0
    },
    trendPeriod: 'week',
    recentActivities: [],
    schoolSetup: emptySchoolSetup()
  },

  onLoad() {
    this.initPageData();
    this.updateCurrentTime();
    // 每分钟更新一次时间
    this.timeInterval = setInterval(() => {
      this.updateCurrentTime();
    }, 60000);
  },

  onShow() {
    this.refreshData();
  },

  onUnload() {
    if (this.timeInterval) {
      clearInterval(this.timeInterval);
    }
  },

  onPullDownRefresh() {
    this.refreshData();
    wx.stopPullDownRefresh();
  },

  // 初始化页面数据
  async initPageData() {
    const userInfo = await session.requireRole(app, 'admin');
    if (!userInfo) return;

    this.setData({
      userInfo: userInfo
    });

    this.loadSystemStats();
    this.loadCoreOverviewCounts();
    this.loadRealtimeData();
    this.loadTrendData();
    this.loadBuildingComparison();
    this.loadRecentActivities();
    this.refreshSchoolSetup();
  },

  // 更新当前时间
  updateCurrentTime() {
    const dateUtils = require('../../../utils/date-utils');
    const timeString = dateUtils.formatTimeForDisplay(new Date()).split(' ')[1]; // 只取时间部分
    this.setData({
      currentTime: timeString
    });
  },

  // 刷新数据
  async refreshData() {
    const userInfo = await session.requireRole(app, 'admin');
    if (!userInfo) return;
    this.setData({ userInfo });
    this.loadSystemStats();
    this.loadCoreOverviewCounts();
    this.loadRealtimeData();
    this.loadTrendData();
    this.loadBuildingComparison();
    this.loadRecentActivities();
    this.refreshSchoolSetup();
  },

  // 纠正寝室总数：从数据总览核心统计中读取 totalDormitories（分页去重计算）
  async loadCoreOverviewCounts() {
    try {
      const today = new Date();
      const y = today.getFullYear();
      const m = String(today.getMonth() + 1).padStart(2, '0');
      const d = String(today.getDate()).padStart(2, '0');
      const dateStr = `${y}-${m}-${d}`;
      const res = await wx.cloud.callFunction({
        name: 'getDataOverview',
        data: { dateRange: [dateStr, dateStr], dataType: '全部' }
      });
      if (res.result && res.result.success) {
        const core = res.result.data && res.result.data.coreStats ? res.result.data.coreStats : {};
        const fixedDorms = Number(core.totalDormitories || 0);
        const totalInspections = Number(core.totalInspections || 0);
        const patch = {};
        if (!isNaN(fixedDorms)) {
          patch.systemStats = { ...this.data.systemStats, totalDormitories: fixedDorms };
        }
        patch.coreInspections = isNaN(totalInspections) ? 0 : totalInspections;
        this.setData(patch);
      }
    } catch (e) {
      console.warn('加载核心寝室统计失败(可忽略):', e);
    }
  },

  // 加载系统统计数据
  async loadSystemStats() {
    try {
      console.log('开始加载系统统计数据');
      const result = await wx.cloud.callFunction({
        name: 'getAdminStats',
        data: {}
      });

      if (result.result && result.result.success) {
        const data = result.result.data;

        // 确保数据完整性
        const systemStats = {
          totalBuildings: data.systemStats?.totalBuildings || 0,
          totalDormitories: data.systemStats?.totalDormitories || 0,
          totalStudents: data.systemStats?.totalStudents || 0,
          totalTeachers: data.systemStats?.totalTeachers || 0
        };
        
        const realtimeData = {
          urgentProblems: data.realtimeData?.urgentProblems || 0,
          warnings: data.realtimeData?.warnings || 0,
          processingProblems: data.realtimeData?.processingProblems || 0,
          completedToday: data.realtimeData?.completedToday || 0,
          totalProblems: data.realtimeData?.totalProblems || 0
        };
        
        this.setData({
          systemStats: systemStats,
          realtimeData: realtimeData,
          buildingComparison: data.buildingComparison || [],
          recentActivities: data.recentActivities || [],
          pendingItems: data.pendingItems || []
        });
      } else {
        console.error('云函数调用失败', result.result.message);
        wx.showToast({
          title: '数据加载失败: ' + (result.result.message || '未知错误'),
          icon: 'none'
        });
      }
    } catch (error) {
      console.error('加载系统统计数据失败:', error);
      wx.showToast({
        title: '数据加载异常: ' + error.message,
        icon: 'none'
      });
    }
  },

  // 加载实时数据
  loadRealtimeData() {
    // 数据已在loadSystemStats中加载
  },

  // 加载趋势数据
  async loadTrendData() {
    try {
      const result = await wx.cloud.callFunction({
        name: 'getAdminTrendData',
        data: {
          period: this.data.trendPeriod
        }
      });

      if (result.result && result.result.success) {
        this.setData({
          trendData: result.result.data
        });
      }
    } catch (error) {
      console.error('加载趋势数据失败:', error);
      wx.showToast({
        title: '加载趋势数据失败',
        icon: 'none'
      });
      // 设置默认空数据
      this.setData({
        trendData: { newProblems: 0, solvedProblems: 0, solveRate: 0 }
      });
    }
  },

  // 加载楼栋对比
  loadBuildingComparison() {
    // 数据已在loadSystemStats中加载
  },

  // 加载最新动态
  loadRecentActivities() {
    // 数据已在loadSystemStats中加载
  },

  // 切换趋势周期
  changeTrendPeriod(e) {
    const period = e.currentTarget.dataset.period;
    this.setData({
      trendPeriod: period
    });
    this.loadTrendData();
  },

  // 查看紧急问题
  viewUrgentProblems() {
    wx.navigateTo({ url: '/pages/admin/data-overview/data-overview' });
  },

  // 查看预警信息
  viewWarnings() {
    wx.navigateTo({
      url: '/pages/admin/warnings/warnings'
    });
  },

  // 查看处理中问题
  viewProcessingProblems() {
    wx.navigateTo({ url: '/pages/admin/data-overview/data-overview' });
  },

  // 查看已完成问题
  viewCompletedProblems() {
    wx.navigateTo({ url: '/pages/admin/data-overview/data-overview' });
  },

  // 查看所有用户
  viewAllUsers() {
    wx.navigateTo({
      url: '/pages/admin/users/users'
    });
  },

  // 查看所有寝室
  viewAllDormitories() {
    wx.navigateTo({
      url: '/pages/admin/dormitories/dormitories'
    });
  },

  // 查看所有问题
  viewAllProblems() {
    wx.navigateTo({ url: '/pages/admin/data-overview/data-overview' });
  },

  // 查看楼栋详情
  viewBuildingDetail(e) {
    const building = e.currentTarget.dataset.building;
    wx.navigateTo({
      url: `/pages/admin/building-detail/building-detail?id=${building.id}`
    });
  },

  // 导航到账户管理
  navigateToUserManagement() {
    wx.navigateTo({
      url: '/pages/admin/users/users'
    });
  },

  // 导航到数据总览
  navigateToDataOverview() {
    wx.navigateTo({
      url: '/pages/admin/data-overview/data-overview'
    });
  },

  // 导航到批量更新
  navigateToBatchUpdate() {
    wx.navigateTo({
      url: '/pages/admin/batch-update/batch-update'
    });
  },

  // 导航到批量导出
  navigateToExportRecords() {
    wx.navigateTo({
      url: '/pages/admin/export-records/export-records'
    });
  },

  // 导航到寝室标记管理
  navigateToDormitoryTags() {
    wx.navigateTo({
      url: '/pages/admin/dormitory-tags/dormitory-tags'
    });
  },

  // 导航到查寝任务分配
  navigateToAssignInspection() {
    wx.navigateTo({
      url: '/pages/admin/assign-inspection/assign-inspection'
    });
  },

  // 导航到学期更新流程
  navigateToSemesterReset() {
    wx.navigateTo({
      url: '/pages/admin/semester-update/semester-update'
    });
  },

  // 导航到统计分析
  navigateToAnalytics() {
    wx.navigateTo({
      url: '/pages/admin/analytics/analytics'
    });
  },

  // 只提示学校配置，不改登录去向，也不拦截原有管理入口。
  async refreshSchoolSetup() {
    const ticket = (this._setupTicket || 0) + 1;
    this._setupTicket = ticket;
    try {
      const userInfo = await session.requireRole(app, 'admin');
      if (this._setupTicket !== ticket) return;
      if (!userInfo) {
        this.setData({ schoolSetup: emptySchoolSetup() });
        return;
      }
      this.setData({
        schoolSetup: {
          state: 'loading',
          title: '正在读取学校配置',
          message: '正在确认配置状态，尚未写入。',
          actionText: '学校配置',
          schoolName: ''
        }
      });
      const data = await schoolConfigApi().loadSchoolConfig();
      if (this._setupTicket !== ticket) return;
      this.setData({ schoolSetup: interpretSchoolSetup(data) });
    } catch (error) {
      if (this._setupTicket !== ticket) return;
      this.setData({ schoolSetup: schoolSetupFailure(error) });
    }
  },

  retrySchoolSetup() {
    return this.refreshSchoolSetup();
  },

  // 导航到系统设置
  navigateToSettings() {
    wx.navigateTo({
      url: '/pages/admin/settings/settings',
      fail: () => {
        wx.showToast({ title: '暂时无法打开学校配置', icon: 'none' });
      }
    });
  },

  // 数据备份
  backupData() {
    wx.showLoading({
      title: '备份中...'
    });

    setTimeout(() => {
      wx.hideLoading();
      wx.showToast({
        title: '备份完成',
        icon: 'success'
      });
    }, 2000);
  },

  // 查看日志
  viewLogs() {
    wx.showToast({
      title: '日志功能已移除',
      icon: 'none'
    });
  },

  // 系统监控
  systemMonitor() {
    wx.navigateTo({
      url: '/pages/admin/monitor/monitor'
    });
  },

  // 查看所有动态
  viewAllActivities() {
    wx.navigateTo({
      url: '/pages/admin/activities/activities'
    });
  },

  // 处理动态项目
  handleActivity(e) {
    const activity = e.currentTarget.dataset.activity;
    
    switch (activity.type) {
      case 'problem':
        wx.navigateTo({
          url: `/pages/admin/problem-detail/problem-detail?id=${activity.id}`
        });
        break;
      case 'warning':
        wx.navigateTo({
          url: `/pages/admin/warning-detail/warning-detail?id=${activity.id}`
        });
        break;
      case 'user':
        wx.navigateTo({
          url: `/pages/admin/user-detail/user-detail?id=${activity.id}`
        });
        break;
      default:
        wx.showToast({
          title: '功能开发中',
          icon: 'none'
        });
    }
  },

  // 跳转到问题列表页面
  navigateToProblemList() {
    wx.navigateTo({ url: '/pages/admin/data-overview/data-overview' });
  },

  // 登出功能
  logout() {
    wx.showModal({
      title: '确认登出',
      content: '确定要退出当前账号吗？',
      success: (res) => {
        if (res.confirm) app.logout();
      }
    });
  }
});
