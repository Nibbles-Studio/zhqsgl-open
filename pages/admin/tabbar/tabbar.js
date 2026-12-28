// 管理端底部导航栏 - TDesign规范版
Component({
  /**
   * 组件的属性列表
   */
  properties: {
    current: {
      type: String,
      value: 'dashboard'
    }
  },

  /**
   * 组件的初始数据
   */
  data: {
    currentTab: 'dashboard'
  },

  /**
   * 组件的生命周期
   */
  lifetimes: {
    attached() {
      this.setData({
        currentTab: this.properties.current
      });
    }
  },

  /**
   * 组件的方法列表
   */
  methods: {
    onChange(e) {
      const value = e.detail.value;
      this.setData({
        currentTab: value
      });
      
      // 根据选中的标签页进行页面跳转
      let url = '';
      switch (value) {
        case 'dashboard':
          url = '/pages/admin/dashboard/dashboard';
          break;
        case 'dormitories':
          url = '/pages/teacher/dormitory-list/dormitory-list?userRole=admin&viewAll=true';
          break;
        case 'problems':
          url = '/pages/admin/data-overview/data-overview';
          break;
        case 'profile':
          url = '/pages/admin/profile/profile';
          break;
        default:
          // 如果页面不存在，默认跳转到仪表盘
          url = '/pages/admin/dashboard/dashboard';
          break;
      }
      
      // 检查是否是当前页面，如果是则不跳转
      const currentPages = getCurrentPages();
      const currentPage = currentPages[currentPages.length - 1];
      if (currentPage && currentPage.route === url.substring(1)) {
        return;
      }
      
      wx.switchTab({
        url: url,
        fail: () => {
          // 如果不是 tabBar 页面，则使用 redirectTo
          wx.redirectTo({
            url: url,
            fail: (error) => {
              console.error('页面跳转失败:', error);
              // 如果跳转失败，尝试使用navigateTo
              wx.navigateTo({
                url: url,
                fail: (err) => {
                  console.error('页面跳转失败:', err);
                  // 显示提示
                  wx.showToast({
                    title: '页面跳转失败',
                    icon: 'none'
                  });
                }
              });
            }
          });
        }
      });
    }
  }
})