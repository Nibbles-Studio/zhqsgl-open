Page({
  goToInspectionCleanup() {
    wx.navigateTo({ url: '/pages/admin/semester-reset/semester-reset' });
  },

  goToPersonnelUpdate() {
    wx.navigateTo({ url: '/pages/admin/semester-personnel/semester-personnel' });
  },

  goToDormitoryUpdate() {
    wx.navigateTo({ url: '/pages/admin/batch-update/batch-update?tab=dormitory&fromSemesterUpdate=1' });
  },

  goBack() {
    wx.navigateBack();
  }
});
