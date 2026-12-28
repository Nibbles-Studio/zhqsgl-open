Page({
  data: {
    enrollmentYears: [],
    yearIndex: -1,
    selectedYear: '',
    preview: null,
    isLoadingYears: false,
    isPreviewing: false,
    isDeleting: false,
    confirmVisible: false,
    confirmText: '',
    deleteProgress: ''
  },

  onLoad() {
    this.loadEnrollmentYears();
  },

  async loadEnrollmentYears() {
    this.setData({ isLoadingYears: true });
    try {
      const response = await wx.cloud.callFunction({
        name: 'semesterPersonnelUpdate',
        data: { action: 'listYears' }
      });
      const result = response.result;
      if (!result || !result.success) throw new Error(result?.message || '获取入学年份失败');
      const enrollmentYears = result.data.enrollmentYears || [];
      this.setData({
        enrollmentYears,
        yearIndex: enrollmentYears.length ? 0 : -1,
        selectedYear: enrollmentYears[0] || ''
      });
    } catch (error) {
      wx.showToast({ title: error.message || '获取入学年份失败', icon: 'none' });
    } finally {
      this.setData({ isLoadingYears: false });
    }
  },

  onYearChange(e) {
    const yearIndex = Number(e.detail.value);
    this.setData({
      yearIndex,
      selectedYear: this.data.enrollmentYears[yearIndex] || '',
      preview: null
    });
  },

  async previewGraduates() {
    if (!this.data.selectedYear) {
      wx.showToast({ title: '没有可选择的入学年份', icon: 'none' });
      return;
    }
    this.setData({ isPreviewing: true, preview: null });
    try {
      const response = await wx.cloud.callFunction({
        name: 'semesterPersonnelUpdate',
        data: { action: 'preview', enrollmentYear: this.data.selectedYear }
      });
      const result = response.result;
      if (!result || !result.success) throw new Error(result?.message || '预览毕业班名单失败');
      this.setData({ preview: result.data });
    } catch (error) {
      wx.showToast({ title: error.message || '预览毕业班名单失败', icon: 'none' });
    } finally {
      this.setData({ isPreviewing: false });
    }
  },

  showDeleteDialog() {
    if (!this.data.preview || !this.data.preview.count) return;
    this.setData({ confirmVisible: true, confirmText: '' });
  },

  onConfirmTextChange(e) {
    this.setData({ confirmText: e.detail.value || '' });
  },

  closeConfirmDialog() {
    this.setData({ confirmVisible: false, confirmText: '' });
  },

  async deleteGraduates() {
    const expected = `删除${this.data.selectedYear}级学生`;
    if (this.data.confirmText !== expected) {
      this.setData({ confirmVisible: false, confirmText: '' });
      wx.showToast({ title: `请输入“${expected}”`, icon: 'none' });
      return;
    }

    this.setData({ confirmVisible: false, isDeleting: true, deleteProgress: '正在删除毕业班学生账号…' });
    try {
      let hasMore = true;
      let deletedCount = 0;
      while (hasMore) {
        const response = await wx.cloud.callFunction({
          name: 'semesterPersonnelUpdate',
          data: {
            action: 'deleteBatch',
            enrollmentYear: this.data.selectedYear,
            confirmation: expected
          }
        });
        const result = response.result;
        if (!result || !result.success) throw new Error(result?.message || '批量删除失败');
        deletedCount += result.data.deletedCount || 0;
        hasMore = result.data.hasMore;
        this.setData({ deleteProgress: `已删除 ${deletedCount} 名学生账号…` });
        if (hasMore && result.data.deletedCount === 0) throw new Error('本轮未删除记录，请检查数据后重试');
      }
      this.setData({ preview: null, deleteProgress: '' });
      wx.showModal({
        title: '毕业班账号清理完成',
        content: `已删除 ${deletedCount} 名 ${this.data.selectedYear} 级学生账号。`,
        showCancel: false,
        confirmText: '知道了'
      });
      await this.loadEnrollmentYears();
    } catch (error) {
      wx.showModal({ title: '删除未完成', content: error.message || '批量删除失败', showCancel: false });
      this.setData({ preview: null });
    } finally {
      this.setData({ isDeleting: false, deleteProgress: '' });
    }
  },

  goToStudentImport() {
    wx.navigateTo({ url: '/pages/admin/users/users?openImport=1' });
  },

  goBack() {
    wx.redirectTo({ url: '/pages/admin/semester-update/semester-update' });
  }
});
