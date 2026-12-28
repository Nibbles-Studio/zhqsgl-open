// 寝室标记管理页面
const app = getApp();
const { appName } = require('../../../config/app-info');

Page({
  // 统一的用户ID获取函数
  getTeacherUserId() {
    const app = getApp();
    let teacherUserId = '';
    
    // 统一的用户ID获取逻辑
    const getUserInfo = () => {
      // 优先从全局数据获取
      if (app.globalData && app.globalData.userInfo) {
        return app.globalData.userInfo;
      }
      // 从本地存储获取
      const userInfo = wx.getStorageSync('userInfo');
      if (userInfo) {
        return userInfo;
      }
      return null;
    };
    
    const userInfo = getUserInfo();
    if (userInfo) {
      // 尝试多种ID字段，确保获取到正确的用户ID
      // 注意：首页显示用户信息中有userId字段，需要优先检查
      teacherUserId = userInfo._id || userInfo.id || userInfo.userId || userInfo.teacherId || userInfo.studentId || userInfo.phone;
      console.log('获取教师用户ID:', teacherUserId, '来源字段:', {
        _id: userInfo._id,
        id: userInfo.id,
        userId: userInfo.userId,
        teacherId: userInfo.teacherId,
        studentId: userInfo.studentId,
        phone: userInfo.phone
      });
    }
    
    return teacherUserId;
  },

  data: {
    searchKeyword: '',
    currentFilter: 'all',
    loading: false,
    showAddDialog: false,
    showDetailDialog: false,
    showExportDialog: false,
    showBatchMenuDialog: false,
    showTagCheckDialog: false,
    tagCheckList: [],
    currentCheckIndex: 0,
    tagCheckResults: [],
    showBatchTagCheckDialog: false,
    batchTagCheckList: [],
    selectedDormitories: [],
    allSelected: false,
    // 分页相关
    currentPageDormitories: [],
    pageSize: 10,
    currentPage: 1,
    hasMoreDormitories: true,
    // 标签自检分页相关
    tagCheckDormitories: [],
    tagCheckPageSize: 20,
    tagCheckCurrentPage: 1,
    tagCheckHasMore: true,
    tagCheckLoading: false,
    // 标记列表分页
    currentPageTags: [],
    pageSizeTags: 10,
    currentPageTagsNum: 1,
    hasMoreTags: true,
    loadingMoreTags: false,
    selectedTag: null,
    editingTag: null,
    tags: [],
    filteredTags: [],
    statistics: {
      totalTags: 0,
      warningTags: 0,
      specialTags: 0,
      normalTags: 0,
      partyTags: 0,
      cadreTags: 0
    },
    formData: {
      dormitoryNumber: '',
      type: 'warning',
      selectedTags: [],
      description: ''
    },
    dormitoryMembers: [],
    loadingMembers: false,
    batchEditForm: {
      type: 'nochange',
      selectedTags: [],
      description: '',
      options: []
    },
    exportOptions: [
      {
        id: 'csv',
        title: 'CSV格式',
        desc: '导出为CSV文件，直接Excel打开即可',
        icon: 'file-download'
      }
    ],
    tagOptions: {
      warning: [
        { label: '存在吸烟行为', value: '存在吸烟行为' },
        { label: '存在用电隐患', value: '存在用电隐患' },
        { label: '存在消防隐患', value: '存在消防隐患' }
      ],
      special: [
        { label: '党员寝室', value: '党员寝室' },
        { label: '学生干部寝室', value: '学生干部寝室' }
      ]
    }
  },

  onLoad(options) {
    console.log('寝室标记管理页面加载');
    
    // 设置页面标题
    wx.setNavigationBarTitle({
      title: '寝室标记管理'
    });
    
    // 直接加载数据，不显示初始化状态
    this.loadTags();
  },

  onShow() {
    // 页面显示时不自动刷新数据，避免重复加载
    console.log('寝室标记管理页面显示');
  },

  // 初始化页面
  async initializePage() {
    try {
      console.log('🔄 开始初始化寝室标记管理页面');
      
      // 显示加载提示
      wx.showLoading({ 
        title: '正在初始化...',
        mask: true
      });
      
      // 先执行自动清理
      console.log('🔄 执行自动清理...');
      await this.autoCleanEmptyTags();
      
      // 清理完成后加载数据
      console.log('🔄 加载寝室标记数据...');
      await this.loadTags();
      
      wx.hideLoading();
      console.log('寝室标记管理页面初始化完成');
      
    } catch (error) {
      wx.hideLoading();
      console.error('寝室标记管理页面初始化失败', error);
      
      // 即使清理失败，也要尝试加载数据
      try {
        await this.loadTags();
      } catch (loadError) {
        console.error('加载数据也失败', loadError);
        wx.showToast({
          title: '页面加载失败',
          icon: 'error'
        });
      }
    }
  },

  // 加载标记数据
  async loadTags() {
    try {
      // 不显示加载状态，静默加载
      this.setData({ loading: false });
      
      // 获取当前辅导员的信息
      const teacherUserId = this.getTeacherUserId();
      
      if (!teacherUserId) {
        console.error('未能获取有效的教师用户ID，尝试刷新用户信息');
        
        // 尝试刷新用户信息而不是抛出错误
        try {
          const refreshed = await app.refreshUserInfo();
          if (refreshed) {
            console.log('寝室标记页面：用户信息刷新成功，重新获取');
            // 刷新成功后，重新调用加载标记
            return this.loadTags();
          }
        } catch (refreshError) {
          console.warn('寝室标记页面：刷新用户信息失败', refreshError);
        }
        
        wx.showToast({
          title: '获取用户信息失败，请稍后重试',
          icon: 'none'
        });
        this.setData({ loading: false });
        return;
      }
      
      console.log('调用云函数获取分页标记数据，参数:', { 
        teacherId: teacherUserId, 
        page: 1, 
        pageSize: this.data.pageSizeTags,
        filter: this.data.currentFilter,
        keyword: this.data.searchKeyword
      });

      // 调用云函数获取分页标记数据
      const result = await wx.cloud.callFunction({
        name: 'getDormitoryTagsPaginated',
        data: {
          teacherId: teacherUserId,
          page: 1,
          pageSize: this.data.pageSizeTags,
          filter: this.data.currentFilter,
          keyword: this.data.searchKeyword
        }
      });

      console.log('云函数返回结果:', result.result);

      if (result.result && result.result.success) {
        const { tags, statistics, totalCount, hasMore } = result.result.data;
        
        console.log('加载到的标记数据:', tags);
        console.log('统计信息:', statistics);
        console.log('总数:', totalCount, '是否有更多:', hasMore);

        this.setData({
          tags: tags, // 当前页数据
          filteredTags: tags, // 当前筛选结果
          currentPageTags: tags, // 当前页显示的数据
          statistics: statistics,
          loading: false,
          // 初始化分页状态
          currentPageTagsNum: 1,
          hasMoreTags: hasMore,
          totalTagsCount: totalCount
        });
      } else {
        console.error('获取标记数据失败:', result.result?.message || '未知错误');
        this.setData({ loading: false });
        wx.showToast({
          title: result.result?.message || '获取数据失败',
          icon: 'error'
        });
      }
    } catch (error) {
      console.error('加载标记数据失败:', error);
      this.setData({ loading: false });
      wx.showToast({
        title: '加载失败',
        icon: 'error'
      });
    }
  },

  // 搜索功能
  onSearchChange(e) {
    this.setData({ searchKeyword: e.detail.value });
  },

  onSearch(e) {
    const keyword = e.detail.value.toLowerCase();
    this.filterTags(keyword, this.data.currentFilter);
  },

  onSearchClear() {
    this.setData({ searchKeyword: '' });
    this.filterTags('', this.data.currentFilter);
  },

  // 筛选功能
  switchFilter(e) {
    const filter = e.currentTarget.dataset.filter;
    this.setData({ currentFilter: filter });
    this.filterTags(this.data.searchKeyword, filter);
  },

  // 过滤标记数据
  async filterTags(keyword, filter) {
    try {
      this.setData({ loading: true });
      
      const teacherUserId = this.getTeacherUserId();
      
      if (!teacherUserId) {
        this.setData({ loading: false });
        return;
      }
      
      console.log('调用云函数筛选标记数据，参数:', { 
        teacherId: teacherUserId, 
        page: 1, 
        pageSize: this.data.pageSizeTags,
        filter: filter,
        keyword: keyword
      });

      // 调用云函数获取筛选后的分页标记数据
      const result = await wx.cloud.callFunction({
        name: 'getDormitoryTagsPaginated',
        data: {
          teacherId: teacherUserId,
          page: 1,
          pageSize: this.data.pageSizeTags,
          filter: filter,
          keyword: keyword
        }
      });

      console.log('筛选云函数返回结果:', result.result);

      if (result.result && result.result.success) {
        const { tags, statistics, totalCount, hasMore } = result.result.data;
        
        this.setData({ 
          tags: tags, // 当前页数据
          filteredTags: tags, // 当前筛选结果
          currentPageTags: tags, // 当前页显示的数据
          statistics: statistics,
          loading: false,
          // 重置分页状态
          currentPageTagsNum: 1,
          hasMoreTags: hasMore,
          totalTagsCount: totalCount
        });
      } else {
        console.error('筛选标记数据失败:', result.result?.message || '未知错误');
        this.setData({ loading: false });
        wx.showToast({
          title: result.result?.message || '筛选失败',
          icon: 'error'
        });
      }
      
    } catch (error) {
      console.error('筛选标记数据失败:', error);
      this.setData({ loading: false });
      wx.showToast({
        title: '筛选失败',
        icon: 'error'
      });
    }
  },

  // 添加标记
  addTag() {
    this.setData({ 
      showAddDialog: true,
      editingTag: null,
      formData: {
        dormitoryNumber: '',
        type: 'warning',
        selectedTags: [],
        description: ''
      },
      dormitoryMembers: [],
      loadingMembers: false
    });
    this.updateTagOptions();
  },


  // 显示批量管理菜单
  showBatchMenu() {
    wx.showActionSheet({
      itemList: ['标签自检', '导出数据'],
      success: (res) => {
        switch (res.tapIndex) {
          case 0:
            // 标签自检
            this.startTagSelfCheck();
            break;
          case 1:
            // 导出数据
            this.exportTags();
            break;
        }
      },
      fail: (err) => {
        console.error('显示批量管理菜单失败', err);
      }
    });
  },

  // 标签自检
  async startTagSelfCheck() {
    console.log('🚀 [TEST] startTagSelfCheck 函数被调用了！');
    try {
      wx.showLoading({ title: '正在检查学生身份...' });
      
      // 获取当前教师用户ID
      const teacherUserId = this.getTeacherUserId();
      
      if (!teacherUserId) {
        wx.hideLoading();
        wx.showToast({
          title: '获取用户信息失败',
          icon: 'error'
        });
        return;
      }
      
      // 按页查询该教师管理的寝室，不在页面上直接打开数据库
      console.log('🔍 [NEW] 开始查询教师管理的寝室，教师ID:', teacherUserId);
      
      // 初始化标签自检分页状态
      this.setData({
        tagCheckDormitories: [],
        tagCheckCurrentPage: 1,
        tagCheckHasMore: true,
        tagCheckLoading: false
      });
      
      // 查询所有符合条件的寝室
      await this.loadAllTagCheckDormitories(teacherUserId);
      
      // 显示标签自检弹窗
      this.setData({
        showBatchTagCheckDialog: true
      });
      
      wx.hideLoading();
    } catch (error) {
      console.error('标签自检失败:', error);
      wx.hideLoading();
      wx.showToast({
        title: '标签自检失败',
        icon: 'error'
      });
    }
  },

  // 查询一页符合条件的标签自检寝室，其余用加载更多续页
  async loadAllTagCheckDormitories(teacherUserId) {
    try {
      this.setData({
        tagCheckLoading: true
      });

      const { callPageData } = require('../../../utils/page-data');
      const data = await callPageData('teacherTagCheck', {
        skip: 0,
        pageSize: this.data.tagCheckPageSize || 20
      });
      this._tagCheckNextSkip = data.nextSkip || 0;
      this.setData({
        tagCheckDormitories: data.dormitories || [],
        tagCheckCurrentPage: 1,
        tagCheckHasMore: data.hasMore === true,
        tagCheckLoading: false
      });
      console.log('标签自检首页数量:', (data.dormitories || []).length, 'teacher:', teacherUserId);
    } catch (error) {
      console.error('查询标签自检数据失败:', error);
      this.setData({
        tagCheckLoading: false
      });
      wx.showToast({
        title: '查询数据失败',
        icon: 'error'
      });
    }
  },

  // 加载标签自检分页数据
  async loadTagCheckPage(teacherUserId, page) {
    try {
      this.setData({
        tagCheckLoading: true
      });
      const { callPageData } = require('../../../utils/page-data');
      const data = await callPageData('teacherTagCheck', {
        page: page,
        pageSize: this.data.tagCheckPageSize || 20
      });
      const incoming = data.dormitories || [];
      const currentDormitories = page === 1 ? [] : this.data.tagCheckDormitories;
      const newDormitories = currentDormitories.concat(incoming);
      this._tagCheckNextSkip = data.nextSkip || 0;
      this.setData({
        tagCheckDormitories: newDormitories,
        tagCheckCurrentPage: page,
        tagCheckHasMore: data.hasMore === true,
        tagCheckLoading: false
      });
      console.log('标签自检分页完成，当前总数:', newDormitories.length, 'teacher:', teacherUserId);
    } catch (error) {
      console.error('加载标签自检数据失败:', error);
      this.setData({
        tagCheckLoading: false
      });
      wx.showToast({
        title: '加载数据失败',
        icon: 'error'
      });
    }
  },

  // 加载更多标签自检数据
  async loadMoreTagCheckData() {
    if (!this.data.tagCheckHasMore || this.data.tagCheckLoading) return;
    try {
      this.setData({ tagCheckLoading: true });
      const { callPageData } = require('../../../utils/page-data');
      const data = await callPageData('teacherTagCheck', {
        skip: this._tagCheckNextSkip || 0,
        pageSize: this.data.tagCheckPageSize || 20
      });
      const incoming = data.dormitories || [];
      this._tagCheckNextSkip = data.nextSkip || this._tagCheckNextSkip || 0;
      this.setData({
        tagCheckDormitories: this.data.tagCheckDormitories.concat(incoming),
        tagCheckCurrentPage: this.data.tagCheckCurrentPage + 1,
        tagCheckHasMore: data.hasMore === true,
        tagCheckLoading: false
      });
    } catch (error) {
      console.error('加载更多标签自检数据失败:', error);
      this.setData({ tagCheckLoading: false });
      wx.showToast({
        title: '加载数据失败',
        icon: 'error'
      });
    }
  },

  // 关闭标签自检弹窗
  closeBatchTagCheckDialog() {
    this.setData({
      showBatchTagCheckDialog: false,
      selectedDormitories: [],
      allSelected: false,
      tagCheckDormitories: [],
      tagCheckCurrentPage: 1,
      tagCheckHasMore: false,
      tagCheckLoading: false
    });
  },

  // 原有的标签自检逻辑（已废弃）
  async startTagSelfCheckOld() {
    try {
      wx.showLoading({ title: '正在检查学生身份...' });
      
      // 获取当前教师用户ID
      const teacherUserId = this.getTeacherUserId();
      
      if (!teacherUserId) {
        wx.hideLoading();
        wx.showToast({
          title: '获取用户信息失败',
          icon: 'error'
        });
        return;
      }
      
      // 按页查询该教师管理的寝室，不在页面上直接打开数据库
      console.log('🔍 [NEW] 开始查询教师管理的寝室，教师ID:', teacherUserId);
      
      // 初始化标签自检分页状态
      this.setData({
        tagCheckDormitories: [],
        tagCheckCurrentPage: 1,
        tagCheckHasMore: true,
        tagCheckLoading: false
      });
      
      // 加载第一页数据
      await this.loadTagCheckPage(teacherUserId, 1);
      
      // 在内存中筛选包含学生干部或党员的寝室
      const dormitoriesRes = {
        data: allDormitoriesRes.data.filter(dormitory => {
          const students = dormitory.students || [];
          // 兼容布尔值和字符串值
          const hasPartyMember = students.some(s => 
            s.isPartyMember === true || s.isPartyMember === 'true' || s.isPartyMember === 1
          );
          const hasCadre = students.some(s => 
            s.isCadre === true || s.isCadre === 'true' || s.isCadre === 1
          );
          
          // 详细调试信息
          const isTargetDormitory = ['17-115', '17-213', '17-301'].includes(dormitory.dormitoryNumber);
          if (hasPartyMember || hasCadre) {
            console.log(`✅ [NEW] 发现符合条件的寝室: ${dormitory.dormitoryNumber}${isTargetDormitory ? ' (重点关注)' : ''}`, {
              hasPartyMember,
              hasCadre,
              students: students.map(s => ({
                name: s.name,
                isPartyMember: s.isPartyMember,
                isCadre: s.isCadre
              }))
            });
          } else {
            console.log(`❌ [NEW] 不符合条件的寝室: ${dormitory.dormitoryNumber}${isTargetDormitory ? ' (重点关注 - 应该被检测到!)' : ''}`, {
              students: students.map(s => ({
                name: s.name,
                isPartyMember: s.isPartyMember,
                isCadre: s.isCadre
              }))
            });
          }
          
          return hasPartyMember || hasCadre;
        })
      };
      
      console.log('🔍 [NEW] 筛选后的寝室数量:', dormitoriesRes.data.length);
      console.log('🔍 [NEW] 筛选后的寝室号:', dormitoriesRes.data.map(d => d.dormitoryNumber));
      
      console.log('查询到的包含学生干部或党员的寝室数量:', dormitoriesRes.data.length);
      
      wx.hideLoading();
      
      if (!dormitoriesRes.data || dormitoriesRes.data.length === 0) {
        wx.showToast({
          title: '没有找到包含学生干部或党员的寝室',
          icon: 'none'
        });
        return;
      }
      
      console.log('最终查询到的寝室数量:', dormitoriesRes.data.length);
      
      // 检查每个寝室是否有党员或学生干部，并排除已添加标签的寝室
      const dormitoriesToCheck = [];
      let totalChecked = 0;
      let alreadyTagged = 0;
      
      dormitoriesRes.data.forEach(dormitory => {
        const dormitoryNumber = dormitory.dormitoryNumber;
        const students = dormitory.students || [];
        
        // 检查该寝室是否有党员或学生干部
        const hasPartyMember = students.some(s => 
          s.isPartyMember === true || s.isPartyMember === 'true' || s.isPartyMember === 1
        );
        const hasCadre = students.some(s => 
          s.isCadre === true || s.isCadre === 'true' || s.isCadre === 1
        );
        
        console.log(`检查寝室 ${dormitoryNumber}: 党员=${hasPartyMember}, 学生干部=${hasCadre}, 学生数量=${students.length}`);
        console.log('学生详情:', students.map(s => ({
          name: s.name,
          isPartyMember: s.isPartyMember,
          isCadre: s.isCadre
        })));
        
        if (hasPartyMember || hasCadre) {
          totalChecked++;
          
          // 检查该寝室是否已经添加了相应的身份标签
          const existingTags = this.data.tags.find(tag => tag.dormitoryNumber === dormitoryNumber);
          let needsPartyTag = hasPartyMember;
          let needsCadreTag = hasCadre;
          
          if (existingTags && existingTags.tags) {
            // 检查是否已有党员寝室标签
            if (hasPartyMember && existingTags.tags.some(tag => tag.name === '党员寝室')) {
              needsPartyTag = false;
              console.log(`寝室 ${dormitoryNumber} 已有党员寝室标签，跳过`);
            }
            // 检查是否已有学生干部寝室标签
            if (hasCadre && existingTags.tags.some(tag => tag.name === '学生干部寝室')) {
              needsCadreTag = false;
              console.log(`寝室 ${dormitoryNumber} 已有学生干部寝室标签，跳过`);
            }
          }
          
          // 只有当需要添加标签时才加入检查列表
          if (needsPartyTag || needsCadreTag) {
            // 获取学生姓名列表
            const studentNames = students.map(s => s.name || s.realName || '未知姓名').filter(name => name);
            
            dormitoriesToCheck.push({
              dormitoryNumber,
              studentNames,
              hasPartyMember: needsPartyTag,
              hasCadre: needsCadreTag,
              selected: false // 用于多选
            });
          } else {
            alreadyTagged++;
          }
        }
      });
      
      console.log(`标签自检统计: 共检查 ${totalChecked} 个寝室，其中 ${alreadyTagged} 个已添加标签，${dormitoriesToCheck.length} 个需要添加标签`);
      
      if (dormitoriesToCheck.length === 0) {
        let content = '检查完成！\n';
        if (totalChecked > 0) {
          content += `共检查了 ${totalChecked} 个符合条件的寝室，\n`;
          content += `其中 ${alreadyTagged} 个已添加相应的身份标签，\n`;
          content += '无需重复添加。';
        } else {
          content += '没有发现需要添加身份标签的寝室。';
        }
        
        wx.showModal({
          title: '标签自检完成',
          content: content,
          showCancel: false,
          confirmText: '确定'
        });
        return;
      }
      
      // 显示批量选择弹窗
      this.setData({
        showBatchTagCheckDialog: true,
        batchTagCheckList: dormitoriesToCheck,
        selectedDormitories: [],
        // 重置分页状态
        currentPage: 1,
        hasMoreDormitories: dormitoriesToCheck.length > this.data.pageSize
      });
      
      // 加载第一页数据
      this.loadCurrentPageDormitories();
      
    } catch (error) {
      wx.hideLoading();
      console.error('标签自检失败:', error);
      wx.showToast({
        title: '标签自检失败',
        icon: 'error'
      });
    }
  },

  // 导出数据
  exportTags() {
    this.setData({ 
      showExportDialog: true 
    });
  },

  // 标签自检弹窗相关方法
  onTagCheckDialogChange(e) {
    this.setData({ showTagCheckDialog: e.detail.visible });
  },

  // 确认添加标签
  async confirmAddTag() {
    const currentIndex = this.data.currentCheckIndex;
    const currentDormitory = this.data.tagCheckList[currentIndex];
    const results = [...this.data.tagCheckResults];
    
    try {
      wx.showLoading({ title: '正在添加标签...' });
      
      // 获取当前教师ID
      const teacherUserId = this.getTeacherUserId();
      
      // 准备要添加的标签
      const selectedTags = [];
      if (currentDormitory.hasPartyMember) {
        selectedTags.push({
          type: 'special',
          name: '党员寝室',
          icon: 'star'
        });
      }
      if (currentDormitory.hasCadre) {
        selectedTags.push({
          type: 'special',
          name: '学生干部寝室',
          icon: 'user'
        });
      }
      
      // 调用云函数添加标签
      const res = await wx.cloud.callFunction({
        name: 'addDormitoryTag',
        data: {
          dormitoryNumber: currentDormitory.dormitoryNumber,
          selectedTags: selectedTags,
          description: '系统自动检测添加',
          teacherId: teacherUserId
        }
      });
      
      wx.hideLoading();
      
      if (res.result && res.result.success) {
        results.push({
          dormitoryNumber: currentDormitory.dormitoryNumber,
          success: true,
          tags: selectedTags
        });
        
        wx.showToast({
          title: '添加成功',
          icon: 'success'
        });
      } else {
        results.push({
          dormitoryNumber: currentDormitory.dormitoryNumber,
          success: false,
          error: res.result?.message || '添加失败'
        });
        
        wx.showToast({
          title: '添加失败',
          icon: 'error'
        });
      }
      
      // 移动到下一个寝室
      this.moveToNextDormitory(results);
      
    } catch (error) {
      wx.hideLoading();
      console.error('添加标签失败:', error);
      
      const results = [...this.data.tagCheckResults];
      results.push({
        dormitoryNumber: currentDormitory.dormitoryNumber,
        success: false,
        error: '添加失败'
      });
      
      wx.showToast({
        title: '添加失败',
        icon: 'error'
      });
      
      this.moveToNextDormitory(results);
    }
  },

  // 跳过当前寝室
  skipCurrentDormitory() {
    const results = [...this.data.tagCheckResults];
    const currentIndex = this.data.currentCheckIndex;
    const currentDormitory = this.data.tagCheckList[currentIndex];
    
    results.push({
      dormitoryNumber: currentDormitory.dormitoryNumber,
      success: false,
      skipped: true
    });
    
    this.moveToNextDormitory(results);
  },

  // 移动到下一个寝室
  moveToNextDormitory(results) {
    const nextIndex = this.data.currentCheckIndex + 1;
    
    if (nextIndex >= this.data.tagCheckList.length) {
      // 所有寝室检查完成
      this.setData({
        showTagCheckDialog: false,
        tagCheckResults: results
      });
      
      // 显示检查结果
      this.showTagCheckResults(results);
      
      // 重新加载数据
      this.loadTags();
    } else {
      // 移动到下一个寝室
      this.setData({
        currentCheckIndex: nextIndex,
        tagCheckResults: results
      });
    }
  },

  // 显示检查结果
  showTagCheckResults(results) {
    const successCount = results.filter(r => r.success).length;
    const skipCount = results.filter(r => r.skipped).length;
    const failCount = results.filter(r => !r.success && !r.skipped).length;
    
    let content = `检查完成！\n`;
    content += `成功添加：${successCount} 个\n`;
    if (skipCount > 0) content += `跳过：${skipCount} 个\n`;
    if (failCount > 0) content += `失败：${failCount} 个`;
    
    wx.showModal({
      title: '标签自检结果',
      content: content,
      showCancel: false,
      confirmText: '确定'
    });
  },

  // 关闭标签自检弹窗
  closeTagCheckDialog() {
    this.setData({
      showTagCheckDialog: false,
      tagCheckList: [],
      currentCheckIndex: 0,
      tagCheckResults: []
    });
  },

  // 批量标签自检相关方法
  onBatchTagCheckDialogChange(e) {
    this.setData({ showBatchTagCheckDialog: e.detail.visible });
  },

  // 选择/取消选择寝室
  toggleDormitorySelection(e) {
    const index = e.currentTarget.dataset.index;
    const tagCheckDormitories = [...this.data.tagCheckDormitories];
    tagCheckDormitories[index].selected = !tagCheckDormitories[index].selected;
    
    console.log('切换寝室选择:', {
      index,
      dormitoryNumber: tagCheckDormitories[index].dormitoryNumber,
      selected: tagCheckDormitories[index].selected
    });
    
    // 更新选中的寝室列表
    const selectedDormitories = tagCheckDormitories.filter(item => item.selected);
    const allSelected = tagCheckDormitories.every(item => item.selected);
    
    this.setData({
      tagCheckDormitories,
      selectedDormitories,
      allSelected
    });
  },

  // 全选/取消全选
  async toggleSelectAll() {
    const allSelected = this.data.allSelected;
    
    if (allSelected) {
      // 取消全选：清空所有选择
      const tagCheckDormitories = this.data.tagCheckDormitories.map(item => ({
        ...item,
        selected: false
      }));
      
      this.setData({
        tagCheckDormitories,
        selectedDormitories: [],
        allSelected: false
      });
    } else {
      // 全选：选择所有符合条件的寝室
      // 由于现在tagCheckDormitories已经包含了所有符合条件的寝室，直接全选即可
      const tagCheckDormitories = this.data.tagCheckDormitories.map(item => ({
        ...item,
        selected: true
      }));
      
      this.setData({
        tagCheckDormitories,
        selectedDormitories: [...this.data.tagCheckDormitories], // 复制所有寝室作为选中项
        allSelected: true
      });
      
      wx.showToast({
        title: `已选择 ${this.data.tagCheckDormitories.length} 个寝室`,
        icon: 'success'
      });
    }
  },

  // 获取一页符合条件的寝室。页面不再循环读取全部寝室。
  async getAllQualifiedDormitories(teacherUserId) {
    const { callPageData } = require('../../../utils/page-data');
    const data = await callPageData('teacherTagCheck', { skip: 0 });
    console.log('标签自检候选数量:', (data.dormitories || []).length, 'teacher:', teacherUserId);
    return (data.dormitories || []).map((item) => Object.assign({}, item, { selected: true }));
  },

  // 批量添加标签
  async batchAddTags() {
    const selectedDormitories = this.data.selectedDormitories;
    
    if (selectedDormitories.length === 0) {
      wx.showToast({
        title: '请至少选择一个寝室',
        icon: 'none'
      });
      return;
    }
    
    try {
      wx.showLoading({ title: '正在批量添加标签...' });
      
      // 获取当前教师ID
      const teacherUserId = this.getTeacherUserId();
      
      const results = [];
      
      // 逐个添加标签
      for (let i = 0; i < selectedDormitories.length; i++) {
        const dormitory = selectedDormitories[i];
        try {
          // 准备要添加的标签
          const selectedTags = [];
          if (dormitory.hasPartyMember) {
            selectedTags.push({
              type: 'special',
              name: '党员寝室',
              icon: 'star'
            });
          }
          if (dormitory.hasCadre) {
            selectedTags.push({
              type: 'special',
              name: '学生干部寝室',
              icon: 'user'
            });
          }
          
          // 调用云函数添加标签
          const res = await wx.cloud.callFunction({
            name: 'addDormitoryTag',
            data: {
              dormitoryNumber: dormitory.dormitoryNumber,
              selectedTags: selectedTags,
              description: '系统自动检测添加',
              teacherId: teacherUserId
            }
          });
          
          if (res.result && res.result.success) {
            results.push({
              dormitoryNumber: dormitory.dormitoryNumber,
              success: true,
              tags: selectedTags
            });
          } else {
            results.push({
              dormitoryNumber: dormitory.dormitoryNumber,
              success: false,
              error: res.result?.message || '添加失败'
            });
          }
        } catch (error) {
          results.push({
            dormitoryNumber: dormitory.dormitoryNumber,
            success: false,
            error: '添加失败'
          });
        }
      }
      
      wx.hideLoading();
      
      // 显示结果
      this.showBatchTagCheckResults(results);
      
      // 关闭弹窗并重新加载数据
      this.setData({
        showBatchTagCheckDialog: false,
        batchTagCheckList: [],
        selectedDormitories: []
      });
      
      this.loadTags();
      
    } catch (error) {
      wx.hideLoading();
      console.error('批量添加标签失败:', error);
      wx.showToast({
        title: '批量添加失败',
        icon: 'error'
      });
    }
  },

  // 显示批量检查结果
  showBatchTagCheckResults(results) {
    const successCount = results.filter(r => r.success).length;
    const failCount = results.filter(r => !r.success).length;
    
    let content = `批量添加完成！\n`;
    content += `成功：${successCount} 个\n`;
    if (failCount > 0) content += `失败：${failCount} 个`;
    
    wx.showModal({
      title: '批量添加结果',
      content: content,
      showCancel: false,
      confirmText: '确定'
    });
  },

  // 关闭批量标签自检弹窗
  closeBatchTagCheckDialog() {
    this.setData({
      showBatchTagCheckDialog: false,
      batchTagCheckList: [],
      selectedDormitories: [],
      // 重置分页状态
      currentPageDormitories: [],
      currentPage: 1,
      hasMoreDormitories: true
    });
  },

  // 加载当前页的寝室数据
  loadCurrentPageDormitories() {
    const { batchTagCheckList, currentPage, pageSize } = this.data;
    const startIndex = (currentPage - 1) * pageSize;
    const endIndex = startIndex + pageSize;
    
    // 获取当前页的数据，并添加原始索引
    const currentPageData = batchTagCheckList.slice(startIndex, endIndex).map((item, index) => ({
      ...item,
      originalIndex: startIndex + index
    }));
    
    this.setData({
      currentPageDormitories: currentPageData,
      hasMoreDormitories: endIndex < batchTagCheckList.length
    });
  },

  // 加载更多寝室数据
  loadMoreDormitories() {
    if (!this.data.hasMoreDormitories) {
      return;
    }
    
    const { batchTagCheckList, currentPage, pageSize, currentPageDormitories } = this.data;
    const nextPage = currentPage + 1;
    const startIndex = (nextPage - 1) * pageSize;
    const endIndex = startIndex + pageSize;
    
    // 获取下一页的数据
    const nextPageData = batchTagCheckList.slice(startIndex, endIndex).map((item, index) => ({
      ...item,
      originalIndex: startIndex + index
    }));
    
    this.setData({
      currentPage: nextPage,
      currentPageDormitories: [...currentPageDormitories, ...nextPageData],
      hasMoreDormitories: endIndex < batchTagCheckList.length
    });
  },

  // 加载当前页的标记数据
  loadCurrentPageTags() {
    const { filteredTags, currentPageTagsNum, pageSizeTags } = this.data;
    const startIndex = (currentPageTagsNum - 1) * pageSizeTags;
    const endIndex = startIndex + pageSizeTags;
    
    const currentPageData = filteredTags.slice(startIndex, endIndex);
    
    this.setData({
      currentPageTags: currentPageData,
      hasMoreTags: endIndex < filteredTags.length
    });
  },

  // 加载更多标记数据
  async loadMoreTags() {
    if (this.data.loadingMoreTags || !this.data.hasMoreTags) {
      return;
    }
    
    this.setData({ loadingMoreTags: true });
    
    try {
      const teacherUserId = this.getTeacherUserId();
      
      if (!teacherUserId) {
        this.setData({ loadingMoreTags: false });
        wx.showToast({
          title: '获取用户信息失败',
          icon: 'error'
        });
        return;
      }
      
      const { currentPageTagsNum, pageSizeTags, currentPageTags, currentFilter, searchKeyword } = this.data;
      const nextPage = currentPageTagsNum + 1;
      
      console.log(`调用云函数加载第${nextPage}页标记数据，参数:`, { 
        teacherId: teacherUserId, 
        page: nextPage, 
        pageSize: pageSizeTags,
        filter: currentFilter,
        keyword: searchKeyword
      });
      
      // 调用云函数获取下一页数据
      const result = await wx.cloud.callFunction({
        name: 'getDormitoryTagsPaginated',
        data: {
          teacherId: teacherUserId,
          page: nextPage,
          pageSize: pageSizeTags,
          filter: currentFilter,
          keyword: searchKeyword
        }
      });

      console.log(`第${nextPage}页云函数返回结果:`, result.result);

      if (result.result && result.result.success) {
        const { tags, hasMore } = result.result.data;
        
        this.setData({
          currentPageTagsNum: nextPage,
          currentPageTags: [...currentPageTags, ...tags],
          hasMoreTags: hasMore,
          loadingMoreTags: false
        });
        
        console.log(`第${nextPage}页加载完成，当前总数: ${this.data.currentPageTags.length}`);
      } else {
        console.error('加载更多标记数据失败:', result.result?.message || '未知错误');
        this.setData({ loadingMoreTags: false });
        wx.showToast({
          title: result.result?.message || '加载失败',
          icon: 'error'
        });
      }
      
    } catch (error) {
      console.error('加载更多标记数据失败:', error);
      this.setData({ loadingMoreTags: false });
      wx.showToast({
        title: '加载失败',
        icon: 'error'
      });
    }
  },

  // 点击查询图标获取成员信息
  async searchDormitoryMembers() {
    const dormitoryNumber = this.data.formData.dormitoryNumber.trim();
    
    // 如果寝室号为空，提示用户
    if (!dormitoryNumber) {
      wx.showToast({
        title: '请输入寝室号',
        icon: 'none'
      });
      return;
    }

    // 获取寝室成员信息
    await this.getDormitoryMembers(dormitoryNumber);
  },

  // 获取寝室成员信息
  async getDormitoryMembers(dormitoryNumber) {
    try {
      this.setData({ loadingMembers: true });
      console.log('🔍 开始查询寝室成员信息，寝室号:', dormitoryNumber);
      const { callPageData } = require('../../../utils/page-data');
      const data = await callPageData('teacherDormitoryMembers', {
        dormitoryNumber: dormitoryNumber
      });
      const formattedMembers = data.members || [];
      this.setData({
        dormitoryMembers: formattedMembers,
        loadingMembers: false
      });
      console.log('✅ 获取寝室成员信息成功:', formattedMembers.length);
    } catch (error) {
      console.error('❌ 获取寝室成员信息失败:', error);
      this.setData({
        dormitoryMembers: [],
        loadingMembers: false
      });
    }
  },

  async confirmBatchEdit() {
    const { type, selectedTags, description, options } = this.data.batchEditForm;
    
    // 验证
    if (type !== 'nochange' && selectedTags.length === 0) {
      wx.showToast({
        title: '请至少选择一个标签',
        icon: 'error'
      });
      return;
    }

    try {
      wx.showLoading({ title: '保存...' });
      
      // 调用云函数批量更新标签
      // 安全获取教师ID
      const teacherUserId = this.getTeacherUserId();
      
      if (!teacherUserId) {
        wx.showToast({
          title: '获取用户信息失败',
          icon: 'none'
        });
        return;
      }
      
      const res = await wx.cloud.callFunction({
        name: 'batchUpdateDormitoryTags',
        data: {
          tagIds: this.data.selectedTagIds,
          batchEditForm: { type, selectedTags, description, options },
          teacherId: teacherUserId
        }
      });

      if (res.result && res.result.success) {
        wx.hideLoading();
        wx.showToast({
          title: '批量更新成功',
          icon: 'success'
        });

        this.setData({ 
          showBatchEditDialog: false,
          batchMode: false,
          selectedTagIds: []
        });
        
        // 重新加载数据
        this.loadTags();
      } else {
        throw new Error(res.result?.message || '批量更新失败');
      }
    } catch (error) {
      console.error('批量更新失败:', error);
      wx.hideLoading();
      wx.showToast({
        title: '操作失败',
        icon: 'error'
      });
    }
  },

  // 导出相关方法
  async exportToExcel() {
    try {
      wx.showLoading({ title: '导出...' });
      
      const { filteredTags } = this.data;
      
      // 生成CSV内容，添加BOM头以解决乱码问题
      const BOM = '\uFEFF';
      const headers = ['寝室号', '标记类型', '标签', '描述说明', '更新时间'];
      const csvRows = [headers.join(',')];
      
      filteredTags.forEach(tag => {
        const row = [
          `"${tag.dormitoryNumber}"`,
          `"${tag.tags && tag.tags.length > 0 ? 
            (tag.tags[0].type === 'warning' ? '预警标记' : 
             tag.tags[0].type === 'special' ? '特殊标记' : '普通标签') : '普通标签'}`,
          `"${tag.tags ? tag.tags.map(t => t.name).join(';') : ''}"`,
          `"${tag.description || ''}"`,
          `"${tag.updateTime || tag.createTime || ''}"`
        ];
        csvRows.push(row.join(','));
      });
      
      const csvContent = BOM + csvRows.join('\n');
      
      // 保存到临时文件
      const fs = wx.getFileSystemManager();
      const tempFilePath = `${wx.env.USER_DATA_PATH}/寝室标记数据_${new Date().getTime()}.csv`;
      
      fs.writeFileSync(tempFilePath, csvContent, 'utf8');
      
      // 分享文件
      wx.shareFileMessage({
        filePath: tempFilePath,
        fileName: `寝室标记数据_${new Date().getFullYear()}-${String(new Date().getMonth() + 1).padStart(2, '0')}-${String(new Date().getDate()).padStart(2, '0')}.csv`,
        success: () => {
          wx.showToast({
            title: '导出成功',
            icon: 'success'
          });
        }
      });
    } catch (error) {
      console.error('导出数据失败:', error);
      wx.showToast({
        title: '导出失败',
        icon: 'error'
      });
    } finally {
      wx.hideLoading();
      this.setData({ showExportDialog: false });
    }
  },

  async exportToCsv() {
    try {
      wx.showLoading({ title: '导出...' });
      
      const { filteredTags } = this.data;
      
      // 生成CSV内容，添加BOM头以解决乱码问题
      const BOM = '\uFEFF';
      const headers = ['寝室号', '标记类型', '标签', '描述说明', '更新时间'];
      const csvRows = [headers.join(',')];
      
      filteredTags.forEach(tag => {
        const row = [
          `"${tag.dormitoryNumber}"`,
          `"${tag.tags && tag.tags.length > 0 ? 
            (tag.tags[0].type === 'warning' ? '预警标记' : 
             tag.tags[0].type === 'special' ? '特殊标记' : '普通标签') : '普通标签'}`,
          `"${tag.tags ? tag.tags.map(t => t.name).join(';') : ''}"`,
          `"${tag.description || ''}"`,
          `"${tag.updateTime || tag.createTime || ''}"`
        ];
        csvRows.push(row.join(','));
      });
      
      const csvContent = BOM + csvRows.join('\n');
      
      // 保存到临时文件
      const fs = wx.getFileSystemManager();
      const tempFilePath = `${wx.env.USER_DATA_PATH}/寝室标记数据_${new Date().getTime()}.csv`;
      
      fs.writeFileSync(tempFilePath, csvContent, 'utf8');
      
      // 分享文件
      wx.shareFileMessage({
        filePath: tempFilePath,
        fileName: `寝室标记数据_${new Date().getFullYear()}-${String(new Date().getMonth() + 1).padStart(2, '0')}-${String(new Date().getDate()).padStart(2, '0')}.csv`,
        success: () => {
          wx.showToast({
            title: '导出成功',
            icon: 'success'
          });
        }
      });
    } catch (error) {
      console.error('导出数据失败:', error);
      wx.showToast({
        title: '导出失败',
        icon: 'error'
      });
    } finally {
      wx.hideLoading();
      this.setData({ showExportDialog: false });
    }
  },

  shareTagsData() {
    wx.showShareMenu({
      withShareTicket: true,
      success: () => {
        wx.showToast({
          title: '分享成功',
          icon: 'success'
        });
        this.setData({ showExportDialog: false });
      }
    });
  },

  // 对话框控制
  onBatchDialogChange(e) {
    this.setData({ showBatchDialog: e.detail.visible });
  },

  onExportDialogChange(e) {
    this.setData({ showExportDialog: e.detail.visible });
  },

  closeBatchDialog() {
    this.setData({ 
      showBatchDialog: false
    });
  },

  closeExportDialog() {
    this.setData({ showExportDialog: false });
  },

  // 查看标记详情
  async viewTagDetail(e) {
    const tag = e.currentTarget.dataset.tag;
    
    try {
      // 如果标记信息不完整，可以调用云函数获取详细信息
      let detailTag = { ...tag };
      
      // 确保必要字段存在
      if (!detailTag.creator) {
        detailTag.creator = '系统';
      }
      
      // 设置更新时间显示
      if (!detailTag.updateTime && !detailTag.createTime) {
        detailTag.updateTime = '刚刚';
      }
      if (!detailTag.typeText) {
        detailTag.typeText = detailTag.tags && detailTag.tags.length > 0 ? 
          (detailTag.tags[0].type === 'warning' ? '预警标记' : 
           detailTag.tags[0].type === 'special' ? '特殊标记' : '普通标签') : '普通标签';
      }
      
      // 处理学生姓名显示
      if (detailTag.students && detailTag.students.length > 0) {
        detailTag.studentsNames = detailTag.students.map(s => s.name).filter(name => name).join(';');
      } else {
        detailTag.studentsNames = '暂无学生';
      }
      
      // 处理描述信息，从tags中获取第一个标签的描述
      if (!detailTag.description && detailTag.tags && detailTag.tags.length > 0 && detailTag.tags[0].description) {
        detailTag.description = detailTag.tags[0].description;
        console.log('从tags中提取描述信息:', detailTag.description);
      }
      
      console.log('查看标记详情:', detailTag);
      console.log('标签数组:', detailTag.tags);
      console.log('描述信息:', detailTag.description);
      
      this.setData({
        selectedTag: detailTag,
        showDetailDialog: true
      });
    } catch (error) {
      console.error('获取标记详情失败:', error);
      wx.showToast({
        title: '获取详情失败',
        icon: 'error'
      });
    }
  },

  // 编辑标记
  editTag() {
    const tag = this.data.selectedTag;
    
    // 分析现有标签的类型分组
    const tagsByType = {
      warning: [],
      special: [],
      normal: []
    };
    
    // 将现有标签按类型分组
    tag.tags.forEach(tagItem => {
      if (tagsByType[tagItem.type]) {
        tagsByType[tagItem.type].push(tagItem);
      }
    });
    
    // 选择主要类型（标签数量最多的类型）
    let primaryType = 'normal';
    let maxCount = 0;
    Object.keys(tagsByType).forEach(type => {
      if (tagsByType[type].length > maxCount) {
        maxCount = tagsByType[type].length;
        primaryType = type;
      }
    });
    
    console.log('编辑标记 - 原始标签:', tag.tags);
    console.log('编辑标记 - 标签分组:', tagsByType);
    console.log('编辑标记 - 主要类型:', primaryType);
    console.log('编辑标记 - 寝室ID:', tag.id);
    
    this.setData({
      editingTag: tag,
      formData: {
        dormitoryNumber: tag.dormitoryNumber,
        type: primaryType, // 使用主要类型
        selectedTags: [...tag.tags], // 复制所有标签
        description: tag.description
      },
      showDetailDialog: false,
      showAddDialog: true
    });
    this.updateTagOptions();
  },

  // 删除标记
  async deleteTag() {
    const selectedTag = this.data.selectedTag;
    if (!selectedTag) return;
    
    wx.showModal({
      title: '确认删除',
      content: `确定要删除寝室${selectedTag.dormitoryNumber} 的标记吗？`,
      success: async (res) => {
        if (res.confirm) {
          try {
            wx.showLoading({ title: '删除...' });
            
            // 获取当前教师ID
            const teacherUserId = this.getTeacherUserId();
            
            const result = await wx.cloud.callFunction({
              name: 'deleteDormitoryTag',
              data: {
                tagId: selectedTag.id,
                teacherId: teacherUserId
              }
            });
            
            wx.hideLoading();
            
            if (result.result && result.result.success) {
              wx.showToast({
                title: '删除成功',
                icon: 'success'
              });
              this.setData({ showDetailDialog: false });
              this.loadTags();
            } else {
              throw new Error(result.result?.message || '删除失败');
            }
          } catch (error) {
            wx.hideLoading();
            console.error('删除标记失败:', error);
            wx.showToast({
              title: '删除失败',
              icon: 'error'
            });
          }
        }
      }
    });
  },

  // 表单相关
  onFormChange(e) {
    const field = e.currentTarget.dataset.field;
    const value = e.detail.value;
    this.setData({
      [`formData.${field}`]: value
    });
  },

  onTypeChange(e) {
    this.setData({
      'formData.type': e.detail.value
    });
    this.updateTagOptions();
  },

  onTagNameChange(e) {
    this.setData({
      'formData.tagName': e.detail.value
    });
  },

  // 更新标签选项的选中状态
  updateTagOptions() {
    const { type, selectedTags } = this.data.formData;
    const tagOptions = { ...this.data.tagOptions };
    
    // 更新当前类型的标签选项
    if (tagOptions[type]) {
      tagOptions[type] = tagOptions[type].map(option => ({
        ...option,
        selected: selectedTags.some(tag => tag.name === option.value)
      }));
    }
    
    this.setData({ tagOptions });
  },

  // 选择预设标签（支持多选）
  selectPresetTag(e) {
    const value = e.currentTarget.dataset.value;
    const type = e.currentTarget.dataset.type;
    const selectedTags = [...this.data.formData.selectedTags];
    
    // 检查是否已经选择了这个标签
    const existingIndex = selectedTags.findIndex(tag => tag.name === value);
    
    if (existingIndex > -1) {
      // 如果已选择，则取消选择
      selectedTags.splice(existingIndex, 1);
    } else {
      // 如果未选择，则添加到选择列表
      selectedTags.push({
        type: this.data.formData.type,
        name: value,
        icon: this.getTagIcon(this.data.formData.type, value)
      });
    }
    
    this.setData({
      'formData.selectedTags': selectedTags
    });
    
    // 更新标签选项状态
    this.updateTagOptions();
  },

  // 获取标签图标
  getTagIcon(type, tagName) {
    const iconMap = {
      warning: {
        '吸烟寝室': 'error-circle',
        '用电安全隐患': 'error-circle',
        '消防隐患': 'error-circle',
        '卫生问题': 'error-circle',
        '噪音扰民': 'error-circle'
      },
      special: {
        '党员寝室': 'star',
        '模范寝室': 'medal',
        '学生干部寝室': 'user',
        '优秀寝室': 'medal'
      },
      normal: {
        '普通寝室': 'home',
        '新生寝室': 'home',
        '毕业生寝室': 'home'
      }
    };
    
    return iconMap[type]?.[tagName] || 'tag';
  },

  // 移除已选择的标签
  removeSelectedTag(e) {
    const index = e.currentTarget.dataset.index;
    const selectedTags = [...this.data.formData.selectedTags];
    selectedTags.splice(index, 1);
    
    this.setData({
      'formData.selectedTags': selectedTags
    });
    
    // 更新标签选项状态
    this.updateTagOptions();
  },

  // 添加对话框相关方法
  onAddDialogChange(e) {
    if (!e.detail.visible) {
      // 关闭弹窗时清空数据
      this.setData({ 
        showAddDialog: false,
        editingTag: null,
        formData: {
          dormitoryNumber: '',
          type: 'warning',
          selectedTags: [],
          description: ''
        },
        dormitoryMembers: [],
        loadingMembers: false
      });
    } else {
      this.setData({ showAddDialog: true });
    }
  },

  cancelAdd() {
    this.setData({ 
      showAddDialog: false,
      editingTag: null,
      formData: {
        dormitoryNumber: '',
        type: 'warning',
        selectedTags: [],
        description: ''
      },
      dormitoryMembers: [],
      loadingMembers: false
    });
  },

  async confirmAdd() {
    const { dormitoryNumber, selectedTags, description } = this.data.formData;
    
    // 表单验证
    if (!dormitoryNumber.trim()) {
      wx.showToast({
        title: '请输入寝室号',
        icon: 'error'
      });
      return;
    }
    
    if (selectedTags.length === 0) {
      wx.showToast({
        title: '请至少选择一个标签',
        icon: 'error'
      });
      return;
    }

    try {
      wx.showLoading({ title: this.data.editingTag ? '保存...' : '添加...' });
      
      // 调用云函数保存标签
      console.log('提交标记数据:', {
        isEditing: !!this.data.editingTag,
        tagId: this.data.editingTag?.id,
        dormitoryNumber,
        selectedTags,
        description,
        teacherId: teacherUserId
      });
      
      console.log('editingTag完整信息:', this.data.editingTag);
      
      // 获取teacherId
      const teacherUserId = this.getTeacherUserId();
      
      if (!teacherUserId) {
        wx.hideLoading();
        wx.showToast({
          title: '获取用户信息失败，请稍后重试',
          icon: 'none'
        });
        return;
      }
      
      const res = await wx.cloud.callFunction({
        name: this.data.editingTag ? 'updateDormitoryTag' : 'addDormitoryTag',
        data: {
          tagId: this.data.editingTag?.id,
          dormitoryNumber,
          selectedTags,
          description,
          teacherId: teacherUserId
        }
      });

      if (res.result && res.result.success) {
        wx.hideLoading();
        wx.showToast({
          title: this.data.editingTag ? '保存成功' : '添加成功',
          icon: 'success'
        });

        this.setData({ 
          showAddDialog: false,
          editingTag: null
        });
        
        // 重新加载数据
        this.loadTags();
      } else {
        throw new Error(res.result?.message || '操作失败');
      }
    } catch (error) {
      console.error('保存标记失败:', error);
      wx.hideLoading();
      
      // 显示详细错误信息
      const errorMessage = error.message || '操作失败';
      wx.showModal({
        title: '操作失败',
        content: errorMessage,
        showCancel: false,
        confirmText: '确定'
      });
    }
  },

  // 详情对话框相关方法
  onDetailDialogChange(e) {
    this.setData({ showDetailDialog: e.detail.visible });
  },

  closeDetail() {
    this.setData({ 
      showDetailDialog: false,
      selectedTag: null
    });
  },

  // 下拉刷新
  onPullDownRefresh() {
    this.loadTags().then(() => {
      wx.stopPullDownRefresh();
    });
  },

  // 分享
  onShareAppMessage() {
    return {
      title: `寝室标记管理 - ${appName}`,
      path: '/pages/login/login'
    };
  },

  // 清理空寝室标记
  async cleanEmptyTags(autoMode = false) {
    // 如果不是自动模式，显示确认对话框
    if (!autoMode) {
      return new Promise((resolve) => {
        wx.showModal({
          title: '确认清理',
          content: '将删除所有没有学生的寝室标记，此操作不可恢复，确定继续吗?',
          success: async (res) => {
            if (res.confirm) {
              const result = await this.executeCleanEmptyTags(autoMode);
              resolve(result);
            } else {
              resolve(null);
            }
          }
        });
      });
    } else {
      // 自动模式直接执行清理
      return await this.executeCleanEmptyTags(autoMode);
    }
  },

  // 执行清理空寝室标记的具体逻辑
  async executeCleanEmptyTags(autoMode = false) {
    try {
      wx.showLoading({ title: '清理...' });
      
      // 获取当前教师用户ID
      const teacherUserId = this.getTeacherUserId();
      
      if (!teacherUserId) {
        wx.hideLoading();
        wx.showToast({
          title: '获取用户信息失败',
          icon: 'none'
        });
        return;
      }
      
      const result = await wx.cloud.callFunction({
        name: 'cleanEmptyDormitoryTags',
        data: {
          teacherId: teacherUserId
        }
      });
      
      wx.hideLoading();
      
      if (result.result && result.result.success) {
        // 只有在非自动模式或清理了标记时才显示提示
        if (!autoMode || result.result.deletedCount > 0) {
          wx.showToast({
            title: result.result.message,
            icon: 'success'
          });
        }
        
        // 重新加载数据
        this.loadTags();
        return result.result; // 返回清理结果
      } else {
        throw new Error(result.result?.message || '清理失败');
      }
    } catch (error) {
      wx.hideLoading();
      console.error('清理空寝室标记失败', error);
      
      // 只有在非自动模式时才显示错误提示
      if (!autoMode) {
        wx.showToast({
          title: '清理失败',
          icon: 'error'
        });
      }
      return null; // 返回null表示清理失败
    }
  },

  // 自动清理空寝室标记
  async autoCleanEmptyTags() {
    try {
      console.log('🔄 开始自动清理空寝室标记...');
      
      // 获取当前教师用户ID
      const teacherUserId = this.getTeacherUserId();
      
      if (!teacherUserId) {
        console.warn('⚠️ 无法获取教师ID，跳过自动清理');
        return;
      }
      
      // 直接调用云函数进行清理
      const result = await wx.cloud.callFunction({
        name: 'cleanEmptyDormitoryTags',
        data: {
          teacherId: teacherUserId
        }
      });
      
      if (result.result && result.result.success) {
        if (result.result.deletedCount > 0) {
          console.log(`自动清理完成，删除了 ${result.result.deletedCount} 个空寝室标记`); 
          // 显示清理结果提示
          wx.showToast({
            title: `已清理{result.result.deletedCount}个空寝室标记`,
            icon: 'success',
            duration: 2000
          });
        } else {
          console.log('自动清理完成，没有发现空寝室标记');
        }
        return result.result;
      } else {
        console.error('自动清理失败:', result.result?.message);
        return null;
      }
    } catch (error) {
      console.error('自动清理空寝室标记失败', error);
      // 自动模式下不显示错误提示，避免干扰用户
      return null;
    }
  },

  // 返回上一页
  goBack() {
    wx.navigateBack();
  }

});
