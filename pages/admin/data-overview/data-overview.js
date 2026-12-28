// 管理端 - 数据总览 - TDesign规范版
Page({
  data: {
    // 当前选中的底部导航项
    current: 'problems',
    
    // 日期范围选择
    datePickerVisible: false,
    datePickerTab: 'quick',
    dateRangeValue: [],
    dateRange: '',
    dateTimeRangeValue: [],
    // 自定义日期（教师端风格）
    customStartDate: '',
    customEndDate: '',
    today: '',
    
    // 数据类型（去除用户活跃）
    dataTypePickerVisible: false,
    dataTypeValue: [0],
    dataTypeColumns: [
      { label: '全部', value: 0 },
      { label: '查寝记录', value: 1 }
    ],
    dataType: '全部',
    
    // 核心统计数据
    coreStats: {
      totalUsers: 0,
      totalDormitories: 0,
      totalProblems: 0
    },
    
    // 图表相关
    chartOptions: [
      { label: '问题标签分布比例', value: 'problems' },
      { label: '检查频率（按星期）', value: 'frequency' }
    ],
    selectedChart: 'problems',
    
    // 图表数据
    problemTypeStats: [],
    inspectionFrequency: [],
    
    // 数据明细标签页（移除问题记录）
    activeTab: '0',
    
    // 查寝记录
    inspectionRecords: [],
    searchKeyword: '', // 搜索关键词
    currentPage: 1,
    pageSize: 20,
    totalRecords: 0,
    hasMore: true,
    loadingMore: false,
    
    // 查寝记录详情弹窗
    inspectionDetailVisible: false,
    currentInspection: null,
    
    // 问题记录已移除
    
    // 用户活跃（移除）
    
    // 图表初始化状态
    chartsInitialized: false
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
      dateRange: `${todayStr} 至 ${todayStr}`,
      dateTimeRangeValue: [`${todayStr} 00:00`, `${todayStr} 23:59`]
    });
    
    this.loadData();
  },

  onReady() {
    this.tryDrawCharts();
  },

  onShow() {
    this.tryDrawCharts();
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
      dateRange: `${start} 至 ${end}`
    });
    this.loadData();
  },

  // 返回上一页
  onBack() {
    wx.navigateBack();
  },

  // 加载数据
  loadData(loadMore = false) {
    if (!loadMore) {
      wx.showLoading({
        title: '加载中...',
      });
    }
    
    const { dateRange, dataType, currentPage, pageSize, searchKeyword } = this.data;
    const dateRangeArray = dateRange.split(' 至 ');
    
    wx.cloud.callFunction({
      name: 'getDataOverview',
      data: {
        dateRange: dateRangeArray,
        dataType,
        page: currentPage,
        pageSize: pageSize,
        searchKeyword: searchKeyword
      }
    }).then(res => {
      wx.hideLoading();
      console.log('云函数返回结果:', res);
      if (res.result && res.result.success) {
        // 确保核心统计数据正确显示
        const coreStats = res.result.data.coreStats || {};
        console.log('核心统计数据:', coreStats);
        // 兼容云函数返回位置：可能在顶层或 coreStats 内
        const problemTypeStats = res.result.data.problemTypeStats || (coreStats && coreStats.problemTypeStats) || [];
        const inspectionFrequency = res.result.data.inspectionFrequency || (coreStats && coreStats.inspectionFrequency) || [];
        console.log('🔍 管理端接收到的problemTypeStats:', problemTypeStats);
        console.log('🔍 problemTypeStats类型:', typeof problemTypeStats, Array.isArray(problemTypeStats));
        
        const newRecords = res.result.data.inspectionRecords || [];
        const total = res.result.data.total || 0;
        
        // 如果是加载更多，追加数据；否则替换数据
        const inspectionRecords = loadMore 
          ? [...this.data.inspectionRecords, ...newRecords]
          : newRecords;
        
        // 计算是否还有更多数据
        const hasMore = inspectionRecords.length < total;
        
        this.setData({
          coreStats: {
            totalUsers: coreStats.totalUsers || 0,
            totalDormitories: coreStats.totalDormitories || 0,
            totalProblems: coreStats.totalProblems || 0
          },
          problemTypeStats: problemTypeStats,
          inspectionFrequency: inspectionFrequency,
          inspectionRecords: inspectionRecords,
          totalRecords: total,
          hasMore: hasMore,
          loadingMore: false
        }, () => {
          // 保障 setData 完成后再准备与绘制
          console.log('🔧 数据已设置，开始准备图表数据...');
          this.prepareChartData(res.result.data);
          if (this.data.selectedChart === 'problems' && !loadMore) {
            // 再给一帧时间让 wx:if 渲染出 canvas
            wx.nextTick(() => {
              setTimeout(() => this.drawProblemPieChart(), 300);
            });
          }
        });
      } else {
        console.error('云函数返回失败:', res.result);
        this.setData({ loadingMore: false });
        wx.showToast({
          title: '加载失败: ' + (res.result?.message || res.result?.error || '未知错误'),
          icon: 'error',
          duration: 3000
        });
      }
    }).catch(err => {
      wx.hideLoading();
      this.setData({ loadingMore: false });
      console.error('加载数据总览失败:', err);
      console.error('错误详情:', {
        message: err.message,
        stack: err.stack,
        errMsg: err.errMsg
      });
      wx.showToast({
        title: '加载失败: ' + (err.message || err.errMsg || '未知错误'),
        icon: 'error',
        duration: 3000
      });
    });
  },

  // 刷新数据
  refreshData() {
    this.setData({ 
      currentPage: 1, 
      inspectionRecords: [],
      hasMore: true
    });
    this.loadData();
  },
  
  // 搜索框变化
  onSearchChange(e) {
    this.setData({ searchKeyword: e.detail.value });
  },
  
  // 执行搜索
  onSearch() {
    this.setData({ 
      currentPage: 1, 
      inspectionRecords: [],
      hasMore: true
    });
    this.loadData();
  },
  
  // 清空搜索
  onSearchClear() {
    this.setData({ 
      searchKeyword: '',
      currentPage: 1, 
      inspectionRecords: [],
      hasMore: true
    });
    this.loadData();
  },
  
  // 加载更多
  loadMoreRecords() {
    if (this.data.loadingMore || !this.data.hasMore) {
      return;
    }
    
    this.setData({ 
      loadingMore: true,
      currentPage: this.data.currentPage + 1
    });
    this.loadData(true);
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
    if (!customStartDate || !customEndDate) return;
    this.setData({
      dateRangeValue: [customStartDate, customEndDate],
      dateRange: `${customStartDate} 至 ${customEndDate}`
    });
    this.loadData();
  },

  // 日期范围变化
  onDateRangeChange(e) {
    this.setData({
      dateRangeValue: e.detail.value
    });
  },

  // 日期-分钟粒度变化
  onDateTimeRangeChange(e) {
    this.setData({
      dateTimeRangeValue: e.detail.value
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
    const { datePickerTab } = this.data;
    if (datePickerTab === 'datetime') {
      const [s, e] = this.data.dateTimeRangeValue;
      this.setData({
        dateRange: `${s} 至 ${e}`,
        datePickerVisible: false
      });
    } else {
      const [start, end] = this.data.dateRangeValue;
      this.setData({
        dateRange: `${start} 至 ${end}`,
        datePickerVisible: false
      });
    }
    
    // 重新加载数据
    this.loadData();
  },

  // 显示数据类型选择器
  showDataTypePicker() {
    this.setData({
      dataTypePickerVisible: true
    });
  },

  // 数据类型选择器可见性变化
  onDataTypePickerVisibleChange(e) {
    if (!e.detail.visible) {
      this.setData({
        dataTypePickerVisible: false
      });
    }
  },

  // 数据类型变化
  onDataTypeChange(e) {
    this.setData({
      dataTypeValue: e.detail.value
    });
  },

  // 取消数据类型选择
  cancelDataTypePicker() {
    this.setData({
      dataTypePickerVisible: false
    });
  },

  // 确认数据类型选择
  confirmDataTypePicker() {
    const index = this.data.dataTypeValue[0];
    const dataType = this.data.dataTypeColumns[index].label;
    this.setData({
      dataType,
      dataTypePickerVisible: false
    });
    
    // 重新加载数据
    this.loadData();
  },

  // 图表类型变化
  onChartChange(e) {
    console.log('🎨 图表切换:', e.detail.value);
    this.setData({
      selectedChart: e.detail.value
    });
    
    // 如果切换到问题统计图表，绘制扇形图
    if (e.detail.value === 'problems') {
      console.log('🎨 切换到问题统计图表，准备绘制扇形图...');
      setTimeout(() => {
        this.drawProblemPieChart();
      }, 300); // 增加延迟时间
    }
  },

  // 标签页变化
  onTabChange(e) {
    this.setData({
      activeTab: e.detail.value
    });
  },

  // 查看查寝记录详情
  viewRecordDetail(e) {
    const item = e.currentTarget.dataset.item;
    this.setData({
      currentInspection: item,
      inspectionDetailVisible: true
    });
  },
  
  // 关闭详情弹窗
  closeInspectionDetail() {
    this.setData({
      inspectionDetailVisible: false,
      currentInspection: null
    });
  },
  
  // 详情弹窗可见性变化
  onDetailVisibleChange(e) {
    if (!e.detail.visible) {
      this.closeInspectionDetail();
    }
  },
  
  // 查看完整详情
  viewFullDetail() {
    const item = this.data.currentInspection;
    if (item) {
      wx.navigateTo({ 
        url: `/pages/teacher/inspection-detail/inspection-detail?id=${item.id}` 
      });
    }
  },
  
  // 删除检查记录
  deleteInspectionRecord() {
    const item = this.data.currentInspection;
    if (!item) return;
    
    wx.showModal({
      title: '确认删除',
      content: `确定要删除寝室"${item.dormitoryName}"的检查记录吗？此操作不可恢复。`,
      confirmText: '删除',
      confirmColor: '#e34d59',
      success: (res) => {
        if (res.confirm) {
          wx.showLoading({ title: '删除中...' });
          
          wx.cloud.callFunction({
            name: 'deleteInspectionRecord',
            data: {
              inspectionId: item.id
            }
          }).then(result => {
            wx.hideLoading();
            
            if (result.result && result.result.success) {
              wx.showToast({
                title: '删除成功',
                icon: 'success'
              });
              
              // 关闭弹窗
              this.closeInspectionDetail();
              
              // 刷新数据
              this.refreshData();
            } else {
              wx.showToast({
                title: result.result?.message || '删除失败',
                icon: 'error'
              });
            }
          }).catch(err => {
            wx.hideLoading();
            console.error('删除检查记录失败:', err);
            wx.showToast({
              title: '删除失败',
              icon: 'error'
            });
          });
        }
      }
    });
  },

    // 查看问题记录详情已移除
  // 查看用户详情
  viewUserDetail(e) {
    const item = e.currentTarget.dataset.item;
    wx.showModal({
      title: '用户活跃详情',
      content: `用户：${item.userName}\n角色：${item.userRole}\n最后活跃：${item.lastActiveTime}\n活跃次数：${item.activityCount}次`,
      showCancel: false,
      confirmText: '确定'
    });
  },

  // 导出数据
  async exportData() {
    wx.showLoading({
      title: '准备导出...',
    });
    
    try {
      const { dateRange, dataType } = this.data;
      const dateRangeArray = dateRange.split(' 至 ');
      
      const result = await wx.cloud.callFunction({
        name: 'exportDataOverview',
        data: {
          dateRange: dateRangeArray,
          dataType
        }
      });
      
      wx.hideLoading();
      
      if (result.result && result.result.success) {
        wx.showModal({
          title: '导出成功',
          content: `数据已导出完成，共导出 ${result.result.data.recordCount} 条记录。文件已保存到云存储。`,
          showCancel: false,
          confirmText: '确定'
        });
      } else {
        wx.showToast({
          title: result.result?.message || '导出失败',
          icon: 'error'
        });
      }
    } catch (error) {
      wx.hideLoading();
      console.error('导出数据失败:', error);
      wx.showToast({
        title: '导出失败',
        icon: 'error'
      });
    }
  },

  // 准备图表数据
  prepareChartData(data) {
    console.log('准备图表数据:', data);
    
    // 直接使用云函数返回的检查频率数据（已通过聚合查询统计所有记录）
    // 不要使用分页后的 inspectionRecords 重新计算，因为那只是部分数据
    const inspectionFrequency = data.inspectionFrequency || this.data.inspectionFrequency || [];
    console.log('🔍 使用云函数返回的检查频率数据:', inspectionFrequency);
    
    // 格式化时间为 UTC+8（北京时间），将原始时间视为 UTC 再加 8 小时
    const formatTime = (timeStr) => {
      if (!timeStr) return '暂无';
      try {
        const s = String(timeStr).replace('T', ' ');
        const parts = s.split(' ');
        const datePart = parts[0] || '';
        const timePart = parts[1] || '00:00:00';
        const [y, m, d] = datePart.split('-').map((n) => parseInt(n, 10));
        const [hh, mm, ss] = timePart.split(':').map((n) => parseInt(n, 10));
        if (!y || !m || !d) return String(timeStr);
        const utcMs = Date.UTC(y, m - 1, d, hh || 0, mm || 0, ss || 0);
        const bj = new Date(utcMs + 8 * 60 * 60 * 1000);
        const pad = (n) => String(n).padStart(2, '0');
        const out = `${bj.getUTCFullYear()}-${pad(bj.getUTCMonth() + 1)}-${pad(bj.getUTCDate())} ${pad(bj.getUTCHours())}:${pad(bj.getUTCMinutes())}:${pad(bj.getUTCSeconds())}`;
        return out;
      } catch (e) {
        return String(timeStr);
      }
    };

    // 计算展示状态
    const computeStatusText = (rec) => {
      try {
        const issues = Array.isArray(rec.issues) ? rec.issues : (Array.isArray(rec.problemTags) ? rec.problemTags : []);
        const hasIssues = issues.length > 0;
        const rectStatus = (rec.rectificationStatus || rec.rectification_status || (rec.rectification && rec.rectification.status) || '').toLowerCase();
        if (!hasIssues) return '正常';
        if (['approved','completed','done','passed','resolved','ok','已通过','已完成','已整改'].includes(rectStatus)) return '已整改';
        return '待整改';
      } catch (_) { return rec.status || '未知'; }
    };

    const inspectionRecords = (data.inspectionRecords || []).map(item => ({
      ...item,
      displayTime: formatTime(item.inspectionTime),
      displayStatus: computeStatusText(item)
    }));

    // 更新数据（保持检查频率数据不变，因为它是从云函数正确获取的）
    this.setData({
      inspectionFrequency: inspectionFrequency, // 使用云函数返回的数据
      inspectionRecords
    });
    
    // 如果当前选中的是问题统计图表，绘制扇形图
    if (this.data.selectedChart === 'problems') {
      setTimeout(() => {
        this.drawProblemPieChart();
      }, 500);
    }
  },

  // 绘制问题类型扇形图
  drawProblemPieChart() {
    try {
      console.log('🎨 开始绘制管理端问题类型扇形图...');
      console.log('🎨 当前选中的图表:', this.data.selectedChart);
      console.log('🎨 问题类型数据:', this.data.problemTypeStats);
      
      const tryOnce = (attempt = 1) => {
        const maxAttempts = 10; // 增加重试次数
        const query = wx.createSelectorQuery().in(this);
        query.select('#adminProblemPieChart2d')
          .fields({ node: true, size: true })
          .exec((res) => {
            console.log(`🎨 第${attempt}次尝试获取Canvas节点:`, res);
            if (!res || !res[0] || !res[0].node) {
              console.warn(`🎨 无法获取Canvas节点，重试(${attempt}/${maxAttempts})...`);
              if (attempt < maxAttempts) {
                // 增加延迟时间，给Canvas更多渲染时间
                const delay = attempt <= 3 ? 300 : 500;
                setTimeout(() => wx.nextTick(() => tryOnce(attempt + 1)), delay);
              } else {
                console.error('🎨 Canvas节点获取失败，已达到最大重试次数');
              }
              return;
            }
            console.log('🎨 成功获取Canvas节点，开始绘制...');
            const canvas = res[0].node;
            const ctx = canvas.getContext('2d');
            const data = this.data.problemTypeStats;
            this.drawPieChartWith2D(canvas, ctx, data);
          });
      };
      // 确保在渲染完成后再尝试，增加初始延迟
      setTimeout(() => wx.nextTick(() => tryOnce(1)), 200);
    } catch (error) {
      console.error('🎨 绘制问题类型扇形图失败:', error);
    }
  },

  // 使用Canvas 2D绘制扇形图
  drawPieChartWith2D(canvas, ctx, data) {
    try {
      console.log('🎨 使用Canvas 2D绘制管理端扇形图...');
      console.log('🎨 问题类型数据:', data);
      console.log('🎨 数据类型:', typeof data, Array.isArray(data));
      
      if (!data || !Array.isArray(data) || data.length === 0) {
        console.log('🎨 没有问题标签数据，跳过扇形图绘制');
        return;
      }

      // 设置画布尺寸
      const dpr = wx.getSystemInfoSync().pixelRatio;
      const canvasSize = 500; // 对应CSS中的500rpx
      canvas.width = canvasSize * dpr;
      canvas.height = canvasSize * dpr;
      ctx.scale(dpr, dpr);
      
      const centerX = canvasSize / 2; // 250
      const centerY = canvasSize / 2; // 250
      const radius = canvasSize / 2 - 20; // 230，留出边距
      
      // 计算总数
      const total = data.reduce((sum, item) => {
        const count = item && typeof item.count === 'number' ? item.count : 0;
        return sum + count;
      }, 0);
      console.log('🎨 问题标签总数:', total);
      console.log('🎨 画布尺寸:', { centerX, centerY, radius, dpr });
      
      if (total === 0) {
        console.log('🎨 问题标签总数为0，跳过扇形图绘制');
        return;
      }

      // 清空画布
      ctx.clearRect(0, 0, canvasSize, canvasSize);

      let currentAngle = -Math.PI / 2; // 从顶部开始

      // 颜色分层：管理端为黄色/红色类别分配多种深浅
      const yellowShades = ['#fff7cc', '#ffeb99', '#ffe066', '#ffd633', '#ffcc00'];
      const redShades = ['#ffd6d6', '#ffadad', '#ff8585', '#ff5c5c', '#ff3333'];
      let yellowIdx = 0;
      let redIdx = 0;

      data.forEach((item, index) => {
        if (!item || typeof item.count !== 'number') {
          console.warn('🎨 跳过无效数据项:', item);
          return;
        }
        
        const sliceAngle = (item.count / total) * 2 * Math.PI;
        console.log(`🎨 绘制扇形 ${index + 1}:`, {
          name: item.name,
          count: item.count,
          color: item.color,
          angle: sliceAngle
        });
        
        // 绘制扇形
        ctx.beginPath();
        ctx.moveTo(centerX, centerY);
        ctx.arc(centerX, centerY, radius, currentAngle, currentAngle + sliceAngle);
        ctx.closePath();
        // 使用数据中的原始颜色，确保与图例颜色一致
        ctx.fillStyle = item.color || '#cccccc';
        ctx.fill();
        
        // 绘制边框
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 2;
        ctx.stroke();
        
        currentAngle += sliceAngle;
      });

      // 绘制中心圆
      const centerRadius = radius * 0.3; // 中心圆半径为外圆的30%
      ctx.beginPath();
      ctx.arc(centerX, centerY, centerRadius, 0, 2 * Math.PI);
      ctx.fillStyle = '#ffffff';
      ctx.fill();
      ctx.strokeStyle = '#e0e0e0';
      ctx.lineWidth = 1;
      ctx.stroke();

      // 绘制总数文字
      ctx.fillStyle = '#333333';
      const fontSize = Math.max(12, centerRadius * 0.4);
      const smallFontSize = Math.max(10, centerRadius * 0.3);
      ctx.font = `bold ${fontSize}px sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(total.toString(), centerX, centerY - centerRadius * 0.2);
      ctx.font = `${smallFontSize}px sans-serif`;
      ctx.fillText('标签总数', centerX, centerY + centerRadius * 0.3);
      
      console.log('🎨 中心圆信息:', { centerRadius, fontSize, smallFontSize });
      console.log('🎨 管理端问题标签分布扇形图绘制完成');
    } catch (error) {
      console.error('🎨 绘制问题类型扇形图失败:', error);
      console.error('🎨 错误堆栈:', error.stack);
    }
  },

  // 安全绘制封装
  tryDrawCharts(delay = 0) {
    const draw = () => wx.nextTick(() => this.drawCharts());
    if (delay > 0) {
      setTimeout(draw, delay);
    } else {
      draw();
    }
  },

  // 准备查寝频率数据（按星期）
  prepareInspectionFrequency(records) {
    if (!records || records.length === 0) return [];
    
    // 按星期分组统计
    const weekMap = {
      '周一': 0, '周二': 0, '周三': 0, '周四': 0, '周五': 0, '周六': 0, '周日': 0
    };
    
    records.forEach(record => {
      // 修复iOS日期格式兼容性问题
      let dateStr = record.inspectionTime;
      if (dateStr && typeof dateStr === 'string') {
        // 将 "yyyy-MM-dd HH:mm:ss" 格式转换为 "yyyy-MM-ddTHH:mm:ss" 格式
        dateStr = dateStr.replace(' ', 'T');
      }
      const date = new Date(dateStr);
      const dayOfWeek = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'][date.getDay()];
      if (weekMap.hasOwnProperty(dayOfWeek)) {
        weekMap[dayOfWeek]++;
      }
    });
    
    // 转换为数组
    const frequencyData = Object.keys(weekMap).map(day => ({
      day: day,
      count: weekMap[day]
    }));
    
    // 计算百分比用于CSS图表显示
    const maxCount = Math.max(...frequencyData.map(item => item.count));
    frequencyData.forEach(item => {
      item.percentage = maxCount > 0 ? (item.count / maxCount) * 100 : 0;
    });
    
    return frequencyData;
  },

  // 准备检查结果分布数据（按星级）
  prepareInspectionResults(records) {
    if (!records || records.length === 0) return [];
    
    // 按星级分组统计
    const results = { excellent: 0, good: 0, average: 0, poor: 0 };
    
    records.forEach(record => {
      const score = record.score || record.totalScore || 0;
      if (score >= 95) results.excellent++;      // 五星 95+
      else if (score >= 90) results.good++;      // 四星 90-94
      else if (score >= 85) results.average++;   // 三星 85-89
      else if (score >= 80) results.poor++;      // 二星 80-84
    });
    
    // 计算总数和百分比
    const total = results.excellent + results.good + results.average + results.poor;
    
    const inspectionResultsData = [
      { 
        name: '五星', 
        value: results.excellent,
        percentage: total > 0 ? Math.round((results.excellent / total) * 100) : 0,
        color: '#ed7b2f'
      },
      { 
        name: '四星', 
        value: results.good,
        percentage: total > 0 ? Math.round((results.good / total) * 100) : 0,
        color: '#059669'
      },
      { 
        name: '三星', 
        value: results.average,
        percentage: total > 0 ? Math.round((results.average / total) * 100) : 0,
        color: '#0052d9'
      },
      { 
        name: '二星', 
        value: results.poor,
        percentage: total > 0 ? Math.round((results.poor / total) * 100) : 0,
        color: '#d54941'
      }
    ];
    
    return inspectionResultsData;
  },

  // 准备问题类型分布数据已移除
  // 绘制图表（CSS图表，无需特殊处理）
  drawCharts() {
    console.log('图表数据已准备完成，使用CSS样式渲染');
    // CSS图表会自动根据数据渲染，无需特殊处理
  },

});