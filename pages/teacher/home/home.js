// pages/teacher/home/home.js
const app = getApp();
const session = require('../../../utils/session');

Page({
  data: {
    userInfo: {
      realName: '辅导员',
      manageScope: '加载中...',
      role: 'teacher'
    },
    loading: false,
    // 统计数据
    statistics: {
      pending: 0,
      processing: 0,
      completed: 0,
      urgent: 0
    },
    stats: {
      totalDormitories: 0,
      occupiedDormitories: 0,
      totalStudents: 0,
      newStudents: 0,
      pendingProblems: 0,
      resolvedProblems: 0,
      warningCount: 0,
      inspectionCount: 0
    },
    // 问题类型统计
    problemStats: [
      { type: 'facility', name: '设施维修', count: 0, percentage: 0, color: '#0052d9' },
      { type: 'hygiene', name: '卫生问题', count: 0, percentage: 0, color: '#00a870' },
      { type: 'security', name: '安全隐患', count: 0, percentage: 0, color: '#ff9800' },
      { type: 'other', name: '其他问题', count: 0, percentage: 0, color: '#888888' }
    ],
    // 本周检查统计（无评分）
    weeklyPendingRectifications: 0,
    weeklyRectifiedCount: 0,
    weeklyInspectedCount: 0,
    // 状态文本映射
    statusText: {
      'pending': '待处理',
      'processing': '处理中',
      'completed': '已完成'
    }
  },

  onLoad() {
    this.initPageData();
  },

  onShow() {
    this.refreshData();
  },

  async ensureTeacher() {
    return session.requireRole(app, 'teacher');
  },

  onPullDownRefresh() {
    this.refreshData();
    wx.stopPullDownRefresh();
  },

  // 初始化页面数据
  async initPageData() {
    const userInfo = await this.ensureTeacher();
    if (!userInfo) return;

    // 先设置基本的用户信息，然后异步获取详细信息
    let initialManageScope = '加载中...';
    if (userInfo.classes) {
      // 优先显示班级信息
      if (typeof userInfo.classes === 'string') {
        initialManageScope = userInfo.classes;
      } else if (Array.isArray(userInfo.classes)) {
        initialManageScope = userInfo.classes.join('、');
      }
    } else if (userInfo.department) {
      initialManageScope = userInfo.department;
    }
    
    this.setData({
      userInfo: {
        realName: userInfo.name || userInfo.realName || '老师',
        manageScope: initialManageScope,
        role: userInfo.role || 'teacher'
      }
    });

    // 异步获取详细的教师信息，添加延迟确保数据稳定
    setTimeout(() => {
      this.loadTeacherInfo();
    }, 500);

    // 今日任务与问题统计已移除
    this.loadInspectionResults();
    this.loadLightCounts();
  },

  // 加载教师详细信息
  async loadTeacherInfo() {
    try {
      const userInfo = await this.ensureTeacher();
      if (!userInfo) return;
      const userId = userInfo._id || userInfo.id || userInfo.userId;
      if (!userId) {
        wx.showToast({
          title: '用户信息缺失，请重新登录',
          icon: 'none'
        });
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
        const teacherData = res.result.data;
        
        // 格式化管辖范围显示
        let manageScopeText = '未设置管辖范围';
        if (teacherData.classes) {
          // 如果classes是字符串，直接使用；如果是数组，用逗号连接
          if (typeof teacherData.classes === 'string') {
            manageScopeText = teacherData.classes;
          } else if (Array.isArray(teacherData.classes)) {
            manageScopeText = teacherData.classes.join('、');
          }
        } else if (teacherData.department) {
          manageScopeText = teacherData.department;
        }
        
        console.log('🔍 教师管辖范围:', manageScopeText);
        console.log('🔍 原始classes数据:', teacherData.classes);
        
        // 更新页面显示的教师信息
        this.setData({
          userInfo: {
            realName: teacherData.name || teacherData.realName || '辅导员老师',
            manageScope: manageScopeText,
            role: 'teacher',
            // 保留其他可能需要的字段
            name: teacherData.name || teacherData.realName,
            department: teacherData.department,
            phone: teacherData.phone,
            email: teacherData.email,
            title: teacherData.title || '辅导员',
            classes: teacherData.classes
          }
        });
        
        // 同时更新全局数据
        if (app.globalData.userInfo) {
          app.globalData.userInfo.name = teacherData.name;
          app.globalData.userInfo.realName = teacherData.name;
          app.globalData.userInfo.department = teacherData.department;
          app.globalData.userInfo.role = 'teacher';
        }
        
      } else {
        console.error('首页：getUserInfo云函数调用失败', res.result);
        wx.showToast({
          title: res.result?.message || '获取教师信息失败',
          icon: 'none'
        });
      }
    } catch (error) {
      console.error('首页获取教师信息失败:', error);
      wx.showToast({
        title: '网络错误，请检查网络连接',
        icon: 'none'
      });
      
      // 网络错误时尝试刷新用户信息
      try {
        const refreshed = await app.refreshUserInfo();
        if (refreshed) {
          console.log('首页：刷新用户信息成功，重新获取教师信息');
          this.loadTeacherInfo();
          return;
        }
      } catch (refreshError) {
        console.warn('首页：刷新用户信息失败', refreshError);
      }
    }
  },

  // 刷新数据
  refreshData() {
    this.loadTeacherInfo();
    // 今日任务与问题统计已移除
    this.loadInspectionResults();
    this.loadLightCounts();
  },

  // 加载教师统计数据（今日任务统计已移除）
  async loadTeacherStats() {
    try {
      const userInfo = await this.ensureTeacher();
      if (!userInfo) return;
      const primaryId = userInfo._id || userInfo.id;
      
      // 并行调用检查统计（问题统计与今日任务计算已取消）
      const [inspectionRes] = await Promise.all([
        wx.cloud.callFunction({
        name: 'getInspectionStatistics',
          data: {
          teacherId: primaryId,
          timeRange: 'week'  // 首页显示本周数据
          }
        })
      ]);
      
      console.log('🔍 首页统计：检查云函数返回结果:', inspectionRes);
      
      // 处理检查统计数据
      if (inspectionRes.result && inspectionRes.result.success) {
        const inspectionData = inspectionRes.result.data;
        console.log('🔍 首页统计：检查统计数据:', inspectionData);
        
        // 设置本周检查统计数据
        this.setData({
          weeklyPendingRectifications: inspectionData.rectificationCount || 0,
          weeklyRectifiedCount: inspectionData.rectifiedCount || 0,
          weeklyInspectedCount: inspectionData.totalInspections || 0
        });
        
        console.log('🔍 首页统计：设置本周检查数据:', {
          weeklyPendingRectifications: inspectionData.rectificationCount || 0,
          weeklyRectifiedCount: inspectionData.rectifiedCount || 0,
          weeklyInspectedCount: inspectionData.totalInspections || 0
        });
      } else {
        console.warn('首页统计：检查统计数据获取失败:', inspectionRes.result);
      }
      
      console.log('✅ 首页统计：数据设置完成');
      
    } catch (error) {
      console.error('加载统计数据失败', error);
      
      // 网络错误时尝试刷新用户信息
      try {
        const refreshed = await app.refreshUserInfo();
        if (refreshed) {
          console.log('首页统计：刷新用户信息成功，重新加载');
          this.loadTeacherStats();
          return;
        }
      } catch (refreshError) {
        console.warn('首页统计：刷新用户信息失败', refreshError);
      }
      
      wx.showToast({
        title: '加载统计数据失败，请稍后重试',
        icon: 'none'
      });
    }
  },

  // 轻量统计：仅获取总学生/寝室数
  async loadLightCounts() {
    try {
      const userInfo = await this.ensureTeacher();
      if (!userInfo) return;
      
      const teacherId = userInfo._id || userInfo.id || userInfo.userId;
      const res = await wx.cloud.callFunction({
        name: 'getTeacherStatistics',
        data: { teacherId, countsOnly: true }
      });
      if (res.result && res.result.success) {
        const d = res.result.data || {};
        this.setData({
          stats: {
            ...this.data.stats,
            totalDormitories: d.totalDormitoriesCount || 0,
            totalStudents: d.totalStudents || 0
          }
        });
      }
      
    } catch (error) {
      console.error('加载轻量统计失败', error);
    }
  },

  // 加载检查结果统计（本周）- 改为无评分统计
  async loadInspectionResults() {
    try {
      const userInfo = await this.ensureTeacher();
      if (!userInfo) return;
      const teacherId = userInfo._id || userInfo.id || userInfo.userId;
      if (!teacherId) return;
      
      console.log('调用云函数getTeacherStatistics，参数', { teacherId, timeRange: 'week' });
      
      const res = await wx.cloud.callFunction({
        name: 'getTeacherStatistics',
        data: { teacherId, timeRange: 'week' }
      });
      
      console.log('获取教师统计数据结果:', res);
      
      if (res.result && res.result.success) {
        const data = res.result.data;
        console.log('云函数返回的统计数据:', data);
        
        // 更新检查统计数据（无评分）
        this.setData({
          weeklyPendingRectifications: data.weeklyPendingRectifications || 0,
          weeklyRectifiedCount: data.weeklyRectifiedCount || 0,
          weeklyInspectedCount: data.weeklyInspectedCount || 0
        });
        
        console.log('更新后的检查统计数据', this.data.inspectionResults);
      } else {
        console.error('获取教师统计数据失败', res.result && res.result.message);
        wx.showToast({
          title: '获取统计数据失败',
          icon: 'error'
        });
      }
    } catch (error) {
      console.error('调用教师统计云函数失败', error);
      wx.showToast({
        title: '获取统计数据失败',
        icon: 'error'
      });
    }
  },

  // 格式化时间
  formatTime(date) {
    const dateUtils = require('../../../utils/date-utils');
    return dateUtils.formatRelativeTime(date);
  },

  // 查看问题详情（已移除）
  
  // 导航到问题管理（已移除）
  
  // 导航到学生管理
  navigateToStudents() {
    wx.navigateTo({
      url: '/pages/teacher/students/students'
    });
  },

  // 开始检查 - 与寝室检查页面的自主检查逻辑一致
  startInspection() {
    // 弹出操作菜单：自主查寝（单个寝室）/ 分配查寝任务
    wx.showActionSheet({
      itemList: ['自主查寝', '分配查寝任务'],
      success: (res) => {
        switch (res.tapIndex) {
          case 0:
            // 自主查寝：直接单个寝室
            this.showDormitoryInputDialog('routine', 'single');
            break;
          case 1:
            // 分配查寝任务
            this.assignInspectionTasks();
            break;
        }
      },
      fail: (err) => {
        console.error('显示操作选项失败', err);
      }
    });
  },

  // 显示寝室号输入弹窗
  showDormitoryInputDialog(type, scope) {
    wx.showModal({
      title: '输入寝室号',
      placeholderText: '请输入寝室号，如：39-101',
      editable: true,
      success: (res) => {
        if (res.confirm && res.content) {
          const dormitoryNumber = res.content.trim();
          if (dormitoryNumber) {
            wx.navigateTo({
              url: `/pages/teacher/inspection-execute/inspection-execute?type=${type}&scope=${scope}&dormitoryNumber=${dormitoryNumber}&allowAny=true&onlyResponsible=false`
            });
          } else {
            wx.showToast({
              title: '请输入有效的寝室号',
              icon: 'error'
            });
          }
        }
      }
    });
  },

  // 分配查寝任务
  assignInspectionTasks() {
    wx.navigateTo({
      url: '/pages/teacher/inspection-assign/inspection-assign'
    });
  },

  // 导航到寝室列表
  navigateToDormitoryList() {
    wx.navigateTo({
      url: '/pages/teacher/dormitory-list/dormitory-list'
    });
  },

  // 导航到学生管理
  navigateToStudentsList() {
    wx.navigateTo({
      url: '/pages/teacher/students/students'
    });
  },

  // 导航到数据统计
  navigateToStatistics() {
    wx.navigateTo({
      url: '/pages/teacher/statistics/statistics'
    });
  },
  
  // 导航到设置页面（标签修改）
  navigateToSettings() {
    wx.navigateTo({
      url: '/pages/teacher/dormitory-tags/dormitory-tags'
    });
  },

  // 导航到寝室检查页面
  navigateToDormitoryCheck() {
    wx.navigateTo({
      url: '/pages/teacher/inspection/inspection'
    });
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