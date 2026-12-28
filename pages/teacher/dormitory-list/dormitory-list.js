// 寝室列表页面 - 使用TDesign组件
const app = getApp();
const { appName } = require('../../../config/app-info');
const schoolConfig = require('../../../utils/school-config');

Page({
  data: {
    loading: false,
    refreshing: false,
    searchKeyword: '',
    activeTab: 'all',
    
    // 用户角色和查看模式
    userRole: 'teacher', // 默认为教师
    viewAll: false, // 是否查看所有寝室
    
    // 批量选择模式
    batchSelectMode: false,
    selectedDormitories: [], // 存储已选择的寝室ID
    
    // 筛选选项
    filterOptions: {
      building: 'all',
      floor: 'all',
      class: 'all', // 单选
      tagType: 'all' // 单选
    },
    
    // 寝室列表
    dormitories: [],
    originalDormitories: [], // 保存原始数据，用于筛选
    // 分页
    currentPage: 1,
    pageSize: 50,
    totalDormitories: 0,
    hasMore: true,
    loadingMore: false,
    
    // 楼栋和楼层选项 - 动态生成
    buildings: [],
    floors: [],
    buildingMapping: {}, // 楼栋显示名称到原始名称的映射
    schoolLabel: '',
    buildingStatus: '',
    
    // 班级选项 - 动态生成
    classes: [],
    classTabs: [], // 班级分类标签
    classGroups: {}, // 按分类分组的班级
    
    // 标签选项
    tags: [
      { id: 'all', name: '全部标签' },
      { id: 'smoking', name: '吸烟寝室', color: 'danger' },
      { id: 'electrical', name: '用电安全隐患', color: 'warning' },
      { id: 'hygiene', name: '卫生问题', color: 'warning' },
      { id: 'party', name: '党员寝室', color: 'success' },
      { id: 'model', name: '模范寝室', color: 'success' },
      { id: 'cadre', name: '学生干部寝室', color: 'primary' }
    ],
    
    // 标签ID到名称和颜色的映射
    tagMap: {
      'smoking': { name: '吸烟寝室', color: 'danger' },
      'electrical': { name: '用电安全隐患', color: 'warning' },
      'hygiene': { name: '卫生问题', color: 'warning' },
      'party': { name: '党员寝室', color: 'success' },
      'model': { name: '模范寝室', color: 'success' },
      'cadre': { name: '学生干部寝室', color: 'primary' }
    },
    
    
    // 显示筛选面板
    showFilterPanel: false,
    
    
    // 当前选中的班级分类
    activeClassTab: '',
    
    // 下拉刷新配置
    pullDownRefreshProps: {
      loadingProps: {
        size: '36rpx',
      },
      loadingTexts: ['下拉刷新', '松手刷新', '正在刷新', '刷新完成'],
    }
  },

  // 点击加载更多
  loadMoreDormitories() {
    if (this.data.loading || this.data.loadingMore || !this.data.hasMore) return;
    
    this.setData({ 
      loadingMore: true, 
      currentPage: this.data.currentPage + 1
    });
    
    // 获取教师ID
    const app = getApp();
    let teacherId = '';
    
    if (app.globalData && app.globalData.userInfo && app.globalData.userInfo.userId) {
      teacherId = app.globalData.userInfo.userId;
    } else {
      const userInfo = wx.getStorageSync('userInfo');
      if (userInfo) {
        teacherId = userInfo.userId || userInfo._id || userInfo.id;
      }
    }
    
    // 调用云函数时会自动包含当前的搜索条件
    this.callDormitoryFunction(teacherId);
  },

  onLoad(options) {
    // 获取传入的参数
    if (options.userRole) {
      this.setData({
        userRole: options.userRole
      });
    }
    if (options.viewAll) {
      this.setData({
        viewAll: options.viewAll === 'true'
      });
    }
    
    console.log('寝室列表页面参数:', options);
    console.log('用户角色:', this.data.userRole);
    console.log('是否查看所有寝室', this.data.viewAll);
    
    // 初始化时只加载一次数据，在数据加载完成后再生成筛选选项
    this.loadDormitoryList();
  },
  
  onShow() {
    // 页面显示时不再重复加载数据，避免不必要的渲染
    console.log('页面显示，当前数据已是最新');
  },
  
  // 返回上一页
  goBack() {
    wx.navigateBack();
  },
  
  // 加载寝室列表 - 从云数据库获取数据
  async loadDormitoryList() {
    // 如果已经在加载中，则不重复加载
    if (this.data.loading) return;
    
    try {
      this.setData({ loading: true });
      
      // 如果是管理员查看所有寝室，不需要获取教师ID
      if (this.data.userRole === 'admin' && this.data.viewAll) {
        console.log('管理员模式：直接调用getAllDormitories云函数');
        // 重置分页
        this.setData({ 
          currentPage: 1, 
          hasMore: true, 
          totalDormitories: 0, 
          dormitories: [], 
          originalDormitories: [] 
        });
        this.callDormitoryFunction();
        return;
      }
      
      // 获取当前教师的信息 - 参考寝室标记管理页面的方法
      const app = getApp();
      let teacherId = '';
      
      // 尝试多种方式获取教师ID
      if (app.globalData && app.globalData.userInfo && app.globalData.userInfo.userId) {
        teacherId = app.globalData.userInfo.userId;
      } else {
        // 尝试从本地存储获取
        const userInfo = wx.getStorageSync('userInfo');
        if (userInfo) {
          teacherId = userInfo.userId || userInfo._id || userInfo.id;
        }
      }
      
      if (!teacherId) {
        console.error('未能获取有效的教师ID，尝试刷新用户信息');
        
        // 尝试刷新用户信息而不是强制登录
        try {
          const refreshed = await app.refreshUserInfo();
          if (refreshed) {
            // 刷新成功后，重新调用加载寝室列表
            this.loadDormitoryList();
            return;
          }
        } catch (refreshError) {
          console.warn('寝室列表页面：刷新用户信息失败', refreshError);
        }
        
        wx.showToast({
          title: '获取用户信息失败，请稍后重试',
          icon: 'none'
        });
        this.setData({ loading: false });
        return;
      }
      
      // 教师模式：重置分页并调用云函数
      this.setData({ 
        currentPage: 1, 
        hasMore: true, 
        totalDormitories: 0, 
        dormitories: [], 
        originalDormitories: [] 
      });
      this.callDormitoryFunction(teacherId);
    } catch (error) {
      console.error('加载寝室列表失败:', error);
      this.setData({ loading: false });
      wx.showToast({
        title: '加载失败',
        icon: 'error'
      });
    }
  },

  // 调用云函数获取寝室数据
  callDormitoryFunction(teacherId = null) {
    console.log('正在调用云函数获取寝室列表');
    console.log('用户角色:', this.data.userRole);
    console.log('是否查看所有寝室', this.data.viewAll);
    console.log('搜索关键词:', this.data.searchKeyword);
    console.log('当前标签页:', this.data.activeTab);
    
    // 根据用户角色选择云函数
    let functionName = 'getDormitoryList';
    if (this.data.userRole === 'admin' && this.data.viewAll) {
      functionName = 'getAllDormitories';
    }
    
    let functionData = {
      page: this.data.currentPage,
      pageSize: this.data.pageSize
    };
    
    // 添加搜索关键词
    if (this.data.searchKeyword && this.data.searchKeyword.trim()) {
      functionData.searchKeyword = this.data.searchKeyword.trim();
    }
    
    // 添加标签页筛选
    if (this.data.activeTab && this.data.activeTab !== 'all') {
      if (this.data.activeTab === 'normal') {
        // 正常状态：没有违规和警告
        functionData.status = 'normal';
      } else if (this.data.activeTab === 'violation') {
        // 违规状态：有未解决问题
        functionData.status = 'violation';
      } else if (this.data.activeTab === 'warning') {
        // 警告状态：有警告问题
        functionData.status = 'warning';
      }
    }

    // 添加筛选面板条件
    if (this.data.filterOptions) {
      console.log('当前筛选选项:', this.data.filterOptions);
      if (this.data.filterOptions.building && this.data.filterOptions.building !== 'all') {
        functionData.building = this.data.filterOptions.building;
        console.log('添加楼栋筛选:', this.data.filterOptions.building);
      }
      if (this.data.filterOptions.floor && this.data.filterOptions.floor !== 'all') {
        functionData.floor = this.data.filterOptions.floor;
        console.log('添加楼层筛选:', this.data.filterOptions.floor);
      }
      // 班级筛选（单选）
      if (this.data.filterOptions.class && this.data.filterOptions.class !== 'all') {
        functionData.className = this.data.filterOptions.class;
        console.log('添加班级筛选:', this.data.filterOptions.class);
      }
      // 标签类型筛选（单选）
      if (this.data.filterOptions.tagType && this.data.filterOptions.tagType !== 'all') {
        functionData.tagType = this.data.filterOptions.tagType;
        console.log('添加标签类型筛选:', this.data.filterOptions.tagType);
      }
      // 注意：状态筛选已经在标签页中处理，这里不需要重复
    } else {
      console.log('没有筛选选项');
    }
    
    if (this.data.userRole === 'admin' && this.data.viewAll) {
      // 管理员查看所有寝室 - 不传递teacherId
      console.log('管理员模式：查看所有寝室');
    } else {
      // 教师查看自己的寝室
      functionData.teacherId = teacherId;
    }
    
    // 调用云函数获取寝室列表
    console.log('🔍 调用云函数:', functionName);
    console.log('🔍 当前筛选选项:', this.data.filterOptions);
    wx.cloud.callFunction({
      name: functionName,
      data: functionData,
      
      success: res => {
        if (res && res.result && res.result.success) {
          const dormitories = res.result.data.dormitories || [];
          const total = res.result.data.total;
          console.log('📦 分页返回：page', this.data.currentPage, 'size', this.data.pageSize, '本批数量', dormitories.length, 'total', total);
          
          console.log('成功获取寝室列表，总数量', total, '，当前页返回', dormitories.length);
          if (dormitories.length > 0) {
            console.log('第一个寝室的整改状态', {
              hasUnresolvedIssues: dormitories[0].hasUnresolvedIssues,
              rectificationStatus: dormitories[0].rectificationStatus
            });
            
            // 输出所有寝室的整改状态信息
            console.log('🔍 所有寝室的整改状态信息');
            dormitories.forEach((dorm, index) => {
              console.log(`寝室 ${index + 1} (${dorm.number}):`, {
                hasUnresolvedIssues: dorm.hasUnresolvedIssues,
                rectificationStatus: dorm.rectificationStatus,
                violationTags: dorm.violationTags
              });
            });
          }
          
          // 更新总数（可能为undefined）
          if (typeof total === 'number') {
            this.setData({ totalDormitories: total });
          }
          
          // 首次页用批次渲染，后续页直接追加
          if (this.data.currentPage === 1) {
            // 显示寝室总数
            wx.showToast({ title: `共 ${total} 个寝室`, icon: 'none', duration: 1000 });
            
            // 如果是搜索清除后的重新加载，直接更新数据以提升响应速度
            if (!this.data.searchKeyword || this.data.searchKeyword.trim() === '') {
              // 直接处理数据并更新，避免batchUpdateDormitories的延迟
              const processedDormitories = dormitories.map(dormitory => {
                const processedDormitory = { ...dormitory };
                
                // 处理学生姓名
                if (dormitory.students && Array.isArray(dormitory.students) && dormitory.students.length > 0) {
                  processedDormitory.studentNames = dormitory.students
                    .map(student => student.name || student.studentId || '未知')
                    .join('、');
                  
                  // 处理班级信息
                  const classes = dormitory.students
                    .map(student => student.class || student.className || '未知班级')
                    .filter((className, index, arr) => arr.indexOf(className) === index); // 去重
                  processedDormitory.classNames = classes.join('、');
                } else {
                  processedDormitory.studentNames = '暂无学生';
                  processedDormitory.classNames = '暂无班级信息';
                }
                
                // 处理状态判断
                processedDormitory.hasUnresolvedIssues = dormitory.hasUnresolvedIssues || false;
                processedDormitory.hasWarningIssues = dormitory.hasWarningIssues || false;
                
                // 寝室标签去重
                if (dormitory.dormitoryTags && Array.isArray(dormitory.dormitoryTags)) {
                  processedDormitory.dormitoryTags = this.deduplicateTags(dormitory.dormitoryTags);
                }
                
                // 违规标签去重
                if (dormitory.violationTags && Array.isArray(dormitory.violationTags)) {
                  processedDormitory.violationTags = this.deduplicateTags(dormitory.violationTags);
                }
                
                return processedDormitory;
              });
              
              this.setData({
                dormitories: processedDormitories,
                originalDormitories: processedDormitories,
                loading: false
              });
              
              // 生成筛选选项
              console.log('🎯 直接处理模式：准备调用generateFilterOptions方法');
              this.generateFilterOptions();
            } else {
              // 有搜索关键词时，使用完整的batchUpdateDormitories处理
              this.batchUpdateDormitories(dormitories);
            }
          } else {
            // 为新增的寝室数据添加studentNames字段和状态判断
            const processedNewDormitories = dormitories.map(dormitory => {
              const processedDormitory = { ...dormitory };
              
              // 处理学生姓名
              if (dormitory.students && Array.isArray(dormitory.students) && dormitory.students.length > 0) {
                processedDormitory.studentNames = dormitory.students
                  .map(student => student.name || student.studentId || '未知')
                  .join('、');
                
                // 处理班级信息
                const classes = dormitory.students
                  .map(student => student.class || student.className || '未知班级')
                  .filter((className, index, arr) => arr.indexOf(className) === index); // 去重
                processedDormitory.classNames = classes.join('、');
              } else {
                processedDormitory.studentNames = '暂无学生';
                processedDormitory.classNames = '暂无班级信息';
              }
              
              // 处理状态判断
              processedDormitory.hasUnresolvedIssues = dormitory.hasUnresolvedIssues || false;
              processedDormitory.hasWarningIssues = dormitory.hasWarningIssues || false;
              
              // 寝室标签去重
              if (dormitory.dormitoryTags && Array.isArray(dormitory.dormitoryTags)) {
                processedDormitory.dormitoryTags = this.deduplicateTags(dormitory.dormitoryTags);
              }
              
              // 违规标签去重
              if (dormitory.violationTags && Array.isArray(dormitory.violationTags)) {
                processedDormitory.violationTags = this.deduplicateTags(dormitory.violationTags);
              }
              
              // 如果没有明确的状态，但有违规标签，则根据标签类型设置状态
              if (!processedDormitory.hasWarningIssues && !processedDormitory.hasUnresolvedIssues && 
                  processedDormitory.violationTags && processedDormitory.violationTags.length > 0) {
                // 检查是否有严重问题（danger）
                const hasDangerIssues = processedDormitory.violationTags.some(tag => 
                  (typeof tag === 'object' && tag.severity === 'danger') || 
                  (typeof tag === 'string' && tag.includes('违规'))
                );
                if (hasDangerIssues) {
                  processedDormitory.hasUnresolvedIssues = true;
                } else {
                  processedDormitory.hasWarningIssues = true;
                }
              }
              
              return processedDormitory;
            });
            
            const merged = this.data.dormitories.concat(processedNewDormitories);
            const mergedOriginal = this.data.originalDormitories.concat(processedNewDormitories);
            this.setData({ dormitories: merged, originalDormitories: mergedOriginal, loading: false, loadingMore: false });
          }
          
          // 更新hasMore：优先使用total；无total则以“本批是否为空”推断（空=结束，非空=继续）
          let hasMore = false;
          if (typeof total === 'number' && total >= 0) {
            const loaded = this.data.dormitories.length;
            hasMore = loaded < total;
          } else {
            hasMore = dormitories.length > 0;
          }
          this.setData({ hasMore });
          console.log('📊 已加载/是否还有更多：', this.data.dormitories.length, hasMore);

          // 手动加载更多模式，不自动触发下一页
          this.setData({ loadingMore: false });
        } else {
          const errorMsg = (res.result && res.result.message) || '获取寝室列表失败';
          console.error('获取寝室列表失败:', errorMsg, res);
          this.setData({ loading: false });
          
          // 如果是因为教师信息不存在，尝试刷新用户信息
          if (errorMsg.includes('教师信息不存在')) {
            
            // 使用Promise处理异步刷新
            const app = getApp();
            app.refreshUserInfo().then(refreshed => {
              if (refreshed) {
                // 刷新成功，重新加载数据
                this.loadDormitoryList();
              } else {
                // 刷新失败，显示错误信息但不强制登录
                wx.showToast({
                  title: '获取数据失败，请稍后重试',
                  icon: 'error'
                });
              }
            }).catch(error => {
              console.warn('刷新用户信息出错:', error);
              wx.showToast({
                title: '获取数据失败，请稍后重试',
                icon: 'error'
              });
            });
          } else {
            wx.showToast({
              title: errorMsg,
              icon: 'error'
            });
          }
        }
      },
      fail: err => {
        console.error('云函数调用失败', err);
        this.setData({ loading: false, loadingMore: false });
        wx.showToast({
          title: '网络错误，请稍后重试',
          icon: 'error'
        });
      }
    });
  },
  
  // 获取寝室标签信息
  async loadDormitoryTags(dormitoryNumbers) {
    try {
      console.log('开始获取寝室标签信息:', dormitoryNumbers);
      
      const result = await wx.cloud.callFunction({
        name: 'getDormitoryTags',
        data: {
          dormitoryNumbers: dormitoryNumbers
        }
      });
      
      if (result.result && result.result.success) {
        console.log('获取寝室标签信息成功:', result.result.data);
        return result.result.data;
      } else {
        console.error('获取寝室标签信息失败:', result.result.message);
        return {};
      }
    } catch (error) {
      console.error('获取寝室标签信息异常:', error);
      return {};
    }
  },

  // 标签去重工具函数
  deduplicateTags(tags) {
    if (!tags || !Array.isArray(tags) || tags.length === 0) {
      return [];
    }
    
    const uniqueTags = [];
    const tagNames = new Set();
    
    tags.forEach(tag => {
      const tagName = typeof tag === 'object' ? tag.name : tag;
      if (tagName && !tagNames.has(tagName)) {
        tagNames.add(tagName);
        uniqueTags.push(tag);
      }
    });
    
    return uniqueTags;
  },

  // 分批次更新寝室数据，避免一次性大量更新导致的卡顿
  async batchUpdateDormitories(dormitories) {
    if (dormitories.length > 0) {
    }
    
    // 获取寝室标签信息
    const dormitoryNumbers = dormitories.map(d => d.dormitoryNumber || d.number).filter(num => num);
    const dormitoryTagsMap = await this.loadDormitoryTags(dormitoryNumbers);
    
    // 为每个寝室添加studentNames字段和状态判断
    const processedDormitories = dormitories.map(dormitory => {
      const processedDormitory = { ...dormitory };
      
      // 处理学生姓名
      if (dormitory.students && Array.isArray(dormitory.students) && dormitory.students.length > 0) {
        processedDormitory.studentNames = dormitory.students
          .map(student => student.name || student.studentId || '未知')
          .join('、');
        
        // 处理班级信息
        const classes = dormitory.students
          .map(student => student.class || student.className || '未知班级')
          .filter((className, index, arr) => arr.indexOf(className) === index); // 去重
        processedDormitory.classNames = classes.join('、');
      } else {
        processedDormitory.studentNames = '暂无学生';
        processedDormitory.classNames = '暂无班级信息';
      }
      
      // 处理状态判断
      processedDormitory.hasUnresolvedIssues = dormitory.hasUnresolvedIssues || false;
      processedDormitory.hasWarningIssues = dormitory.hasWarningIssues || false;
      
      // 添加标签信息（去重）
      const dormitoryNumber = dormitory.dormitoryNumber || dormitory.number;
      const rawDormitoryTags = dormitoryTagsMap[dormitoryNumber] || [];
      processedDormitory.dormitoryTags = this.deduplicateTags(rawDormitoryTags);
      
      // 违规标签去重
      if (dormitory.violationTags && Array.isArray(dormitory.violationTags)) {
        processedDormitory.violationTags = this.deduplicateTags(dormitory.violationTags);
      }
      
      // 如果没有明确的状态，但有违规标签，则根据标签类型设置状态
      if (!processedDormitory.hasWarningIssues && !processedDormitory.hasUnresolvedIssues && 
          processedDormitory.violationTags && processedDormitory.violationTags.length > 0) {
        // 检查是否有严重问题（danger）
        const hasDangerIssues = processedDormitory.violationTags.some(tag => 
          (typeof tag === 'object' && tag.severity === 'danger') || 
          (typeof tag === 'string' && tag.includes('违规'))
        );
        if (hasDangerIssues) {
          processedDormitory.hasUnresolvedIssues = true;
        } else {
          processedDormitory.hasWarningIssues = true;
        }
      }
      
      return processedDormitory;
    });
    
    // 动态生成筛选选项
    console.log('🎯 准备调用generateFilterOptions方法');
    this.generateFilterOptions();
    
    // 如果数据量小，直接更新
    if (processedDormitories.length <= 10) {
      wx.nextTick(() => {
        this.setData({
          dormitories: processedDormitories,
          originalDormitories: processedDormitories,
          loading: false
        });
        console.log('小数据量直接更新完成');
      });
      return;
    }
    
    // 数据量大时，分批次更新
    const batchSize = 10; // 每批次更新10条数据
    const batches = Math.ceil(processedDormitories.length / batchSize);
    
    // 先更新第一批数据，让用户尽快看到内容
    const firstBatch = processedDormitories.slice(0, batchSize);
    
    wx.nextTick(() => {
      this.setData({
        dormitories: firstBatch,
        loading: false
      });
      
      // 然后在后台分批次更新剩余数据
      let currentBatch = 1;
      
      const updateNextBatch = () => {
        if (currentBatch >= batches) {
          // 所有批次更新完成后，保存原始数据
          this.setData({
            originalDormitories: processedDormitories
          });
          return;
        }
        
        const start = currentBatch * batchSize;
        const end = Math.min(start + batchSize, processedDormitories.length);
        const nextBatchData = processedDormitories.slice(0, end); // 累积更新
        
        wx.nextTick(() => {
          this.setData({
            dormitories: nextBatchData
          });
          
          currentBatch++;
          // 使用requestAnimationFrame或setTimeout确保在下一帧更新
          setTimeout(updateNextBatch, 50);
        });
      };
      
      // 开始批量更新
      setTimeout(updateNextBatch, 100);
    });
  },
  
  // 搜索功能
  onSearchChange(e) {
    this.setData({ searchKeyword: e.detail.value });
    // 延迟搜索，避免频繁请求
    clearTimeout(this.searchTimer);
    this.searchTimer = setTimeout(() => {
      this.performSearch();
    }, 500);
  },
  
  onSearch() {
    clearTimeout(this.searchTimer);
    // 强制重置loading状态，确保可以立即重新加载
    this.setData({ loading: false });
    this.performSearch();
  },

  // 执行搜索
  async performSearch() {
    try {
      this.setData({ loading: true });
      
      // 重置分页状态
      this.setData({
        currentPage: 1,
        dormitories: [],
        originalDormitories: [],
        loadingMore: false,
        hasMore: true
      });
      
      // 简化用户信息获取，根据角色决定是否传递teacherId
      const app = getApp();
      const userInfo = app.globalData?.userInfo || wx.getStorageSync('userInfo') || {};
      const userRole = userInfo.role || 'teacher';
      
      // 如果是admin，不传递teacherId，查询所有寝室
      // 如果是teacher，传递teacherId
      if (userRole === 'admin') {
        this.callDormitoryFunction(); // 不传递teacherId，查询所有寝室
      } else {
        const teacherId = userInfo.userId || userInfo._id || userInfo.id;
        if (teacherId) {
          this.callDormitoryFunction(teacherId);
        } else {
          this.setData({ loading: false });
          wx.showToast({ title: '获取教师信息失败', icon: 'error' });
          return;
        }
      }
    } catch (error) {
      console.error('搜索寝室失败:', error);
      wx.showToast({
        title: '搜索失败',
        icon: 'error'
      });
      this.setData({ loading: false });
    }
  },
  
  onSearchClear() {
    // 重置分页和搜索状态
    this.setData({ 
      searchKeyword: '',
      currentPage: 1,
      dormitories: [],
      originalDormitories: [],
      loadingMore: false,
      hasMore: true,
      loading: false  // 强制重置loading状态，确保可以立即重新加载
    });
    clearTimeout(this.searchTimer);
    
    // 简化用户信息获取，根据角色决定是否传递teacherId
    const app = getApp();
    const userInfo = app.globalData?.userInfo || wx.getStorageSync('userInfo') || {};
    const userRole = userInfo.role || 'teacher';
    
    // 如果是admin，不传递teacherId，查询所有寝室
    // 如果是teacher，传递teacherId
    if (userRole === 'admin') {
      this.callDormitoryFunction(); // 不传递teacherId，查询所有寝室
    } else {
      const teacherId = userInfo.userId || userInfo._id || userInfo.id;
      if (teacherId) {
        this.callDormitoryFunction(teacherId);
      } else {
        this.loadDormitoryList(); // 降级处理
      }
    }
  },

  // 标签页切换
  onTabChange(e) {
    const newTab = e.detail.value;
    console.log('切换到标签页:', newTab);
    
    // 重置分页和搜索状态
    this.setData({
      activeTab: newTab,
      currentPage: 1,
      dormitories: [],
      originalDormitories: [],
      loadingMore: false,
      hasMore: true
    });
    
    // 重新加载数据
    this.loadDormitoryList();
  },
  
  
  // 筛选面板变化
  onFilterPanelChange(e) {
    if (!e.detail.visible) {
      this.setData({ showFilterPanel: false });
    }
  },
  
  // 动态生成筛选选项 - 从数据库获取所有楼号和楼层
  async generateFilterOptions() {
    console.log('🎯 开始从数据库生成筛选选项');
    console.log('当前用户角色:', this.data.userRole);
    console.log('是否查看所有寝室:', this.data.viewAll);
    
    try {
      // 获取当前教师ID
      let teacherId = null;
      if (this.data.userRole === 'teacher' && !this.data.viewAll) {
        // 教师模式且不是查看所有寝室
        const app = getApp();
        const userInfo = app.globalData.userInfo || wx.getStorageSync('userInfo');
        teacherId = userInfo.userId || userInfo.id || userInfo._id;
      } else {
        console.log('🎯 管理员模式或查看所有寝室，不限制教师ID');
      }
      
      // 调用云函数获取楼号和楼层信息
      const res = await wx.cloud.callFunction({
        name: 'getDormitoryFilterOptions',
        data: {
          teacherId: teacherId
        }
      });
      
      console.log('🎯 云函数调用结果:', res);
      
      if (res.result && res.result.success) {
        const { buildings, floors, buildingMapping, classes } = res.result.data;
        console.log('🎯 从数据库获取的楼栋选项:', buildings);
        console.log('🎯 从数据库获取的楼层选项:', floors);
        console.log('🎯 从数据库获取的班级选项:', classes);
        console.log('🎯 楼栋映射关系:', buildingMapping);
        
        // 处理班级分类
        const { classTabs, classGroups } = this.processClassGroups(classes || []);
        
        const authorizedMapping = Object.assign({}, buildingMapping || {});
        if (!Object.keys(authorizedMapping).length) {
          (buildings || []).forEach((name) => {
            if (name) authorizedMapping[name] = name;
          });
        }
        const labeled = await this.describeAuthorizedBuildings(authorizedMapping);
        // 更新筛选选项。楼栋只来自本次已授权结果，学校配置只补充能唯一对应的校区。
        this.setData({
          buildings: labeled.buildings,
          floors: floors || [],
          classes: classes || [],
          classTabs: classTabs,
          classGroups: classGroups,
          buildingMapping: labeled.buildingMapping,
          schoolLabel: labeled.schoolLabel,
          buildingStatus: labeled.buildingStatus
        });
        this.applyBuildingLabels();
      } else {
        console.error('🎯 获取筛选选项失败:', res.result?.message);
        // 使用默认楼层选项。失败时不拿学校配置里的楼栋冒充已授权寝室。
        this.setData({
          buildings: [],
          floors: ['1楼', '2楼', '3楼', '4楼', '5楼'],
          buildingMapping: {},
          buildingStatus: '暂时无法读取已有寝室，未套用学校楼栋'
        });
      }
    } catch (error) {
      console.error('🎯 生成筛选选项失败:', error);
      // 使用默认楼层选项
      this.setData({
        buildings: [],
        floors: ['1楼', '2楼', '3楼', '4楼', '5楼'],
        buildingStatus: '暂时无法读取已有寝室，未套用学校楼栋'
      });
    }
    
    console.log('🎯 筛选选项生成完成，当前楼栋选项:', this.data.buildings);
    console.log('🎯 筛选选项生成完成，当前楼层选项:', this.data.floors);
    if (typeof wx !== 'undefined' && typeof wx.nextTick === 'function') {
      wx.nextTick(() => this.applyBuildingLabels());
    }
  },

  async describeAuthorizedBuildings(buildingMapping) {
    let schoolLabel = '';
    let buildingStatus = '学校尚未配置，楼栋按已有寝室显示';
    let configBuildings = [];
    try {
      const data = await schoolConfig.loadSchoolConfig({
        role: this.data.userRole === 'admin' ? 'admin' : 'teacher'
      });
      const view = schoolConfig.subscriptionView(data);
      if (data && data.configured === true && data.config) {
        schoolLabel = view.schoolLabel;
        configBuildings = Array.isArray(data.config.buildings) ? data.config.buildings : [];
        buildingStatus = configBuildings.length ? '' : '学校未配置校区，楼栋按已有寝室显示';
      }
    } catch (error) {
      schoolLabel = '';
      configBuildings = [];
      buildingStatus = (error && error.message) || '学校配置暂时无法读取，楼栋按已有寝室显示';
    }
    const labeled = schoolConfig.labelAuthorizedBuildings(buildingMapping, configBuildings);
    return {
      buildings: labeled.buildings,
      buildingMapping: labeled.buildingMapping,
      schoolLabel: schoolLabel,
      buildingStatus: buildingStatus
    };
  },

  withBuildingLabel(dormitory) {
    const item = Object.assign({}, dormitory);
    item.buildingLabel = schoolConfig.buildingLabelFor(item.building, this.data.buildingMapping);
    return item;
  },

  applyBuildingLabels() {
    const dormitories = Array.isArray(this.data.dormitories) ? this.data.dormitories.map((item) => this.withBuildingLabel(item)) : [];
    const originalDormitories = Array.isArray(this.data.originalDormitories)
      ? this.data.originalDormitories.map((item) => this.withBuildingLabel(item))
      : [];
    if (!dormitories.length && !originalDormitories.length) return;
    this.setData({ dormitories: dormitories, originalDormitories: originalDormitories });
  },
  
  // 处理班级分类
  processClassGroups(classes) {
    const classGroups = {};
    const classTabs = [];
    
    classes.forEach(className => {
      // 提取班级中的中文部分作为分类
      const chineseMatch = className.match(/[\u4e00-\u9fa5]+/);
      const category = chineseMatch ? chineseMatch[0] : '其他';
      
      if (!classGroups[category]) {
        classGroups[category] = [];
        classTabs.push(category);
      }
      classGroups[category].push(className);
    });
    
    // 对分类进行排序
    classTabs.sort();
    
    console.log('班级分类结果:', { classTabs, classGroups });
    
    // 如果有分类且当前没有选中的分类，默认选中第一个
    if (classTabs.length > 0 && !this.data.activeClassTab) {
      this.setData({
        activeClassTab: classTabs[0]
      });
    }
    
    return { classTabs, classGroups };
  },
  
  // 显示/隐藏筛选面板
  toggleFilterPanel() {
    const newShowState = !this.data.showFilterPanel;
    
    // 如果是打开面板，将当前已应用的筛选条件复制到临时筛选条件
    if (newShowState) {
      this.setData({
        tempFilterOptions: {
          building: this.data.filterOptions.building || 'all',
          floor: this.data.filterOptions.floor || 'all',
          class: this.data.filterOptions.class || 'all', // 单选
          tagType: this.data.filterOptions.tagType || 'all' // 单选
        }
      });
    }
    
    this.setData({ 
      showFilterPanel: newShowState 
    });
  },

  
  
  // 楼栋筛选
  selectBuildingFilter(e) {
    const { value } = e.currentTarget.dataset;
    
    // 如果是"全部"，直接使用"all"
    if (value === 'all') {
      this.setData({
        'tempFilterOptions.building': 'all'
      });
      return;
    }
    
    // 将显示名称转换为原始名称进行筛选
    const originalBuildingName = this.data.buildingMapping[value] || value;
    console.log('楼栋筛选：显示名称', value, '-> 原始名称', originalBuildingName);
    
    this.setData({
      'tempFilterOptions.building': originalBuildingName
    });
  },
  
  // 楼层筛选
  selectFloorFilter(e) {
    const { value } = e.currentTarget.dataset;
    this.setData({
      'tempFilterOptions.floor': value
    });
  },
  
  // 班级分类切换
  onClassTabChange(e) {
    // 支持两种方式：tabs组件的change事件和自定义点击事件
    const tabValue = e.detail?.value || e.currentTarget?.dataset?.value;
    if (tabValue) {
      this.setData({
        activeClassTab: tabValue
      });
    }
  },
  
  // 班级筛选（单选）
  selectClassFilter(e) {
    const { value } = e.currentTarget.dataset;
    this.setData({
      'tempFilterOptions.class': value
    });
  },

  // 标签类型筛选（单选）
  selectTagTypeFilter(e) {
    const { value } = e.currentTarget.dataset;
    this.setData({
      'tempFilterOptions.tagType': value
    });
  },
  
  
  // 重置筛选条件
  resetFilters() {
    // 重置临时筛选条件
    this.setData({
      tempFilterOptions: {
        building: 'all',
        floor: 'all',
        class: 'all', // 单选
        tagType: 'all' // 单选
      }
    });
    
    // 提示用户
    wx.showToast({
      title: '已重置筛选条件',
      icon: 'none',
      duration: 1000
    });
  },
  
  // 应用筛选条件
  applyFilters() {
    // 将临时筛选条件应用到正式筛选条件
    this.setData({
      filterOptions: {
        building: this.data.tempFilterOptions.building || 'all',
        floor: this.data.tempFilterOptions.floor || 'all',
        class: this.data.tempFilterOptions.class || 'all', // 单选
        tagType: this.data.tempFilterOptions.tagType || 'all' // 单选
      },
      currentPage: 1,
      dormitories: [],
      originalDormitories: [],
      loadingMore: false,
      hasMore: true
    });
    
    // 关闭筛选面板
    this.setData({ showFilterPanel: false });
    
    // 直接重新加载数据，让云函数处理筛选
    this.loadDormitoryList();
  },
  
  
  // 查看寝室详情
  viewDormitoryDetail(e) {
    // 如果在批量选择模式下，点击寝室项应该选择/取消选择寝室
    if (this.data.batchSelectMode) {
      this.toggleDormitorySelection(e);
      return;
    }
    
    const dormitory = e.currentTarget.dataset.dormitory;
    // 跳转到寝室详情页面，传递dormitoryNumber
    wx.navigateTo({
      url: `/pages/teacher/dormitory-detail/dormitory-detail?dormitoryNumber=${dormitory.dormitoryNumber || dormitory.number}`
    });
  },
  
  // 检查寝室
  inspectDormitory(e) {
    const dormitory = e.currentTarget.dataset.dormitory;
    wx.navigateTo({
      url: `/pages/teacher/inspection-execute/inspection-execute?type=routine&scope=single&dormitoryNumber=${dormitory.number}`
    });
  },
  
  // 添加寝室标签
  addDormitoryTag(e) {
    const dormitory = e.currentTarget.dataset.dormitory;
    wx.navigateTo({
      url: `/pages/teacher/dormitory-tags/dormitory-tags?dormitoryId=${dormitory.id}`
    });
  },
  

  
  // 下拉刷新 - 优化下拉刷新过程
  onPullDownRefresh() {
    // 使用节流方式处理下拉刷新，避免频繁触发
    if (this.data.refreshing) return;
    
    this.setData({ refreshing: true });
    
    // 使用requestAnimationFrame确保在下一帧执行，减少卡顿
    wx.nextTick(() => {
      // 直接调用已有的加载函数，避免重复代码
      this.loadDormitoryList()
        .then(() => {
          // 延迟一小段时间再关闭刷新状态，提供更好的视觉反馈
          setTimeout(() => {
            this.setData({ refreshing: false });
            wx.stopPullDownRefresh();
          }, 100);
        })
        .catch(error => {
          console.error('刷新数据失败:', error);
          this.setData({ refreshing: false });
          wx.stopPullDownRefresh();
          wx.showToast({
            title: '刷新失败',
            icon: 'error'
          });
        });
    });
  },
  
  // 切换批量选择模式
  toggleBatchSelectMode() {
    this.setData({
      batchSelectMode: !this.data.batchSelectMode,
      selectedDormitories: [] // 清空已选择的寝室
    });
  },
  
  // 选择/取消选择寝室
  toggleDormitorySelection(e) {
    if (!this.data.batchSelectMode) return;
    
    const dormitory = e.currentTarget.dataset.dormitory;
    const selectedDormitories = [...this.data.selectedDormitories];
    const index = selectedDormitories.findIndex(id => id === dormitory.id);
    
    if (index === -1) {
      // 如果不存在，则添加
      selectedDormitories.push(dormitory.id);
    } else {
      // 如果已存在，则移除
      selectedDormitories.splice(index, 1);
    }
    
    this.setData({ selectedDormitories });
    
    // 添加触感反馈
    wx.vibrateShort({ type: 'light' });
  },
  
  // 检查寝室是否被选中
  isDormitorySelected(dormitoryId) {
    return this.data.selectedDormitories.includes(dormitoryId);
  },
  
  // 全选/取消全选
  toggleSelectAll() {
    if (this.data.selectedDormitories.length === this.data.dormitories.length) {
      // 如果已全选，则取消全选
      this.setData({ selectedDormitories: [] });
    } else {
      // 否则全选
      const allIds = this.data.dormitories.map(dorm => dorm.id);
      this.setData({ selectedDormitories: allIds });
    }
  },
  
  // 批量操作选中的寝室
  batchOperateDormitories(operation) {
    const { selectedDormitories } = this.data;
    
    if (selectedDormitories.length === 0) {
      wx.showToast({
        title: '请先选择寝室',
        icon: 'none'
      });
      return;
    }
    
    switch (operation) {
      case 'inspect':
        // 批量检查
        wx.navigateTo({
          url: `/pages/teacher/inspection-execute/inspection-execute?type=routine&scope=batch&dormitoryIds=${selectedDormitories.join(',')}`
        });
        break;
      case 'tag':
        // 批量添加标签
        wx.navigateTo({
          url: `/pages/teacher/dormitory-tags/dormitory-tags?dormitoryIds=${selectedDormitories.join(',')}`
        });
        break;
      default:
        break;
    }
  },
  
  // 分享
  onShareAppMessage() {
    return {
      title: `寝室列表 - ${appName}`,
      path: '/pages/login/login'
    };
  }
});

