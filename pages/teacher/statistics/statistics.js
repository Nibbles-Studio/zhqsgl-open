// 数据统计页面
const app = getApp();

const BUILTIN_PROBLEM_TYPES = [
  { id: 'hygiene_poor', name: '寝室内卫生较差', color: '#ffd633', severity: 'warning' },
  { id: 'balcony_clutter', name: '阳台有杂物堆积', color: '#ffcc00', severity: 'warning' },
  { id: 'electrical_hazard', name: '私拉电线', color: '#ffeb99', severity: 'warning' },
  { id: 'smoking', name: '寝室有烟头', color: '#ff3333', severity: 'danger' },
  { id: 'fire_hazard', name: '有违规电器', color: '#ff5c5c', severity: 'danger' },
  { id: 'weapon', name: '有违规藏匿管制刀具', color: '#ff8585', severity: 'danger' },
  { id: 'pet', name: '擅自饲养宠物', color: '#ffadad', severity: 'danger' }
];

function builtinProblemTypes() {
  return BUILTIN_PROBLEM_TYPES.map((type) => ({ ...type }));
}

function colorForIssue(type, index) {
  const known = BUILTIN_PROBLEM_TYPES.find((item) => item.id === type.id);
  if (known) return known.color;
  const warning = ['#ffd633', '#ffcc00', '#ffeb99', '#ffe08a'];
  const danger = ['#ff3333', '#ff5c5c', '#ff8585', '#ffadad'];
  const palette = type.severity === 'danger' ? danger : warning;
  return palette[index % palette.length];
}

function summarizeProblemTypes(rawData, catalog) {
  const rows = Array.isArray(rawData) ? rawData : [];
  const source = Array.isArray(catalog) && catalog.length
    ? catalog.map((type, index) => ({
      id: type.id,
      name: type.name || type.id,
      severity: type.severity,
      color: colorForIssue(type, index)
    }))
    : builtinProblemTypes();
  const used = new Set();
  const result = [];
  source.forEach((type) => {
    const found = rows.find((item) => item && (item.type === type.id || item.id === type.id));
    const count = found && found.count ? found.count : 0;
    if (!count) return;
    used.add(type.id);
    result.push({
      id: type.id,
      name: type.name,
      count,
      color: type.color,
      severity: found.severity || type.severity
    });
  });
  rows.forEach((item) => {
    const id = item && (item.type || item.id);
    const count = item && item.count ? item.count : 0;
    if (!id || !count || used.has(id)) return;
    used.add(id);
    result.push({
      id,
      name: item.name || item.label || ('历史标签 ' + id),
      count,
      color: item.severity === 'danger' ? '#c45656' : '#c8a24a',
      severity: item.severity || 'warning',
      historical: true
    });
  });
  return result;
}

function readStatisticsConfig() {
  try {
    return require('../../../utils/school-config');
  } catch (error) {
    return null;
  }
}

// 统计页面 - 使用原生Canvas绘制图表

Page({
  data: {
    currentTimeRange: 'month',
    currentTab: 'inspections',
    loading: false,
    // 概览数据 - 从数据库获取
    overview: {
      totalStudents: 0,
      studentTrend: 0,
      totalDormitories: 0,
      dormitoryTrend: 0,
      totalProblems: 0,
      problemTrend: 0,
      totalInspections: 0,
      inspectionTrend: 0
    },
    // 问题统计数据 - 从数据库获取
    problemStats: {
      totalProblems: 0,
      pendingProblems: 0,
      completedProblems: 0
    },
    problemStatus: {
      pending: 0,
      processing: 0,
      completed: 0
    },
    // 问题处理趋势数据 - 从数据库获取
    problemTrendData: {},
     // 问题类型统计数据
     problemTypeStats: [],
     // 问题颜色统计数据
     problemColorStats: {
       redCount: 0,
       yellowCount: 0,
       totalCount: 0
     },
    // 检查统计数据- 从数据库获取
    inspectionFrequency: [],
    weeklyInspectedCount: 0,
    weeklyPendingRectifications: 0,
    // 寝室统计数据 - 从数据库获取
    dormitoryTags: {
      special: 0,
      warning: 0,
      normal: 0
    },
    // 寝室标记细分数据 - 从dormitory_tag_records表获取
    dormitoryTagDetails: [],
    occupancyRate: 0,
    occupancyDetails: {
      occupied: 0,
      vacant: 0,
      maintenance: 0
    },
    // 自定义时间范围
    customStartDate: '',
    customEndDate: '',

    // 图表数据
    problemTypeChartData: [],
    problemTrendChartData: [],
    inspectionResultsChartData: [],
    // 图表初始化状态
    chartsInitialized: false 
  },

  // 数学计算函数
  Math: {
    round: Math.round,
    floor: Math.floor,
    ceil: Math.ceil
  },

  onLoad(options) {
    // 检查是否有指定的标签页
    if (options.tab) {
      this.setData({ currentTab: options.tab });
    }
    
    console.log('🔄 页面加载，开始加载统计数据...');
    // 计算今天用于日期选择上限
    const today = new Date();
    const y = today.getFullYear();
    const m = String(today.getMonth() + 1).padStart(2, '0');
    const d = String(today.getDate()).padStart(2, '0');
    this.setData({ today: `${y}-${m}-${d}` });
    this.loadStatistics();
  },

  onShow() {
    // 页面显示时刷新数据（避免重复初始化）
    if (!this.data.chartsInitialized) {
      console.log('🔄 页面显示，检查是否需要重新初始化图表...');
      // 只在图表未初始化时才重新加载
      this.loadStatistics();
    }
  },

  onReady() {
    // 页面渲染完成后触发图表绘制
    // 增加延迟时间，确保组件完全渲染
    console.log('🔄 页面渲染完成，准备初始化图表...');
    // 不在这里直接初始化，而是等待数据准备完成后再初始化
    // setTimeout(() => {
    //   this.initECharts();
    // }, 2500);
  },

  // 加载统计数据
  async loadStatistics() {
    try {
      console.log('🔄 开始加载统计数据...');
      this.setData({ loading: true });
      
      // 获取教师统计数据（包含所有数据）
      await this.getTeacherStatistics();
      
      // 准备图表数据
      this.prepareChartData();
      
      this.setData({ loading: false });
    console.log('统计数据加载完成');
      
    } catch (error) {
      console.error('加载统计数据失败:', error);
      this.setData({ loading: false });
      wx.showToast({
        title: '加载统计数据失败',
        icon: 'error'
      });
    }
  },

  // 获取检查统计数据
  async getInspectionStatistics() {
    try {
      const app = getApp();
      const userInfo = app.globalData.userInfo;
      
      // 检查用户信息是否存在
      if (!userInfo) {
        console.error('用户信息不存在');
        return;
      }
      
       // 优先使用 userId，避免使用十位纯数字的teacherId
       const teacherId = userInfo._id || userInfo.id || userInfo.userId;
      
      console.log('教师ID:', teacherId);
      
      if (!teacherId) {
        console.error('无法获取教师标识');
        return;
      }
      
      console.log('调用云函数getInspectionStatistics，参数:', { 
        teacherId: teacherId,
        timeRange: this.data.currentTimeRange
      });
      
      const res = await wx.cloud.callFunction({
        name: 'getInspectionStatistics',
        data: {
          teacherId: teacherId,
          timeRange: this.data.currentTimeRange,
          startDate: this.data.currentTimeRange === 'custom' ? this.data.customStartDate : undefined,
          endDate: this.data.currentTimeRange === 'custom' ? this.data.customEndDate : undefined
        }
      });
      
      console.log('获取检查统计数据结果:', res);
      
      if (res.result && res.result.success) {
        const data = res.result.data;
        console.log('云函数返回的检查统计数据:', data);
        
        // 更新检查统计数据 - 使用正确的字段名
        this.setData({
          weeklyInspectedCount: data.totalInspections || 0,
          weeklyPendingRectifications: data.weeklyPendingRectifications || 0,
          weeklyRectifiedCount: data.weeklyRectifiedCount || 0,
          inspectionFrequency: data.inspectionFrequency || this.data.inspectionFrequency,
          inspectionResults: data.inspectionResults || this.data.inspectionResults
        });
        
        console.log('更新后的检查统计数据:', {
          weeklyInspectedCount: data.totalInspections || 0,
          weeklyPendingRectifications: data.weeklyPendingRectifications || 0,
          weeklyRectifiedCount: data.weeklyRectifiedCount || 0
        });
      } else {
        console.error('获取检查统计数据失败:', res.result.message);
        wx.showToast({
          title: '获取检查统计数据失败',
          icon: 'error'
        });
      }
    } catch (error) {
      console.error('调用检查统计云函数失败', error);
      wx.showToast({
        title: '获取检查统计数据失败',
        icon: 'error'
      });
    }
  },

  // 获取教师统计数据
  async getTeacherStatistics() {
    try {
      const app = getApp();
      const userInfo = app.globalData.userInfo;
      
      // 检查用户信息是否存在
      if (!userInfo) {
        console.error('用户信息不存在');
        return;
      }
      
       // 优先使用 userId，避免使用十位纯数字的teacherId
       const teacherId = userInfo._id || userInfo.id || userInfo.userId;

      if (!teacherId) {
        console.error('无法获取教师标识');
        return;
      }

      const res = await wx.cloud.callFunction({
        name: 'getTeacherStatistics',
        data: {
          teacherId: teacherId,
          timeRange: this.data.currentTimeRange,
          startDate: this.data.currentTimeRange === 'custom' ? this.data.customStartDate : undefined,
          endDate: this.data.currentTimeRange === 'custom' ? this.data.customEndDate : undefined
        }
      });
      
      if (res.result && res.result.success) {
        const data = res.result.data;
         const issueCatalog = await this.loadIssueCatalog();
         const problemTypeStats = this.processProblemTypeStats(data.problemTypeStats || [], issueCatalog);
         console.log('🔍 处理后的问题类型数据:', problemTypeStats);
         const problemColorStats = this.calculateProblemColorStats(problemTypeStats);
         console.log('🔍 问题颜色统计数据:', problemColorStats);
         
         // 更新页面数据
         this.setData({
           overview: {
             totalStudents: data.totalStudents || 0,
             totalDormitories: data.dormitoryStats ? data.dormitoryStats.length : 0,
             totalProblems: data.problemCount || 0,
             totalInspections: data.totalInspections || 0,
             averageScore: data.averageScore || 0,
             passRate: data.passRate || 0
           },
           problemStats: data.problemStats || this.data.problemStats,
           problemStatus: data.problemStatus || { pending: 0, processing: 0, completed: 0 },
           problemTrendData: data.trendData || {},
           problemTypeStats: problemTypeStats,
           problemColorStats: problemColorStats,
           inspectionFrequency: data.inspectionFrequency || this.data.inspectionFrequency,
           weeklyInspectedCount: data.totalInspections || 0,
           weeklyPendingRectifications: data.weeklyPendingRectifications || 0,
           weeklyRectifiedCount: data.weeklyRectifiedCount || 0,
           dormitoryTags: data.dormitoryTags || this.data.dormitoryTags,
           dormitoryTagDetails: data.dormitoryTagDetails || this.data.dormitoryTagDetails,
           occupancyRate: data.occupancyRate !== undefined ? data.occupancyRate : this.data.occupancyRate,
           occupancyDetails: data.occupancyDetails || this.data.occupancyDetails
         });
        
        console.log('更新后的页面数据:', this.data);
      } else {
        console.error('获取教师统计数据失败', res.result.message);
        wx.showToast({
          title: '获取统计数据失败',
          icon: 'error'
        });
      }
    } catch (error) {
      console.error('调用云函数失败:', error);
      wx.showToast({
        title: '获取统计数据失败',
        icon: 'error'
      });
    }
  },

  // 获取问题状态统计数据
  getProblemStatusStats() {
    const app = getApp();
    const userInfo = app.globalData.userInfo;

    // 检查用户信息是否存在
    if (!userInfo) {
      console.error('用户信息不存在');
      // 使用默认值
      this.setData({
        problemStatus: {
          pending: 0,
          processing: 0,
          completed: 0
        }
      });
      return Promise.resolve();
    }
    
    // 使用用户的teacherId作为teacherOpenid参数
    const teacherId = userInfo._id || userInfo.id || userInfo.teacherId;
    
    console.log('教师ID:', teacherId);
    
    if (!teacherId) {
      console.error('无法获取教师标识');
      // 使用默认值
      this.setData({
        problemStatus: {
          pending: 0,
          processing: 0,
          completed: 0
        }
      });
      return Promise.resolve();
    }
    
    console.log('调用云函数getProblemStatusStats，参数:', { 
      teacherId: teacherId,
      timeRange: this.data.currentTimeRange
    });
    
    return wx.cloud.callFunction({
      name: 'getProblemStatusStats',
      data: {
        teacherId: teacherId,
        timeRange: this.data.currentTimeRange,
        startDate: this.data.currentTimeRange === 'custom' ? this.data.customStartDate : undefined,
        endDate: this.data.currentTimeRange === 'custom' ? this.data.customEndDate : undefined
      }
    }).then(res => {
      console.log('获取问题状态统计数据结果:', res);
      if (res.result && res.result.success) {
        console.log('云函数返回的问题状态数据:', res.result.data);
        // 更新问题状态数据
        this.setData({
          problemStatus: res.result.data
        });
        console.log('更新后的页面数据:', this.data.problemStatus);
        return Promise.resolve(res.result.data);
      } else {
        console.error('获取问题状态统计数据失败:', res.result.message);
        // 如果获取失败，使用默认值
        this.setData({
          problemStatus: {
            pending: 0,
            processing: 0,
            completed: 0
          }
        });
        return Promise.resolve({
          pending: 0,
          processing: 0,
          completed: 0
        });
      }
    }).catch(err => {
      console.error('调用云函数失败:', err);
      // 如果调用失败，使用默认值
      this.setData({
        problemStatus: {
          pending: 0,
          processing: 0,
          completed: 0
        }
      });
      return Promise.resolve({
        pending: 0,
        processing: 0,
        completed: 0
      });
    });
  },

  // 刷新数据
  async refreshData() {
    console.log('🔄 开始刷新统计数据...');
    await this.loadStatistics();
    wx.showToast({
      title: '数据已刷新',
      icon: 'success'
    });
  },

  // 更新数据根据时间范围
  updateDataByTimeRange(timeRange) {
    this.setData({ currentTimeRange: timeRange });
    this.loadStatistics();
  },

  onTimeRangeChange(e) {
    let timeRange = e.detail && e.detail.value;
    console.log('📅 时间范围变更 raw:', e.detail);
    // 兼容 t-tabs 可能传递的索引
    const mapByIndex = ['week', 'month', 'all', 'custom'];
    if (typeof timeRange === 'number') {
      timeRange = mapByIndex[timeRange] || 'month';
    }
    if (!['week','month','all','custom'].includes(timeRange)) {
      // 兜底
      timeRange = 'month';
    }
    console.log('📅 时间范围标准:', timeRange);
    // 切换到自定义时先不请求，等待用户选择并点击应用
    if (timeRange === 'custom') {
      this.setData({ currentTimeRange: 'custom' });
      return;
    }
    this.updateDataByTimeRange(timeRange);
  },

  showCustomTimeRangePicker() {
    // 自定义时间范围选择
    const now = new Date();
    const startDate = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000); // 默认30天前
    
    // 使用日期选择器实现自定义时间范围选择
    wx.showActionSheet({
      itemList: ['选择开始日期', '选择结束日期', '确定'],
      success: (res) => {
        if (res.tapIndex === 0) {
          // 选择开始日期
          wx.chooseDate({
            success: (dateRes) => {
              console.log('选择的开始日期:', dateRes);
              wx.showToast({
                title: '开始日期已选择',
                icon: 'success'
              });
              // 保存选择的开始日期
              this.setData({
                customStartDate: dateRes.date
              });
            },
            fail: () => {
              wx.showToast({
                title: '选择开始日期失败',
                icon: 'none'
              });
            }
          });
        } else if (res.tapIndex === 1) {
          // 选择结束日期
          wx.chooseDate({
            success: (dateRes) => {
              console.log('选择的结束日期:', dateRes);
              wx.showToast({
                title: '结束日期已选择',
                icon: 'success'
              });
              // 保存选择的结束日期
              this.setData({
                customEndDate: dateRes.date
              });
            },
            fail: () => {
              wx.showToast({
                title: '选择结束日期失败',
                icon: 'none'
              });
            }
          });
        } else if (res.tapIndex === 2) {
          // 确定
          if (this.data.customStartDate && this.data.customEndDate) {
            wx.showToast({
              title: '自定义时间范围已应用',
              icon: 'success'
            });
            // 应用自定义时间范围
            this.updateDataByCustomTimeRange(this.data.customStartDate, this.data.customEndDate);
          } else {
            wx.showToast({
              title: '请选择完整的日期范围',
              icon: 'none'
            });
          }
        }
      }
    });
  },

  // 自定义日期选择
  onCustomStartChange(e) {
    const start = e.detail.value;
    const { customEndDate, today } = this.data;
    if (start > today) {
      wx.showToast({ title: '开始日期不能超过今天', icon: 'none' });
      return;
    }
    // 若已有结束日期且结束<开始，则同步调整结束日期
    let nextEnd = customEndDate;
    if (customEndDate && customEndDate < start) {
      nextEnd = start;
    }
    this.setData({ customStartDate: start, customEndDate: nextEnd });
  },
  onCustomEndChange(e) {
    const end = e.detail.value;
    const { customStartDate, today } = this.data;
    if (end > today) {
      wx.showToast({ title: '结束日期不能超过今天', icon: 'none' });
      return;
    }
    if (customStartDate && end < customStartDate) {
      wx.showToast({ title: '结束日期不能早于开始日期', icon: 'none' });
      return;
    }
    this.setData({ customEndDate: end });
  },
  applyCustomRange() {
    if (!this.data.customStartDate || !this.data.customEndDate) {
      wx.showToast({ title: '请选择开始和结束日期', icon: 'none' });
      return;
    }
    // 兜底矫正（若存在等于反转情况）
    let { customStartDate, customEndDate } = this.data;
    if (customEndDate < customStartDate) {
      const tmp = customStartDate; customStartDate = customEndDate; customEndDate = tmp;
      this.setData({ customStartDate, customEndDate });
    }
    this.setData({ currentTimeRange: 'custom' });
    this.loadStatistics();
  },
  resetCustomRange() {
    this.setData({ customStartDate: '', customEndDate: '' });
  },

  onTabChange(e) {
    const tab = e.detail.value;
    console.log('📊 标签页切换:', tab);
    this.setData({ currentTab: tab });
    
    // 标签页切换后，延迟重新初始化图表
    setTimeout(() => {
      console.log('🔄 标签页切换完成，重新初始化图表...');
      this.initCharts();
      
      // 如果切换到问题统计tab，绘制扇形图
      if (tab === 'problems') {
        setTimeout(() => {
          this.drawProblemPieChart();
        }, 500);
      }
    }, 1000);
  },

  // 获取时间范围文本
  getTimeRangeText(timeRange) {
    const timeRangeMap = {
      'week': '本周',
      'month': '本月',
      'all': '全部',
      'custom': '自定义'
    };
    return timeRangeMap[timeRange] || '本月';
  },

  // 查看详细数据
  viewDetailData(type) {
    console.log('📊 查看详细数据:', type);
    
    // 根据类型跳转到相应的详细页面
    switch (type) {
      case 'problems':
        // 问题列表已移除
        break;
      case 'inspections':
        wx.navigateTo({
          url: '/pages/teacher/inspections/inspections'
        });
        break;
      case 'dormitories':
        wx.navigateTo({
          url: '/pages/teacher/dormitory-list/dormitory-list'
        });
        break;
      case 'students':
        wx.navigateTo({
          url: '/pages/teacher/students/students'
        });
        break;
      case 'problemStatus':
        break;
      case 'problemType':
        break;
      case 'inspectionResults':
        wx.navigateTo({
          url: '/pages/teacher/inspections/inspections?tab=results'
        });
        break;
      case 'inspectionFrequency':
        wx.navigateTo({
          url: '/pages/teacher/inspections/inspections?tab=frequency'
        });
        break;
      case 'dormitoryTags':
        wx.navigateTo({
          url: '/pages/teacher/dormitory-list/dormitory-list?tab=tags'
        });
        break;
      case 'dormitoryDetails':
        wx.navigateTo({
          url: '/pages/teacher/dormitory-list/dormitory-list?tab=details'
        });
        break;
      default:
        // 如果没有匹配的类型，静默处理，不显示提示
        console.log('未找到对应的页面类型:', type);
    }
  },

  // 下拉刷新
  onPullDownRefresh() {
    this.refreshData().then(() => {
      wx.stopPullDownRefresh();
    });
  },

  // 分享
  onShareAppMessage() {
    return {
      title: '寝室管理数据统计',
      path: '/pages/teacher/statistics/statistics'
    };
  },

   async loadIssueCatalog() {
     const mod = readStatisticsConfig();
     if (!mod || typeof mod.loadSchoolConfig !== 'function') {
       this.setData({
         configStatus: 'error',
         configStatusText: '学校配置读取失败，统计暂用原有问题标签'
       });
       return null;
     }
     try {
       const data = await mod.loadSchoolConfig();
       if (!data || typeof data.configured !== 'boolean' || !Number.isInteger(data.version)) {
         this.setData({
           configStatus: 'error',
           configStatusText: '学校配置读取失败，统计暂用原有问题标签'
         });
         return null;
       }
       if (data.configured === false) {
         this.setData({
           configStatus: 'unconfigured',
           configStatusText: '学校尚未配置，统计沿用原有问题标签'
         });
         return null;
       }
       const types = data.config && data.config.inspection && data.config.inspection.issueTypes;
       if (!Array.isArray(types)) {
         this.setData({
           configStatus: 'error',
           configStatusText: '学校配置读取失败，统计暂用原有问题标签'
         });
         return null;
       }
       this.setData({
         configStatus: 'ready',
         configStatusText: '统计已使用学校问题标签，历史标签仍单独显示'
       });
       return types;
     } catch (error) {
       this.setData({
         configStatus: 'error',
         configStatusText: '学校配置读取失败，统计暂用原有问题标签'
       });
       return null;
     }
   },

   processProblemTypeStats(rawData, catalog) {
     return summarizeProblemTypes(rawData, catalog);
   },

   // 计算问题颜色统计
   calculateProblemColorStats(problemTypeStats) {
     let redCount = 0;
     let yellowCount = 0;
     
     problemTypeStats.forEach(item => {
       if (item.severity === 'danger') {
         redCount += item.count;
       } else if (item.severity === 'warning') {
         yellowCount += item.count;
       }
     });
     
     return {
       redCount: redCount,
       yellowCount: yellowCount,
       totalCount: redCount + yellowCount
     };
   },

  // 处理问题严重程度统计数据
  processProblemSeverityStats(rawData) {
    const severityTypes = [
      { severity: 'danger', name: '严重问题', color: '#ff4757' },
      { severity: 'warning', name: '一般问题', color: '#ffa502' }
    ];

    return severityTypes.map(type => {
      const found = rawData.find(item => item.severity === type.severity);
      return {
        severity: type.severity,
        name: type.name,
        count: found ? found.count : 0,
        color: type.color
      };
    });
  },

   // 准备图表数据
   prepareChartData() {
     // 问题类型分布图表数据 - 使用problemTypeStats数组
     const totalProblems = this.data.problemTypeStats.reduce((sum, item) => sum + item.count, 0);
     const problemTypeData = this.data.problemTypeStats.map(item => ({
       name: item.name,
       percent: totalProblems > 0 ? item.count / totalProblems : 0,
       percentText: totalProblems > 0 ? ((item.count / totalProblems) * 100).toFixed(1) : '0.0'
     }));
    
    // 问题处理趋势图表数据
    const problemTrendData = Object.keys(this.data.problemTrendData).map(date => ({
      name: date,
      value: this.data.problemTrendData[date]
    }));
    
    // 已删除评分分布图；保留问题类型与趋势
    this.setData({
      problemTypeChartData: problemTypeData,
      problemTrendChartData: problemTrendData
    });
    
    // 添加调试信息
    console.log('📊 图表数据准备完成，数据内容:');
    console.log('问题类型数据:', problemTypeData);
    console.log('问题趋势数据:', problemTrendData);
    
    // 延迟执行以确保组件已经初始化完成
    console.log('📊 图表数据准备完成，延迟初始化...');
    setTimeout(() => {
      this.initCharts();
      // 如果当前是问题统计tab，绘制扇形图
      if (this.data.currentTab === 'problems') {
        setTimeout(() => {
          this.drawProblemPieChart();
        }, 500);
      }
    }, 1000);
  },

  // 初始化图表
  initCharts() {
    console.log('🔍 开始初始化图表...');
    
    // 检查图表数据是否已准备
    if (!this.data.problemTypeChartData || 
        !this.data.problemTrendChartData) {
      console.log('图表数据尚未准备完成，延迟重试...');
      setTimeout(() => {
        this.initCharts();
      }, 500);
      return;
    }
    
    // 延迟绘制图表，确保页面完全渲染
    setTimeout(() => {
      this.drawAllCharts();
    }, 500);
  },

  // 绘制所有图表
  drawAllCharts() {
    try {
      console.log('🔍 开始绘制所有图表...');
      
      // 使用原生Canvas绘制图表
      this.drawNativeCharts();
      
      // 设置图表初始化标记
      this.setData({
        chartsInitialized: true
      });
      
    } catch (error) {
      console.error('绘制图表失败:', error);
    }
  },



  // 新增：使用原生Canvas绘制所有图表的简化方法
  drawNativeCharts() {
    console.log('🔍 开始使用原生Canvas绘制图表...');
    
    try {
      // 绘制问题类型饼图
      this.drawNativePieChart();
      
      // 绘制问题趋势折线图
      this.drawNativeLineChart();
      
      // 检查结果图表现在使用HTML/CSS柱状图，不需要Canvas绘制
      
      console.log('所有原生图表绘制完成');
    } catch (error) {
      console.error('绘制原生图表失败:', error);
    }
  },

  // 原生Canvas绘制问题类型饼图
  drawNativePieChart() {
    try {
      const query = this.createSelectorQuery();
      query.select('#problemTypeChart')
        .fields({ node: true, size: true })
        .exec((res) => {
          if (res && res[0] && res[0].node) {
            const canvas = res[0].node;
            const ctx = canvas.getContext('2d');
            
            // 获取系统信息和设置Canvas尺寸
            const systemInfo = wx.getSystemInfoSync();
            const rpxToPx = systemInfo.windowWidth / 750;
            const containerWidth = 500 * rpxToPx;
            const containerHeight = 500 * rpxToPx;
            const dpr = systemInfo.pixelRatio;
            
            canvas.width = containerWidth * dpr;
            canvas.height = containerHeight * dpr;
            ctx.scale(dpr, dpr);
            
            // 清空画布
            ctx.clearRect(0, 0, containerWidth, containerHeight);
            
            // 绘制饼图
            const data = this.data.problemTypeChartData;
            if (!data || data.length === 0) return;
            
            const centerX = containerWidth / 2;
            const centerY = containerHeight / 2;
            const radius = Math.min(containerWidth, containerHeight) / 2 - 40;
            
            let currentAngle = 0;
            const colors = ['#0052d9', '#059669', '#d54941', '#ed7b2f', '#9f5af0'];
            
            data.forEach((item, index) => {
              const sliceAngle = item.percent * 2 * Math.PI;
               
              // 绘制扇形
              ctx.beginPath();
              ctx.moveTo(centerX, centerY);
              ctx.arc(centerX, centerY, radius, currentAngle, currentAngle + sliceAngle);
              ctx.closePath();
               
              ctx.fillStyle = colors[index % colors.length];
              ctx.fill();
               
              // 绘制边框
              ctx.strokeStyle = '#fff';
              ctx.lineWidth = 2;
              ctx.stroke();
               
              currentAngle += sliceAngle;
            });
            
            // 绘制中心圆
            ctx.beginPath();
            ctx.arc(centerX, centerY, radius * 0.3, 0, 2 * Math.PI);
            ctx.fillStyle = '#fff';
            ctx.fill();
            
            console.log('原生问题类型饼图绘制完成');
          }
        });
    } catch (error) {
      console.error('绘制原生问题类型饼图失败:', error);
    }
  },

  // 原生Canvas绘制问题趋势折线图
  drawNativeLineChart() {
    try {
      const query = this.createSelectorQuery();
      query.select('#problemTrendChart')
        .fields({ node: true, size: true })
        .exec((res) => {
          if (res && res[0] && res[0].node) {
            const canvas = res[0].node;
            const ctx = canvas.getContext('2d');
            
            // 获取系统信息和设置Canvas尺寸
            const systemInfo = wx.getSystemInfoSync();
            const rpxToPx = systemInfo.windowWidth / 750;
            const containerWidth = 500 * rpxToPx;
            const containerHeight = 500 * rpxToPx;
            const dpr = systemInfo.pixelRatio;
            
            canvas.width = containerWidth * dpr;
            canvas.height = containerHeight * dpr;
            ctx.scale(dpr, dpr);
            
            // 清空画布
            ctx.clearRect(0, 0, containerWidth, containerHeight);
            
            const data = this.data.problemTrendChartData;
            if (!data || data.length === 0) return;
            
            const padding = 40;
            const chartWidth = containerWidth - 2 * padding;
            const chartHeight = containerHeight - 2 * padding;
            
            const maxValue = Math.max(...data.map(item => item.value));
            const minValue = Math.min(...data.map(item => item.value));
            const valueRange = maxValue - minValue || 1;
            
            // 绘制坐标轴
            ctx.strokeStyle = '#ccc';
            ctx.lineWidth = 1;
            ctx.beginPath();
            ctx.moveTo(padding, padding);
            ctx.lineTo(padding, containerHeight - padding);
            ctx.lineTo(containerWidth - padding, containerHeight - padding);
            ctx.stroke();
            
            // 绘制折线
            ctx.strokeStyle = '#0052d9';
            ctx.lineWidth = 2;
            ctx.beginPath();
            
            data.forEach((item, index) => {
              const x = padding + (index / (data.length - 1)) * chartWidth;
              const y = containerHeight - padding - ((item.value - minValue) / valueRange) * chartHeight;
               
              if (index === 0) {
                ctx.moveTo(x, y);
              } else {
                ctx.lineTo(x, y);
              }
               
              // 绘制数据点
              ctx.beginPath();
              ctx.arc(x, y, 4, 0, 2 * Math.PI);
              ctx.fillStyle = '#0052d9';
              ctx.fill();
            });
            
            ctx.stroke();
            
            console.log('原生问题趋势折线图绘制完成');
          }
        });
    } catch (error) {
      console.error('绘制原生问题趋势折线图失败:', error);
    }
  },

  // 绘制问题类型扇形图
  drawProblemPieChart() {
    try {
      console.log('🎨 开始绘制问题类型扇形图...');
      
      // 使用Canvas 2D API
      const query = wx.createSelectorQuery().in(this);
      query.select('#problemPieChart2d')
        .fields({ node: true, size: true })
        .exec((res) => {
          if (!res[0]) {
            console.error('🎨 无法获取Canvas节点');
            return;
          }
          
          const canvas = res[0].node;
          const ctx = canvas.getContext('2d');
          const data = this.data.problemTypeStats;
          
          this.drawPieChartWith2D(canvas, ctx, data);
        });
    } catch (error) {
      console.error('🎨 绘制问题类型扇形图失败:', error);
    }
  },

  // 使用Canvas 2D绘制扇形图
  drawPieChartWith2D(canvas, ctx, data) {
    try {
      console.log('🎨 使用Canvas 2D绘制扇形图...');
      console.log('🎨 问题类型数据:', data);
      
      if (!data || data.length === 0) {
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
      const total = data.reduce((sum, item) => sum + item.count, 0);
      console.log('🎨 问题标签总数:', total);
      console.log('🎨 画布尺寸:', { centerX, centerY, radius, dpr });
      
      if (total === 0) {
        console.log('🎨 问题标签总数为0，跳过扇形图绘制');
        return;
      }

      // 清空画布
      ctx.clearRect(0, 0, canvasSize, canvasSize);

      let currentAngle = -Math.PI / 2; // 从顶部开始

      // 颜色分层：为黄色/红色类别分配多种深浅
      const yellowShades = ['#fff7cc', '#ffeb99', '#ffe066', '#ffd633', '#ffcc00'];
      const redShades = ['#ffd6d6', '#ffadad', '#ff8585', '#ff5c5c', '#ff3333'];
      let yellowIdx = 0;
      let redIdx = 0;

      data.forEach((item, index) => {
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
      console.log('🎨 问题标签分布扇形图绘制完成');
    } catch (error) {
      console.error('🎨 绘制问题类型扇形图失败:', error);
    }
  },

  // 返回上一页
  goBack() {
    wx.navigateBack();
  }

});

if (typeof module === 'object' && module.exports) {
  module.exports = {
    summarizeProblemTypes,
    builtinProblemTypes
  };
}
