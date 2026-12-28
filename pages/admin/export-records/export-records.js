// 管理端 - 批量导出 - TDesign规范版
Page({
  data: {
    // 日期范围选择
    datePickerVisible: false,
    datePickerTab: 'quick',
    dateRangeValue: [],
    dateRange: '',
    customStartDate: '',
    customEndDate: '',
    today: '',
    
    // 导出状态
    exporting: false,
    exportProgress: 0
  },

  onLoad() {
    // 页面加载时的初始化逻辑
    const today = new Date();
    const format = (d) => {
      const y = d.getFullYear();
      const m = String(d.getMonth() + 1).padStart(2, '0');
      const day = String(d.getDate()).padStart(2, '0');
      return `${y}-${m}-${day}`;
    };
    
    // 设置默认时间范围为今天
    const todayStr = format(today);
    this.setData({ 
      today: todayStr,
      dateRangeValue: [todayStr, todayStr],
      dateRange: `${todayStr} 至 ${todayStr}`
    });
  },

  // 快捷日期范围
  setQuickRange(e) {
    const type = e.currentTarget.dataset.range;
    const today = new Date();
    const format = (d) => {
      const y = d.getFullYear();
      const m = String(d.getMonth() + 1).padStart(2, '0');
      const day = String(d.getDate()).padStart(2, '0');
      return `${y}-${m}-${day}`;
    };
    let start, end;
    switch (type) {
      case 'today':
        start = end = format(today);
        break;
      case '7d':
        end = format(today);
        start = format(new Date(today.getTime() - 6 * 24 * 60 * 60 * 1000));
        break;
      case '30d':
        end = format(today);
        start = format(new Date(today.getTime() - 29 * 24 * 60 * 60 * 1000));
        break;
      case 'thisMonth':
        end = format(today);
        start = format(new Date(today.getFullYear(), today.getMonth(), 1));
        break;
      default:
        return;
    }
    this.setData({
      dateRangeValue: [start, end],
      dateRange: `${start} 至 ${end}`,
      datePickerVisible: false
    });
  },

  // 返回上一页
  onBack() {
    wx.navigateBack();
  },

  // 显示日期选择器
  showDatePicker() {
    this.setData({
      datePickerVisible: true
    });
  },

  // 日期选择器可见性变化
  onDatePickerVisibleChange(e) {
    if (!e.detail.visible) {
      this.setData({
        datePickerVisible: false
      });
    }
  },

  onDatePickerTabChange(e) {
    this.setData({ datePickerTab: e.detail.value });
  },

  // 自定义日期选择
  onCustomStartChange(e) {
    this.setData({ customStartDate: e.detail.value });
  },
  onCustomEndChange(e) {
    this.setData({ customEndDate: e.detail.value });
  },
  resetCustomRange() {
    this.setData({ customStartDate: '', customEndDate: '' });
  },
  applyCustomRange() {
    const { customStartDate, customEndDate } = this.data;
    if (!customStartDate || !customEndDate) {
      wx.showToast({
        title: '请选择开始和结束日期',
        icon: 'none'
      });
      return;
    }
    this.setData({
      dateRangeValue: [customStartDate, customEndDate],
      dateRange: `${customStartDate} 至 ${customEndDate}`,
      datePickerVisible: false
    });
  },

  // 日期范围变化
  onDateRangeChange(e) {
    this.setData({
      dateRangeValue: e.detail.value
    });
  },

  // 取消日期选择
  cancelDatePicker() {
    this.setData({
      datePickerVisible: false
    });
  },

  // 确认日期选择
  confirmDatePicker() {
    const [start, end] = this.data.dateRangeValue;
    this.setData({
      dateRange: `${start} 至 ${end}`,
      datePickerVisible: false
    });
  },

  // 预览导出的文件（使用微信原生API）
  async previewExportedFile(fileUrl, recordCount) {
    wx.showLoading({ title: '准备预览...' });
    
    try {
      // 下载文件到本地
      const downloadRes = await wx.cloud.downloadFile({
        fileID: fileUrl
      });
      
      wx.hideLoading();
      
      // 使用微信原生文件预览（右上角自动显示"..."菜单）
      wx.openDocument({
        filePath: downloadRes.tempFilePath,
        fileType: 'xlsx',
        showMenu: true, // 显示右上角菜单（转发、收藏、保存到文件等）
        success: () => {
          console.log('✅ 文件预览成功，记录数:', recordCount);
          
          // 预览成功后显示提示
          setTimeout(() => {
            wx.showToast({
              title: `已导出${recordCount}条记录`,
              icon: 'success',
              duration: 2000
            });
          }, 500);
        },
        fail: (err) => {
          console.error('❌ 文件预览失败:', err);
          
          wx.showModal({
            title: '预览失败',
            content: `已成功导出 ${recordCount} 条记录\n\n但无法预览文件，请稍后重试`,
            showCancel: false,
            confirmText: '知道了'
          });
        }
      });
    } catch (error) {
      wx.hideLoading();
      console.error('❌ 下载文件失败:', error);
      
      wx.showModal({
        title: '操作失败',
        content: '文件下载失败，请检查网络后重试',
        showCancel: false,
        confirmText: '知道了'
      });
    }
  },

  // 导出Excel
  async exportExcel() {
    if (this.data.exporting) {
      return;
    }

    const { dateRange } = this.data;
    if (!dateRange) {
      wx.showToast({
        title: '请选择时间范围',
        icon: 'none'
      });
      return;
    }

    const dateRangeArray = dateRange.split(' 至 ');
    
    wx.showModal({
      title: '确认导出',
      content: `确定要导出 ${dateRange} 的查寝记录吗？`,
      success: async (res) => {
        if (res.confirm) {
          this.setData({ exporting: true, exportProgress: 0 });
          
          wx.showLoading({
            title: '正在导出...',
            mask: true
          });

          try {
            const result = await wx.cloud.callFunction({
              name: 'exportInspectionRecords',
              data: {
                dateRange: dateRangeArray
              }
            });

            wx.hideLoading();
            this.setData({ exporting: false, exportProgress: 100 });

            if (result.result && result.result.success) {
              const { fileUrl, recordCount } = result.result.data;
              
              // 直接预览文件（利用微信原生API的右上角菜单功能）
              this.previewExportedFile(fileUrl, recordCount);
            } else {
              wx.showToast({
                title: result.result?.message || '导出失败',
                icon: 'error'
              });
            }
          } catch (error) {
            wx.hideLoading();
            this.setData({ exporting: false });
            console.error('导出失败:', error);
            wx.showToast({
              title: '导出失败',
              icon: 'error'
            });
          }
        }
      }
    });
  }
});

