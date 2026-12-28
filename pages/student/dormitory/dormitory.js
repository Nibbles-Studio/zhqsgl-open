// pages/student/dormitory/dormitory.js - TDesign规范版
const app = getApp();
const session = require('../../../utils/session');

Page({
  data: {
    dormitoryInfo: {
      number: '',
      building: '',
      status: 'good',
      statusText: '正常'
    },
    members: [],
    inspections: [],
    rectifications: [], // 整改通知
    stats: {
      totalScore: 0,
      lastInspectionDate: '',
      problemCount: 0
    }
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
    wx.showLoading({ title: '加载数据...', mask: true });
    try {
      await this.loadDormitoryInfo(gen);
    } finally {
      if (this._alive !== false) wx.hideLoading();
    }
  },

  loadDormitoryInfo(gen) {
    return wx.cloud.callFunction({
      name: 'getDormitoryInfo',
      data: {}
    }).then((res) => {
        if (this._alive === false || gen !== this._gen) return;
        if (res.result && res.result.success) {
          // 从返回数据中提取寝室信息
          const dormData = res.result.data || {};
          
          // 处理检查记录，基于最新检查记录确定状态
          const inspections = dormData.inspections || [];
          const latestInspection = inspections.length > 0 ? inspections[0] : null;
          
          // 根据最新检查记录确定寝室状态（与教师端寝室列表页面保持一致）
          let status = 'good';
          let statusText = '正常';
          
          if (latestInspection) {
            // 判断是否有问题（与教师端逻辑一致）
            const issues = latestInspection.issues || latestInspection.problemTags || [];
            const hasIssues = Array.isArray(issues) && issues.length > 0;
            const approved = latestInspection.rectificationStatus === 'approved';
            const hasUnresolvedIssues = hasIssues && !approved;
            
            if (hasUnresolvedIssues) {
              // 有未解决的问题，显示违规状态
              status = 'warning';
              statusText = '违规';
            } else {
              // 无问题或已整改，显示正常状态
              status = 'good';
              statusText = '正常';
            }
          }
          
          const dormitoryInfo = {
            number: dormData.number || dormData.dormitory?.roomNumber || '',
            building: dormData.building || dormData.dormitory?.buildingName || '',
            college: dormData.college || '未设置学院',
            status: status,
            statusText: statusText,
            averageScore: dormData.averageScore || 0,
            lastInspectionDate: dormData.lastInspectionDate || '未知日期',
            problemCount: dormData.problemCount || 0,
            inspections: this.processInspectionsForDisplay(inspections),
            rectifications: this.generateRectificationsFromInspections(inspections)
          };
          
          this.setData({
            dormitoryInfo: dormitoryInfo
          });
          return this.loadMembers(gen);
        }
        wx.showToast({
          title: '获取寝室信息失败',
          icon: 'error'
        });
    }).catch(() => {
      if (this._alive === false || gen !== this._gen) return;
      wx.showToast({
        title: '网络错误',
        icon: 'none'
      });
    });
  },

  loadMembers(gen) {
    const { building, number } = this.data.dormitoryInfo;
    if (!building || !number || building === '未知楼栋' || number === '未分配') {
      this.setData({ members: [] });
      return Promise.resolve();
    }
    return wx.cloud.callFunction({
      name: 'getRoommates',
      data: {
        buildingName: building,
        roomNumber: number
      }
    }).then((res) => {
      if (this._alive === false || gen !== this._gen) return;
      const members = res.result && res.result.success && res.result.data ? (res.result.data.members || []) : [];
      this.setData({ members });
    }).catch(() => {
      if (this._alive === false || gen !== this._gen) return;
      this.setData({ members: [] });
    });
  },

  // 处理检查记录用于显示
  processInspectionsForDisplay(inspections) {
    if (!inspections || !Array.isArray(inspections)) {
      return [];
    }
    
    return inspections.map(inspection => {
      // 判断是否有问题
      const hasIssues = (inspection.issues && inspection.issues.length > 0) || 
                       (inspection.problemTags && inspection.problemTags.length > 0);

      const inspectorDisplay = this.getInspectorLabelForList(inspection);
      
      // 根据整改状态确定显示状态
      let statusText = '检查通过';
      let statusTheme = 'success';
      
      if (hasIssues) {
        if (inspection.rectificationStatus === 'approved') {
          statusText = '已整改';
          statusTheme = 'success';
        } else if (inspection.rectificationStatus === 'completed') {
          statusText = '待审核';
          statusTheme = 'primary';
        } else if (inspection.rectificationStatus === 'rejected') {
          statusText = '整改被驳回';
          statusTheme = 'danger';
        } else {
          statusText = '待整改';
          statusTheme = 'warning';
        }
      }
      
      return {
        ...inspection,
        hasIssues,
        statusText,
        statusTheme,
        inspectorDisplay,
        title: inspectorDisplay
      };
    });
  },

  // 基于检查记录生成整改通知
  generateRectificationsFromInspections(inspections) {
    if (!inspections || !Array.isArray(inspections)) {
      return [];
    }
    
    // 从检查记录中筛选出需要整改的记录
    return inspections
      .filter(inspection => {
        // 判断是否有问题
        const hasIssues = (inspection.issues && inspection.issues.length > 0) || 
                         (inspection.problemTags && inspection.problemTags.length > 0);
        
        // 只显示有问题的检查记录，且未完成整改的
        return hasIssues && inspection.rectificationStatus !== 'approved';
      })
      .map(inspection => {
        // 处理整改通知的显示状态
        let statusText = '待整改';
        let statusTheme = 'warning';

        const inspectorDisplay = this.getInspectorLabelForList(inspection);
        
        if (inspection.rectificationStatus === 'completed') {
          statusText = '待审核';
          statusTheme = 'primary';
        } else if (inspection.rectificationStatus === 'rejected') {
          statusText = '整改被驳回';
          statusTheme = 'danger';
        } else if (inspection.rectificationStatus === 'pending' || !inspection.rectificationStatus) {
          statusText = '待整改';
          statusTheme = 'warning';
        }
        
        return {
          id: inspection.id,
          title: `${inspectorDisplay}整改通知`,
          createTime: inspection.inspectionTime,
          status: inspection.rectificationStatus || 'pending',
          statusText,
          statusTheme,
          inspectionId: inspection.id, // 用于跳转到检查详情页面
          issues: inspection.issues || inspection.problemTags || [],
          inspectorDisplay
        };
      });
  },

  getInspectorLabelForList(inspection) {
    return inspection && inspection.isStudentInspector === false ? '辅导员' : '自理会查寝';
  },

  // 获取分数等级（保留用于其他地方）
  getScoreLevel(score) {
    if (score >= 95) return 'excellent'; // 95~100 五星
    if (score >= 90) return 'good';      // 90~95 四星
    if (score >= 85) return 'fair';      // 85~90 三星
    return 'poor'; // 85分以下二星
  },

  // 查看成员详情
  viewMemberDetail(e) {
    void e.currentTarget.dataset.member;
  },

  // 查看检查详情
  viewInspectionDetail(e) {
    const inspection = e.currentTarget.dataset.inspection;
    wx.navigateTo({
      url: `/pages/student/inspection-detail/inspection-detail?id=${inspection.id}`
    });
  },

  // 显示二维码
  showQRCode() {
    // 这里可以显示寝室二维码
    wx.showToast({
      title: '功能开发中',
      icon: 'none'
    });
  },

  // 报修
  reportProblem() {
    wx.showToast({ title: '功能已移除', icon: 'none' });
  },

  // 整改提醒
  rectificationReminder() {
    wx.showToast({
      title: '功能开发中',
      icon: 'none'
    });
  },

  // 查看历史
  viewHistory() {
    wx.navigateTo({
      url: '/pages/student/inspections/inspections'
    });
  },

  // 查看整改详情（跳转到对应的检查详情页面）
  viewRectificationDetail(e) {
    const rectification = e.currentTarget.dataset.rectification;
    
    // 如果有inspectionId，跳转到检查详情页
    if (rectification.inspectionId) {
      wx.navigateTo({
        url: `/pages/student/inspection-detail/inspection-detail?id=${rectification.inspectionId}`
      });
    } else {
      // 如果没有inspectionId，显示提示
      wx.showToast({
        title: '无法找到对应的检查记录',
        icon: 'none'
      });
    }
  },

  // 查看历史记录
  viewHistoryRecords(e) {
    if (e && typeof e.stopPropagation === 'function') e.stopPropagation();
    wx.navigateTo({
      url: '/pages/student/inspections/inspections?tab=all'
    });
  }
});
