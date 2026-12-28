// 学生端检查记录列表页
const app = getApp();
const session = require('../../../utils/session');

Page({
  data: {
    activeTab: 'all',
    inspections: [],
    loading: true
  },

  onLoad(options) {
    this._alive = true;
    this._skipShow = true;
    if (options && options.tab) {
      this.setData({ activeTab: options.tab });
    }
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
    await this.loadInspections(this.data.activeTab, gen);
  },

  onTabChange(e) {
    const activeTab = e.detail.value;
    this.setData({ activeTab });
    return this.bootstrap();
  },

  loadInspections(tabValue, gen) {
    const tab = tabValue || this.data.activeTab || 'all';
    this.setData({ loading: true });
    return wx.cloud.callFunction({
      name: 'getDormitoryInfo',
      data: {}
    }).then((res) => {
        if (this._alive === false || (gen && gen !== this._gen)) return;
        if (res.result && res.result.success) {
          const payload = res.result.data || {};
          let inspections = payload.inspections || [];
            
            // 根据标签页筛选数据
            if (tab === 'pending') {
              // 待整改：有问题的记录且整改状态不是approved
              inspections = inspections.filter(item => {
                // 有问题：issues字段不为空
                const hasIssues = item.issues && item.issues.length > 0;
                // 整改状态不是approved
                const notApproved = item.rectificationStatus !== 'approved';
                return hasIssues && notApproved;
              });
            } else if (tab === 'resolved') {
              // 已整改：没有问题（issues为空且status为completed）或整改状态是approved
              inspections = inspections.filter(item => {
                // 没有问题：issues字段为空且status字段为completed
                const noIssues = (!item.issues || item.issues.length === 0) && item.status === 'completed';
                // 整改状态是approved
                const isApproved = item.rectificationStatus === 'approved';
                return noIssues || isApproved;
              });
            }
            
            const processedInspections = this.processInspections(inspections);
            this.setData({
              inspections: processedInspections,
              loading: false
            });
          } else {
            this.setData({
              loading: false,
              inspections: []
            });
            wx.showToast({
              title: '获取检查记录失败',
              icon: 'error'
            });
          }
    }).catch(() => {
      if (this._alive === false || (gen && gen !== this._gen)) return;
      this.setData({
        loading: false,
        inspections: []
      });
      wx.showToast({
        title: '获取检查记录失败',
        icon: 'error'
      });
    });
  },

  // 统一的时间格式化方法
  formatTimeForDisplay(date) {
    const dateUtils = require('../../../utils/date-utils');
    return dateUtils.formatTimeForDisplay(date);
  },

  // 获取分数等级
  getScoreLevel(score) {
    if (score >= 95) return 'excellent'; // 95~100 五星
    if (score >= 90) return 'good';      // 90~95 四星
    if (score >= 85) return 'fair';      // 85~90 三星
    return 'poor'; // 85分以下二星
  },

  // 处理检查记录数据
  processInspections(data) {
    return data.map(item => {
      // 格式化时间
      let formattedTime = '未知时间';
      if (item.inspectionTime) {
        formattedTime = this.formatTimeForDisplay(item.inspectionTime);
      }

      // 判断是否有问题
      const hasIssues = (item.issues && item.issues.length > 0) || (item.problemTags && item.problemTags.length > 0);

      const inspectorDisplay = this.getInspectorLabelForHistory(item);

      // 根据整改记录的状态设置标签
      let statusText = '检查通过';
      let status = 'completed';
      if (hasIssues) {
        if (item.rectificationStatus === 'approved') {
          // 整改已通过审核
          statusText = '已整改';
          status = 'resolved';
        } else if (item.rectificationStatus === 'rejected') {
          // 整改被驳回
          statusText = '整改被驳回';
          status = 'pending';
        } else if (item.rectificationStatus === 'completed') {
          // 学生已提交整改，等待审核
          statusText = '待审核';
          status = 'pending';
        } else {
          // 未提交整改
          statusText = '待整改';
          status = 'pending';
        }
      }

      return {
        ...item,
        hasIssues,
        status: status,
        statusText: statusText,
        inspectorDisplay,
        title: `${inspectorDisplay}检查`,
        inspectionTime: formattedTime
      };
    });
  },

  getInspectorLabelForHistory(item) {
    return item && item.isStudentInspector === false ? '辅导员' : '自理会成员';
  },

  // 查看检查详情
  viewInspectionDetail(e) {
    const id = e.currentTarget.dataset.id;
    wx.navigateTo({
      url: `/pages/student/inspection-detail/inspection-detail?id=${id}`
    });
  },

  // 分享
  onShareAppMessage() {
    return {
      title: '寝室检查记录',
      path: '/pages/login/login'
    };
  },

  // 返回上一页
  goBack() {
    wx.navigateBack();
  }
});
