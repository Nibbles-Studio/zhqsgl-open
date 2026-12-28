// 学生管理页面
const app = getApp();

// 获取教师ID的工具函数
function getTeacherId() {
  const userInfo = wx.getStorageSync('userInfo');
  if (!userInfo) {
    return null;
  }
  
  // 尝试多种方式获取教师ID
  return userInfo.id || userInfo._id || userInfo.userId || userInfo.teacherId;
}

Page({
  data: {
    // 统计数据
    statistics: {
      totalStudents: 0,
      activeDormitories: 0,
      maleStudents: 0,
      femaleStudents: 0
    },
    
    // 学生列表
    students: [],
    filteredStudents: [],
    
    // 搜索和筛选
    searchKeyword: '',
    activeFilter: 'all',
    
    // 弹窗状态
    showDetailDialog: false,
    
    // 当前学生
    currentStudent: {},
    
    // 重试计数
    retryCount: 0,
    
    // 加载状态
    loading: false,
    // 分页
    currentPage: 1,
    pageSize: 20,
    hasMore: true,
    loadingMore: false
  },

  // 移除触底自动加载功能，改为手动加载更多按钮

  onLoad(options) {
    this.loadStudents();
  },

  onShow() {
    // 页面显示时刷新数据
    this.loadStudents();
  },

  // 加载学生数据
  async loadStudents() {
    try {
      this.setData({ loading: true });
      
      // 获取教师ID
      const teacherId = getTeacherId();
      if (!teacherId) {
        console.error('无法获取教师ID');
        wx.showToast({
          title: '用户信息异常',
          icon: 'error'
        });
        return;
      }

      console.log('获取教师ID:', teacherId);

      const result = await wx.cloud.callFunction({
        name: 'getStudentsList',
        data: {
          teacherId: teacherId,
          page: 1,
          pageSize: this.data.pageSize
        }
      });

      if (result.result && result.result.success) {
        const { students, totalCount, totalDormitoriesCount, maleCount, femaleCount } = result.result.data;
        
        // 将云函数返回的统计数据转换为前端期望的格式
        const statistics = {
          totalStudents: totalCount || 0,
          activeDormitories: totalDormitoriesCount || 0,
          maleStudents: maleCount || 0,
          femaleStudents: femaleCount || 0
        };
        
        console.log('云函数返回的原始数据:', result.result.data);
        console.log('转换后的统计数据:', statistics);
        
        this.setData({
          students: students || [],
          filteredStudents: students || [],
          statistics: statistics,
          currentPage: 1,
          hasMore: (students || []).length >= this.data.pageSize
        });
      } else {
        wx.showToast({
          title: result.result?.message || '加载失败',
          icon: 'error'
        });
      }
    } catch (error) {
      console.error('加载学生数据失败:', error);
      wx.showToast({
        title: '加载失败',
        icon: 'error'
      });
    } finally {
      this.setData({ loading: false });
    }
  },

  // 加载更多学生
  async loadMoreStudents() {
    if (this.data.loadingMore || !this.data.hasMore) return;
    
    try {
      this.setData({ loadingMore: true });
      
      const nextPage = this.data.currentPage + 1;

      // 获取教师ID
      const teacherId = getTeacherId();
      if (!teacherId) {
        console.error('加载更多学生时无法获取教师ID');
        return;
      }

      const result = await wx.cloud.callFunction({
        name: 'getStudentsList',
        data: {
          teacherId: teacherId,
          page: nextPage,
          pageSize: this.data.pageSize,
          searchKeyword: this.data.searchKeyword
        }
      });

      if (result.result && result.result.success) {
        const { students } = result.result.data;
        const newStudents = students || [];
        
        this.setData({
          students: [...this.data.students, ...newStudents],
          filteredStudents: [...this.data.filteredStudents, ...newStudents],
          currentPage: nextPage,
          hasMore: newStudents.length >= this.data.pageSize
        });
        
        // 应用当前筛选条件
        this.filterStudents();
      }
    } catch (error) {
      console.error('加载更多学生失败:', error);
    } finally {
      this.setData({ loadingMore: false });
    }
  },

  // 搜索处理
  onSearchChange(e) {
    this.setData({ searchKeyword: e.detail.value });
    // 延迟搜索，避免频繁请求
    clearTimeout(this.searchTimer);
    this.searchTimer = setTimeout(() => {
      this.performSearch();
    }, 500);
  },

  onSearchSubmit(e) {
    this.setData({ searchKeyword: e.detail.value });
    clearTimeout(this.searchTimer);
    this.performSearch();
  },

  onSearchClear() {
    this.setData({ searchKeyword: '' });
    clearTimeout(this.searchTimer);
    this.performSearch();
  },

  // 执行搜索
  async performSearch() {
    try {
      this.setData({ loading: true });
      
      // 获取教师ID
      const teacherId = getTeacherId();
      if (!teacherId) {
        console.error('无法获取教师ID');
        wx.showToast({
          title: '用户信息异常',
          icon: 'error'
        });
        return;
      }

      // 搜索时重置筛选条件为"全部"
      this.setData({ activeFilter: 'all' });

      const result = await wx.cloud.callFunction({
        name: 'getStudentsList',
        data: {
          teacherId: teacherId,
          page: 1,
          pageSize: this.data.pageSize,
          searchKeyword: this.data.searchKeyword,
          filterCondition: {} // 搜索时无筛选条件
        }
      });

      if (result.result && result.result.success) {
        const { students } = result.result.data;
        
        // 搜索时只更新学生列表，不更新统计数据
        this.setData({
          students: students || [],
          filteredStudents: students || [],
          currentPage: 1,
          hasMore: (students || []).length >= this.data.pageSize
        });
      } else {
        console.error('搜索学生失败:', result.result?.message);
        wx.showToast({
          title: result.result?.message || '搜索失败',
          icon: 'error'
        });
      }
    } catch (error) {
      console.error('搜索学生异常:', error);
      wx.showToast({
        title: '搜索异常',
        icon: 'error'
      });
    } finally {
      this.setData({ loading: false });
    }
  },

  // 筛选处理
  async onFilterChange(e) {
    const filter = e.detail.value;
    console.log('筛选条件改变:', filter);
    this.setData({ activeFilter: filter });
    
    // 所有筛选都重新从数据库查询，确保不叠加
    await this.loadStudentsByFilter(filter);
  },

  // 根据筛选条件从数据库加载学生
  async loadStudentsByFilter(filter) {
    try {
      this.setData({ loading: true });
      
      // 获取教师ID
      const teacherId = getTeacherId();
      if (!teacherId) {
        console.error('无法获取教师ID');
        wx.showToast({
          title: '用户信息异常',
          icon: 'error'
        });
        return;
      }

      // 构建筛选条件
      let filterCondition = {};
      if (filter === 'party') {
        filterCondition = { isPartyMember: true };
      } else if (filter === 'cadre') {
        filterCondition = { isCadre: true };
      } else if (filter === 'male') {
        filterCondition = { gender: '男' };
      } else if (filter === 'female') {
        filterCondition = { gender: '女' };
      } else if (filter === 'all') {
        filterCondition = {}; // 无筛选条件，显示全部
      }

      console.log('数据库筛选条件:', filterCondition);

      const result = await wx.cloud.callFunction({
        name: 'getStudentsList',
        data: {
          teacherId: teacherId,
          page: 1,
          pageSize: this.data.pageSize,
          filterCondition: filterCondition
        }
      });

      if (result.result && result.result.success) {
        const { students } = result.result.data;
        
        this.setData({
          students: students || [],
          filteredStudents: students || [],
          currentPage: 1,
          hasMore: (students || []).length >= this.data.pageSize
        });
        
        console.log(`筛选${filter}学生完成，结果数量:`, (students || []).length);
      } else {
        console.error(`筛选${filter}学生失败:`, result.result?.message);
        wx.showToast({
          title: result.result?.message || '筛选失败',
          icon: 'error'
        });
      }
    } catch (error) {
      console.error(`筛选${filter}学生异常:`, error);
      wx.showToast({
        title: '筛选异常',
        icon: 'error'
      });
    } finally {
      this.setData({ loading: false });
    }
  },


  // 导出数据
  async exportData() {
    try {
      wx.showLoading({ title: '导出...' });
      
      // 获取教师ID
      const teacherId = getTeacherId();
      if (!teacherId) {
        wx.showToast({
          title: '用户信息异常',
          icon: 'error'
        });
        return;
      }

      const result = await wx.cloud.callFunction({
        name: 'exportDataOverview',
        data: {
          teacherId: teacherId,
          type: 'students'
        }
      });

      if (result.result && result.result.success) {
        wx.showToast({
          title: '导出成功',
          icon: 'success'
        });
      } else {
        wx.showToast({
          title: result.result?.message || '导出失败',
          icon: 'error'
        });
      }
    } catch (error) {
      console.error('导出数据失败:', error);
      wx.showToast({
        title: '导出失败',
        icon: 'error'
      });
    } finally {
      wx.hideLoading();
    }
  },

  // 查看学生详情
  viewStudentDetail(e) {
    const student = e.currentTarget.dataset.student;
    
    // 格式化时间字段并确保所有字段正确显示
    const formattedStudent = {
      ...student,
      // 基本信息字段
      name: student.name || '未设置',
      studentId: student.studentId || '未设置',
      phone: student.phone || '未设置',
      gender: student.gender || '未设置',
      dormitoryNumber: student.dormitoryNumber || '未分配',
      className: student.className || '未设置',
      enrollmentYear: student.enrollmentYear || '未设置',
      identity: student.identity || '未设置',
      // 时间字段
      createTime: this.formatTime(student.createTime),
      lastLoginTime: student.lastLoginTime ? this.formatTime(student.lastLoginTime) : '未登录',
      // 特殊身份
      isPartyMember: student.isPartyMember || false,
      isCadre: student.isCadre || false,
      isZlx: student.isZlx || false
    };
    
    this.setData({
      currentStudent: formattedStudent,
      showDetailDialog: true
    });
  },

  // 查看寝室详情
  viewDormitoryDetail(e) {
    const dormitoryNumber = e.currentTarget.dataset.dormitoryNumber;
    
    if (!dormitoryNumber || dormitoryNumber === '未分配') {
      wx.showToast({
        title: '该学生未分配寝室',
        icon: 'error'
      });
      return;
    }

    wx.navigateTo({
      url: `/pages/teacher/dormitory-detail/dormitory-detail?dormitoryNumber=${dormitoryNumber}`
    });
  },


  // 格式化时间
  formatTime(timestamp) {
    if (!timestamp) return '未设置';
    
    const date = new Date(timestamp);
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    const hours = String(date.getHours()).padStart(2, '0');
    const minutes = String(date.getMinutes()).padStart(2, '0');
    
    return `${year}-${month}-${day} ${hours}:${minutes}`;
  },

  // 返回上一页
  goBack() {
    wx.navigateBack();
  },

  // 弹窗控制
  onDetailDialogChange(e) {
    this.setData({ showDetailDialog: e.detail.visible });
  },

  closeDetailDialog() {
    this.setData({ showDetailDialog: false });
  },

  // 下拉刷新
  onPullDownRefresh() {
    this.loadStudents().then(() => {
      wx.stopPullDownRefresh();
    });
  }
});