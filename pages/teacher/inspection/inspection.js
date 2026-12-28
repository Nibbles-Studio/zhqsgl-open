// 寝室检查页面
const app = getApp();
const { appName } = require('../../../config/app-info');

Page({
  data: {
    currentTab: 'all', // all, completed, rectification
    searchKeyword: '',
    loading: false,
    refreshing: false,
    
    // 检查任务数据
    pendingInspections: [],
    completedInspections: [],
    rectificationList: [],
    
    // 分页相关
    currentPage: 1,
    pageSize: 20,
    hasMore: true,
    loadingMore: false,
    
    // 计数数据
    approvedRectificationCount: 0,
    pendingRectificationCount: 0,
    completedRectificationCount: 0,
    completedCount: 0,
    
    // 统计数据
    statistics: {
      totalInspections: 0,
      rectificationCount: 0,
      pendingCount: 0,
      completedToday: 0,
      avgScore: 0
    },
    
    // 检查表单数据
    showInspectionDialog: false,
    currentInspection: null,
    inspectionForm: {
      dormitoryNumber: '',
      studentNames: [],
      checkItems: [
        { id: 'hygiene', name: '卫生状况', score: 0, maxScore: 25, notes: '' },
        { id: 'safety', name: '安全检查', score: 0, maxScore: 25, notes: '' },
        { id: 'discipline', name: '纪律情况', score: 0, maxScore: 25, notes: '' },
        { id: 'facilities', name: '设施维护', score: 0, maxScore: 25, notes: '' }
      ],
      totalScore: 0,
      overallNotes: '',
      photos: [],
      issues: []
    },
    
    // 问题类型选项
    issueTypes: [
      { id: 'hygiene_poor', name: '寝室内卫生较差', category: 'hygiene', severity: 'warning', selected: false },
      { id: 'smoking', name: '寝室有烟头', category: 'safety', severity: 'danger', selected: false },
      { id: 'balcony_clutter', name: '阳台有杂物堆积', category: 'hygiene', severity: 'warning', selected: false },
      { id: 'electrical_hazard', name: '私拉电线', category: 'safety', severity: 'warning', selected: false },
      { id: 'fire_hazard', name: '有违规电器', category: 'safety', severity: 'danger', selected: false },
      { id: 'weapon', name: '有违规藏匿管制刀具', category: 'safety', severity: 'danger', selected: false },
      { id: 'pet', name: '擅自饲养宠物', category: 'discipline', severity: 'danger', selected: false }
    ],
    
    // 筛选和排序
    filterOptions: {
      building: 'all',
      floor: 'all',
      status: 'all'
    },
    
    buildings: [],
    floors: [],
    buildingMapping: {}, // 楼栋显示名称到原始名称的映射
    
    // 批量选择的寝室列表
    selectedDormitories: []
  },

  onLoad(options) {
    // 如果有特定的检查任务ID，直接打开检查表单
    if (options.inspectionId) {
      this.openInspectionById(options.inspectionId);
    }
    
    this.loadUserInfoAndData();
    // 动态生成楼栋和楼层选项
    this.generateFilterOptions();
  },

  onShow() {
    this.loadUserInfoAndData();
  },

  // 动态生成楼栋和楼层选项
  async generateFilterOptions() {
    console.log('开始从数据库生成楼栋楼层选项');
    
    try {
      // 获取当前教师ID
      const app = getApp();
      const userInfo = app.globalData.userInfo || wx.getStorageSync('userInfo');
      const teacherId = userInfo.userId || userInfo.id || userInfo._id;
      
      if (!teacherId) {
        console.warn('无法获取教师ID，使用默认楼栋选项');
        return;
      }
      
      console.log('教师模式，使用教师ID:', teacherId);
      
      // 调用云函数获取楼号和楼层信息
      const res = await wx.cloud.callFunction({
        name: 'getDormitoryFilterOptions',
        data: {
          teacherId: teacherId
        }
      });
      
      if (res.result && res.result.success) {
        const { buildings, floors, buildingMapping } = res.result.data;
        console.log('从数据库获取的楼栋选项:', buildings);
        console.log('从数据库获取的楼层选项:', floors);
        console.log('楼栋映射关系:', buildingMapping);
        
        // 更新筛选选项
        this.setData({
          buildings: buildings || [],
          floors: floors || [],
          buildingMapping: buildingMapping || {}
        });
      } else {
        console.error('获取筛选选项失败:', res.result?.message);
        // 使用默认楼层选项
        this.setData({
          buildings: [],
          floors: ['1楼', '2楼', '3楼', '4楼', '5楼', '6楼'],
          buildingMapping: {}
        });
      }
    } catch (error) {
      console.error('生成筛选选项失败:', error);
      // 使用默认选项
      this.setData({
        buildings: [],
        floors: ['1楼', '2楼', '3楼', '4楼', '5楼', '6楼'],
        buildingMapping: {}
      });
    }
  },

  // 加载用户信息并获取数据
  async loadUserInfoAndData() {
    try {
      // 检查用户信息是否存在
      if (!app.globalData.userInfo || (!app.globalData.userInfo.userId && !app.globalData.userInfo._id && !app.globalData.userInfo.id)) {
        console.log('🔍 用户信息不存在，尝试获取...');
        
        // 尝试获取用户信息
        const userInfoRes = await wx.cloud.callFunction({
          name: 'getUserInfo',
          data: {
            requiredRole: 'teacher'
          }
        });
        
        if (userInfoRes.result && userInfoRes.result.success) {
          app.globalData.userInfo = userInfoRes.result.data;
          console.log('✅ 用户信息获取成功:', app.globalData.userInfo);
          console.log('🔍 用户信息字段详情:', {
            teacherId: app.globalData.userInfo.userId || app.globalData.userInfo.id || app.globalData.userInfo._id,
            _id: app.globalData.userInfo._id,
            phone: app.globalData.userInfo.phone,
            employeeId: app.globalData.userInfo.employeeId
          });
        } else {
          console.error('❌ 获取用户信息失败:', userInfoRes.result);
          wx.showToast({
            title: '用户信息获取失败',
            icon: 'error'
          });
          return;
        }
      }
      
      // 确保有teacherId，优先使用userId，避免使用十位纯数字的teacherId
        const teacherId = app.globalData.userInfo.userId || app.globalData.userInfo.id || app.globalData.userInfo._id;
      if (!teacherId) {
        console.error('❌ 无法获取教师ID');
        console.log('🔍 当前用户信息:', JSON.stringify(app.globalData.userInfo, null, 2));
        wx.showToast({
          title: '无法获取教师信息',
          icon: 'error'
        });
        return;
      }
      
      console.log('👤 使用教师标识:', teacherId, '(类型:', typeof teacherId, ')');
      console.log('🔍 用户信息数据库_id:', app.globalData.userInfo._id);
      console.log('🔍 用户信息teacherId:', app.globalData.userInfo.teacherId);
      console.log('🔍 用户信息phone:', app.globalData.userInfo.phone);
      console.log('🔍 检查数据库teacherId应该与用户_id保持一致');
      console.log('🔍 当前用户信息完整数据:', JSON.stringify(app.globalData.userInfo, null, 2));
      
      // 加载数据
      await this.loadInspectionData(teacherId);
      await this.loadStatistics(teacherId);
      
      // 移除测试数据逻辑，只显示真实数据
      
    } catch (error) {
      console.error('❌ 加载用户信息失败:', error);
      wx.showToast({
        title: '加载失败',
        icon: 'error'
      });
    }
  },

  // 加载检查数据
  async loadInspectionData(teacherId, loadMore = false) {
    try {
      if (!loadMore) {
        this.setData({ loading: true });
        // 重置分页状态
        this.setData({
          currentPage: 1,
          hasMore: true,
          loadingMore: false
        });
      } else {
        this.setData({ loadingMore: true });
      }
      
      console.log('📤 调用getTeacherInspectionsPaginated，teacherId:', teacherId, 'page:', this.data.currentPage, 'filter:', this.data.currentTab);
      
      // 调用云函数获取检查数据
      const res = await wx.cloud.callFunction({
        name: 'getTeacherInspectionsPaginated',
        data: {
          teacherId: teacherId,
          page: this.data.currentPage,
          pageSize: this.data.pageSize,
          filter: this.data.currentTab,
          keyword: this.data.searchKeyword
        }
      });

      if (res.result && res.result.success) {
        const data = res.result.data;
        
        console.log('📥 云函数返回结果:', JSON.stringify(res, null, 2));
        console.log('📋 原始数据:', JSON.stringify(data, null, 2));
        
        // 格式化时间显示
        const dateUtils = require('../../../utils/date-utils');
        const formatTime = (timeStr) => {
          return dateUtils.formatTimeForDisplay(timeStr);
        };
        
        // 查询所有相关的整改记录
        let rectificationList = [];
        let rectificationMap = {}; // inspectionId -> rectification
        
        const inspectionIds = (data.inspections || []).map(inspection => inspection._id || inspection.id);
        if (inspectionIds.length > 0) {
          try {
            const { callPageData } = require('../../../utils/page-data');
            const rectificationRows = [];
            for (let offset = 0; offset < inspectionIds.length; offset += 20) {
              const rectData = await callPageData('teacherInspectionRectifications', {
                inspectionIds: inspectionIds.slice(offset, offset + 20)
              });
              rectificationRows.push.apply(rectificationRows, rectData.rectifications || []);
            }
            const rectificationsRes = { data: rectificationRows };
            
            // 创建整改记录映射表，保留同一检查最新的一条
            rectificationsRes.data.forEach(rect => {
              if (!rectificationMap[rect.inspectionId]) {
                rectificationMap[rect.inspectionId] = rect;
              }
            });
            
            rectificationList = rectificationsRes.data.map(rect => ({
              id: rect._id,
              inspectionId: rect.inspectionId,
              dormitoryNumber: rect.dormitoryNumber,
              buildingName: rect.buildingName,
              studentNames: rect.studentNames || [],
              inspectionTime: rect.inspectionTime,
              inspector: rect.inspector,
              status: rect.status,
              totalScore: rect.totalScore,
              scoreLevel: rect.scoreLevel,
              scoreLevelText: rect.scoreLevelText,
              issues: rect.issues || [],
              issueCount: rect.issueCount || 0,
              photos: rect.photos || [],
              overallNotes: rect.overallNotes,
              deadline: rect.deadline,
              description: rect.description,
              rectificationPhotos: rect.rectificationPhotos || [],
              submittedAt: rect.submittedAt ? formatTime(rect.submittedAt) : null,
              reviewStatus: rect.reviewStatus,
              reviewNotes: rect.reviewNotes,
              reviewedAt: rect.reviewedAt ? formatTime(rect.reviewedAt) : null,
              reviewerName: rect.reviewerName,
              createdAt: formatTime(rect.createdAt),
              rectificationTime: rect.rectificationTime ? formatTime(rect.rectificationTime) : null
            }));
          } catch (rectError) {
            console.error('❌ 查询整改记录失败:', rectError);
            rectificationList = [];
          }
        }
        
        // 处理检查记录数据，关联整改状态
        let inspections = (data.inspections || []).map(item => {
          const inspectionId = item._id || item.id;
          const rectification = rectificationMap[inspectionId];
          const hasIssues = (item.issues && item.issues.length > 0) || (item.problemTags && item.problemTags.length > 0);
          
          return {
            ...item,
            createdAt: formatTime(item.createdAt),
            inspectionTime: item.inspectionTime ? formatTime(item.inspectionTime) : item.inspectionTime,
            // 关联整改状态
            rectificationStatus: rectification ? rectification.status : (hasIssues ? 'pending' : 'none'),
            hasUnresolvedIssues: hasIssues && (!rectification || rectification.status === 'pending' || rectification.status === 'rejected')
          };
        });
        
        // 云函数已经根据filter进行了筛选，直接使用返回的数据
        let filteredInspections = inspections;
        
        // 根据当前tab分类数据
        let pendingInspections = [];
        let completedInspections = [];
        
        if (this.data.currentTab === 'all') {
          // 全部：按状态分类
          pendingInspections = filteredInspections.filter(item => item.status === 'pending');
          completedInspections = filteredInspections.filter(item => item.status === 'completed');
        } else if (this.data.currentTab === 'pending') {
          // 待检查
          pendingInspections = filteredInspections;
        } else if (this.data.currentTab === 'completed') {
          // 已完成
          completedInspections = filteredInspections;
        } else if (this.data.currentTab === 'rectification') {
          // 整改：显示有问题的检查记录
          completedInspections = filteredInspections;
        }
        
        console.log('📋 处理后的检查数据:', {
          pendingCount: pendingInspections.length,
          completedCount: completedInspections.length,
          rectificationCount: rectificationList.length
        });
        
        // 计算各种计数
        const approvedRectificationCount = rectificationList.filter(item => item.status === 'approved').length;
        const pendingRectificationCount = rectificationList.filter(item => item.status === 'pending').length;
        const completedRectificationCount = rectificationList.filter(item => item.status === 'completed').length;
        const completedCount = completedInspections.length + approvedRectificationCount;

        // 分页数据处理
        if (loadMore) {
          // 追加数据
          this.setData({
            pendingInspections: [...this.data.pendingInspections, ...pendingInspections],
            completedInspections: [...this.data.completedInspections, ...completedInspections],
            rectificationList: [...this.data.rectificationList, ...rectificationList],
            loadingMore: false,
            hasMore: data.hasMore || false,
            currentPage: this.data.currentPage + 1
          });
        } else {
          // 首次加载或刷新
          this.setData({
            pendingInspections,
            completedInspections,
            rectificationList,
            loading: false,
            hasMore: data.hasMore || false,
            currentPage: 2 // 下次加载第2页
          });
        }
        
        // 更新计数数据
        this.setData({
          approvedRectificationCount,
          pendingRectificationCount,
          completedRectificationCount,
          completedCount
        });
        
        console.log('✅ 数据设置完成，当前状态:', {
          currentTab: this.data.currentTab,
          pendingCount: pendingInspections.length,
          completedCount: completedInspections.length,
          rectificationCount: rectificationList.length
        });
        
        // 调试：检查数据是否正确设置
        console.log('🔍 设置后的页面数据:', {
          pendingInspections: pendingInspections.length,
          completedInspections: completedInspections.length,
          rectificationList: rectificationList.length,
          currentTab: this.data.currentTab,
          loading: false
        });
        
        // 数据加载完成后，重新加载统计数据以确保一致性
        await this.loadStatistics(teacherId);
      } else {
        throw new Error(res.result?.message || '获取数据失败');
      }
    } catch (error) {
      console.error('加载检查数据失败:', error);
      this.setData({ 
        loading: false,
        loadingMore: false
      });
      wx.showToast({
        title: '加载失败',
        icon: 'error'
      });
    }
  },

  // 加载更多数据
  async loadMoreData() {
    if (this.data.loadingMore || !this.data.hasMore) {
      return;
    }

    try {
      const userInfo = app.globalData.userInfo;
      if (!userInfo) {
        wx.showToast({
          title: '用户信息不存在',
          icon: 'error'
        });
        return;
      }

      const teacherId = userInfo._id || userInfo.id || userInfo.userId;
      await this.loadInspectionData(teacherId, true);
    } catch (error) {
      console.error('加载更多数据失败:', error);
      this.setData({ loadingMore: false });
      wx.showToast({
        title: '加载更多失败',
        icon: 'error'
      });
    }
  },



  // 加载统计数据
  async loadStatistics(teacherId) {
    try {
      console.log('📤 调用getInspectionStatistics，teacherId:', teacherId);
      
      const res = await wx.cloud.callFunction({
        name: 'getInspectionStatistics',
        data: {
          teacherId: teacherId,
          timeRange: 'all'
        }
      });

      if (res.result && res.result.success) {
        console.log('📥 云函数返回统计数据:', JSON.stringify(res.result.data, null, 2));
        
        // 兼容旧返回与新返回字段
        const data = res.result.data || {};
        const statistics = {
          totalInspections: data.totalInspections || 0,
          rectificationCount: data.rectificationCount || 0,
          pendingCount: data.pendingCount || 0,
          completedToday: data.completedToday || 0,
          avgScore: data.avgScore || 0
        };
        
        // 更新统计数据（不覆盖pendingRectificationCount，因为已在loadInspectionData中正确计算）
        this.setData({ 
          statistics
        });
      } else {
        console.error('❌ 云函数返回失败:', res.result);
        throw new Error(res.result?.message || '获取统计数据失败');
      }
    } catch (error) {
      console.error('加载统计数据失败:', error);
      wx.showToast({
        title: '加载统计失败',
        icon: 'error'
      });
    }
  },

  // 切换标签页
  switchTab(e) {
    const tab = e.currentTarget.dataset.tab;
    this.setData({ currentTab: tab });
  },

  // 搜索功能
  onSearchChange(e) {
    this.setData({ searchKeyword: e.detail.value });
  },

  onSearch() {
    // 实现搜索逻辑
    this.filterInspections();
  },

  onSearchClear() {
    this.setData({ searchKeyword: '' });
    this.filterInspections();
  },

  // 筛选检查数据
  filterInspections() {
    // 根据搜索关键词和筛选条件过滤数据
    // 这里可以实现具体的筛选逻辑
  },

  // 开始检查（从操作栏点击）
  startInspection(e) {
    const inspection = e.currentTarget.dataset.inspection;
    
    // 如果没有传递inspection数据，说明是从操作栏点击的，显示检查选项
    if (!inspection) {
      this.showInspectionOptions();
      return;
    }
    
    // 有inspection数据，直接开始检查
    this.startPendingInspection(e);
  },

  // 显示检查选项
  showInspectionOptions() {
    // 弹出操作菜单：自主查寝（单个寝室）/ 分配查寝任务
    wx.showActionSheet({
      itemList: ['自主查寝', '分配查寝任务'],
      success: (res) => {
        switch (res.tapIndex) {
          case 0:
            // 自主查寝：直接单个寝室
            this.showDormitoryInputDialog('routine', 'single');
            break;
          case 1:
            // 分配查寝任务
            this.assignInspectionTasks();
            break;
        }
      },
      fail: (err) => {
        console.error('显示操作选项失败', err);
      }
    });
  },

  // 开始待检查项目的检查
  startPendingInspection(e) {
    const inspection = e.currentTarget.dataset.inspection;
    
    if (!inspection) {
      wx.showToast({
        title: '检查数据错误',
        icon: 'error'
      });
      return;
    }
    
    // 重置问题类型选中状态
    const issueTypes = this.data.issueTypes.map(type => ({
      ...type,
      selected: false
    }));
    
    this.setData({
      currentInspection: inspection,
      showInspectionDialog: true,
      'inspectionForm.dormitoryNumber': inspection.dormitoryNumber,
      'inspectionForm.studentNames': inspection.studentNames,
      // 重置表单数据
      'inspectionForm.checkItems': [
        { id: 'hygiene', name: '卫生状况', score: 0, maxScore: 25, notes: '' },
        { id: 'safety', name: '安全检查', score: 0, maxScore: 25, notes: '' },
        { id: 'discipline', name: '纪律情况', score: 0, maxScore: 25, notes: '' },
        { id: 'facilities', name: '设施维护', score: 0, maxScore: 25, notes: '' }
      ],
      'inspectionForm.totalScore': 0,
      'inspectionForm.overallNotes': '',
      'inspectionForm.photos': [],
      'inspectionForm.issues': [],
      issueTypes: issueTypes
    });
  },

  // 显示检查类型选择弹窗
  showInspectionTypeDialog() {
    wx.showActionSheet({
      itemList: ['常规检查', '专项检查'],
      success: (res) => {
        const types = ['routine', 'special'];
        const selectedType = types[res.tapIndex];
        
        // 专项检查按照标签选择
        if (selectedType === 'special') {
          this.showSpecialInspectionOptions();
        }
        // 常规检查才需要选择范围
        else {
          this.navigateToInspectionExecute(selectedType);
        }
      }
    });
  },

  // 显示专项检查选项
  showSpecialInspectionOptions() {
    wx.showActionSheet({
      itemList: ['按风险标签检查', '按身份标签检查'],
      success: (res) => {
        if (res.tapIndex === 0) {
          // 按风险标签检查
          this.showRiskTagsSelection();
        } else {
          // 按身份标签检查
          this.showIdentityTagsSelection();
        }
      }
    });
  },
  
  // 显示风险标签选择
  showRiskTagsSelection() {
    const riskTags = ['吸烟寝室', '用电安全隐患', '消防隐患', '卫生问题', '噪音扰民'];
    
    wx.showActionSheet({
      itemList: riskTags,
      success: (res) => {
        const selectedTag = riskTags[res.tapIndex];
        
        // 确认是否只检查自己负责的寝室
        wx.showModal({
          title: '检查范围',
          content: '是否只检查您负责的寝室？',
          confirmText: '是',
          cancelText: '否',
          success: (modalRes) => {
            const onlyResponsible = modalRes.confirm;
            
            wx.navigateTo({
              url: `/pages/teacher/inspection-execute/inspection-execute?type=special&scope=tag&tagType=risk&tagName=${encodeURIComponent(selectedTag)}&onlyResponsible=${onlyResponsible}`
            });
          }
        });
      }
    });
  },
  
  // 显示身份标签选择
  showIdentityTagsSelection() {
    const identityTags = ['党员寝室', '模范寝室', '学生干部寝室', '优秀寝室'];
    
    wx.showActionSheet({
      itemList: identityTags,
      success: (res) => {
        const selectedTag = identityTags[res.tapIndex];
        
        // 确认是否只检查自己负责的寝室
        wx.showModal({
          title: '检查范围',
          content: '是否只检查您负责的寝室？',
          confirmText: '是',
          cancelText: '否',
          success: (modalRes) => {
            const onlyResponsible = modalRes.confirm;
            
            wx.navigateTo({
              url: `/pages/teacher/inspection-execute/inspection-execute?type=special&scope=tag&tagType=identity&tagName=${encodeURIComponent(selectedTag)}&onlyResponsible=${onlyResponsible}`
            });
          }
        });
      }
    });
  },

  // 跳转到检查执行页面（常规检查）
  navigateToInspectionExecute(type) {
    wx.showActionSheet({
      itemList: ['单个寝室', '选择多个寝室'],
      success: (res) => {
        const scopes = ['single', 'multiple'];
        const selectedScope = scopes[res.tapIndex];
        
        if (selectedScope === 'single') {
          // 单个寝室需要输入寝室号
          this.showDormitoryInputDialog(type, selectedScope);
        } else if (selectedScope === 'multiple') {
          // 多个寝室需要进入批量选择模式
          console.log('准备跳转到批量选择寝室页面');
          wx.navigateTo({
            url: `/pages/teacher/inspection-batch-select/inspection-batch-select`,
            success: () => {
              console.log('成功跳转到批量选择寝室页面');
            },
            fail: (err) => {
              console.error('跳转到批量选择寝室页面失败', err);
              wx.showToast({
                title: '页面跳转失败',
                icon: 'error'
              });
            }
          });
        } 
      },
      fail: (err) => {
        console.error('显示操作选项失败', err);
      }
    });
  },
  
  // 显示楼层选择弹窗
  showFloorSelectionDialog(type) {
    wx.showActionSheet({
      itemList: this.data.buildings,
      success: (res) => {
        const selectedDisplayName = this.data.buildings[res.tapIndex];
        // 将显示名称转换为原始名称
        const selectedBuilding = this.data.buildingMapping[selectedDisplayName] || selectedDisplayName;
        console.log('楼栋选择：显示名称', selectedDisplayName, '-> 原始名称', selectedBuilding);
        
        wx.showActionSheet({
          itemList: this.data.floors,
          success: (floorRes) => {
            const selectedFloor = this.data.floors[floorRes.tapIndex];
            
            // 确认是否只检查自己负责的寝室
            wx.showModal({
              title: '检查范围',
              content: '是否只检查您负责的寝室？',
              confirmText: '是',
              cancelText: '否',
              success: (modalRes) => {
                const onlyResponsible = modalRes.confirm;
                
                wx.navigateTo({
                  url: `/pages/teacher/inspection-execute/inspection-execute?type=${type}&scope=floor&building=${selectedBuilding}&floor=${selectedFloor}&onlyResponsible=${onlyResponsible}`
                });
              }
            });
          }
        });
      }
    });
  },
  
  // 显示楼栋选择弹窗
  showBuildingSelectionDialog(type) {
    wx.showActionSheet({
      itemList: this.data.buildings,
      success: (res) => {
        const selectedDisplayName = this.data.buildings[res.tapIndex];
        // 将显示名称转换为原始名称
        const selectedBuilding = this.data.buildingMapping[selectedDisplayName] || selectedDisplayName;
        console.log('楼栋选择：显示名称', selectedDisplayName, '-> 原始名称', selectedBuilding);
        
        // 确认是否只检查自己负责的寝室
        wx.showModal({
          title: '检查范围',
          content: '是否只检查您负责的寝室？',
          confirmText: '是',
          cancelText: '否',
          success: (modalRes) => {
            const onlyResponsible = modalRes.confirm;
            
            wx.navigateTo({
              url: `/pages/teacher/inspection-execute/inspection-execute?type=${type}&scope=building&building=${selectedBuilding}&onlyResponsible=${onlyResponsible}`
            });
          }
        });
      }
    });
  },

  // 显示寝室号输入弹窗
  showDormitoryInputDialog(type, scope) {
    wx.showModal({
      title: '输入寝室号',
      placeholderText: '请输入寝室号，如：39-101',
      editable: true,
      success: (res) => {
        if (res.confirm && res.content) {
          const dormitoryNumber = res.content.trim();
          if (dormitoryNumber) {
            wx.navigateTo({
              url: `/pages/teacher/inspection-execute/inspection-execute?type=${type}&scope=${scope}&dormitoryNumber=${dormitoryNumber}&allowAny=true`
            });
          } else {
            wx.showToast({
              title: '请输入有效的寝室号',
              icon: 'error'
            });
          }
        }
      }
    });
  },

  // 快速单一查寝：直接输入寝室号并跳转执行页（不限制负责范围）
  startQuickSingleInspection() {
    // 固定类型为常规检查，范围为单个寝室
    this.showDormitoryInputDialog('routine', 'single');
  },

  // 查看检查详情
  viewInspectionDetail(e) {
    const inspection = e.currentTarget.dataset.inspection;
    // 如果是整改记录，使用inspectionId；否则使用id
    const targetId = inspection.inspectionId || inspection.id;
    console.log('🔍 跳转检查详情，使用ID:', targetId, '原始数据:', inspection);
    console.log('🔍 是否为整改记录:', !!inspection.inspectionId);
    console.log('🔍 整改记录ID:', inspection.id);
    console.log('🔍 原始检查记录ID:', inspection.inspectionId);
    wx.navigateTo({
      url: `/pages/teacher/inspection-detail/inspection-detail?id=${targetId}`
    });
  },

  // 查看整改详情
  viewRectificationDetail(e) {
    const inspection = e.currentTarget.dataset.inspection;
    wx.navigateTo({
      url: `/pages/teacher/inspection-detail/inspection-detail?id=${inspection.id}`
    });
  },

  // 检查项评分
  onScoreChange(e) {
    const { itemId } = e.currentTarget.dataset;
    const score = parseInt(e.detail.value) || 0;
    const checkItems = [...this.data.inspectionForm.checkItems];
    const itemIndex = checkItems.findIndex(item => item.id === itemId);
    
    if (itemIndex !== -1) {
      checkItems[itemIndex].score = Math.min(score, checkItems[itemIndex].maxScore);
      
      // 计算总分
      const totalScore = checkItems.reduce((sum, item) => sum + item.score, 0);
      
      this.setData({
        'inspectionForm.checkItems': checkItems,
        'inspectionForm.totalScore': totalScore
      });
    }
  },

  // 检查项备注
  onNotesChange(e) {
    const { itemId } = e.currentTarget.dataset;
    const notes = e.detail.value;
    const checkItems = [...this.data.inspectionForm.checkItems];
    const itemIndex = checkItems.findIndex(item => item.id === itemId);
    
    if (itemIndex !== -1) {
      checkItems[itemIndex].notes = notes;
      this.setData({
        'inspectionForm.checkItems': checkItems
      });
    }
  },

  // 总体备注
  onOverallNotesChange(e) {
    this.setData({
      'inspectionForm.overallNotes': e.detail.value
    });
  },

  // 添加问题
  addIssue(e) {
    const issueType = e.currentTarget.dataset.issue;
    const issues = [...this.data.inspectionForm.issues];
    const issueTypes = [...this.data.issueTypes];
    
    if (!issues.find(issue => issue.id === issueType.id)) {
      issues.push({
        ...issueType,
        description: '',
        severity: 'medium',
        requiresFollowUp: false
      });
      
      // 更新选中状态
      const typeIndex = issueTypes.findIndex(type => type.id === issueType.id);
      if (typeIndex !== -1) {
        issueTypes[typeIndex].selected = true;
      }
      
      this.setData({
        'inspectionForm.issues': issues,
        issueTypes: issueTypes
      });
    }
  },

  // 移除问题
  removeIssue(e) {
    const issueId = e.currentTarget.dataset.issueId;
    const issues = this.data.inspectionForm.issues.filter(issue => issue.id !== issueId);
    const issueTypes = [...this.data.issueTypes];
    
    // 更新选中状态
    const typeIndex = issueTypes.findIndex(type => type.id === issueId);
    if (typeIndex !== -1) {
      issueTypes[typeIndex].selected = false;
    }
    
    this.setData({
      'inspectionForm.issues': issues,
      issueTypes: issueTypes
    });
  },

  // 拍照功能
  takePhoto() {
    wx.chooseMedia({
      count: 9 - this.data.inspectionForm.photos.length,
      mediaType: ['image'],
      sourceType: ['album', 'camera'],
      success: (res) => {
        const photos = [...this.data.inspectionForm.photos, ...res.tempFiles];
        this.setData({
          'inspectionForm.photos': photos
        });
      }
    });
  },

  // 删除照片
  deletePhoto(e) {
    const index = e.currentTarget.dataset.index;
    const photos = [...this.data.inspectionForm.photos];
    photos.splice(index, 1);
    this.setData({
      'inspectionForm.photos': photos
    });
  },

  // 预览照片
  previewPhoto(e) {
    const index = e.currentTarget.dataset.index;
    const urls = this.data.inspectionForm.photos.map(photo => photo.tempFilePath);
    wx.previewImage({
      current: urls[index],
      urls: urls
    });
  },

  // 保存检查结果
  async saveInspection() {
    const form = this.data.inspectionForm;
    
    // 表单验证
    if (form.totalScore === 0) {
      wx.showToast({
        title: '请完成评分',
        icon: 'error'
      });
      return;
    }

    try {
      wx.showLoading({ title: '保存中...' });
      
      // 获取教师ID
        const teacherId = app.globalData.userInfo.userId || app.globalData.userInfo.id || app.globalData.userInfo._id;
      if (!teacherId) {
        wx.hideLoading();
        wx.showToast({
          title: '无法获取教师信息',
          icon: 'error'
        });
        return;
      }
      
      // 调用云函数保存检查结果
      const res = await wx.cloud.callFunction({
        name: 'saveInspectionResult',
        data: {
          inspectionData: {
            ...form,
            inspectionId: this.data.currentInspection.id
          },
          teacherId: teacherId
        }
      });

      if (res.result && res.result.success) {
        wx.hideLoading();
        wx.showToast({
          title: '保存成功',
          icon: 'success'
        });

        this.setData({ showInspectionDialog: false });
        // 重新加载数据
        await this.loadInspectionData(teacherId);
      } else {
        throw new Error(res.result?.message || '保存失败');
      }
      
    } catch (error) {
      console.error('保存检查结果失败:', error);
      wx.hideLoading();
      wx.showToast({
        title: '保存失败',
        icon: 'error'
      });
    }
  },

  // 取消检查
  cancelInspection() {
    wx.showModal({
      title: '确认取消',
      content: '取消后当前填写的内容将丢失，确定要取消吗？',
      success: (res) => {
        if (res.confirm) {
          this.setData({ showInspectionDialog: false });
        }
      }
    });
  },

  // 处理批量选择的寝室
  onDormitoriesSelected(selectedDormitories) {
    if (selectedDormitories && selectedDormitories.length > 0) {
      // 跳转到检查执行页面，传递选中的寝室列表
      const dormitoryNumbers = selectedDormitories.map(dorm => dorm.number).join(',');
      wx.navigateTo({
        url: `/pages/teacher/inspection-execute/inspection-execute?type=routine&scope=selected&dormitoryNumbers=${encodeURIComponent(dormitoryNumbers)}`
      });
    }
  },

  // 批量操作
  batchOperation() {
    wx.showActionSheet({
      itemList: ['导出全部检查记录'],
      success: (res) => {
        switch (res.tapIndex) {
          case 0:
            this.exportInspectionRecords();
            break;
        }
      }
    });
  },

  // 分配查寝任务
  assignInspectionTasks() {
    console.log('🔍 跳转到查寝任务分配页面');
    wx.navigateTo({
      url: '/pages/teacher/inspection-assign/inspection-assign',
      success: () => {
        console.log('✅ 成功跳转到查寝任务分配页面');
      },
      fail: (err) => {
        console.error('❌ 跳转到查寝任务分配页面失败', err);
        wx.showToast({
          title: '页面跳转失败',
          icon: 'error'
        });
      }
    });
  },

  // 导出检查报告
  exportReport() {
    wx.showActionSheet({
      itemList: ['导出本周报告', '导出本月报告', '自定义时间范围'],
      success: (res) => {
        let title = '';
        let dateRange = {};
        let reportType = '';
        
        switch (res.tapIndex) {
          case 0: // 本周
            title = '本周检查报告';
            dateRange = this.getWeekDateRange();
            reportType = 'week';
            break;
          case 1: // 本月
            title = '本月检查报告';
            dateRange = this.getMonthDateRange();
            reportType = 'month';
            break;
          case 2: // 自定义
            this.showCustomDateRangePicker();
            return;
        }
        
        this.showReportFormatOptions(title, dateRange, reportType);
      }
    });
  },
  
  // 显示报告格式选项
  showReportFormatOptions(title, dateRange, reportType) {
    wx.showActionSheet({
      itemList: ['Excel报表', 'PDF文档', '图片海报'],
      success: (res) => {
        const formatTypes = ['excel', 'pdf', 'poster'];
        const selectedFormat = formatTypes[res.tapIndex];
        this.generateExportReport(title, dateRange, reportType, selectedFormat);
      }
    });
  },
  
  // 获取本周日期范围
  getWeekDateRange() {
    const now = new Date();
    const day = now.getDay() || 7; // 如果是0（周日）则设为7
    const startDate = new Date(now);
    startDate.setDate(now.getDate() - day + 1); // 本周一
    
    const endDate = new Date(startDate);
    endDate.setDate(startDate.getDate() + 6); // 本周日
    
    return {
      start: startDate,
      end: endDate
    };
  },
  
  // 获取本月日期范围
  getMonthDateRange() {
    const now = new Date();
    const startDate = new Date(now.getFullYear(), now.getMonth(), 1);
    const endDate = new Date(now.getFullYear(), now.getMonth() + 1, 0);
    
    return {
      start: startDate,
      end: endDate
    };
  },
  
  // 显示自定义日期范围选择器
  showCustomDateRangePicker() {
    wx.showToast({
      title: '请在下一页选择日期范围',
      icon: 'none',
      duration: 1500,
      success: () => {
        setTimeout(() => {
          wx.navigateTo({
            url: '/pages/teacher/date-range-picker/date-range-picker?action=exportReport'
          });
        }, 1500);
      }
    });
  },
  
  // 生成导出报告
  generateExportReport(title, dateRange, reportType, format) {
    wx.showLoading({ title: '生成报告中...' });
    
    // 格式化日期为字符串
    const dateUtils = require('../../../utils/date-utils');
    const formatDate = (date) => {
      return dateUtils.formatTimeForDatabase(date).split(' ')[0]; // 只取日期部分
    };
    
    const startDateStr = formatDate(dateRange.start);
    const endDateStr = formatDate(dateRange.end);
    
    // 获取当前检查数据
    const { pendingInspections, completedInspections, rectificationList, statistics } = this.data;
    
    // 构建报告数据
    const reportData = {
      title: title,
      dateRange: {
        start: startDateStr,
        end: endDateStr
      },
      reportType: reportType,
      format: format,
      statistics: statistics,
      inspections: {
        pending: pendingInspections,
        completed: completedInspections,
        rectification: rectificationList
      }
    };
    
    // 调用云函数生成报告
    wx.cloud.callFunction({
      name: 'generateInspectionReport',
      data: {
        reportData: reportData
      },
      success: res => {
        wx.hideLoading();
        
        const { fileID, tempFileURL } = res.result || {};
        
        if (!tempFileURL) {
          wx.showToast({
            title: '报告生成失败',
            icon: 'error'
          });
          return;
        }
        
        if (format === 'poster') {
          // 图片海报处理
          this.handlePosterPreview(tempFileURL, title);
        } else {
          // PDF和Excel处理
          this.handleDocumentDownload(tempFileURL, format, title);
        }
      },
      fail: err => {
        console.error('生成报告失败:', err);
        wx.hideLoading();
        wx.showToast({
          title: '报告生成失败',
          icon: 'error'
        });
      }
    });
  },
  
  // 处理海报预览
  handlePosterPreview(fileUrl, title) {
    wx.previewImage({
      current: fileUrl,
      urls: [fileUrl],
      success: () => {
        wx.showModal({
          title: '海报已生成',
          content: '您可以长按图片保存到相册',
          showCancel: false,
          confirmText: '知道了'
        });
      },
      fail: () => {
        wx.showToast({
          title: '预览海报失败',
          icon: 'error'
        });
      }
    });
  },
  
  // 处理文档下载
  handleDocumentDownload(fileUrl, format, title) {
    wx.showLoading({ title: '下载文件中...' });
    
    wx.downloadFile({
      url: fileUrl,
      success: res => {
        wx.hideLoading();
        
        if (res.statusCode !== 200) {
          wx.showToast({
            title: '下载文件失败',
            icon: 'error'
          });
          return;
        }
        
        const filePath = res.tempFilePath;
        
        // 打开文档
        wx.openDocument({
          filePath: filePath,
          showMenu: true,
          success: () => {
            // 保存报告记录到本地存储
            this.saveReportRecord(title, format, fileUrl);
            
            wx.showToast({
              title: '报告已打开',
              icon: 'success'
            });
          },
          fail: err => {
            console.error('打开文档失败:', err);
            wx.showToast({
              title: '打开文档失败',
              icon: 'error'
            });
          }
        });
      },
      fail: err => {
        console.error('下载文件失败:', err);
        wx.hideLoading();
        wx.showToast({
          title: '下载文件失败',
          icon: 'error'
        });
      }
    });
  },
  
  // 保存报告记录
  saveReportRecord(title, format, fileUrl) {
    try {
      // 获取现有报告记录
      const reportsKey = 'inspection_reports';
      let reports = wx.getStorageSync(reportsKey) || [];
      
      // 添加新报告记录
      reports.unshift({
        id: Date.now().toString(),
        title: title,
        format: format,
        fileUrl: fileUrl,
        createTime: new Date().toISOString()
      });
      
      // 最多保存20条记录
      if (reports.length > 20) {
        reports = reports.slice(0, 20);
      }
      
      // 保存回本地存储
      wx.setStorageSync(reportsKey, reports);
    } catch (error) {
      console.error('保存报告记录失败:', error);
    }
  },

  // 导出检查记录
  async exportInspectionRecords() {
    try {
      wx.showLoading({ title: '导出中...' });
      
      // 获取所有检查记录数据
      const { completedInspections, rectificationList } = this.data;
      
      // 合并所有检查记录
      const allRecords = [
        ...completedInspections.map(record => ({
          ...record,
          type: '已完成检查'
        })),
        ...rectificationList.map(record => ({
          ...record,
          type: '待整改记录'
        }))
      ];
      
      if (allRecords.length === 0) {
        wx.hideLoading();
        wx.showToast({
          title: '暂无检查记录',
          icon: 'none'
        });
        return;
      }
      
      // 生成CSV内容，添加BOM头以解决乱码问题
      const BOM = '\uFEFF';
      const headers = [
        '记录类型', 
        '寝室号', 
        '检查时间', 
        '发现问题', 
        '总体备注', 
        '状态'
      ];
      const csvRows = [headers.join(',')];
      
      allRecords.forEach(record => {
        // 格式化检查时间
        const inspectionTime = record.inspectionTime || record.createdAt || '';
        
        // 格式化问题列表
        const issues = record.issues || [];
        const issueText = issues.length > 0 ? issues.map(issue => issue.name || issue).join(';') : '';
        
        // 格式化状态
        let status = '';
        if (record.type === '已完成检查') {
          status = issues.length > 0 ? '需整改' : '正常';
        } else if (record.type === '待整改记录') {
          status = record.status === 'pending' ? '待整改' : 
                   record.status === 'completed' ? '已整改' : '已审批';
        }
        
        const row = [
          `"${record.type}"`,
          `"${record.dormitoryNumber || ''}"`,
          `"${inspectionTime}"`,
          `"${issueText}"`,
          `"${record.overallNotes || record.notes || ''}"`,
          `"${status}"`
        ];
        csvRows.push(row.join(','));
      });
      
      const csvContent = BOM + csvRows.join('\n');
      
      // 保存到临时文件
      const fs = wx.getFileSystemManager();
      const tempFilePath = `${wx.env.USER_DATA_PATH}/检查记录_${new Date().getTime()}.csv`;
      
      fs.writeFileSync(tempFilePath, csvContent, 'utf8');
      
      // 分享文件
      wx.shareFileMessage({
        filePath: tempFilePath,
        fileName: `检查记录_${new Date().getFullYear()}-${String(new Date().getMonth() + 1).padStart(2, '0')}-${String(new Date().getDate()).padStart(2, '0')}.csv`,
        success: () => {
          wx.showToast({
            title: '导出成功',
            icon: 'success'
          });
        }
      });
    } catch (error) {
      console.error('导出检查记录失败:', error);
      wx.showToast({
        title: '导出失败',
        icon: 'error'
      });
    } finally {
      wx.hideLoading();
    }
  },

  // 下拉刷新
  onPullDownRefresh() {
    this.setData({ refreshing: true });
    // 重新加载用户信息并获取数据
    this.loadUserInfoAndData().finally(() => {
      this.setData({ refreshing: false });
      wx.stopPullDownRefresh();
    });
  },

  // 分享
  onShareAppMessage() {
    return {
      title: `寝室检查管理 - ${appName}`,
      path: '/pages/login/login'
    };
  },

  // 返回上一页
  goBack() {
    wx.navigateBack();
  }
});
