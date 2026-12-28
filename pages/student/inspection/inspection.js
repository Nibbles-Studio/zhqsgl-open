// 学生端检查情况页面
const app = getApp();
const session = require('../../../utils/session');
const { appName } = require('../../../config/app-info');

Page({
  data: {
    currentTab: 'recent', // recent, rectification, history
    loading: false,
    userInfo: {},
    
    // 检查记录数据
    recentInspections: [],
    rectificationList: [],
    historyInspections: [],
    
    // 统计数据
    statistics: {
      totalInspections: 0,
      avgScore: 0,
      pendingRectifications: 0,
      completedRectifications: 0
    },
    
    // 整改表单
    showRectificationDialog: false,
    currentRectification: null,
    rectificationForm: {
      inspectionId: '',
      description: '',
      photos: [],
      completedTime: ''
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
    this.setData({ userInfo: session.toPublicUser(actor) || {} });
    await Promise.all([
      this.loadInspectionData(gen),
      this.loadStatistics(gen)
    ]);
  },

  // 加载检查数据
  async loadInspectionData(gen) {
    try {
      this.setData({ loading: true });

      const res = await wx.cloud.callFunction({
        name: 'getStudentInspections',
        data: {}
      });
      if (this._alive === false || (gen && gen !== this._gen)) return;

      if (res.result && res.result.success) {
        const data = res.result.data || {};
        this.setData({
          recentInspections: this.decorateInspectionList(data.recentInspections || []),
          rectificationList: this.decorateInspectionList(data.rectificationList || []),
          historyInspections: this.decorateInspectionList(data.historyInspections || []),
          loading: false
        });
      } else {
        throw new Error(res.result?.message || '获取检查数据失败');
      }
    } catch (error) {
      console.error('加载检查数据失败:', error);
      this.setData({ loading: false });
      wx.showToast({
        title: '加载失败',
        icon: 'error'
      });
    }
  },

  decorateInspectionList(list) {
    if (!Array.isArray(list)) return [];
    return list.map(item => ({
      ...item,
      inspectorDisplay: this.getInspectorLabel(item)
    }));
  },

  getInspectorLabel(item) {
    return item && item.isStudentInspector === false ? '辅导员' : '自理会成员';
  },

  // 加载统计数据
  async loadStatistics(gen) {
    try {
      const res = await wx.cloud.callFunction({
        name: 'getStudentInspectionStats',
        data: {}
      });
      if (this._alive === false || (gen && gen !== this._gen)) return;

      if (res.result && res.result.success) {
        this.setData({ 
          statistics: res.result.data 
        });
      } else {
        throw new Error(res.result?.message || '获取统计数据失败');
      }
    } catch (error) {
      console.error('加载统计数据失败:', error);
      // 设置默认统计数据
      this.setData({
        statistics: {
          totalInspections: 0,
          avgScore: 0,
          pendingRectifications: 0,
          completedRectifications: 0
        }
      });
    }
  },

  // 切换标签页
  switchTab(e) {
    const tab = e.currentTarget.dataset.tab;
    this.setData({ currentTab: tab });
  },

  // 查看检查详情
  viewInspectionDetail(e) {
    const inspection = e.currentTarget.dataset.inspection;
    wx.navigateTo({
      url: `/pages/student/inspection-detail/inspection-detail?id=${inspection.id}`
    });
  },

  // 开始整改
  startRectification(e) {
    const rectification = e.currentTarget.dataset.rectification;
    
    this.setData({
      showRectificationDialog: true,
      currentRectification: rectification,
      'rectificationForm.inspectionId': rectification.inspectionId,
      'rectificationForm.description': rectification.description || '',
      'rectificationForm.photos': rectification.photos || []
    });
  },

  // 查看整改详情
  viewRectificationDetail(e) {
    const rectification = e.currentTarget.dataset.rectification;
    wx.navigateTo({
      url: `/pages/teacher/inspection-detail/inspection-detail?id=${rectification.id}`
    });
  },

  // 跳转到整改记录页面
  goToRectificationHistory() {
    wx.navigateTo({
      url: '/pages/student/rectification-history/rectification-history'
    });
  },

  // 整改描述输入
  onRectificationDescriptionChange(e) {
    this.setData({
      'rectificationForm.description': e.detail.value
    });
  },

  // 上传整改照片
  uploadRectificationPhoto() {
    wx.chooseMedia({
      count: 9 - this.data.rectificationForm.photos.length,
      mediaType: ['image'],
      sourceType: ['album', 'camera'],
      success: (res) => {
        const photos = [...this.data.rectificationForm.photos, ...res.tempFiles];
        this.setData({
          'rectificationForm.photos': photos
        });
      }
    });
  },

  // 删除整改照片
  deleteRectificationPhoto(e) {
    const index = e.currentTarget.dataset.index;
    const photos = [...this.data.rectificationForm.photos];
    photos.splice(index, 1);
    this.setData({
      'rectificationForm.photos': photos
    });
  },

  // 预览整改照片
  previewRectificationPhoto(e) {
    const index = e.currentTarget.dataset.index;
    const urls = this.data.rectificationForm.photos.map(photo => photo.tempFilePath || photo.url);
    wx.previewImage({
      current: urls[index],
      urls: urls
    });
  },

  // 提交整改
  async submitRectification() {
    const current = this.data.currentRectification || {};
    const source = this.data.rectificationForm || {};
    const description = typeof source.description === 'string' ? source.description : '';
    const photos = Array.isArray(source.photos) ? source.photos : [];
    const inspectionId = source.inspectionId || current.inspectionId || current.id || '';
    if (!String(inspectionId).trim()) {
      wx.showToast({ title: '缺少检查记录', icon: 'none' });
      return;
    }
    if (!description.trim()) {
      wx.showToast({ title: '请填写整改说明', icon: 'error' });
      return;
    }
    if (photos.length === 0) {
      wx.showToast({ title: '请上传整改照片', icon: 'error' });
      return;
    }

    wx.showLoading({ title: '提交中...' });
    try {
      const photoIds = [];
      for (const photo of photos) {
        const localPath = session.localPhotoPath(photo);
        if (localPath) {
          const uploaded = await wx.cloud.uploadFile({
            cloudPath: `rectifications/${Date.now()}_${Math.random().toString(36).slice(2, 10)}.jpg`,
            filePath: localPath
          });
          const fileID = uploaded && uploaded.fileID;
          if (!session.cloudFileId(fileID)) throw new Error('照片上传失败');
          photoIds.push(fileID);
          continue;
        }
        const ready = session.cloudFileId(photo);
        if (ready) photoIds.push(ready);
      }
      const built = session.buildRectificationRequest({
        inspectionId,
        description,
        completedTime: source.completedTime
      }, photoIds);
      if (!built.ok) {
        wx.hideLoading();
        wx.showToast({ title: built.message, icon: 'none' });
        return;
      }
      const res = await wx.cloud.callFunction({
        name: 'submitRectification',
        data: built.data
      });
      const result = res && res.result;
      if (!result || result.success !== true) {
        wx.hideLoading();
        wx.showToast({
          title: (result && result.message) || '提交失败',
          icon: 'none'
        });
        return;
      }
      wx.hideLoading();
      wx.showToast({ title: '提交成功', icon: 'success' });
      this.setData({ showRectificationDialog: false });
      this.loadInspectionData(this._gen);
    } catch (error) {
      wx.hideLoading();
      wx.showToast({ title: '提交失败', icon: 'none' });
    }
  },

  // 取消整改
  cancelRectification() {
    wx.showModal({
      title: '确认取消',
      content: '取消后当前填写的内容将丢失，确定要取消吗？',
      success: (res) => {
        if (res.confirm) {
          this.setData({ showRectificationDialog: false });
        }
      }
    });
  },

  // 下拉刷新
  onPullDownRefresh() {
    Promise.resolve(this.bootstrap()).finally(() => {
      wx.stopPullDownRefresh();
    });
  },

  // 分享
  onShareAppMessage() {
    return {
      title: `寝室检查情况 - ${appName}`,
      path: '/pages/login/login'
    };
  }
});