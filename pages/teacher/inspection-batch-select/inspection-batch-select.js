// 批量选择寝室页面
const app = getApp();

Page({
  data: {
    dormitories: [], // 所有寝室列表
    originalDormitories: [], // 保存原始数据，用于筛选
    selectedDormitories: [], // 已选择的寝室
    selectedDormitoryIds: [], // 已选择的寝室ID数组
    filteredDormitories: [], // 过滤后的寝室列表
    searchKeyword: '',
    loading: false,
    loadingMore: false,
    hasMore: true,
    currentPage: 1,
    pageSize: 50,
    allSelected: false, // 是否全选
    buildings: [], // 动态生成的楼栋选项
    floors: [], // 动态生成的楼层选项
    tags: [], // 动态生成的标签选项
    buildingMapping: {}, // 楼栋显示名称到原始名称的映射
    currentBuildingDisplayName: '', // 当前选中的楼栋显示名称
    buildingOptions: ['全部'], // 楼栋选项（用于picker）
    floorOptions: ['全部'], // 楼层选项（用于picker）
    tagOptions: ['全部'], // 标签选项（用于picker）
    
    // 静态标签选项 - 参考标记管理页面
    staticTagOptions: [
      '存在吸烟行为',
      '存在用电隐患', 
      '存在消防隐患',
      '党员寝室',
      '学生干部寝室'
    ],
    filterOptions: {
      building: 'all',
      floor: 'all',
      tag: 'all'
    }
  },

  onLoad(options) {
    console.log('批量选择寝室页面加载，参数:', options);
    this.setData({ fromPage: options.from || '' });
    // 延迟一段时间再加载数据，确保页面完全初始化
    setTimeout(() => {
      this.loadDormitoryList();
    }, 100);
  },
  
  // 点击加载更多
  loadMoreDormitories() {
    if (this.data.loading || this.data.loadingMore || !this.data.hasMore) return;
    
    this.setData({ 
      loadingMore: true, 
      currentPage: this.data.currentPage + 1
    });
    
    this.loadDormitoryList();
  },

  // 加载寝室列表
  async loadDormitoryList() {
    try {
      this.setData({ loading: true });
      
      // 获取教师ID
      const app = getApp();
      console.log('全局应用数据:', app.globalData);
      console.log('用户信息:', app.globalData.userInfo);
      
      // 从全局数据中获取教师ID，支持多种字段名
      const userInfo = app.globalData.userInfo;
      const teacherId = userInfo?.userId || userInfo?.id || userInfo?._id || userInfo?.phone || userInfo?.employeeId;
      
      if (!teacherId) {
        console.error('无法获取教师ID，当前全局数据:', app.globalData);
        // 尝试从本地存储获取用户信息
        const storedUserInfo = wx.getStorageSync('userInfo');
        console.log('本地存储的用户信息:', storedUserInfo);
        
        if (storedUserInfo) {
          const storedTeacherId = storedUserInfo.userId || storedUserInfo.id || storedUserInfo._id || storedUserInfo.phone || storedUserInfo.employeeId;
          if (storedTeacherId) {
            console.log('从本地存储获取到教师ID:', storedTeacherId);
          } else {
            console.error('本地存储中也未找到教师ID');
            throw new Error('无法获取教师ID，请重新登录');
          }
        } else {
          throw new Error('无法获取教师ID，请重新登录');
        }
      }
      
      console.log('获取教师ID:', teacherId);
      
      // 统一使用getDormitoryList云函数，从dormitories表加载数据
      let functionData = {
        page: this.data.currentPage,
        pageSize: this.data.pageSize,
        teacherId: teacherId
      };
      
      // 添加搜索关键词
      if (this.data.searchKeyword && this.data.searchKeyword.trim()) {
        functionData.searchKeyword = this.data.searchKeyword.trim();
      }
      
      // 添加筛选条件（所有筛选条件都传递给云函数）
      if (this.data.filterOptions) {
        if (this.data.filterOptions.building && this.data.filterOptions.building !== 'all') {
          functionData.building = this.data.filterOptions.building;
        }
        if (this.data.filterOptions.floor && this.data.filterOptions.floor !== 'all') {
          functionData.floor = this.data.filterOptions.floor;
        }
        if (this.data.filterOptions.tag && this.data.filterOptions.tag !== 'all') {
          functionData.tag = this.data.filterOptions.tag;
        }
      }
      
      console.log('🔍 调用云函数参数:', functionData);
      
      // 调用云函数获取寝室列表
      const res = await wx.cloud.callFunction({
        name: 'getDormitoryList',
        data: functionData
      });

      console.log('获取寝室列表结果:', res);

      if (res.result && res.result.success) {
        // 检查返回的数据结构
        console.log('云函数返回的数据结构:', {
          hasData: !!res.result.data,
          hasDormitories: !!res.result.data.dormitories,
          dormitoriesType: Array.isArray(res.result.data.dormitories) ? 'array' : typeof res.result.data.dormitories,
          dormitoriesCount: Array.isArray(res.result.data.dormitories) ? res.result.data.dormitories.length : 'N/A'
        });
        
        // 确保返回的是数组格式
        let dormitoriesArray = [];
        if (Array.isArray(res.result.data)) {
          dormitoriesArray = res.result.data;
        } else if (Array.isArray(res.result.data.dormitories)) {
          dormitoriesArray = res.result.data.dormitories;
        } else {
          console.error('云函数返回的数据格式不正确', res.result.data);
          throw new Error('云函数返回的数据格式不正确');
        }
        
        console.log('获取到的寝室数据:', dormitoriesArray.length, '条');
        
        // 处理寝室数据，参考寝室列表页面的逻辑
        const processedDormitories = dormitoriesArray.map(dormitory => {
          const processedDormitory = { ...dormitory };
          
          // 处理学生姓名，参考寝室列表页面的逻辑
          if (dormitory.students && Array.isArray(dormitory.students) && dormitory.students.length > 0) {
            processedDormitory.studentNames = dormitory.students
              .map(student => {
                if (typeof student === 'string') {
                  return student;
                } else if (student && typeof student === 'object') {
                  return student.name || student.studentId || '未知';
                }
                return '未知';
              })
              .join('、');
          } else {
            processedDormitory.studentNames = '暂无学生';
          }
          
          // 确保有正确的ID字段
          if (!processedDormitory.id && processedDormitory._id) {
            processedDormitory.id = processedDormitory._id;
          }
          
          // 添加选中状态
          processedDormitory.selected = false;
          
          console.log('处理寝室数据:', {
            id: processedDormitory.id,
            number: processedDormitory.number || processedDormitory.dormitoryNumber,
            studentNames: processedDormitory.studentNames,
            students: dormitory.students
          });
          
          return processedDormitory;
        });
        
        console.log('处理后的寝室列表:', processedDormitories);
        
        // 首次页用批次渲染，后续页直接追加
        if (this.data.currentPage === 1) {
          // 加载标签数据
          const dormitoriesWithTags = await this.loadDormitoryTags(processedDormitories);
          this.setData({
            dormitories: dormitoriesWithTags,
            originalDormitories: dormitoriesWithTags,
            filteredDormitories: dormitoriesWithTags,
            loading: false,
            hasMore: processedDormitories.length >= this.data.pageSize
          });
        } else {
          // 追加新数据
          const merged = this.data.dormitories.concat(processedDormitories);
          const mergedOriginal = this.data.originalDormitories.concat(processedDormitories);
          this.setData({
            dormitories: merged,
            originalDormitories: mergedOriginal,
            filteredDormitories: merged,
            loading: false,
            loadingMore: false,
            hasMore: processedDormitories.length >= this.data.pageSize
          });
        }
        
        console.log('页面数据设置完成');
        console.log('当前页面数据:', {
          dormitoriesCount: this.data.dormitories.length,
          filteredDormitoriesCount: this.data.filteredDormitories.length
        });
      } else {
        throw new Error(res.result?.message || '获取寝室列表失败');
      }
    } catch (error) {
      console.error('加载寝室列表失败:', error);
      this.setData({ loading: false });
      wx.showToast({
        title: '加载失败',
        icon: 'error'
      });
    }
  },

  // 加载寝室标签数据 - 完全基于dormitory_tag_records表
  async loadDormitoryTags(dormitories) {
    try {
      // 获取教师ID
      const userInfo = app.globalData.userInfo || wx.getStorageSync('userInfo');
      const teacherId = userInfo.userId || userInfo.id || userInfo._id || userInfo.phone;
      
      if (!teacherId) {
        console.warn('无法获取教师ID，跳过标签加载');
        await this.generateFilterOptions();
        return dormitories;
      }
      
      console.log('查询寝室标签记录，教师ID:', teacherId);
      
      const { callPageData } = require('../../../utils/page-data');
      const dormitoryNumbers = (dormitories || []).map((dorm) => dorm.number || dorm.dormitoryNumber).filter(Boolean);
      const tagRecords = [];
      for (let offset = 0; offset < dormitoryNumbers.length; offset += 50) {
        const tagData = await callPageData('teacherDormitoryTags', {
          dormitoryNumbers: dormitoryNumbers.slice(offset, offset + 50)
        });
        tagRecords.push.apply(tagRecords, tagData.records || []);
      }
      console.log('获取到的标签记录数量:', tagRecords.length);
      
      // 为每个寝室添加标签数据
      const dormitoriesWithTags = dormitories.map(dorm => {
        // 查找该寝室的标签记录
        const dormNumber = dorm.number || dorm.dormitoryNumber;
        const dormTagRecord = tagRecords.find(record => record.dormitoryNumber === dormNumber);
        
        // 构建标签数组 - 完全基于dormitory_tag_records表
        const tags = [];
        
        if (dormTagRecord && dormTagRecord.tags && Array.isArray(dormTagRecord.tags)) {
          dormTagRecord.tags.forEach(tag => {
            if (tag.name) {
              // 根据标签类型设置显示样式
              let tagType = 'default';
              let displayName = tag.name;
              
              // 根据标签名称和类型设置样式
              if (tag.type === 'warning') {
                tagType = 'warning';
              } else if (tag.type === 'special') {
                if (tag.name.includes('党员')) {
                  tagType = 'success';
                } else if (tag.name.includes('干部')) {
                  tagType = 'primary';
                } else {
                  tagType = 'success';
                }
              } else if (tag.name.includes('吸烟') || tag.name.includes('用电') || tag.name.includes('消防')) {
                tagType = 'danger';
              } else if (tag.name.includes('模范') || tag.name.includes('优秀')) {
                tagType = 'success';
              }
              
              tags.push({ 
                type: tagType,
                name: tag.name, 
                displayName: displayName,
                description: tag.description || ''
              });
            }
          });
        }
        
        const result = {
          ...dorm,
          tags: tags
        };
        
        if (tags.length > 0) {
          console.log(`寝室 ${dorm.number} 标签:`, tags);
        }
        
        return result;
      });
      
      // 生成筛选选项
      await this.generateFilterOptions();
      
      return dormitoriesWithTags;
    } catch (error) {
      console.error('加载寝室标签失败:', error);
      // 如果加载标签失败，返回原始数据
      await this.generateFilterOptions();
      return dormitories;
    }
  },

  // 生成筛选选项 - 从数据库获取楼栋和楼层，标签使用静态选项（参考寝室列表页面逻辑）
  async generateFilterOptions() {
    console.log('🎯 开始从数据库生成筛选选项');
    
    try {
      // 获取当前教师ID
      const app = getApp();
      const userInfo = app.globalData.userInfo || wx.getStorageSync('userInfo');
      const teacherId = userInfo.userId || userInfo.id || userInfo._id;
      console.log('🎯 使用教师ID:', teacherId);
      
      // 调用云函数获取楼号和楼层信息
      console.log('🎯 准备调用云函数getDormitoryFilterOptions');
      const res = await wx.cloud.callFunction({
        name: 'getDormitoryFilterOptions',
        data: {
          teacherId: teacherId
        }
      });
      
      console.log('🎯 云函数调用结果:', res);
      
      if (res.result && res.result.success) {
        const { buildings, floors, buildingMapping } = res.result.data;
        console.log('🎯 从数据库获取的楼栋选项:', buildings);
        console.log('🎯 从数据库获取的楼层选项:', floors);
        console.log('🎯 楼栋映射关系:', buildingMapping);
        
        // 使用静态标签选项
        const tags = [...this.data.staticTagOptions];
        
        // 生成picker选项（包含"全部"选项）
        const buildingOptions = ['全部', ...buildings];
        const floorOptions = ['全部', ...floors];
        const tagOptions = ['全部', ...tags];
        
        // 更新筛选选项
        this.setData({
          buildings: buildings || [],
          floors: floors || [],
          tags: tags,
          buildingOptions: buildingOptions,
          floorOptions: floorOptions,
          tagOptions: tagOptions,
          buildingMapping: buildingMapping || {}
        });
      } else {
        console.error('🎯 获取筛选选项失败:', res.result?.message);
        // 使用默认选项
        const tags = [...this.data.staticTagOptions];
        this.setData({
          buildings: [],
          floors: ['1层', '2层', '3层', '4层', '5层'],
          tags: tags,
          buildingOptions: ['全部'],
          floorOptions: ['全部', '1层', '2层', '3层', '4层', '5层'],
          tagOptions: ['全部', ...tags],
          buildingMapping: {}
        });
      }
    } catch (error) {
      console.error('🎯 生成筛选选项失败:', error);
      // 使用默认选项
      const tags = [...this.data.staticTagOptions];
      this.setData({
        buildings: [],
        floors: ['1层', '2层', '3层', '4层', '5层'],
        tags: tags,
        buildingOptions: ['全部'],
        floorOptions: ['全部', '1层', '2层', '3层', '4层', '5层'],
        tagOptions: ['全部', ...tags],
        buildingMapping: {}
      });
    }
    
    console.log('🎯 筛选选项生成完成，当前楼栋选项:', this.data.buildings);
    console.log('🎯 筛选选项生成完成，当前楼层选项:', this.data.floors);
  },

  // 搜索功能
  onSearchChange(e) {
    this.setData({ searchKeyword: e.detail.value });
  },
  
  onSearch() {
    // 重置分页状态
    this.setData({
      currentPage: 1,
      dormitories: [],
      originalDormitories: [],
      loadingMore: false,
      hasMore: true
    });
    this.loadDormitoryList();
  },
  
  onSearchClear() {
    // 重置分页和搜索状态
    this.setData({ 
      searchKeyword: '',
      currentPage: 1,
      dormitories: [],
      originalDormitories: [],
      loadingMore: false,
      hasMore: true
    });
    // 清空搜索时重新加载所有数据
    this.loadDormitoryList();
  },

  // 筛选寝室
  filterDormitories() {
    const { searchKeyword, filterOptions, dormitories } = this.data;
    let filteredDormitories = [...dormitories];
    
    console.log('开始筛选寝室，原始数量:', filteredDormitories.length);
    console.log('筛选条件:', { searchKeyword, filterOptions });
    
    // 根据搜索关键词筛选
    if (searchKeyword) {
      const keyword = searchKeyword.toLowerCase();
      filteredDormitories = filteredDormitories.filter(dorm => {
        // 检查寝室号是否匹配
        if (dorm.number && dorm.number.toLowerCase().includes(keyword)) {
          console.log('寝室号匹配:', dorm.number);
          return true;
        }
        
        // 检查学生姓名是否匹配
        if (dorm.students) {
          // 如果students是字符串
          if (typeof dorm.students === 'string' && dorm.students.toLowerCase().includes(keyword)) { 
            console.log('学生姓名字符串匹配:', dorm.students);
            return true;
          }
          // 如果students是数组
          if (Array.isArray(dorm.students)) { 
            const match = dorm.students.some(student => {
              if (typeof student === 'string') {
                return student.toLowerCase().includes(keyword);
              } else if (student && typeof student === 'object' && student.name) {
                return student.name.toLowerCase().includes(keyword);
              }
              return false;
            });
            if (match) {
              console.log('学生姓名数组匹配:', dorm.students);
            }
            return match;
          }
        }
        
        return false;
      });
      
      console.log('搜索筛选后数量:', filteredDormitories.length);
    }
    
    // 根据楼栋筛选
    if (filterOptions.building !== 'all') {
      // 从寝室号解析楼栋
      filteredDormitories = filteredDormitories.filter(dorm => {
        let dormBuilding = '';
        if (dorm.number && dorm.number.includes('-')) {
          // 新格式"A-101"
          const parts = dorm.number.split('-');
          dormBuilding = parts[0] + '楼';
        } else if (dorm.number) {
          // 兼容旧格式"A101"
          const match = dorm.number.match(/^([A-Z]+)(\d+)$/);
          if (match) {
            dormBuilding = match[1] + '楼';
          }
        }
        
        // 如果没有从寝室号解析到，使用原有的building字段
        if (!dormBuilding && dorm.building) {
          dormBuilding = dorm.building.endsWith('楼') ? dorm.building : dorm.building + '楼';
        }
        
        const match = dormBuilding === filterOptions.building;
        if (match) {
          console.log('楼栋筛选匹配:', { dormBuilding, filterBuilding: filterOptions.building });
        }
        return match;
      });
      
      console.log('楼栋筛选后数量:', filteredDormitories.length);
    }
    
    // 根据楼层筛选
    if (filterOptions.floor !== 'all') {
      // 从寝室号解析楼层
      filteredDormitories = filteredDormitories.filter(dorm => {
        let dormFloor = '';
        if (dorm.number && dorm.number.includes('-')) {
          // 新格式"A-101"
          const parts = dorm.number.split('-');
          const room = parts[1];
          dormFloor = room.charAt(0) + '楼';
        } else if (dorm.number) {
          // 兼容旧格式"A101"
          const match = dorm.number.match(/^([A-Z]+)(\d+)$/);
          if (match) {
            const room = match[2];
            dormFloor = room.charAt(0) + '楼';
          }
        }
        
        // 如果没有从寝室号解析到，使用原有的floor字段
        if (!dormFloor && dorm.floor) {
          dormFloor = dorm.floor.endsWith('楼') ? dorm.floor : dorm.floor + '楼';
        }
        
        const match = dormFloor === filterOptions.floor;
        if (match) {
          console.log('楼层筛选匹配:', { dormFloor, filterFloor: filterOptions.floor });
        }
        return match;
      });
      
      console.log('楼层筛选后数量:', filteredDormitories.length);
    }
    
    // 根据标签筛选 - 与标记管理页面保持一致
    if (filterOptions.tag !== 'all') {
      filteredDormitories = filteredDormitories.filter(dorm => {
        if (!dorm.tags || !Array.isArray(dorm.tags)) {
          return false;
        }
        
        // 使用标签的name进行匹配，与标记管理页面一致
        const hasTag = dorm.tags.some(tag => tag.name === filterOptions.tag);
        
        if (hasTag) {
          console.log('标签筛选匹配:', { dormNumber: dorm.number, tag: filterOptions.tag });
        }
        return hasTag;
      });
      
      console.log('标签筛选后数量:', filteredDormitories.length);
    }
    
    console.log('最终筛选结果数量:', filteredDormitories.length);
    this.setData({ filteredDormitories });
  },

  // 楼栋选择
  onBuildingChange(e) {
    const selectedIndex = e.detail.value;
    
    if (selectedIndex === 0) {
      // 选择"全部"
      this.setData({
        'filterOptions.building': 'all',
        currentBuildingDisplayName: ''
      });
    } else {
      // 将显示名称转换为原始名称进行筛选
      const displayName = this.data.buildings[selectedIndex - 1];
      const originalBuildingName = this.data.buildingMapping[displayName] || displayName;
      console.log('楼栋筛选：显示名称', displayName, '-> 原始名称', originalBuildingName);
      
      this.setData({
        'filterOptions.building': originalBuildingName,
        currentBuildingDisplayName: displayName
      });
    }
    
    // 重新从云数据库加载数据
    this.reloadWithFilters();
  },

  // 楼层选择
  onFloorChange(e) {
    const selectedIndex = e.detail.value;
    const selectedFloor = selectedIndex === 0 ? 'all' : this.data.floors[selectedIndex - 1];
    this.setData({
      'filterOptions.floor': selectedFloor
    });
    // 重新从云数据库加载数据
    this.reloadWithFilters();
  },

  // 标签选择
  onTagChange(e) {
    const selectedIndex = e.detail.value;
    const selectedTag = selectedIndex === 0 ? 'all' : this.data.tags[selectedIndex - 1];
    this.setData({
      'filterOptions.tag': selectedTag
    });
    // 重新从云数据库加载数据
    this.reloadWithFilters();
  },
  
  // 重新加载数据（应用筛选条件）
  reloadWithFilters() {
    // 重置分页状态
    this.setData({
      currentPage: 1,
      dormitories: [],
      originalDormitories: [],
      filteredDormitories: [],
      loadingMore: false,
      hasMore: true
    });
    // 重新加载数据（会自动应用筛选条件）
    this.loadDormitoryList();
  },

  // 选择单个寝室
  toggleDormitorySelection(e) {
    const index = e.currentTarget.dataset.index;
    console.log('选择寝室，索引:', index);
    
    const dormitories = [...this.data.dormitories];
    console.log('当前寝室列表长度:', dormitories.length);
    
    if (index >= 0 && index < dormitories.length) {
      dormitories[index].selected = !dormitories[index].selected;
      console.log('更新寝室选中状态:', { index, selected: dormitories[index].selected });
      
      // 更新选中的寝室列表
      const selectedDormitories = dormitories.filter(dorm => dorm.selected);
      console.log('当前选中的寝室数量:', selectedDormitories.length);
      
      // 检查是否全选
      const allSelected = selectedDormitories.length === dormitories.length && dormitories.length > 0;
      console.log('是否全选:', allSelected);
      
      // 同时更新过滤后的寝室列表
      const filteredDormitories = [...this.data.filteredDormitories];
      console.log('过滤后的寝室列表长度:', filteredDormitories.length);
      
      // 在过滤后的列表中找到对应的寝室并更新选中状态
      const dormitoryNumber = dormitories[index].number;
      const filteredIndex = filteredDormitories.findIndex(dorm => dorm.number === dormitoryNumber);
      console.log('在过滤列表中的索引:', filteredIndex);
      
      if (filteredIndex >= 0) {
        filteredDormitories[filteredIndex].selected = dormitories[index].selected;
        console.log('更新过滤列表中寝室的选中状态:', { filteredIndex, selected: filteredDormitories[filteredIndex].selected });
      }
      
      this.setData({
        dormitories,
        filteredDormitories,
        selectedDormitories,
        allSelected
      });
      
      // 添加触感反馈
      wx.vibrateShort({ type: 'light' });
    } else {
      console.error('无效的寝室索引:', index);
    }
  },

  // 全选取消全选
  toggleSelectAll() {
    const allSelected = !this.data.allSelected;
    const dormitories = this.data.dormitories.map(dorm => ({
      ...dorm,
      selected: allSelected
    }));
    
    const selectedDormitoryIds = allSelected 
      ? dormitories.map(dorm => dorm.id) 
      : [];
    
    const selectedDormitories = allSelected ? [...dormitories] : [];
    
    // 同时更新过滤后的寝室列表
    const filteredDormitories = this.data.filteredDormitories.map(dorm => ({
      ...dorm,
      selected: allSelected
    }));
    
    this.setData({
      dormitories,
      filteredDormitories,
      selectedDormitories,
      selectedDormitoryIds,
      allSelected
    });
  },

  // 处理寝室选择变化
  onDormitorySelectionChange(e) {
    const selectedIds = e.detail.value || [];
    console.log('寝室选择变化:', selectedIds);
    
    // 更新寝室列表的选中状态
    const dormitories = this.data.dormitories.map(dorm => ({
      ...dorm,
      selected: selectedIds.includes(dorm.id)
    }));
    
    // 更新过滤后的寝室列表
    const filteredDormitories = this.data.filteredDormitories.map(dorm => ({
      ...dorm,
      selected: selectedIds.includes(dorm.id)
    }));
    
    // 获取选中的寝室详情
    const selectedDormitories = dormitories.filter(dorm => selectedIds.includes(dorm.id));
    
    // 检查是否全选
    const allSelected = selectedIds.length === dormitories.length && dormitories.length > 0;
    
    this.setData({
      selectedDormitoryIds: selectedIds,
      selectedDormitories,
      dormitories,
      filteredDormitories,
      allSelected
    });
  },

  // 卡片点击处理
  onCardTap(e) {
    const { id, index } = e.currentTarget.dataset;
    console.log('卡片点击:', { id, index });
    
    // 切换选中状态
    let selectedIds = [...this.data.selectedDormitoryIds];
    const selectedIndex = selectedIds.indexOf(id);
    
    if (selectedIndex > -1) {
      // 已选中，取消选中
      selectedIds.splice(selectedIndex, 1);
    } else {
      // 未选中，添加选中
      selectedIds.push(id);
    }
    
    // 更新寝室列表的选中状态
    const dormitories = this.data.dormitories.map(dorm => ({
      ...dorm,
      selected: selectedIds.includes(dorm.id)
    }));
    
    // 更新过滤后的寝室列表
    const filteredDormitories = this.data.filteredDormitories.map(dorm => ({
      ...dorm,
      selected: selectedIds.includes(dorm.id)
    }));
    
    // 获取选中的寝室详情
    const selectedDormitories = dormitories.filter(dorm => selectedIds.includes(dorm.id));
    
    // 检查是否全选
    const allSelected = selectedIds.length === dormitories.length && dormitories.length > 0;
    
    this.setData({
      selectedDormitoryIds: selectedIds,
      selectedDormitories,
      dormitories,
      filteredDormitories,
      allSelected
    });
    
    // 添加触感反馈
    wx.vibrateShort({ type: 'light' });
  },

  // 确认选择
  confirmSelection() {
    const selectedDormitories = this.data.selectedDormitories;
    
    if (selectedDormitories.length === 0) {
      wx.showToast({
        title: '请至少选择一个寝室',
        icon: 'none'
      });
      return;
    }
    
    console.log('确认选择的寝室:', selectedDormitories);
    
    // 根据来源页面进行不同的处理
    if (this.data.fromPage === 'assign') {
      // 来自分配页面，将选择的寝室数据存储到本地存储
      try {
        wx.setStorageSync('selectedDormitoriesForAssign', selectedDormitories);
        console.log('已将选择的寝室数据存储到本地存储');
        wx.navigateBack();
      } catch (error) {
        console.error('存储选择的寝室数据失败:', error);
        wx.showToast({
          title: '数据保存失败',
          icon: 'error'
        });
      }
    } else {
      // 默认行为：跳转到检查执行页
      const selectedDormitoryNumbers = selectedDormitories.map(dorm => dorm.number);
      wx.navigateTo({
        url: `/pages/teacher/inspection-execute/inspection-execute?type=routine&scope=selected&selectedDormitories=${encodeURIComponent(JSON.stringify(selectedDormitoryNumbers))}`
      });
    }
  },

  // 取消选择
  cancelSelection() {
    wx.navigateBack();
  }
});
