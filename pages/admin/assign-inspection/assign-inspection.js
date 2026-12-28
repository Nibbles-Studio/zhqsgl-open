// pages/admin/assign-inspection/assign-inspection.js
const app = getApp();
const fs = wx.getFileSystemManager();

Page({
  data: {
    loading: false,
    refreshing: false, // 下拉刷新状态
    uploadedTasks: [], // 上传解析后的任务列表
    batches: [], // 批次列表
    currentPage: 1,
    pageSize: 20,
    totalPages: 1,
    totalBatches: 0,
    statistics: {
      assigned: 0,
      completed: 0,
      overdue: 0,
      revoked: 0,
      total: 0
    },
    statusFilter: 'all', // all, assigned, completed, overdue
    showPreview: false, // 是否显示预览
    editingIndex: -1, // 正在编辑的任务索引
    editingTask: null, // 正在编辑的任务
    showAssigning: false,
    assignProgressText: '',
    assignProgressValue: 0,
    // 预览分页
    previewCurrentPage: 1,
    previewPageSize: 10,
    previewTotalPages: 1,
    previewDisplayTasks: [], // 当前页显示的任务
    // 批次详情弹窗
    showDetailPopup: false,
    currentBatchTasks: [],
    currentBatchInfo: null,
    // 批量撤回折叠面板
    showBatchRevokePanel: false,
    batchRevokeEmployeeId: '',
    // 下拉刷新配置
    pullDownRefreshProps: {
      loadingProps: {
        size: '36rpx',
      },
      loadingTexts: ['下拉刷新', '松手刷新', '正在刷新', '刷新完成'],
    },
  },

  onLoad() {
    this.loadBatchList();
  },

  // 下载模板
  async downloadTemplate() {
    wx.showLoading({ title: '生成模板中...' });
    
    try {
      const res = await wx.cloud.callFunction({
        name: 'generateExcelTemplate',
        data: {
          type: 'inspection_task'
        }
      });

      if (res.result && res.result.success) {
        const templateUrl = res.result.data.templateUrl;
        
        // 下载文件
        wx.downloadFile({
          url: templateUrl,
          success: (downloadRes) => {
            wx.hideLoading();
            
            // 保存到相册或打开文件
            wx.openDocument({
              filePath: downloadRes.tempFilePath,
              showMenu: true,
              success: () => {
                wx.showToast({
                  title: '模板已打开',
                  icon: 'success'
                });
              },
              fail: (err) => {
                console.error('打开文件失败:', err);
                wx.showToast({
                  title: '打开失败',
                  icon: 'error'
                });
              }
            });
          },
          fail: (err) => {
            wx.hideLoading();
            console.error('下载文件失败:', err);
            wx.showToast({
              title: '下载失败',
              icon: 'error'
            });
          }
        });
      } else {
        throw new Error(res.result?.message || '生成模板失败');
      }
    } catch (error) {
      wx.hideLoading();
      console.error('下载模板失败:', error);
      wx.showToast({
        title: '操作失败',
        icon: 'error'
      });
    }
  },

  // 上传表格
  async uploadFile() {
    try {
      // 选择文件
      const chooseRes = await wx.chooseMessageFile({
        count: 1,
        type: 'file',
        extension: ['xlsx', 'xls']
      });

      if (!chooseRes.tempFiles || chooseRes.tempFiles.length === 0) {
        return;
      }

      const file = chooseRes.tempFiles[0];
      wx.showLoading({ title: '解析中...' });

      // 读取文件内容
      fs.readFile({
        filePath: file.path,
        encoding: 'base64',
        success: async (readRes) => {
          try {
            // 调用云函数解析
            const parseResult = await wx.cloud.callFunction({
              name: 'parseExcelFile',
              data: {
                fileData: readRes.data,
                type: 'inspection_task'
              }
            });

            wx.hideLoading();

            if (parseResult.result && parseResult.result.success) {
              const tasks = parseResult.result.data;
              
              if (tasks.length === 0) {
                wx.showToast({
                  title: '未解析到数据',
                  icon: 'none'
                });
                return;
              }

              // 计算预览分页
              const previewTotalPages = Math.ceil(tasks.length / this.data.previewPageSize);
              
              // 显示预览
              this.setData({
                uploadedTasks: tasks,
                previewCurrentPage: 1,
                previewTotalPages: previewTotalPages,
                showPreview: true
              }, () => {
                this.updatePreviewDisplay();
              });

              wx.showToast({
                title: `成功解析${tasks.length}条`,
                icon: 'success'
              });
            } else {
              throw new Error(parseResult.result?.message || '解析失败');
            }
          } catch (error) {
            wx.hideLoading();
            console.error('解析Excel失败:', error);
            wx.showToast({
              title: error.message || '解析失败',
              icon: 'error'
            });
          }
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
    } catch (error) {
      wx.hideLoading();
      console.error('上传文件失败:', error);
      wx.showToast({
        title: '选择文件失败',
        icon: 'error'
      });
    }
  },

  // 更新预览显示（分页）
  updatePreviewDisplay() {
    const { uploadedTasks, previewCurrentPage, previewPageSize } = this.data;
    const startIndex = (previewCurrentPage - 1) * previewPageSize;
    const endIndex = startIndex + previewPageSize;
    const displayTasks = uploadedTasks.slice(startIndex, endIndex);
    
    this.setData({
      previewDisplayTasks: displayTasks
    });
  },

  // 预览上一页
  previewPrevPage() {
    if (this.data.previewCurrentPage > 1) {
      this.setData({
        previewCurrentPage: this.data.previewCurrentPage - 1
      }, () => {
        this.updatePreviewDisplay();
      });
    }
  },

  // 预览下一页
  previewNextPage() {
    if (this.data.previewCurrentPage < this.data.previewTotalPages) {
      this.setData({
        previewCurrentPage: this.data.previewCurrentPage + 1
      }, () => {
        this.updatePreviewDisplay();
      });
    }
  },

  // 关闭预览
  closePreview() {
    this.setData({
      showPreview: false,
      uploadedTasks: [],
      previewDisplayTasks: [],
      previewCurrentPage: 1,
      previewTotalPages: 1
    });
  },

  // 删除任务（从预览列表中）
  deleteTask(e) {
    const { index } = e.currentTarget.dataset;
    const { uploadedTasks, previewCurrentPage, previewPageSize } = this.data;
    
    // 计算实际索引
    const actualIndex = (previewCurrentPage - 1) * previewPageSize + index;
    const tasks = [...uploadedTasks];
    tasks.splice(actualIndex, 1);
    
    // 重新计算分页
    const previewTotalPages = Math.ceil(tasks.length / previewPageSize);
    let newCurrentPage = previewCurrentPage;
    
    // 如果当前页没有数据了，回到上一页
    if (newCurrentPage > previewTotalPages && previewTotalPages > 0) {
      newCurrentPage = previewTotalPages;
    }
    
    this.setData({ 
      uploadedTasks: tasks,
      previewCurrentPage: newCurrentPage,
      previewTotalPages: previewTotalPages
    }, () => {
      this.updatePreviewDisplay();
    });
  },

  // 编辑任务
  editTask(e) {
    const { index } = e.currentTarget.dataset;
    const { uploadedTasks, previewCurrentPage, previewPageSize } = this.data;
    
    // 计算实际索引
    const actualIndex = (previewCurrentPage - 1) * previewPageSize + index;
    const task = uploadedTasks[actualIndex];
    
    this.setData({
      editingIndex: actualIndex,
      editingTask: { ...task }
    });
  },

  // 保存编辑
  saveEdit() {
    const { editingIndex, editingTask, uploadedTasks } = this.data;
    const tasks = [...uploadedTasks];
    tasks[editingIndex] = editingTask;
    this.setData({
      uploadedTasks: tasks,
      editingIndex: -1,
      editingTask: null
    }, () => {
      this.updatePreviewDisplay();
    });
  },

  // 取消编辑
  cancelEdit() {
    this.setData({
      editingIndex: -1,
      editingTask: null
    });
  },

  // 编辑框输入
  onEditInput(e) {
    const { field } = e.currentTarget.dataset;
    this.setData({
      [`editingTask.${field}`]: e.detail.value
    });
  },

  // 提交分配
  async submitAssignment() {
    const { uploadedTasks } = this.data;
    
    if (uploadedTasks.length === 0) {
      wx.showToast({
        title: '没有待分配的任务',
        icon: 'none'
      });
      return;
    }

    // 验证数据完整性
    const invalidTasks = uploadedTasks.filter(task => 
      !task.studentId || !task.studentName || !task.dormitoryNumber
    );

    if (invalidTasks.length > 0) {
      wx.showToast({
        title: '存在不完整的数据',
        icon: 'error'
      });
      return;
    }

    this.setData({ showAssigning: true, assignProgressText: '查用户...', assignProgressValue: 0 });
    const adminId = (app.globalData.userInfo && app.globalData.userInfo._id) || wx.getStorageSync('userInfo')._id || wx.getStorageSync('userInfo').id;
    
    // 🔥 生成统一的批次ID，所有分批上传的任务都使用这个批次ID
    const unifiedBatchId = `${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
    console.log('🔍 生成统一批次ID:', unifiedBatchId);
    // 1. 按学号去查真实_id（支持字符串和数字类型）
    const studentIdList = uploadedTasks.map(t => t.studentId);
    console.log('🔍 待查询的学号列表:', studentIdList);
    console.log('🔍 学号类型示例:', typeof studentIdList[0], studentIdList[0]);
    
    let userRes;
    try {
      // 将所有学号统一转换为字符串（因为数据库中是字符串）
      const stringIdList = studentIdList.map(id => String(id));
      
      console.log('🔍 原始学号列表:', studentIdList);
      console.log('🔍 统一转换为字符串后:', stringIdList);
      console.log('🔍 示例对比 - 原始:', studentIdList[0], typeof studentIdList[0], '转换后:', stringIdList[0], typeof stringIdList[0]);
      
      const { callPageData } = require('../../../utils/page-data');
      const students = [];
      for (let offset = 0; offset < stringIdList.length; offset += 50) {
        const lookup = await callPageData('adminResolveStudents', {
          studentIds: stringIdList.slice(offset, offset + 50)
        });
        students.push.apply(students, lookup.students || []);
      }
      userRes = { data: students };
        
      console.log('🔍 数据库查询结果数量:', userRes.data.length);
      console.log('🔍 查询到的学生:', userRes.data.map(u => ({ 
        studentId: u.studentId, 
        type: typeof u.studentId,
        name: u.name || u.realName 
      })));
    } catch (e) {
      console.error('❌ 查询用户失败:', e);
      wx.hideLoading();
      this.setData({ showAssigning: false });
      wx.showToast({ title: '查用户失败:' + e.message, icon: 'error' });
      return;
    }
    const userMap = {};
    // 建立映射：支持原始学号（可能是字符串或数字）到 _id 的映射
    (userRes.data || []).forEach(u => { 
      const dbStudentId = u.studentId; // 数据库中的学号（字符串）
      
      // 同时建立字符串和数字形式的映射，确保无论 Excel 中是什么类型都能匹配
      userMap[dbStudentId] = u._id;           // 原始字符串
      userMap[String(dbStudentId)] = u._id;   // 确保字符串形式
      
      // 如果可以转换为数字，也建立数字形式的映射（应对 Excel 中的数字类型）
      const numId = Number(dbStudentId);
      if (!isNaN(numId)) {
        userMap[numId] = u._id;
      }
      
      console.log('🔍 建立映射:', {
        原始: dbStudentId,
        字符串: String(dbStudentId),
        数字: numId,
        _id: u._id
      });
    });
    
    console.log('🔍 userMap 映射表键值数量:', Object.keys(userMap).length);
    console.log('🔍 userMap 部分键值示例:', Object.keys(userMap).slice(0, 10));
    // 2. 映射assignment
    const validAssignments = [];
    const notFoundIds = [];
    for (const task of uploadedTasks) {
      console.log('🔍 尝试查找学号:', task.studentId, '类型:', typeof task.studentId);
      const dbId = userMap[task.studentId];
      console.log('🔍 映射结果:', dbId ? '找到' : '未找到');
      if (dbId) {
        validAssignments.push({
          studentId: dbId,
          studentName: task.studentName,
          dormitoryNumber: task.dormitoryNumber,
          description: '',
          deadline: null,
          assignedTime: new Date()
        });
      } else {
        console.log('❌ 学号未找到:', task.studentId, '将添加到notFoundIds');
        notFoundIds.push(task.studentId);
      }
    }
    console.log('✅ 有效任务数:', validAssignments.length);
    console.log('❌ 未找到的学号:', notFoundIds);
    
    // 3. 提示没有找到的
    if (notFoundIds.length > 0) {
      this.setData({ showAssigning: false });
      wx.showModal({
        title: '部分学号未找到',
        content: `${notFoundIds.join(', ')} 未找到，将跳过这些学生`,
        showCancel: false
      });
      // 如果没有有效任务，直接返回
      if (validAssignments.length === 0) {
        return;
      }
    }
    if (validAssignments.length === 0) {
      wx.hideLoading();
      this.setData({ showAssigning: false });
      wx.showToast({ title: '无有效任务', icon: 'none' });
      return;
    }
    // 4. 分批每10人提交
    const batchSize = 10;
    let batchNum = 0;
    const totalBatch = Math.ceil(validAssignments.length / batchSize);
    let hasError = false;
    for (let i = 0; i < validAssignments.length; i += batchSize) {
      batchNum++;
      const percent = Math.round(((i + Math.min(batchSize, validAssignments.length - i)) / validAssignments.length) * 100);
      this.setData({
        assignProgressText: `正在分配第 ${batchNum}/${totalBatch} 批（${Math.min(batchSize, validAssignments.length - i)}人）...`,
        assignProgressValue: percent
      });
      wx.showLoading({ title: this.data.assignProgressText });
      const batch = validAssignments.slice(i, i + batchSize);
      try {
        const res = await wx.cloud.callFunction({
          name: 'assignInspectionTasks',
          data: { 
            teacherId: adminId, 
            assignments: batch, 
            assignedBy: 'admin',
            batchId: unifiedBatchId, // 🔥 传递统一的批次ID
            isPartialBatch: true // 🔥 标记这是分批上传的一部分
          }
        });
        if (!(res.result && res.result.success)) {
          hasError = true;
        }
      } catch (e) {
        hasError = true;
      }
    }
    wx.hideLoading();
    this.setData({ showAssigning: false, assignProgressText: '', assignProgressValue: 0 });
    if (!hasError) {
      wx.showToast({ title: '分配成功', icon: 'success' });
      this.setData({ showPreview: false, uploadedTasks: [] });
      this.loadBatchList();
    } else {
      wx.showToast({ title: '部分分配失败', icon: 'error' });
    }
  },

  // 加载批次列表
  async loadBatchList() {
    this.setData({ loading: true });

    try {
      const { currentPage, pageSize, statusFilter } = this.data;

      const res = await wx.cloud.callFunction({
        name: 'getBatchList',
        data: {
          assignedBy: 'admin',
          page: currentPage,
          pageSize: pageSize,
          statusFilter: statusFilter
        }
      });

      if (res.result && res.result.success) {
        const { batches, total, totalPages, statistics } = res.result.data;

        console.log('🔍 批次列表:', batches);

        this.setData({
          batches: batches,
          totalBatches: total,
          totalPages: totalPages,
          statistics: statistics
        });
      } else {
        throw new Error(res.result?.message || '加载失败');
      }
    } catch (error) {
      console.error('加载批次列表失败:', error);
      wx.showToast({
        title: '加载失败',
        icon: 'error'
      });
    } finally {
      this.setData({ loading: false });
    }
  },

  // 显示批次详情
  async showBatchDetail(e) {
    const { batchId, batchName } = e.currentTarget.dataset;
    
    if (!batchId) {
      return;
    }

    wx.showLoading({ title: '加载中...' });

    try {
      const res = await wx.cloud.callFunction({
        name: 'getBatchTasks',
        data: {
          batchId: batchId,
          statusFilter: 'assigned' // 只显示未完成的
        }
      });

      wx.hideLoading();

      if (res.result && res.result.success) {
        const tasks = res.result.data.tasks || [];
        
        this.setData({
          currentBatchTasks: tasks,
          currentBatchInfo: { batchId, batchName },
          showDetailPopup: true
        });
      } else {
        throw new Error(res.result?.message || '加载失败');
      }
    } catch (error) {
      wx.hideLoading();
      console.error('加载批次详情失败:', error);
      wx.showToast({
        title: '加载失败',
        icon: 'error'
      });
    }
  },

  // 关闭批次详情弹窗
  closeDetailPopup() {
    this.setData({
      showDetailPopup: false,
      currentBatchTasks: [],
      currentBatchInfo: null
    });
  },

  // 弹窗可见性变化
  onDetailPopupChange(e) {
    if (!e.detail.visible) {
      this.closeDetailPopup();
    }
  },

  // 左滑撤回任务
  onSwipeRevokeTask(e) {
    const task = e.currentTarget.dataset.task;
    console.log('🔍 左滑撤回任务:', task);
    
    if (!task || !task._id) {
      wx.showToast({
        title: '任务信息错误',
        icon: 'error'
      });
      return;
    }

    // 显示撤回确认弹窗
    this.setData({
      showRevokeDialog: true,
      currentRevokeTask: task,
      revokeSource: 'swipe', // 标记为左滑撤回
      showDetailPopup: false // 关闭详情弹窗
    });
  },

  // 切换状态筛选
  onStatusChange(e) {
    const { status } = e.currentTarget.dataset;
    this.setData({
      statusFilter: status,
      currentPage: 1
    }, () => {
      this.loadBatchList();
    });
  },

  // 翻页
  onPageChange(e) {
    this.setData({
      currentPage: e.detail.current
    }, () => {
      this.loadBatchList();
    });
  },

  // 下拉刷新
  onPullDownRefresh() {
    this.setData({ currentPage: 1 }, () => {
      this.loadBatchList().then(() => {
        wx.stopPullDownRefresh();
      });
    });
  },

  // 格式化日期
  formatDate(date) {
    if (!date) return '-';
    const d = new Date(date);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  },

  // 获取学生标识（用于撤回）
  getStudentIdentifier(task = {}) {
    return task.studentEmployeeId || task.employeeId || task.studentId || task.studentNo || '';
  },

  // 撤回任务
  onRevokeTask(e) {
    const { task } = e.currentTarget.dataset;
    this.setData({
      currentRevokeTask: task,
      showRevokeDialog: true
    });
  },

  // 取消撤回
  cancelRevoke() {
    this.setData({
      showRevokeDialog: false,
      currentRevokeTask: null
    });
  },

  // 确认撤回
  async confirmRevoke() {
    const { currentRevokeTask, currentBatchInfo, revokeSource } = this.data;
    
    if (!currentRevokeTask) {
      return;
    }

    console.log('🔍 当前撤回任务数据:', currentRevokeTask);
    console.log('🔍 撤回来源:', revokeSource);

    wx.showLoading({ title: '撤回中...' });

    try {
      let callData = {
        assignedBy: 'admin' // 标记为管理员撤回
      };

      // 判断是单个撤回还是批量撤回
      if (revokeSource === 'swipe' && currentRevokeTask._id) {
        // 左滑撤回：单个任务撤回
        console.log('🔍 单个撤回模式，任务ID:', currentRevokeTask._id);
        callData.taskId = currentRevokeTask._id;
      } else {
        // 弹窗撤回：批量撤回该学生在该批次的所有任务
        const studentEmployeeId = this.getStudentIdentifier(currentRevokeTask);
        const batchId = currentRevokeTask.batchId || currentBatchInfo?.batchId;

        if (!studentEmployeeId) {
          wx.showToast({
            title: '未找到该学生的学号信息',
            icon: 'error'
          });
          wx.hideLoading();
          return;
        }

        if (!batchId) {
          wx.showToast({
            title: '缺少批次信息，无法撤回',
            icon: 'error'
          });
          wx.hideLoading();
          return;
        }

        console.log('🔍 批量撤回模式，学号:', studentEmployeeId, '批次ID:', batchId);
        callData.studentEmployeeId = String(studentEmployeeId);
        callData.batchId = batchId;
      }

      const res = await wx.cloud.callFunction({
        name: 'revokeInspectionTask',
        data: callData
      });

      wx.hideLoading();

      console.log('🔍 撤回结果:', res.result);

      if (res.result && res.result.success) {
        const data = res.result.data || {};
        const revokedCount = data.revokedCount || 1;
        const studentName = data.studentName || currentRevokeTask.studentName || '';
        let message = `成功撤回${studentName ? ` ${studentName} ` : ''}的${revokedCount}个任务`;

        if (data.notificationSent) {
          message += '\n已发送撤回通知';
        } else if (data.notificationError) {
          message += `\n通知发送失败：${data.notificationError}`;
        }

        wx.showModal({
          title: '撤回成功',
          content: message,
          showCancel: false,
          confirmText: '知道了'
        });

        // 关闭弹窗并清除撤回来源标记
        this.setData({
          revokeSource: null
        }, () => {
          this.cancelRevoke();
        });

        // 刷新批次列表
        this.loadBatchList();

        // 如果当前批次详情正在查看或刚关闭，重新拉取数据库数据
        if (currentBatchInfo && currentBatchInfo.batchId) {
          this.showBatchDetail({ currentTarget: { dataset: currentBatchInfo } });
        }
      } else {
        throw new Error(res.result?.message || '撤回失败');
      }
    } catch (error) {
      wx.hideLoading();
      console.error('撤回任务失败:', error);
      wx.showToast({
        title: error.message || '撤回失败',
        icon: 'error'
      });
    }
  },

  // Tab 切换
  onTabChange(e) {
    const status = e.detail.value;
    this.setData({
      statusFilter: status,
      currentPage: 1
    }, () => {
      this.loadBatchList();
    });
  },

  // 下拉刷新
  onPullDownRefresh() {
    // 使用节流方式处理下拉刷新，避免频繁触发
    if (this.data.refreshing) return;
    
    this.setData({ refreshing: true });
    
    // 使用wx.nextTick确保在下一帧执行，减少卡顿
    wx.nextTick(() => {
      // 重置到第一页并刷新数据
      this.setData({ currentPage: 1 }, () => {
        this.loadBatchList()
          .then(() => {
            // 延迟一小段时间再关闭刷新状态，提供更好的视觉反馈
            setTimeout(() => {
              this.setData({ refreshing: false });
              wx.showToast({
                title: '刷新完成',
                icon: 'success',
                duration: 1000
              });
            }, 300);
          })
          .catch(error => {
            console.error('刷新数据失败:', error);
            this.setData({ refreshing: false });
            wx.showToast({
              title: '刷新失败',
              icon: 'error'
            });
          });
      });
    });
  },

  // 切换批量撤回折叠面板
  toggleBatchRevokePanel() {
    this.setData({
      showBatchRevokePanel: !this.data.showBatchRevokePanel
    });
  },

  // 输入学号
  onBatchRevokeEmployeeIdInput(e) {
    this.setData({
      batchRevokeEmployeeId: e.detail.value
    });
  },

  // 确认批量撤回
  async confirmBatchRevoke() {
    const { batchRevokeEmployeeId, currentBatchInfo } = this.data;
    
    // 验证学号
    if (!batchRevokeEmployeeId || batchRevokeEmployeeId.trim() === '') {
      wx.showToast({
        title: '请输入学号',
        icon: 'error'
      });
      return;
    }
    
    // 验证学号格式（10位数字）
    if (!/^\d{10}$/.test(batchRevokeEmployeeId)) {
      wx.showToast({
        title: '学号格式错误（应为10位数字）',
        icon: 'error',
        duration: 2000
      });
      return;
    }
    
    // 显示加载提示
    wx.showLoading({ title: '正在撤回...' });
    
    try {
      console.log('🔍 批量撤回参数:', {
        studentEmployeeId: batchRevokeEmployeeId,
        batchId: currentBatchInfo.batchId,
        assignedBy: 'admin'
      });
      
      const res = await wx.cloud.callFunction({
        name: 'revokeInspectionTask',
        data: {
          studentEmployeeId: batchRevokeEmployeeId,
          batchId: currentBatchInfo.batchId,
          assignedBy: 'admin'
        }
      });
      
      wx.hideLoading();
      
      console.log('🔍 批量撤回结果:', res.result);
      console.log('🔍 完整响应:', res);
      
      if (res.result && res.result.success) {
        const data = res.result.data;
        
        // 显示详细的撤回结果
        let message = `成功撤回学生 ${data.studentName || ''} 的 ${data.revokedCount || 0} 个任务`;
        
        if (data.notificationSent) {
          message += '\n已发送撤回通知';
        } else if (data.notificationError) {
          message += `\n通知发送失败：${data.notificationError}`;
        }
        
        wx.showModal({
          title: '批量撤回成功',
          content: message,
          showCancel: false,
          confirmText: '知道了',
          success: () => {
            // 清空输入并关闭折叠面板
            this.setData({
              batchRevokeEmployeeId: '',
              showBatchRevokePanel: false
            });
            
            // 刷新批次列表和详情
            this.loadBatchList();
            
            // 重新加载当前批次的详情
            if (currentBatchInfo && currentBatchInfo.batchId) {
              this.showBatchDetail({
                currentTarget: {
                  dataset: {
                    batchId: currentBatchInfo.batchId,
                    batchName: currentBatchInfo.batchName
                  }
                }
              });
            }
          }
        });
      } else {
        throw new Error(res.result?.message || '批量撤回失败');
      }
    } catch (error) {
      wx.hideLoading();
      console.error('批量撤回失败:', error);
      
      wx.showModal({
        title: '批量撤回失败',
        content: error.message || '操作失败，请重试',
        showCancel: false,
        confirmText: '知道了'
      });
    }
  },

  // 返回
  goBack() {
    wx.navigateBack();
  }
});
