const RESET_CONFIRMATION = '删除学期数据';

Page({
  data: {
    startDate: '',
    endDate: '',
    preview: { counts: {} },
    previewReady: false,
    isPreviewing: false,
    isDeleting: false,
    confirmVisible: false,
    confirmText: '',
    progress: 0,
    progressText: ''
  },

  onLoad() {
    const now = new Date();
    const currentYear = now.getFullYear();
    const academicStartYear = now.getMonth() >= 8 ? currentYear - 1 : currentYear - 2;
    this.setData({
      startDate: `${academicStartYear}-09-01`,
      endDate: `${academicStartYear + 1}-08-31`
    });
  },

  onStartDateChange(e) {
    this.setData({ startDate: e.detail.value, previewReady: false, preview: { counts: {} } });
  },

  onEndDateChange(e) {
    this.setData({ endDate: e.detail.value, previewReady: false, preview: { counts: {} } });
  },

  async previewData() {
    if (this.data.startDate > this.data.endDate) {
      wx.showToast({ title: '开始日期不能晚于结束日期', icon: 'none' });
      return;
    }

    this.setData({ isPreviewing: true, previewReady: false, preview: { counts: {} } });
    try {
      const counts = {};
      for (const collection of ['inspection_stu', 'inspections', 'rectifications', 'problems']) {
        const response = await wx.cloud.callFunction({
          name: 'semesterDataReset',
          data: { action: 'preview', collection, startDate: this.data.startDate, endDate: this.data.endDate }
        });
        const result = response.result;
        if (!result || !result.success) throw new Error(result?.message || '预览失败');
        counts[collection] = result.data.count;
        this.setData({ preview: { counts } });
      }
      this.setData({ preview: { counts }, previewReady: true });
    } catch (error) {
      wx.showToast({ title: error.message || '预览失败', icon: 'none' });
    } finally {
      this.setData({ isPreviewing: false });
    }
  },

  showConfirmDialog() {
    if (!this.data.previewReady) return;
    this.setData({ confirmText: '', confirmVisible: true });
  },

  onConfirmTextChange(e) {
    this.setData({ confirmText: e.detail.value || '' });
  },

  closeConfirmDialog() {
    this.setData({ confirmVisible: false, confirmText: '' });
  },

  async executeCleanup() {
    this.setData({ confirmVisible: false });
    if (this.data.confirmText !== RESET_CONFIRMATION) {
      this.setData({ confirmText: '' });
      wx.showToast({ title: `请输入“${RESET_CONFIRMATION}”`, icon: 'none' });
      return;
    }

    this.setData({
      confirmVisible: false,
      isDeleting: true,
      progress: 10,
      progressText: '正在核对权限和数据…'
    });

    try {
      const totals = { ...this.data.preview.counts };
      const collections = ['inspection_stu', 'inspections', 'rectifications', 'problems'];
      const deleted = { inspection_stu: 0, inspections: 0, rectifications: 0, problems: 0, cloudFiles: 0 };
      let failedCloudFiles = 0;
      const totalRecords = Object.values(totals).reduce((sum, count) => sum + count, 0);
      let deletedRecords = 0;

      for (const collection of collections) {
        let hasMore = true;
        while (hasMore) {
          const response = await wx.cloud.callFunction({
            name: 'semesterDataReset',
            data: {
              action: 'execute',
              collection,
              startDate: this.data.startDate,
              endDate: this.data.endDate,
              confirmation: RESET_CONFIRMATION
            }
          });
          const result = response.result;
          if (!result || !result.success) throw new Error(result?.message || '清理失败');

          const batchDeleted = result.data.deleted[collection] || 0;
          deleted[collection] += batchDeleted;
          deleted.cloudFiles += result.data.deleted.cloudFiles || 0;
          deletedRecords += batchDeleted;
          failedCloudFiles += result.data.failedCloudFiles || 0;
          hasMore = result.data.hasMore;

          const progress = totalRecords > 0 ? Math.min(99, Math.floor((deletedRecords / totalRecords) * 100)) : 90;
          this.setData({
            progress,
            progressText: `已删除 ${deletedRecords} / ${totalRecords} 条记录，正在继续…`
          });
          if (hasMore && batchDeleted === 0) {
            throw new Error('本轮没有删除任何记录，请检查集合权限或数据状态后重试。');
          }
        }
      }

      this.setData({
        progress: 100,
        progressText: '清理完成',
        preview: { counts: {} },
        previewReady: false
      });
      wx.showModal({
        title: '学期数据清理完成',
        content: `已删除查寝任务 ${deleted.inspection_stu} 条、查寝记录 ${deleted.inspections} 条、整改记录 ${deleted.rectifications} 条、问题记录 ${deleted.problems} 条；删除云存储图片 ${deleted.cloudFiles} 个。${failedCloudFiles ? `另有 ${failedCloudFiles} 个图片文件删除失败。` : ''}`,
        showCancel: false,
        confirmText: '知道了'
      });
    } catch (error) {
      wx.showModal({ title: '清理未完成', content: error.message || '清理失败，请重新预览后再试。', showCancel: false });
      this.setData({ previewReady: false });
    } finally {
      this.setData({ isDeleting: false });
    }
  },

  goBack() {
    wx.redirectTo({ url: '/pages/admin/semester-update/semester-update' });
  }
});
