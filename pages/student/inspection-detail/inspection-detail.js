// 学生端检查详情页面
const app = getApp();
const session = require('../../../utils/session');

Page({
  data: {
    inspection: null,
    loading: true,
    userInfo: {},
    showRectificationPopup: false,
    rectificationDescription: '',
    rectificationPhotos: [],
    canSubmit: false,
    // TDesign Upload组件配置
    rectificationUploadFiles: [],
    gridConfig: {
      column: 4,
      width: 160,
      height: 160
    },
    uploadConfig: {
      // 使用组件内置的选择功能
      count: 9,
      mediaType: ['image'],
      sourceType: ['album', 'camera']
    }
  },

  onLoad(options) {
    this._alive = true;
    const id = options && options.id;
    if (!id) {
      wx.showToast({
        title: '缺少检查记录ID',
        icon: 'error'
      });
      wx.navigateBack();
      return;
    }
    this.setData({ inspectionId: id });
    this._skipShow = true;
    return this.bootstrap();
  },

  onShow() {
    if (this._skipShow) {
      this._skipShow = false;
      return;
    }
    if (!this.data.inspectionId) return;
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
    if (this._alive === false || gen !== this._gen || !actor || !this.data.inspectionId) return;
    this.setData({ userInfo: session.toPublicUser(actor) || {} });
    await this.loadInspectionDetail(gen);
  },

  async loadInspectionDetail(gen) {
    try {
      this.setData({ loading: true });
      
      const inspectionId = this.data.inspectionId;
      
      // 直接调用检查详情云函数获取完整数据
      const res = await wx.cloud.callFunction({
        name: 'getInspectionDetail',
        data: {
          id: inspectionId
        }
      });
      if (this._alive === false || (gen && gen !== this._gen)) return;

      if (res.result && res.result.success) {
        const inspectionData = res.result.data || {};
        
        // 格式化时间显示
        const dateUtils = require('../../../utils/date-utils');
        const formatTime = (timeStr) => {
          return dateUtils.formatTimeForDisplay(timeStr);
        };
        
        // 处理检查数据
        const processedInspection = {
          ...inspectionData,
          inspectionTime: formatTime(inspectionData.inspectionTime || inspectionData.createdAt),
          hasIssues: (inspectionData.issues && inspectionData.issues.length > 0) || (inspectionData.problemTags && inspectionData.problemTags.length > 0),
          issues: inspectionData.issues || inspectionData.problemTags || [],
          photos: inspectionData.photos || [],
          checkItems: inspectionData.checkItems || [],
          dormitoryNumber: inspectionData.dormitoryNumber || '未知',
          // 处理学生信息
          studentNames: Array.isArray(inspectionData.studentNames) ? inspectionData.studentNames : [],
          inspectorDisplay: this.getInspectorLabelForDetail(inspectionData),
          // 处理整改截止时间
          deadline: inspectionData.rectification?.deadline ? formatTime(inspectionData.rectification.deadline) : 
                   (inspectionData.deadline ? formatTime(inspectionData.deadline) : 
                   (inspectionData.rectificationDeadline ? formatTime(inspectionData.rectificationDeadline) : null)),
          rectificationDeadline: inspectionData.rectification?.deadline ? formatTime(inspectionData.rectification.deadline) : 
                                (inspectionData.rectificationDeadline ? formatTime(inspectionData.rectificationDeadline) : 
                                (inspectionData.deadline ? formatTime(inspectionData.deadline) : null)),
          // 处理总体备注
          overallNotes: inspectionData.overallNotes || inspectionData.notes || inspectionData.remark || null,
          // 处理整改信息（如果云函数已返回）
          rectificationStatus: inspectionData.rectification?.status || null,
          rectificationDescription: inspectionData.rectification?.rectificationContent || null,
          rectificationPhotos: inspectionData.rectification?.rectificationPhotos || [],
          submittedAt: inspectionData.rectification?.rectificationTimeFormatted || null,
          reviewedAt: inspectionData.rectification?.reviewedAtFormatted || null,
          reviewNotes: inspectionData.rectification?.reviewNotes || null
        };
        
        // 设置检查数据
        this.setData({
          inspection: processedInspection,
          loading: false
        });
        
        // 如果云函数没有返回整改信息，则单独获取
        if (!inspectionData.rectification) {
          await this.loadRectificationInfo(inspectionId, gen);
        }
      } else {
        throw new Error(res.result?.message || '获取检查详情失败');
      }
    } catch (error) {
      if (this._alive === false || (gen && gen !== this._gen)) return;
      this.setData({ loading: false });
      wx.showToast({
        title: '加载失败',
        icon: 'error'
      });
    }
  },

  // 加载整改信息
  async loadRectificationInfo(inspectionId, gen) {
    try {
      if (this._alive === false || (gen && gen !== this._gen)) return;
      const { callPageData } = require('../../../utils/page-data');
      const rectData = await callPageData('studentInspectionRectification', {
        inspectionId: inspectionId
      });
      const res = { data: rectData.rectification ? [rectData.rectification] : [] };

      if (res.data && res.data.length > 0) {
        const rectificationData = res.data[0]; // 取第一条记录
        const dateUtils = require('../../../utils/date-utils');
        
        // 处理整改数据 - 根据实际数据库字段进行映射
        const processedRectification = {
          ...rectificationData,
          submittedAt: rectificationData.rectificationTime ? dateUtils.formatTimeForDisplay(rectificationData.rectificationTime) : 
                       (rectificationData.createdAt ? dateUtils.formatTimeForDisplay(rectificationData.createdAt) : null),
          reviewedAt: rectificationData.reviewedAt ? dateUtils.formatTimeForDisplay(rectificationData.reviewedAt) : null,
          rectificationDescription: rectificationData.rectificationContent || rectificationData.content || '',
          rectificationPhotos: rectificationData.rectificationPhotos || rectificationData.photos || [],
          rectificationStatus: rectificationData.status || 'pending',
          reviewNotes: rectificationData.reviewNotes || rectificationData.notes || '',
          // 处理整改截止时间
          deadline: rectificationData.deadline ? dateUtils.formatTimeForDisplay(rectificationData.deadline) : null,
          rectificationDeadline: rectificationData.deadline ? dateUtils.formatTimeForDisplay(rectificationData.deadline) : null
        };

        // 更新检查数据中的整改信息
        const currentInspection = this.data.inspection || {};
        const updatedInspection = {
          ...currentInspection,
          // 确保整改相关字段不被覆盖
          rectificationStatus: processedRectification.rectificationStatus,
          rectificationDescription: processedRectification.rectificationDescription,
          rectificationPhotos: processedRectification.rectificationPhotos,
          submittedAt: processedRectification.submittedAt,
          reviewedAt: processedRectification.reviewedAt,
          reviewNotes: processedRectification.reviewNotes,
          // 更新整改截止时间
          deadline: processedRectification.deadline,
          rectificationDeadline: processedRectification.rectificationDeadline
        };
        
        this.setData({
          inspection: updatedInspection
        });
      }
    } catch (error) {
      void error;
    }
  },

  getInspectorLabelForDetail(inspection) {
    return inspection && inspection.isStudentInspector === false ? '辅导员' : '自理会成员';
  },

  // 提交整改
  submitRectification() {
    const inspection = this.data.inspection;
    if (!inspection || !inspection.id) {
      wx.showToast({
        title: '检查记录不存在',
        icon: 'error'
      });
      return;
    }

    // 打开提交整改弹窗
    this.setData({
      showRectificationPopup: true,
      rectificationDescription: '',
      rectificationPhotos: [],
      canSubmit: false
    });
  },

  // 预览照片
  previewPhoto(e) {
    const index = e.currentTarget.dataset.index;
    const photos = this.data.inspection.photos;
    const urls = photos.map(photo => photo.url || photo.tempFilePath);
    
    wx.previewImage({
      current: urls[index],
      urls: urls
    });
  },

  // 预览整改照片
  previewRectificationPhoto(e) {
    const index = e.currentTarget.dataset.index;
    const photos = this.data.inspection.rectificationPhotos || [];
    const urls = photos.map(photo => photo.url || photo.tempFilePath);
    
    wx.previewImage({
      current: urls[index],
      urls: urls
    });
  },


  // 弹窗相关方法
  onPopupVisibleChange(e) {
    this.setData({
      showRectificationPopup: e.detail.visible
    });
  },

  closeRectificationPopup() {
    this.setData({
      showRectificationPopup: false,
      rectificationDescription: '',
      rectificationPhotos: [],
      rectificationUploadFiles: [],
      canSubmit: false
    });
  },

  onDescriptionChange(e) {
    const description = e.detail.value;
    this.setData({
      rectificationDescription: description,
      canSubmit: this.checkCanSubmit(description, this.data.rectificationPhotos)
    });
  },

  // choosePhotos 方法已废弃，现在使用 TDesign Upload 组件的内置功能

  removePhoto(e) {
    const index = e.currentTarget.dataset.index;
    const photos = this.data.rectificationPhotos;
    photos.splice(index, 1);
    this.setData({
      rectificationPhotos: photos,
      canSubmit: this.checkCanSubmit(this.data.rectificationDescription, photos)
    });
    // 同步更新uploadFiles
    this.syncRectificationUploadFiles();
  },

  // TDesign Upload组件事件处理
  handleRectificationAdd(e) {
    console.log('🔍 handleRectificationAdd 被触发，文件:', e.detail.files);
    
    const files = e.detail.files;
    if (!files || files.length === 0) {
      console.log('⚠️ 没有选择文件');
      return;
    }
    
    // 将 TDesign 组件返回的文件转换为我们需要的格式
    const newPhotos = files.map(file => ({
      tempFilePath: file.url,  // TDesign 返回的临时路径
      size: file.size || 0
    }));
    
    const allPhotos = [...this.data.rectificationPhotos, ...newPhotos];
    this.setData({
      rectificationPhotos: allPhotos,
      canSubmit: this.checkCanSubmit(this.data.rectificationDescription, allPhotos)
    });
    
    // 同步更新uploadFiles
    this.syncRectificationUploadFiles();
  },

  handleRectificationRemove(e) {
    const { index } = e.detail;
    const photos = this.data.rectificationPhotos;
    photos.splice(index, 1);
    this.setData({
      rectificationPhotos: photos,
      canSubmit: this.checkCanSubmit(this.data.rectificationDescription, photos)
    });
    this.syncRectificationUploadFiles();
  },

  handleRectificationClick(e) {
    const { index } = e.detail;
    const photos = this.data.rectificationPhotos;
    const urls = photos.map(photo => photo.url || photo.tempFilePath);
    wx.previewImage({
      current: urls[index],
      urls: urls
    });
  },

  // 同步rectificationPhotos到rectificationUploadFiles
  syncRectificationUploadFiles() {
    const uploadFiles = this.data.rectificationPhotos.map((photo, index) => ({
      url: photo.url || photo.tempFilePath,
      name: `整改照片${index + 1}`,
      type: 'image'
    }));
    this.setData({ rectificationUploadFiles: uploadFiles });
  },

  checkCanSubmit(description, photos) {
    return description.trim().length > 0 || photos.length > 0;
  },

  async submitRectificationForm() {
    if (!this.data.canSubmit) {
      wx.showToast({
        title: '请填写整改说明或上传照片',
        icon: 'none'
      });
      return;
    }

    wx.showLoading({
      title: '提交中...'
    });

    try {
      const inspection = this.data.inspection || {};
      const { rectificationDescription, rectificationPhotos } = this.data;
      const photoIds = [];
      for (const photo of rectificationPhotos || []) {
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
        inspectionId: this.data.inspectionId || inspection.id,
        description: rectificationDescription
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

      if (res.result && res.result.success) {
        wx.hideLoading();
        wx.showToast({
          title: '提交成功',
          icon: 'success'
        });
        
        // 关闭弹窗并刷新数据
        this.closeRectificationPopup();
        await this.loadRectificationInfo(this.data.inspectionId || inspection.id, this._gen);
      } else {
        throw new Error(res.result.message || '提交失败');
      }
    } catch (error) {
      wx.hideLoading();
      wx.showToast({
        title: error.message || '提交失败',
        icon: 'error'
      });
    }
  },

  // 分享
  onShareAppMessage() {
    const inspection = this.data.inspection;
    if (!inspection) {
      return {
        title: '寝室检查详情',
        path: '/pages/login/login'
      };
    }

    // 构建分享标题
    let shareTitle = `${inspection.dormitoryNumber} 寝室检查详情`;
    
    if (inspection.hasIssues && inspection.issues && inspection.issues.length > 0) {
      const issueNames = inspection.issues.map(issue => issue.name || issue).slice(0, 3);
      shareTitle += ` - 发现问题：${issueNames.join('、')}`;
      if (inspection.issues.length > 3) {
        shareTitle += '等';
      }
    } else {
      shareTitle += ' - 检查通过';
    }

    return {
      title: shareTitle,
      path: `/pages/common/inspection-share/inspection-share?id=${this.data.inspectionId}`,
      imageUrl: inspection.photos && inspection.photos.length > 0 ? inspection.photos[0].url || inspection.photos[0] : ''
    };
  },

  // 分享到朋友圈
  onShareTimeline() {
    const inspection = this.data.inspection;
    if (!inspection) {
      return {
        title: '寝室检查详情',
        query: '',
        imageUrl: ''
      };
    }

    let shareTitle = `${inspection.dormitoryNumber} 寝室检查详情`;
    
    if (inspection.hasIssues && inspection.issues && inspection.issues.length > 0) {
      const issueNames = inspection.issues.map(issue => issue.name || issue).slice(0, 2);
      shareTitle += ` - 发现问题：${issueNames.join('、')}`;
    } else {
      shareTitle += ' - 检查通过';
    }

    return {
      title: shareTitle,
      query: `id=${this.data.inspectionId}`,
      imageUrl: inspection.photos && inspection.photos.length > 0 ? inspection.photos[0].url || inspection.photos[0] : ''
    };
  },

  // 返回上一页
  goBack() {
    wx.navigateBack();
  }
});