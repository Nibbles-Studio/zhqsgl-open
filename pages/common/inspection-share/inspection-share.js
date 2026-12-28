// 检查详情分享页
Page({
  data: {
    inspectionId: '',
    inspectionDetail: null,
    loading: true
  },

  onLoad(options) {
    console.log('分享页面接收参数:', options);
    
    if (options.id) {
      this.setData({ inspectionId: options.id });
      this.loadInspectionDetail();
    } else {
      wx.showToast({
        title: '参数错误',
        icon: 'error'
      });
      setTimeout(() => {
        wx.navigateBack();
      }, 1500);
    }
  },

  // 返回主页
  goToHome() {
    wx.reLaunch({
      url: '/pages/login/login'
    });
  },

  // 加载检查详情
async loadInspectionDetail() {
    try {
      this.setData({ loading: true });
      console.log('🔍 分享页面：开始加载检查详情，ID:', this.data.inspectionId);
      
      const res = await wx.cloud.callFunction({
        name: 'getInspectionDetail',
        data: { id: this.data.inspectionId }
      });
      
      console.log('🔍 分享页面：云函数返回结果:', res);
      
       if (res.result && res.result.success) {
         const detail = res.result.data || {};
         console.log('🔍 分享页面：处理后的详情数据', detail);
         
         // 格式化时间显示         
         if (detail.inspectionTime) {
           detail.inspectionTimeFormatted = this.formatTimeForDisplay(detail.inspectionTime);
         }
         
         // 格式化整改截止时间
         if (detail.rectification && detail.rectification.deadline) {
           detail.rectification.deadlineFormatted = this.formatTimeForDisplay(detail.rectification.deadline);
         }
         
         // 格式化整改时间       
         if (detail.rectification && detail.rectification.rectificationTime) {
           detail.rectification.rectificationTimeFormatted = this.formatTimeForDisplay(detail.rectification.rectificationTime);
         }
         
         // 格式化审核时间         
         if (detail.rectification && detail.rectification.reviewedAt) {
           detail.rectification.reviewedAtFormatted = this.formatTimeForDisplay(detail.rectification.reviewedAt);
         }
         
         this.setData({
           inspectionDetail: {
             ...detail,
             inspectorDisplay: this.getInspectorLabel(detail)
           },
           loading: false
         });
       } else {
        throw new Error(res.result?.message || '获取检查详情失败');
      }
    } catch (error) {
      console.error('分享页面加载检查详情失败', error);
      this.setData({ loading: false, inspectionDetail: null });
      wx.showToast({
        title: '加载失败',
        icon: 'error'
      });
    }
   },

   // 格式化时间为UTC+8显示
   formatTimeForDisplay(timeStr) {
     if (!timeStr) return '暂无';
     
     try {
       let date;
       if (typeof timeStr === 'string') {
         date = new Date(timeStr);
       } else if (timeStr instanceof Date) {
         date = timeStr;
       } else {
         return '时间格式错误';
       }
       
       if (isNaN(date.getTime())) {
         return '时间格式错误';
       }
       
       // 转换为UTC+8时区（北京时间）
       const utc8Date = new Date(date.getTime() + (8 * 60 * 60 * 1000));
       
       // 获取UTC+8时间
       const year = utc8Date.getUTCFullYear();
       const month = String(utc8Date.getUTCMonth() + 1).padStart(2, '0');
       const day = String(utc8Date.getUTCDate()).padStart(2, '0');
       return `${year}/${month}/${day}`;
     } catch (error) {
       console.error('时间格式化失败', error);
       return '时间格式错误';
     }
   },

   getInspectorLabel(detail) {
    return detail && detail.isStudentInspector === false ? '辅导员' : '自理会成员';
  },

  // 预览照片
  previewPhoto(e) {
    const index = e.currentTarget.dataset.index;
    const photos = this.data.inspectionDetail.photos || [];
    const urls = photos.map(photo => photo.url || photo);
    
    wx.previewImage({
      current: urls[index],
      urls: urls
    });
  },

  // 预览整改照片
  previewRectificationPhoto(e) {
    const index = e.currentTarget.dataset.index;
    const photos = this.data.inspectionDetail.rectification.rectificationPhotos || [];
    const urls = photos.map(photo => photo.url || photo.fileID);
    
    wx.previewImage({
      current: urls[index],
      urls: urls
    });
  },

  // 分享功能
  onShareAppMessage() {
    const detail = this.data.inspectionDetail;
    if (!detail) {
      return {
        title: '寝室检查详详情',
        path: '/pages/login/login'
      };
    }

    // 构建分享标题
    let shareTitle = `${detail.dormitoryNumber} 寝室检查详情`;
    
    if (detail.issues && detail.issues.length > 0) {
      shareTitle += ` - 发现问题`;
      if (detail.issues.length > 3) {
        shareTitle += '等';
      }
    } else {
      shareTitle += ' - 检查通过';
    }

    return {
      title: shareTitle,
      path: `/pages/common/inspection-share/inspection-share?id=${this.data.inspectionId}`,
      imageUrl: detail.photos && detail.photos.length > 0 ? detail.photos[0].url || detail.photos[0] : ''
    };
  },

  // 分享到朋友圈
  onShareTimeline() {
    const detail = this.data.inspectionDetail;
    if (!detail) {
      return {
        title: '寝室检查详情',
        query: '',
        imageUrl: ''
      };
    }

    let shareTitle = `${detail.dormitoryNumber} 寝室检查详情`;
    
    if (detail.issues && detail.issues.length > 0) {
      shareTitle += ' - 发现问题';
    } else {
      shareTitle += ' - 检查通过';
    }

    return {
      title: shareTitle,
      query: `id=${this.data.inspectionId}`,
      imageUrl: detail.photos && detail.photos.length > 0 ? detail.photos[0].url || detail.photos[0] : ''
    };
  }
});
