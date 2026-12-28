// 批量更新系统数据页面
const app = getApp();

Page({
  data: {
    activeTab: 'identity',
    
    // 身份更新相关
    studentIds: '',
    selectedIdentities: [],
    updatingIdentities: false,
    identityUpdateResult: null,
    batchProgress: {
      current: 0,
      total: 0,
      completed: 0,
      failed: 0
    },
    
    // 寝室调换相关
    selectedFile: null,
    parsedData: [],
    previewData: [],
    updatingDormitories: false,
    dormitoryUpdateResult: null,
    tagsToDelete: [],
    fromSemesterUpdate: false
  },

  onLoad(options) {
    console.log('批量更新页面加载');
    if (options && options.tab === 'dormitory') {
      this.setData({
        activeTab: 'dormitory',
        fromSemesterUpdate: options.fromSemesterUpdate === '1'
      });
    }
  },

  // 返回上一页
  goBack() {
    if (this.data.fromSemesterUpdate) {
      wx.redirectTo({ url: '/pages/admin/semester-update/semester-update' });
      return;
    }
    wx.navigateBack({
      delta: 1
    });
  },

  // 标签页切换
  onTabChange(e) {
    this.setData({
      activeTab: e.detail.value
    });
  },

  // 学号输入变化
  onStudentIdsChange(e) {
    this.setData({
      studentIds: e.detail.value
    });
  },

  // 身份选择变化
  onIdentityChange(e) {
    this.setData({
      selectedIdentities: e.detail.value
    });
  },

  // 选择Excel文件
  chooseExcelFile() {
    wx.chooseMessageFile({
      count: 1,
      type: 'file',
      extension: ['xlsx', 'xls'],
      success: (res) => {
        const file = res.tempFiles[0];
        console.log('选择的文件:', file);
        
        this.setData({
          selectedFile: {
            name: file.name,
            size: this.formatFileSize(file.size),
            path: file.path
          }
        });
        
        // 解析Excel文件
        this.parseExcelFile(file.path);
      },
      fail: (err) => {
        console.error('选择文件失败:', err);
        wx.showToast({
          title: '选择文件失败',
          icon: 'error'
        });
      }
    });
  },

  // 移除文件
  removeFile() {
    this.setData({
      selectedFile: null,
      parsedData: [],
      previewData: []
    });
  },

  // 格式化文件大小
  formatFileSize(bytes) {
    if (bytes === 0) return '0 B';
    const k = 1024;
    const sizes = ['B', 'KB', 'MB', 'GB'];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + ' ' + sizes[i];
  },

  // 解析Excel文件
  parseExcelFile(filePath) {
    wx.showLoading({ title: '解析文件中...' });
    
    // 读取文件内容
    wx.getFileSystemManager().readFile({
      filePath: filePath,
      success: (res) => {
        // 将文件内容转换为base64
        const base64Data = wx.arrayBufferToBase64(res.data);
        
        // 调用云函数解析文件
        wx.cloud.callFunction({
          name: 'parseExcelFile',
          data: {
            fileData: base64Data
          }
        }).then(parseRes => {
          wx.hideLoading();
          
          console.log('解析结果:', parseRes);
          
          if (parseRes.result && parseRes.result.success) {
            console.log('解析成功，数据:', parseRes.result.data);
            console.log('数据长度:', parseRes.result.data.length);
            
            // 准备预览数据（前5条）
            const previewData = parseRes.result.data.slice(0, 5);
            
            this.setData({
              parsedData: parseRes.result.data,
              previewData: previewData
            });
            
            // 验证数据设置是否成功
            console.log('设置后的parsedData:', this.data.parsedData);
            
            wx.showToast({
              title: `解析成功，共${parseRes.result.data.length}条数据`,
              icon: 'success'
            });
          } else {
            throw new Error(parseRes.result?.message || '解析文件失败');
          }
        }).catch(parseErr => {
          wx.hideLoading();
          console.error('解析文件失败:', parseErr);
          wx.showToast({
            title: '解析文件失败: ' + parseErr.message,
            icon: 'error'
          });
        });
      },
      fail: (err) => {
        wx.hideLoading();
        console.error('读取文件失败:', err);
        wx.showToast({
          title: '读取文件失败',
          icon: 'error'
        });
      }
    });
  },

  // 批量更新学生身份
  async updateStudentIdentities() {
    const { studentIds, selectedIdentities } = this.data;
    
    if (!studentIds.trim()) {
      wx.showToast({
        title: '请输入学生学号',
        icon: 'error'
      });
      return;
    }
    
    if (selectedIdentities.length === 0) {
      wx.showToast({
        title: '请选择要更新的身份',
        icon: 'error'
      });
      return;
    }
    
    // 解析学号
    const ids = studentIds.split('\n')
      .map(id => id.trim())
      .filter(id => id);
    
    if (ids.length === 0) {
      wx.showToast({
        title: '请输入有效的学号',
        icon: 'error'
      });
      return;
    }
    
    console.log('要更新的学号总数:', ids.length);
    console.log('要更新的身份:', selectedIdentities);
    
    // 初始化进度
    this.setData({
      updatingIdentities: true,
      batchProgress: {
        current: 0,
        total: ids.length,
        completed: 0,
        failed: 0
      },
      identityUpdateResult: null
    });
    
    // 分批处理，每批10个
    const batchSize = 10;
    const batches = [];
    for (let i = 0; i < ids.length; i += batchSize) {
      batches.push(ids.slice(i, i + batchSize));
    }
    
    console.log(`将分${batches.length}批处理，每批最多${batchSize}个学号`);
    
    let totalResults = {
      successCount: 0,
      failedCount: 0,
      notFoundCount: 0,
      failedDetails: []
    };
    
    try {
      // 逐批处理
      for (let i = 0; i < batches.length; i++) {
        const batch = batches[i];
        console.log(`处理第${i + 1}批，包含${batch.length}个学号:`, batch);
        
        // 更新当前批次进度
        this.setData({
          'batchProgress.current': i + 1
        });
        
        try {
          // 调用云函数处理当前批次
          const result = await wx.cloud.callFunction({
            name: 'batchUpdateStudentIdentities',
            data: {
              studentIds: batch,
              identities: selectedIdentities
            }
          });
          
          console.log(`第${i + 1}批处理结果:`, result);
          
          if (result.result && result.result.success) {
            const batchResult = result.result.data;
            
            // 累加结果
            totalResults.successCount += batchResult.successCount || 0;
            totalResults.failedCount += batchResult.failedCount || 0;
            totalResults.notFoundCount += batchResult.notFoundCount || 0;
            totalResults.failedDetails.push(...(batchResult.failedDetails || []));
            
            // 更新进度
            this.setData({
              'batchProgress.completed': totalResults.successCount,
              'batchProgress.failed': totalResults.failedCount + totalResults.notFoundCount
            });
            
            console.log(`第${i + 1}批处理完成，成功:${batchResult.successCount}，失败:${batchResult.failedCount}，未找到:${batchResult.notFoundCount}`);
          } else {
            throw new Error(result.result?.message || `第${i + 1}批处理失败`);
          }
        } catch (batchError) {
          console.error(`第${i + 1}批处理失败:`, batchError);
          
          // 记录失败的学号
          batch.forEach(studentId => {
            totalResults.failedDetails.push({
              studentId: studentId,
              error: batchError.message || '处理失败'
            });
          });
          
          totalResults.failedCount += batch.length;
          this.setData({
            'batchProgress.failed': totalResults.failedCount + totalResults.notFoundCount
          });
        }
        
        // 批次间稍作延迟，避免请求过于频繁
        if (i < batches.length - 1) {
          await new Promise(resolve => setTimeout(resolve, 500));
        }
      }
      
      // 设置最终结果
      this.setData({
        identityUpdateResult: totalResults
      });
      
      // 显示完成提示
      const successMsg = `批量更新完成！成功:${totalResults.successCount}，失败:${totalResults.failedCount}，未找到:${totalResults.notFoundCount}`;
      wx.showModal({
        title: '更新完成',
        content: successMsg,
        showCancel: false,
        confirmText: '知道了'
      });
      
    } catch (error) {
      console.error('批量更新身份失败:', error);
      wx.showToast({
        title: '更新失败: ' + error.message,
        icon: 'error'
      });
    } finally {
      this.setData({ updatingIdentities: false });
    }
  },

  // 下载Excel模板
  downloadExcelTemplate() {
    wx.showLoading({ title: '生成模板中...' });
    
    // 调用云函数生成Excel模板
    wx.cloud.callFunction({
      name: 'generateExcelTemplate',
      data: {
        type: 'dormitory'
      }
    }).then(res => {
      wx.hideLoading();
      
      if (res.result && res.result.success) {
        // 下载模板文件
        wx.downloadFile({
          url: res.result.data.templateUrl,
          success: (downloadRes) => {
            if (downloadRes.statusCode === 200) {
              wx.openDocument({
                filePath: downloadRes.tempFilePath,
                showMenu: true,
                success: () => {
                  console.log('模板文件打开成功');
                },
                fail: (err) => {
                  console.error('打开模板文件失败:', err);
                  wx.showToast({
                    title: '打开模板失败',
                    icon: 'error'
                  });
                }
              });
            }
          },
          fail: (err) => {
            console.error('下载模板失败:', err);
            wx.showToast({
              title: '下载模板失败',
              icon: 'error'
            });
          }
        });
      } else {
        throw new Error(res.result?.message || '生成模板失败');
      }
    }).catch(err => {
      wx.hideLoading();
      console.error('生成Excel模板失败:', err);
      wx.showToast({
        title: '生成模板失败: ' + err.message,
        icon: 'error'
      });
    });
  },

  // 批量调换寝室
  async updateDormitories() {
    const { parsedData } = this.data;
    
    if (!parsedData || parsedData.length === 0) {
      wx.showToast({
        title: '请先选择并解析Excel文件',
        icon: 'error'
      });
      return;
    }
    
    this.setData({ updatingDormitories: true });
    
    try {
      console.log('要处理的学生数据:', parsedData);
      
      // 调用云函数
      const result = await wx.cloud.callFunction({
        name: 'batchUpdateDormitories',
        data: {
          students: parsedData
        }
      });
      
      console.log('批量调换寝室结果:', result);
      
      if (result.result && result.result.success) {
        this.setData({
          dormitoryUpdateResult: result.result.data
        });
        
        wx.showToast({
          title: '调换完成',
          icon: 'success'
        });
      } else {
        throw new Error(result.result?.message || '调换失败');
      }
    } catch (error) {
      console.error('批量调换寝室失败:', error);
      wx.showToast({
        title: '调换失败: ' + error.message,
        icon: 'error'
      });
    } finally {
      this.setData({ updatingDormitories: false });
    }
  },


  // 确认删除标签
  async confirmDeleteTags() {
    const { dormitoryUpdateResult } = this.data;
    
    if (!dormitoryUpdateResult || !dormitoryUpdateResult.tagsToDelete) {
      return;
    }
    
    wx.showModal({
      title: '确认删除标签',
      content: `确定要删除 ${dormitoryUpdateResult.tagsToDelete.length} 个寝室标签吗？`,
      success: async (res) => {
        if (res.confirm) {
          try {
            const result = await wx.cloud.callFunction({
              name: 'deleteDormitoryTags',
              data: {
                tags: dormitoryUpdateResult.tagsToDelete
              }
            });
            
            if (result.result && result.result.success) {
              wx.showToast({
                title: '标签删除成功',
                icon: 'success'
              });
              
              // 更新结果，移除已删除的标签
              this.setData({
                'dormitoryUpdateResult.tagsToDelete': []
              });
            } else {
              throw new Error(result.result?.message || '删除标签失败');
            }
          } catch (error) {
            console.error('删除标签失败:', error);
            wx.showToast({
              title: '删除标签失败: ' + error.message,
              icon: 'error'
            });
          }
        }
      }
    });
  }
});
