// 检查结果页面
const app = getApp();

Page({
  data: {
    dormitoryList: [],      // 所有待查寝室列表
    cachedInspections: [],  // 已保存的检查记录
    uploadStatus: {},       // 每个寝室的上传状态
    inspectionInfo: {},     // 检查基本信息
    cacheKey: '',           // 缓存key
    
    // 上传进度
    isUploading: false,
    uploadProgress: 0,
    uploadedCount: 0,
    totalCount: 0,
    checkedCount: 0,        // 实际已检查的数量（至少有一张图片）
    currentBatch: 0,        // 当前批次
    totalBatches: 0,       // 总批次数
    
    // 完成状态
    allUploaded: false,
    allFilled: false,       // 所有寝室是否都已填写（至少有一张图片）
    
    // 未完成查寝确认
    showIncompleteConfirmDialog: false,
    uncheckedCount: 0,
    uncheckedDormNumbers: [], // 未检查的寝室号列表
    pendingUpload: false,   // 标记是否在等待核验码验证
    
    loading: true
  },

  onLoad(options) {
    const { cacheKey } = options;
    
    if (!cacheKey) {
      wx.showToast({
        title: '参数错误',
        icon: 'error'
      });
      setTimeout(() => {
        wx.navigateBack();
      }, 1500);
      return;
    }

    this.setData({ cacheKey });
    this.loadCachedData(cacheKey);
  },

  // 加载缓存数据
  loadCachedData(cacheKey) {
    try {
      // 从本地存储读取缓存数据
      const cachedInspections = wx.getStorageSync(cacheKey) || [];
      
      // 从缓存的第一条记录中获取检查信息
      const inspectionInfo = cachedInspections.length > 0 ? {
        type: cachedInspections[0].inspectionType,
        scope: cachedInspections[0].scope,
        isStudentInspector: cachedInspections[0].isStudentInspector
      } : {};

      // 获取寝室列表（从路由参数或缓存中获取）
      let dormitoryList = this.getDormitoryListFromCache(cacheKey);

      // 创建检查记录映射（用于快速查找）
      const inspectionMap = {};
      cachedInspections.forEach(item => {
        inspectionMap[item.dormitoryNumber] = item;
      });

      // 为每个寝室添加检查状态（是否至少有一张图片）
      dormitoryList = dormitoryList.map(dorm => {
        const inspection = inspectionMap[dorm.dormitoryNumber];
        const isChecked = inspection && inspection.photos && inspection.photos.length > 0;
        return {
          ...dorm,
          isChecked: isChecked, // 标记是否已检查（至少有一张图片）
          hasPhotos: isChecked   // 兼容字段
        };
      });

      // 初始化上传状态
      const uploadStatus = {};
      dormitoryList.forEach(dorm => {
        uploadStatus[dorm.dormitoryNumber] = 'pending';
      });

      console.log('📋 加载缓存数据:', {
        cachedCount: cachedInspections.length,
        dormCount: dormitoryList.length,
        checkedCount: dormitoryList.filter(d => d.isChecked).length
      });

      this.setData({
        cachedInspections,
        inspectionInfo,
        dormitoryList,
        uploadStatus,
        totalCount: dormitoryList.length,
        loading: false
      }, () => {
        // 加载完成后检查是否所有寝室都已填写
        this.checkAllFilled();
      });

    } catch (error) {
      console.error('❌ 加载缓存数据失败:', error);
      wx.showToast({
        title: '加载失败',
        icon: 'error'
      });
      this.setData({ loading: false });
    }
  },

  // 从缓存获取寝室列表
  getDormitoryListFromCache(cacheKey) {
    try {
      // 尝试从专门的寝室列表缓存中获取
      const listCacheKey = cacheKey.replace('inspection_cache', 'dormitory_list');
      let dormitoryList = wx.getStorageSync(listCacheKey);
      
      if (!dormitoryList || dormitoryList.length === 0) {
        // 如果没有，从检查记录中提取寝室列表
        const cachedInspections = wx.getStorageSync(cacheKey) || [];
        const dormSet = new Set();
        
        cachedInspections.forEach(item => {
          if (item.dormitoryNumber) {
            dormSet.add(item.dormitoryNumber);
          }
        });
        
        dormitoryList = Array.from(dormSet).map(number => ({
          dormitoryNumber: number
        }));
      }
      
      return dormitoryList;
    } catch (error) {
      console.error('❌ 获取寝室列表失败:', error);
      return [];
    }
  },

  // 检查寝室是否已填写（至少有一张图片）
  isDormitoryChecked(dormitoryNumber) {
    const inspection = this.data.cachedInspections.find(
      item => item.dormitoryNumber === dormitoryNumber
    );
    return inspection && inspection.photos && inspection.photos.length > 0;
  },

  // 检查是否所有寝室都已填写
  checkAllFilled() {
    const { dormitoryList } = this.data;
    
    // 统计真正已检查的寝室数量（至少有一张图片）
    // 直接从 dormitoryList 中读取 isChecked 状态
    const checkedCount = dormitoryList.filter(dorm => dorm.isChecked === true).length;
    
    // 检查每个寝室是否都至少有一张图片
    const allFilled = checkedCount === dormitoryList.length;
    
    console.log('🔍 检查所有寝室填写状态:', {
      totalDorms: dormitoryList.length,
      checkedCount: checkedCount,
      allFilled: allFilled
    });
    
    this.setData({ 
      allFilled,
      checkedCount
    });
  },

  // 获取寝室的上传状态
  getDormitoryStatus(dormitoryNumber) {
    return this.data.uploadStatus[dormitoryNumber] || 'pending';
  },

  // 开始上传
  async startUpload() {
    const { cachedInspections, dormitoryList } = this.data;

    // 检查是否有未检查的寝室（没有照片的寝室）
    // 直接使用 dorm.isChecked 状态（已在 loadCachedData 中预处理）
    const uncheckedDorms = dormitoryList.filter(
      dorm => !dorm.isChecked
    );

    if (uncheckedDorms.length > 0) {
      // 有未检查的寝室，确认后撤回未完成任务并上传已检查记录
      this.setData({
        showIncompleteConfirmDialog: true,
        uncheckedCount: uncheckedDorms.length,
        uncheckedDormNumbers: uncheckedDorms.map(d => d.dormitoryNumber),
        pendingUpload: true
      });
      return;
    }

    // 所有寝室都已检查（都有照片），直接上传
    this.performUpload();
  },

  // 取消未完成查寝确认
  cancelIncompleteConfirm() {
    this.setData({
      showIncompleteConfirmDialog: false,
      pendingUpload: false
    });
  },

  // 对话框关闭时重置等待状态
  onIncompleteConfirmVisibleChange(e) {
    if (!e.detail.visible) {
      this.setData({
        pendingUpload: false
      });
    }
  },

  // 确认结束未完成查寝并上传已检查记录
  async confirmIncompleteInspection() {
    const { cachedInspections } = this.data;
    this.setData({
      showIncompleteConfirmDialog: false,
      pendingUpload: false
    });

    wx.showLoading({ title: '处理中...' });

    try {
      await this.revokeUncheckedTasks();

      const checkedInspections = cachedInspections.filter(
        item => item.photos && item.photos.length > 0
      );

      console.log('确认结束查寝，准备上传已检查的记录:', {
        totalCached: cachedInspections.length,
        checkedCount: checkedInspections.length,
        checkedDorms: checkedInspections.map(i => i.dormitoryNumber)
      });

      if (checkedInspections.length > 0) {
        this.setData({
          isUploading: true,
          uploadedCount: 0,
          uploadProgress: 0
        });
        await this.uploadInspections(checkedInspections);
      }

      wx.hideLoading();
      wx.showToast({
        title: '已结束查寝',
        icon: 'success',
        duration: 2000
      });
      setTimeout(() => this.completeAndExit(), 2000);
    } catch (error) {
      wx.hideLoading();
      console.error('结束查寝处理失败:', error);
      wx.showToast({
        title: '处理失败，请重试',
        icon: 'error'
      });
    }
  },

  // 撤回未检查的寝室任务
  async revokeUncheckedTasks() {
    const { uncheckedDormNumbers } = this.data;
    
    if (!uncheckedDormNumbers || uncheckedDormNumbers.length === 0) {
      return;
    }
    
    // 从当前登录用户获取学生ID（与数据库中的 studentId 字段一致）
    const userInfo = app.globalData.userInfo || wx.getStorageSync('userInfo');
    if (!userInfo) {
      console.error('❌ 无法获取用户信息');
      wx.showToast({
        title: '请先登录',
        icon: 'error'
      });
      return;
    }
    
    // 获取学生ID：优先使用 id、_id 或 userId
    const studentId = userInfo.id || userInfo._id || userInfo.userId;
    
    if (!studentId) {
      console.error('❌ 无法获取学生ID', { 
        userInfo: userInfo,
        id: userInfo.id,
        _id: userInfo._id,
        userId: userInfo.userId
      });
      wx.showToast({
        title: '无法获取学生ID',
        icon: 'error'
      });
      return;
    }
    
    console.log('🔍 开始撤回未检查的寝室任务:', {
      studentId,
      studentIdType: typeof studentId,
      studentIdLength: studentId ? studentId.length : 0,
      dormNumbers: uncheckedDormNumbers,
      userInfo: {
        id: userInfo.id,
        _id: userInfo._id,
        userId: userInfo.userId,
        name: userInfo.name
      }
    });
    
    // 批量撤回未检查的寝室任务（不传递 batchId，让云函数查询所有匹配的任务）
    try {
      console.log('🔍 调用云函数撤回任务，参数:', {
        studentId: studentId,
        studentIdType: typeof studentId,
        studentIdLength: studentId ? studentId.length : 0,
        dormitoryNumbers: uncheckedDormNumbers,
        dormitoryNumbersLength: uncheckedDormNumbers.length
      });
      
      const revokeResult = await wx.cloud.callFunction({
        name: 'revokeTasksByDormNumbers',
        data: {
          studentId: studentId,
          dormitoryNumbers: uncheckedDormNumbers
          // 不传递 batchId，让云函数查询该学生所有匹配寝室号的任务
        }
      });
      
      console.log('🔍 云函数返回结果:', revokeResult);
      
      if (revokeResult.result && revokeResult.result.success) {
        const revokedCount = revokeResult.result.data?.revokedCount || 0;
        console.log(`✅ 已撤回 ${revokedCount} 个未检查的寝室任务`);
        
        // 如果有调试信息，打印出来
        if (revokeResult.result.data?.debugInfo) {
          console.log('🔍 调试信息:', revokeResult.result.data.debugInfo);
        }
        
        if (revokedCount === 0) {
          console.warn('⚠️ 撤回数量为0，可能的原因：');
          console.warn('  - 任务状态不是 assigned 或 overdue');
          console.warn('  - studentId 不匹配');
          console.warn('  - 寝室号不匹配');
          if (revokeResult.result.data?.debugInfo) {
            console.warn('  - 调试信息:', revokeResult.result.data.debugInfo);
          }
        }
      } else {
        console.error('❌ 撤回任务失败:', revokeResult.result?.message);
        throw new Error(revokeResult.result?.message || '撤回任务失败');
      }
    } catch (error) {
      console.error('❌ 撤回任务异常:', error);
      throw error;
    }
  },

  // 执行实际上传（只上传已检查的寝室）
  async performUpload() {
    const { cachedInspections } = this.data;
    
    // 只上传已检查的寝室（有照片的）
    const checkedInspections = cachedInspections.filter(
      item => item.photos && item.photos.length > 0
    );
    
    if (checkedInspections.length === 0) {
      wx.showToast({
        title: '没有可上传的检查记录',
        icon: 'none'
      });
      return;
    }
    
    this.setData({
      isUploading: true,
      uploadedCount: 0,
      uploadProgress: 0
    });

    // 逐个上传（只上传已检查的寝室）
    await this.uploadInspections(checkedInspections);
  },

  // 分批上传检查记录（每批10条）
  async uploadInspections(checkedInspections = null) {
    const inspectionsToUpload = checkedInspections || this.data.cachedInspections;
    const totalToUpload = inspectionsToUpload.length;
    const batchSize = 10; // 每批10条
    const totalBatches = Math.ceil(totalToUpload / batchSize);
    
    let successCount = 0;
    let failedDorms = [];

    // 初始化进度信息
    this.setData({
      totalBatches: totalBatches,
      currentBatch: 0,
      uploadedCount: 0,
      uploadProgress: 0
    });

    console.log(`📦 开始分批上传，共 ${totalBatches} 批，每批 ${batchSize} 条，总计 ${totalToUpload} 条`);

    // 分批处理
    for (let batchIndex = 0; batchIndex < totalBatches; batchIndex++) {
      const startIndex = batchIndex * batchSize;
      const endIndex = Math.min(startIndex + batchSize, totalToUpload);
      const batchRecords = inspectionsToUpload.slice(startIndex, endIndex);
      const currentBatchNumber = batchIndex + 1;

      console.log(`📦 开始处理第 ${currentBatchNumber}/${totalBatches} 批（记录 ${startIndex + 1}-${endIndex}）`);

      // 更新当前批次
      this.setData({
        currentBatch: currentBatchNumber
      });

      // 批量设置当前批次的状态为上传中
      const batchStatusUpdate = {};
      batchRecords.forEach(inspection => {
        batchStatusUpdate[`uploadStatus.${inspection.dormitoryNumber}`] = 'uploading';
      });
      this.setData(batchStatusUpdate);

      // 并行处理当前批次的所有记录
      const batchPromises = batchRecords.map(async (inspectionData) => {
        const dormNo = inspectionData.dormitoryNumber;

        try {
          // 获取用户ID
          const currentUserId = app.globalData.userInfo?.id || 
                              app.globalData.userInfo?._id || 
                              app.globalData.userInfo?.userId;

          const finalTeacherId = inspectionData.teacherId || currentUserId;
          const finalEmployeeId = inspectionData.employeeId || currentUserId;
          const finalInspectorId = inspectionData.inspectorId || currentUserId;

          // 调试日志：检查上传数据
          console.log(`🔍 [批次${currentBatchNumber}] 准备上传检查记录:`, {
            dormitoryNumber: inspectionData.dormitoryNumber,
            hasPhotos: inspectionData.photos && inspectionData.photos.length > 0,
            photosCount: inspectionData.photos ? inspectionData.photos.length : 0,
            isStudentInspector: inspectionData.isStudentInspector,
            studentInspectorId: inspectionData.studentInspectorId
          });

          const result = await wx.cloud.callFunction({
            name: 'saveInspectionResult',
            data: {
              inspectionData: inspectionData,
              teacherId: finalTeacherId,
              employeeId: finalEmployeeId,
              inspectorId: finalInspectorId,
              isStudentInspector: inspectionData.isStudentInspector
            }
          });

          console.log(`🔍 [批次${currentBatchNumber}] 上传结果:`, {
            dormitoryNumber: inspectionData.dormitoryNumber,
            success: result.result && result.result.success,
            message: result.result?.message
          });

          if (result.result && result.result.success) {
            // 上传成功
            successCount++;
            this.setData({
              [`uploadStatus.${dormNo}`]: 'success',
              uploadedCount: successCount,
              uploadProgress: Math.round((successCount / totalToUpload) * 100)
            });
            return { success: true, dormNo };
          } else {
            // 上传失败
            failedDorms.push(dormNo);
            this.setData({
              [`uploadStatus.${dormNo}`]: 'failed'
            });
            return { success: false, dormNo, error: result.result?.message || '上传失败' };
          }

        } catch (error) {
          console.error(`❌ [批次${currentBatchNumber}] 上传失败:`, dormNo, error);
          failedDorms.push(dormNo);
          this.setData({
            [`uploadStatus.${dormNo}`]: 'failed'
          });
          return { success: false, dormNo, error: error.message };
        }
      });

      // 等待当前批次所有记录处理完成
      await Promise.all(batchPromises);

      console.log(`✅ 第 ${currentBatchNumber}/${totalBatches} 批处理完成，累计成功: ${successCount}, 累计失败: ${failedDorms.length}`);

      // 批次之间稍作延迟，避免请求过于频繁
      if (batchIndex < totalBatches - 1) {
        await new Promise(resolve => setTimeout(resolve, 200));
      }
    }

    // 上传完成
    this.setData({
      isUploading: false,
      allUploaded: true,
      currentBatch: totalBatches
    });

    console.log(`📊 所有批次处理完成，总计成功: ${successCount}, 失败: ${failedDorms.length}`);

    // 显示结果
    if (failedDorms.length > 0) {
      wx.showModal({
        title: '上传结果',
        content: `成功上传 ${successCount} 个，失败 ${failedDorms.length} 个\n\n失败的寝室：${failedDorms.join('、')}`,
        showCancel: false
      });
    } else {
      wx.showToast({
        title: '全部上传成功',
        icon: 'success'
      });
      
      // 上传成功后清理缓存（避免下次任务恢复旧记录）
      this.clearCache();
    }
  },

  // 清理缓存
  clearCache() {
    try {
      const { cacheKey } = this.data;
      if (cacheKey) {
        wx.removeStorageSync(cacheKey);
        const listCacheKey = cacheKey.replace('inspection_cache', 'dormitory_list');
        wx.removeStorageSync(listCacheKey);
        console.log('🗑️ 已清理本地缓存:', cacheKey);
      }
    } catch (error) {
      console.error('❌ 清理缓存失败:', error);
    }
  },

  // 完成退出
  completeAndExit() {
    // 清理缓存
    this.clearCache();

    // 跳转到学生首页
    wx.reLaunch({
      url: '/pages/student/home/home'
    });
  },

  // 返回继续检查
  goBackToExecute() {
    wx.navigateBack();
  }
});
