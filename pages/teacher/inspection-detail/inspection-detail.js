// 检查详情页面
const app = getApp();

Page({
  data: {
    inspectionId: '',
    inspectionDetail: null,
    loading: true,
    showPhotoPreview: false,
    previewIndex: 0,
    showEditDialog: false,
    // 新增：审核与提交整改弹窗与表单
    showReviewDialog: false,
    reviewForm: { status: 'approved', notes: '' },
    showRectificationDialog: false,
    rectificationForm: { content: '', photos: [] },
    userRole: '',
    editForm: {
      overallNotes: '',
      issues: []
    },
    // 照片编辑相关
    showPhotoEditDialog: false,
    editingPhotos: [],
    // 总体备注编辑相关
    showNotesEditDialog: false,
    editingNotes: ''
  },

  // 统一的时间格式化方法
  formatTimeForDisplay(date) {
    const dateUtils = require('../../../utils/date-utils');
    return dateUtils.formatTimeForDisplay(date);
  },

  onLoad(options) {
    if (options.id) {
      this.setData({ inspectionId: options.id });
      const userInfo = app.globalData.userInfo || wx.getStorageSync('userInfo') || {};
      console.log('🔍 教师端检查详情页面：初始化用户信息:', userInfo);
      
      // 统一将老师识别为 teacher
      let role = userInfo.role || '';
      if (role === 'admin' || role === 'counselor' || role === 'teacher_admin') role = 'teacher';
      
      // 确保用户信息有有效的ID字段
      if (userInfo._id && !userInfo.id) {
        userInfo.id = userInfo._id;
      }
      
      // 如果用户信息不完整，尝试刷新
      if (!userInfo.id && !userInfo._id) {
        console.warn('🔍 教师端检查详情页面：用户信息不完整，尝试刷新');
        this.refreshUserInfo();
      }
      
      this.setData({ 
        userRole: role,
        userInfo: userInfo
      });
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

  // 加载检查详情
  async loadInspectionDetail() {
    try {
      this.setData({ loading: true });
      
      console.log('🔍 教师端检查详情页面：开始加载检查详情，ID:', this.data.inspectionId);
      console.log('🔍 教师端检查详情页面：ID类型:', typeof this.data.inspectionId);
      console.log('🔍 教师端检查详情页面：ID长度:', this.data.inspectionId ? this.data.inspectionId.length : 'null');
      
      const res = await wx.cloud.callFunction({
        name: 'getInspectionDetail',
        data: { id: this.data.inspectionId }
      });
      
      console.log('🔍 教师端检查详情页面：云函数返回结果:', res);
      
      if (res.result && res.result.success) {
        const detail = res.result.data || {};
        // 容错，确保数组字段存在
        detail.studentNames = Array.isArray(detail.studentNames) ? detail.studentNames : [];
        detail.issues = Array.isArray(detail.issues) ? detail.issues : [];
        detail.photos = Array.isArray(detail.photos) ? detail.photos : [];
        detail.history = Array.isArray(detail.history) ? detail.history : [];
        // 兼容整改对象字段
        if (detail.rectification === undefined && detail.rectificationDetail) {
          detail.rectification = detail.rectificationDetail;
        }
        // 格式化时间显示
        if (detail.inspectionTime) {
          detail.inspectionTimeFormatted = this.formatTimeForDisplay(new Date(detail.inspectionTime));
        }
        
        // 格式化整改截止时间
        if (detail.rectification && detail.rectification.deadline) {
          console.log('🔍 原始整改截止时间:', detail.rectification.deadline);
          console.log('🔍 整改截止时间类型:', typeof detail.rectification.deadline);
          const formattedDeadline = this.formatTimeForDisplay(new Date(detail.rectification.deadline));
          console.log('🔍 格式化后的整改截止时间:', formattedDeadline);
          detail.rectification.deadlineFormatted = formattedDeadline;
        } else {
          console.log('🔍 没有整改截止时间数据');
          if (detail.rectification) {
            console.log('🔍 整改信息存在，但deadline字段:', detail.rectification.deadline);
          } else {
            console.log('🔍 整改信息不存在');
          }
        }
        
        // 格式化历史记录时间
        if (detail.history && detail.history.length > 0) {
          detail.history = detail.history.map(item => ({
            ...item,
            dateFormatted: this.formatTimeForDisplay(item.date)
          }));
        }
        
        console.log('🔍 教师端检查详情页面：处理后的详情数据:', detail);
        console.log('🔍 教师端检查详情页面：整改信息:', detail.rectification);
        console.log('🔍 教师端检查详情页面：问题列表:', detail.issues);
        
        // 详细输出整改信息
        if (detail.rectification) {
          console.log('🔍 整改状态:', detail.rectification.status);
          console.log('🔍 整改内容:', detail.rectification.rectificationContent);
          console.log('🔍 整改照片:', detail.rectification.rectificationPhotos);
          console.log('🔍 提交时间:', detail.rectification.rectificationTimeFormatted);
          console.log('🔍 审核备注:', detail.rectification.reviewNotes);
        }
        
        this.setData({
          inspectionDetail: detail,
          'editForm.overallNotes': detail.overallNotes,
          'editForm.issues': detail.issues,
          loading: false
        });
        
        console.log('🔍 教师端检查详情页面：页面数据设置完成');
      } else {
        throw new Error(res.result.message);
      }
    } catch (error) {
      console.error('加载检查详情失败:', error);
      this.setData({ loading: false, inspectionDetail: null });
      wx.showToast({
        title: '加载失败',
        icon: 'error'
      });
    }
  },

  // 预览照片
  previewPhoto(e) {
    const index = e.currentTarget.dataset.index;
    const urls = this.data.inspectionDetail.photos.map(photo => photo.url);
    wx.previewImage({
      current: urls[index],
      urls: urls
    });
  },

  // 编辑检查记录
  editInspection() {
    this.setData({ showEditDialog: true });
  },

  // 审核弹窗逻辑（搬迁）
  startReview() {
    this.setData({ showReviewDialog: true, 'reviewForm.status': 'approved', 'reviewForm.notes': '' });
  },
  selectApproved() { this.setData({ 'reviewForm.status': 'approved' }); },
  selectRejected() { this.setData({ 'reviewForm.status': 'rejected' }); },
  onReviewNotesChange(e) { this.setData({ 'reviewForm.notes': e.detail.value }); },
  cancelReview() { this.setData({ showReviewDialog: false }); },

  // 学生端提交整改（搬迁）
  showRectificationDialog() { this.setData({ showRectificationDialog: true }); },
  closeRectificationDialog() { this.setData({ showRectificationDialog: false }); },
  onRectificationContentChange(e) { this.setData({ 'rectificationForm.content': e.detail.value }); },
  addRectificationPhoto() {
    wx.chooseImage({ count: 9 - this.data.rectificationForm.photos.length, sizeType: ['compressed'], sourceType: ['album','camera'],
      success: (res) => {
        const files = res.tempFilePaths.map(p => ({ url: p }));
        this.setData({ 'rectificationForm.photos': [...this.data.rectificationForm.photos, ...files] });
      }
    });
  },
  deleteRectificationPhoto(e) {
    const idx = e.currentTarget.dataset.index;
    const photos = [...this.data.rectificationForm.photos];
    photos.splice(idx, 1);
    this.setData({ 'rectificationForm.photos': photos });
  },
  async submitRectificationInDetail() {
    const form = this.data.rectificationForm;
    if (!form.content || form.content.trim() === '') { wx.showToast({ title: '请输入整改说明', icon: 'none' }); return; }
    try {
      wx.showLoading({ title: '提交中...' });
      // 上传照片
      const fileIDs = [];
      for (const p of form.photos) {
        const filePath = p.url || p;
        const r = await wx.cloud.uploadFile({ cloudPath: `rectification_photos/${Date.now()}_${Math.random().toString(36).slice(2)}.jpg`, filePath });
        fileIDs.push(r.fileID);
      }
      const res = await wx.cloud.callFunction({
        name: 'submitRectification',
        data: { inspectionId: this.data.inspectionId, content: form.content, photos: fileIDs, time: new Date().toISOString() }
      });
      wx.hideLoading();
      if (res.result && res.result.success) {
        wx.showToast({ title: '提交成功', icon: 'success' });
        this.setData({ showRectificationDialog: false, rectificationForm: { content: '', photos: [] } });
        this.loadInspectionDetail();
      } else { throw new Error(res.result?.message || '提交失败'); }
    } catch (err) {
      wx.hideLoading();
      wx.showToast({ title: err.message || '提交失败', icon: 'none' });
    }
  },

  // 取消编辑
  cancelEdit() {
    this.setData({ 
      showEditDialog: false,
      'editForm.overallNotes': this.data.inspectionDetail.overallNotes,
      'editForm.issues': this.data.inspectionDetail.issues
    });
  },

  // 保存编辑
  async saveEdit() {
    try {
      wx.showLoading({ title: '保存中...' });
      
      const res = await wx.cloud.callFunction({
        name: 'updateInspectionDetail',
        data: {
          inspectionId: this.data.inspectionId,
          overallNotes: this.data.editForm.overallNotes,
          issues: this.data.editForm.issues
        }
      });
      
      wx.hideLoading();
      
      if (res.result.success) {
        // 更新本地数据
        const updatedDetail = {
          ...this.data.inspectionDetail,
          overallNotes: this.data.editForm.overallNotes,
          issues: this.data.editForm.issues
        };
        
        this.setData({
          inspectionDetail: updatedDetail,
          showEditDialog: false
        });
        
        wx.showToast({
          title: '保存成功',
          icon: 'success'
        });
      } else {
        throw new Error(res.result.message);
      }
    } catch (error) {
      wx.hideLoading();
      console.error('保存编辑失败:', error);
      wx.showToast({
        title: '保存失败',
        icon: 'error'
      });
    }
  },

  // 编辑表单输入
  onEditFormChange(e) {
    const field = e.currentTarget.dataset.field;
    const value = e.detail.value;
    this.setData({
      [`editForm.${field}`]: value
    });
  },

  // 标记问题已解决
  toggleIssueResolved(e) {
    const issueId = e.currentTarget.dataset.issueId;
    const issues = [...this.data.editForm.issues];
    const issueIndex = issues.findIndex(issue => issue.id === issueId);
    
    if (issueIndex !== -1) {
      issues[issueIndex].resolved = !issues[issueIndex].resolved;
      this.setData({
        'editForm.issues': issues
      });
    }
  },

  // 显示照片编辑弹窗
  showPhotoEditDialog() {
    const photos = this.data.inspectionDetail.photos || [];
    // 确保照片数组格式正确
    const formattedPhotos = photos.map(photo => {
      if (typeof photo === 'string') {
        return { url: photo, fileID: photo };
      }
      return photo;
    });
    this.setData({
      showPhotoEditDialog: true,
      editingPhotos: [...formattedPhotos]
    });
  },

  // 取消照片编辑
  cancelPhotoEdit() {
    this.setData({
      showPhotoEditDialog: false,
      editingPhotos: []
    });
  },

  // 添加编辑照片
  addEditingPhoto() {
    const currentCount = this.data.editingPhotos.length;
    const remaining = 9 - currentCount;
    
    wx.chooseImage({
      count: remaining,
      sizeType: ['compressed'],
      sourceType: ['album', 'camera'],
      success: (res) => {
        const tempFiles = res.tempFilePaths.map(filePath => ({ url: filePath }));
        this.setData({
          editingPhotos: [...this.data.editingPhotos, ...tempFiles]
        });
      },
      fail: (err) => {
        console.error('选择图片失败:', err);
        wx.showToast({
          title: '选择图片失败',
          icon: 'none'
        });
      }
    });
  },

  // 删除编辑照片
  deleteEditingPhoto(e) {
    const index = e.currentTarget.dataset.index;
    const photos = [...this.data.editingPhotos];
    photos.splice(index, 1);
    this.setData({
      editingPhotos: photos
    });
  },

  // 保存照片编辑
  async savePhotoEdit() {
    try {
      wx.showLoading({ title: '保存中...' });

      const photos = this.data.editingPhotos;
      const photosToUpload = [];
      const photosToKeep = [];

      // 分离需要上传的新照片和已有的照片
      for (const photo of photos) {
        if (photo.fileID || (photo.url && photo.url.startsWith('cloud://'))) {
          // 已有云存储文件ID，直接保留
          photosToKeep.push({
            url: photo.url || photo.fileID,
            fileID: photo.fileID || photo.url,
            description: photo.description || ''
          });
        } else if (photo.url && !photo.url.startsWith('cloud://')) {
          // 新选择的本地图片，需要上传
          photosToUpload.push(photo.url);
        }
      }

      // 上传新照片到云存储
      const uploadedPhotos = [];
      for (const filePath of photosToUpload) {
        try {
          const cloudPath = `inspection_photos/${Date.now()}_${Math.random().toString(36).slice(2)}.jpg`;
          const uploadRes = await wx.cloud.uploadFile({
            cloudPath: cloudPath,
            filePath: filePath
          });
          uploadedPhotos.push({
            url: uploadRes.fileID,
            fileID: uploadRes.fileID,
            description: ''
          });
        } catch (uploadErr) {
          console.error('上传照片失败:', uploadErr);
          wx.showToast({
            title: '部分照片上传失败',
            icon: 'none'
          });
        }
      }

      // 合并所有照片
      const finalPhotos = [...photosToKeep, ...uploadedPhotos];

      // 调用云函数更新照片
      const res = await wx.cloud.callFunction({
        name: 'updateInspectionDetail',
        data: {
          inspectionId: this.data.inspectionId,
          photos: finalPhotos
        }
      });

      wx.hideLoading();

      if (res.result && res.result.success) {
        // 更新本地数据
        const updatedDetail = {
          ...this.data.inspectionDetail,
          photos: finalPhotos
        };
        
        this.setData({
          inspectionDetail: updatedDetail,
          showPhotoEditDialog: false,
          editingPhotos: []
        });

        wx.showToast({
          title: '保存成功',
          icon: 'success'
        });
      } else {
        throw new Error(res.result?.message || '保存失败');
      }
    } catch (error) {
      wx.hideLoading();
      console.error('保存照片失败:', error);
      wx.showToast({
        title: error.message || '保存失败',
        icon: 'none'
      });
    }
  },

  // 显示总体备注编辑对话框
  showNotesEditDialog() {
    const notes = this.data.inspectionDetail.overallNotes || '';
    this.setData({
      showNotesEditDialog: true,
      editingNotes: notes
    });
  },

  // 取消总体备注编辑
  cancelNotesEdit() {
    this.setData({
      showNotesEditDialog: false,
      editingNotes: ''
    });
  },

  // 总体备注输入变化
  onNotesEditChange(e) {
    this.setData({
      editingNotes: e.detail.value
    });
  },

  // 保存总体备注编辑
  async saveNotesEdit(e) {
    // t-dialog的confirm事件会传递事件对象，需要处理
    try {
      wx.showLoading({ title: '保存中...' });

      const res = await wx.cloud.callFunction({
        name: 'updateInspectionDetail',
        data: {
          inspectionId: this.data.inspectionId,
          overallNotes: this.data.editingNotes
        }
      });

      wx.hideLoading();

      if (res.result && res.result.success) {
        // 更新本地数据
        const updatedDetail = {
          ...this.data.inspectionDetail,
          overallNotes: this.data.editingNotes
        };
        
        this.setData({
          inspectionDetail: updatedDetail,
          showNotesEditDialog: false,
          editingNotes: ''
        });

        wx.showToast({
          title: '保存成功',
          icon: 'success'
        });
      } else {
        throw new Error(res.result?.message || '保存失败');
      }
    } catch (error) {
      wx.hideLoading();
      console.error('保存总体备注失败:', error);
      wx.showToast({
        title: error.message || '保存失败',
        icon: 'none'
      });
      // 如果保存失败，不关闭对话框
      return false;
    }
  },

  // 安排复查
  // scheduleReInspection() {
  //   wx.showModal({
  //     title: '安排复查',
  //     content: '是否安排对该寝室的复查？',
  //     success: (res) => {
  //       if (res.confirm) {
  //         // 这里应该调用云函数安排复查
  //         wx.showToast({
  //           title: '复查已安排',
  //           icon: 'success'
  //         });
  //       }
  //     }
  //   });
  // },

  // 生成报告
  async generateReport() {
    try {
      wx.showLoading({ title: '生成中...' });
      
      const res = await wx.cloud.callFunction({
        name: 'generateInspectionReport',
        data: { 
          inspectionId: this.data.inspectionId 
        }
      });
      
      wx.hideLoading();
      
      if (res.result.success) {
        wx.showModal({
          title: '报告生成完成',
          content: '检查报告已生成，是否立即查看？',
          success: (modalRes) => {
            if (modalRes.confirm) {
              // 跳转到报告页面
              wx.navigateTo({
                url: `/pages/teacher/report-preview/report-preview?id=${this.data.inspectionId}`
              });
            }
          }
        });
      } else {
        throw new Error(res.result.message);
      }
    } catch (error) {
      wx.hideLoading();
      console.error('生成报告失败:', error);
      wx.showToast({
        title: '生成失败',
        icon: 'error'
      });
    }
  },

  // 分享检查结果
  shareInspection() {
    wx.showActionSheet({
      itemList: ['分享给学生', '发送给班主任', '导出为PDF'],
      success: (res) => {
        switch (res.tapIndex) {
          case 0:
            this.shareToStudents();
            break;
          case 1:
            this.shareToTeacher();
            break;
          case 2:
            this.exportToPDF();
            break;
        }
      }
    });
  },

  // 分享给学生
  shareToStudents() {
    wx.showToast({
      title: '已发送给学生',
      icon: 'success'
    });
  },

  // 发送给班主任
  shareToTeacher() {
    wx.showToast({
      title: '已发送给班主任',
      icon: 'success'
    });
  },

  // 导出PDF
  exportToPDF() {
    wx.showToast({
      title: '导出功能开发中',
      icon: 'none'
    });
  },

  // 查看历史记录
  viewHistory() {
    wx.navigateTo({
      url: `/pages/teacher/inspection-history/inspection-history?dormitoryNumber=${this.data.inspectionDetail.dormitoryNumber}`
    });
  },

  // 下拉刷新
  onPullDownRefresh() {
    this.loadInspectionDetail().then(() => {
      wx.stopPullDownRefresh();
    });
  },

  // 刷新用户信息
  async refreshUserInfo() {
    try {
      console.log('🔍 教师端检查详情页面：开始刷新用户信息');
      
      // 尝试从云函数获取最新的用户信息
      const result = await wx.cloud.callFunction({
        name: 'getUserInfo',
        data: {
          userId: app.globalData.userInfo?.phone || app.globalData.userInfo?.teacherId || app.globalData.userInfo?._id,
          requiredRole: 'teacher'
        }
      });
      
      if (result.result && result.result.success) {
        const userData = result.result.data;
        console.log('🔍 教师端检查详情页面：获取到最新用户信息:', userData);
        
        // 确保ID字段统一
        if (userData._id && !userData.id) {
          userData.id = userData._id;
        }
        
        // 更新全局数据
        app.globalData.userInfo = {
          ...app.globalData.userInfo,
          ...userData,
          isLoggedIn: true
        };
        
        // 更新页面数据
        this.setData({
          userInfo: userData
        });
        
        console.log('🔍 教师端检查详情页面：用户信息刷新成功');
      } else {
        console.warn('🔍 教师端检查详情页面：用户信息刷新失败:', result.result?.message);
      }
    } catch (error) {
      console.error('🔍 教师端检查详情页面：用户信息刷新出错:', error);
    }
  },

  // 分享
  onShareAppMessage() {
    const detail = this.data.inspectionDetail;
    if (!detail) {
      return {
        title: '寝室检查详情',
        path: '/pages/login/login'
      };
    }

    // 构建分享标题
    let shareTitle = `${detail.dormitoryNumber} 寝室检查详情`;
    
    if (detail.issues && detail.issues.length > 0) {
      const issueNames = detail.issues.map(issue => issue.name || issue).slice(0, 3);
      shareTitle += ` - 发现问题：${issueNames.join('、')}`;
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
      const issueNames = detail.issues.map(issue => issue.name || issue).slice(0, 2);
      shareTitle += ` - 发现问题：${issueNames.join('、')}`;
    } else {
      shareTitle += ' - 检查通过';
    }

    return {
      title: shareTitle,
      query: `id=${this.data.inspectionId}`,
      imageUrl: detail.photos && detail.photos.length > 0 ? detail.photos[0].url || detail.photos[0] : ''
    };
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

  // 显示审核弹窗
  showReviewDialog() {
    this.setData({
      showReviewDialog: true,
      reviewForm: {
        status: '',
        notes: ''
      }
    });
  },

  // 选择审核通过
  selectApproved() {
    this.setData({
      'reviewForm.status': 'approved'
    });
  },

  // 选择审核驳回
  selectRejected() {
    this.setData({
      'reviewForm.status': 'rejected'
    });
  },

  // 审核备注变化
  onReviewNotesChange(e) {
    this.setData({
      'reviewForm.notes': e.detail.value
    });
  },

  // 取消审核
  cancelReview() {
    this.setData({
      showReviewDialog: false,
      reviewForm: {
        status: '',
        notes: ''
      }
    });
  },

  // 提交审核
  async submitReview() {
    const { status, notes } = this.data.reviewForm;
    
    if (!status) {
      wx.showToast({
        title: '请选择审核结果',
        icon: 'none'
      });
      return;
    }

    // 获取用户信息，确保有有效的用户数据
    let userInfo = this.data.userInfo;
    console.log('🔍 审核整改：当前页面用户信息:', userInfo);
    
    // 检查用户信息是否有效（支持多种ID字段）
    const hasValidId = userInfo && (userInfo.id || userInfo._id || userInfo.teacherId || userInfo.phone);
    
    if (!hasValidId) {
      console.log('🔍 审核整改：页面用户信息无效，尝试从全局获取');
      userInfo = app.globalData.userInfo || wx.getStorageSync('userInfo') || {};
      console.log('🔍 审核整改：全局用户信息:', userInfo);
      
      // 再次检查全局用户信息
      const hasGlobalValidId = userInfo && (userInfo.id || userInfo._id || userInfo.teacherId || userInfo.phone);
      
      if (!hasGlobalValidId) {
        console.error('🔍 审核整改：用户信息获取失败，尝试刷新用户信息');
        
        // 尝试刷新用户信息
        try {
          await this.refreshUserInfo();
          userInfo = this.data.userInfo;
          console.log('🔍 审核整改：刷新后的用户信息:', userInfo);
          
          const hasRefreshValidId = userInfo && (userInfo.id || userInfo._id || userInfo.teacherId || userInfo.phone);
          if (!hasRefreshValidId) {
            wx.showToast({
              title: '用户信息获取失败，请重新登录',
              icon: 'none'
            });
            return;
          }
        } catch (error) {
          console.error('🔍 审核整改：刷新用户信息失败:', error);
          wx.showToast({
            title: '用户信息获取失败，请重新登录',
            icon: 'none'
          });
          return;
        }
      }
      
      // 确保ID字段统一
      if (userInfo._id && !userInfo.id) {
        userInfo.id = userInfo._id;
      }
      
      this.setData({ userInfo });
      console.log('🔍 审核整改：用户信息已更新到页面数据');
    }
    
    console.log('🔍 审核整改：最终使用的用户信息:', userInfo);

    try {
      wx.showLoading({ title: '提交中...' });

      const res = await wx.cloud.callFunction({
        name: 'submitRectificationReview',
        data: {
          rectificationId: this.data.inspectionDetail.rectification._id,
          status: status,
          notes: notes,
          reviewerId: userInfo.id || userInfo._id || userInfo.teacherId || userInfo.phone,
          reviewerName: userInfo.name || userInfo.realName || '未知审核员'
        }
      });

      wx.hideLoading();

      if (res.result && res.result.success) {
        wx.showToast({
          title: '审核成功',
          icon: 'success'
        });
        
        this.setData({
          showReviewDialog: false,
          reviewForm: {
            status: '',
            notes: ''
          }
        });
        
        // 重新加载检查详情
        await this.loadInspectionDetail();
      } else {
        throw new Error(res.result?.message || '审核失败');
      }
    } catch (error) {
      wx.hideLoading();
      wx.showToast({
        title: error.message || '审核失败',
        icon: 'none'
      });
    }
  }
});