// 查寝任务分配页面
const { appName } = require('../../../config/app-info');
const schoolConfig = require('../../../utils/school-config');
const app = getApp();

let collegeSource = null;

Page({
  data: {
    loading: true,
    students: [], // 学生干部列表
    selectedStudents: [], // 兼容旧逻辑（不再使用多选）
    selectedIdsMap: {}, // 兼容旧逻辑（不再显示选中态）
    dormitories: [], // 可分配的寝室列表
    assignments: [], // 任务分配列表（单人多寝室）    
    // 筛选条件    
    filterOptions: {
      college: 'all',
      grade: 'all',
      searchKeyword: ''
    },
    
    // 筛选选项
    collegeOptions: [{ value: 'all', label: '全部学院' }].concat(
      schoolConfig.collegeNames(null, []).map((name) => ({ value: name, label: name }))
    ),
    collegePickerIndex: 0,
    collegeFilterLabel: '全部学院',
    schoolLabel: '',
    schoolConfigStatus: '',
    gradeOptions: [
      { value: 'all', label: '全部年级' },
      { value: '2021', label: '2021级' },
      { value: '2022', label: '2022级' },
      { value: '2023', label: '2023级' },
      { value: '2024', label: '2024级' }
    ],
    
    // 分配表单
    showAssignDialog: false,
    currentStudent: null,
    dormitoryText: '', // 多行寝室号输入（保留兼容性）
    selectedDormitories: [], // 从批量选择页面选择的寝室    
    hasWarningDormitory: false, // 是否有警告寝室（与学生干部原寝室相同）    
    // 派生列表：已根据筛选条件过滤后的学生    
    filteredStudents: [],
    groupedStudents: [], // 按班级分组的学生数据
    allFilteredSelected: false,
    selectedCount: 0,

    // 任务监督 - 批次模式
    tasksLoading: false,
    batches: [], // 批次列表
    assignedTasks: [], // 保留用于兼容
    completedCount: 0,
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
    // 批次详情弹窗
    showDetailPopup: false,
    currentBatchTasks: [],
    currentBatchInfo: null,
    // 任务监督筛选    
    filteredTasks: [],
    filteredCompletedCount: 0,
    displayedTasks: [], // 当前显示的任务列表    
    taskFilterStatus: 'all', // 任务过滤状态：all, completed, pending
    refreshing: false, // 下拉刷新状态    
    // 撤回任务相关
    showRevokeDialog: false,
    currentRevokeTask: null,
    revokeLoading: false
  },

  onLoad() {
    this.loadStudents();
    this.loadAssignedTasks();
    this.refreshSchoolColleges();
    // 折叠面板：默认展开任务监督，隐藏学生干部    
    this.setData({ activePanels: ['tasksPanel'] });
  },

  buildCollegeOptions(students) {
    const selected = this.data.filterOptions && this.data.filterOptions.college;
    const extras = [];
    (students || []).forEach((student) => {
      if (!student || typeof student !== 'object') return;
      if (typeof student.college === 'string') extras.push(student.college);
      else if (typeof student.department === 'string') extras.push(student.department);
    });
    if (selected && selected !== 'all') extras.push(selected);
    const names = schoolConfig.collegeNames(collegeSource, extras);
    return [{ value: 'all', label: '全部学院' }].concat(
      names.map((name) => ({ value: name, label: name }))
    );
  },

  applyCollegeOptions(students) {
    const options = this.buildCollegeOptions(students || this.data.students);
    const selected = this.data.filterOptions && this.data.filterOptions.college
      ? this.data.filterOptions.college
      : 'all';
    let index = options.findIndex((item) => item.value === selected);
    if (index < 0) index = 0;
    const current = options[index] || { value: 'all', label: '全部学院' };
    const patch = {
      collegeOptions: options,
      collegePickerIndex: index,
      collegeFilterLabel: current.label
    };
    if (current.value !== selected) patch['filterOptions.college'] = current.value;
    this.setData(patch, () => {
      if (typeof this.updateDerivedData === 'function') this.updateDerivedData();
    });
  },

  async refreshSchoolColleges() {
    try {
      const data = await schoolConfig.loadSchoolConfig({ role: 'teacher' });
      const view = schoolConfig.subscriptionView(data);
      const configuredColleges = data && data.config ? data.config.colleges : null;
      collegeSource = view.mode === 'ready' && schoolConfig.collegeNames(configuredColleges, []).length
        ? configuredColleges
        : null;
      this.setData({
        schoolLabel: view.schoolLabel,
        schoolConfigStatus: view.mode === 'ready' ? '' : '学校尚未配置，学院筛选使用默认列表'
      });
    } catch (error) {
      collegeSource = null;
      this.setData({
        schoolLabel: '',
        schoolConfigStatus: (error && error.message) || '学校配置暂时无法读取，学院筛选使用默认列表'
      });
    }
    this.applyCollegeOptions(this.data.students);
  },

  onCollegePickerChange(e) {
    const index = Number(e && e.detail ? e.detail.value : 0);
    const option = this.data.collegeOptions[index];
    if (!option) return;
    this.setData({
      collegePickerIndex: index,
      collegeFilterLabel: option.label,
      'filterOptions.college': option.value
    }, this.updateDerivedData);
  },

  onShow() {
    // 检查是否有从批量选择页面返回的数据    
    this.checkForSelectedDormitories();
  },

  // 检查是否有从批量选择页面返回的寝室数据    
  checkForSelectedDormitories() {
    try {
      const selectedDormitories = wx.getStorageSync('selectedDormitoriesForAssign');
      console.log('🔍 从本地存储读取的寝室数据:', selectedDormitories);
      if (selectedDormitories && Array.isArray(selectedDormitories) && selectedDormitories.length > 0) {
        console.log('🔍 从批量选择页面获取到寝室数据', selectedDormitories);
        console.log('🔍 寝室数据详情:', selectedDormitories.map(dorm => ({
          id: dorm.id,
          number: dorm.number,
          dormitoryNumber: dorm.dormitoryNumber,
          studentNames: dorm.studentNames
        })));
        this.setData({ selectedDormitories });
        // 清除存储的数据，避免重复使用
        wx.removeStorageSync('selectedDormitoriesForAssign');
        // 检查警告状态        
        this.checkWarningDormitory();
      } else {
        console.log('🔍 没有找到有效的寝室数据');
      }
    } catch (error) {
      console.error('检查选择的寝室数据失败', error);
    }
  },

  // 更新派生数据：filteredStudents selectedIdsMap
  updateDerivedData() {
    const { college, grade, searchKeyword } = this.data.filterOptions;
    const baseStudents = Array.isArray(this.data.students) ? this.data.students : [];
    let filtered = [...baseStudents];

    if (college !== 'all') {
      filtered = filtered.filter(student => student.college === college);
    }
    if (grade !== 'all') {
      filtered = filtered.filter(student => student.grade === grade);
    }
    if (searchKeyword) {
      const keyword = String(searchKeyword).toLowerCase();
      filtered = filtered.filter(student =>
        String(student.name || '').toLowerCase().includes(keyword) ||
        String(student.studentId || '').toLowerCase().includes(keyword) ||
        String(student.dormitoryNumber || '').includes(keyword)
      );
    }

    // 取消多选派生数据：selectedIdsMap    // 同步筛选任务列生数据：selectedIdsMap    
    const kw = String(searchKeyword || '').toLowerCase();
    const filteredTasks = (this.data.assignedTasks || []).filter(t => {
      // 首先过滤掉已撤回的任务
      if (t.status === 'revoked') return false;
      
      if (!kw) return true;
      const name = String(t.studentName || '').toLowerCase();
      const sid = String(t.studentId || '').toLowerCase();
      const dorm = String(t.dormitoryNumber || '').toLowerCase();
      const statusTxt = t.status === 'completed' ? '已完成' : '未完成';
      return name.includes(kw) || sid.includes(kw) || dorm.includes(kw) || statusTxt.includes(searchKeyword || '');
    });
    const filteredCompletedCount = filteredTasks.filter(t => t.status === 'completed').length;

    // 根据当前过滤状态更新显示的任务列表
    const displayedTasks = this.getDisplayedTasks(filteredTasks, this.data.taskFilterStatus);

    // 按班级分组学生数据（内联实现避免兼容性问题）
    const groups = {};
    filtered.forEach(student => {
      const className = student.class || '未知班级';
      if (!groups[className]) {
        groups[className] = {
          className: className,
          students: []
        };
      }
      groups[className].students.push(student);
    });
    
    // 调试性别数据
    // console.log('🔍 分组后的学生性别数据:', filtered.map(s => ({
    //   name: s.name,
    //   gender: s.gender,
    //   genderType: typeof s.gender,
    //   isMale: s.gender === '男',
    //   isFemale: s.gender === '女'
    // })));
    
    // 转换为数组并按班级名称排序
    const groupedStudents = [];
    for (const key in groups) {
      if (groups.hasOwnProperty(key)) {
        groupedStudents.push({
          ...groups[key],
          expanded: false // 默认折叠所有班级
        });
      }
    }
    groupedStudents.sort((a, b) => a.className.localeCompare(b.className));

    this.setData({ 
      filteredStudents: filtered, 
      groupedStudents: groupedStudents,
      selectedIdsMap: {}, 
      allFilteredSelected: false, 
      selectedCount: 0,
      filteredTasks,
      filteredCompletedCount,
      displayedTasks
    });
  },

  // 切换班级分组折叠状态
  toggleClassGroup(e) {
    const className = e.currentTarget.dataset.class;
    const groupedStudents = this.data.groupedStudents.map(group => {
      if (group.className === className) {
        return {
          ...group,
          expanded: !group.expanded
        };
      }
      return group;
    });
    
    this.setData({
      groupedStudents: groupedStudents
    });
  },

  // 加载学生干部列表
  async loadStudents() {
    try {
      this.setData({ loading: true });
      
      const userInfo = app.globalData.userInfo || wx.getStorageSync('userInfo');
      // 优先使用 _id/id，避免使用10位纯数字 teacherId
      const teacherId = userInfo && (userInfo._id || userInfo.id || userInfo.userId);
      
      const res = await wx.cloud.callFunction({
        name: 'getStudentCadres',
        data: {
          teacherId: teacherId
        }
      });

      if (res.result && res.result.success) {
        const payload = res.result.data;
        const students = Array.isArray(payload?.students)
          ? payload.students
          : (Array.isArray(payload) ? payload : []);
        this.setData({ students });
        this.applyCollegeOptions(students);
        this.updateDerivedData();
        console.log('🔍 加载学生干部列表成功:', students.length);
        // console.log('🔍 学生性别数据调试:', students.map(s => ({
        //   name: s.name,
        //   gender: s.gender,
        //   studentId: s.studentId
        // })));
      } else {
        console.error('加载学生干部列表失败:', res.result?.message);
        this.setData({ students: [] }, this.updateDerivedData);
        wx.showToast({
          title: '加载学生列表失败',
          icon: 'error'
        });
      }
    } catch (error) {
      console.error('加载学生干部列表失败:', error);
      this.setData({ students: [] }, this.updateDerivedData);
      wx.showToast({
        title: '加载失败',
        icon: 'error'
      });
    } finally {
      this.setData({ loading: false });
    }
  },

  // 加载寝室列表
  async loadDormitories() {
    try {
      const userInfo = app.globalData.userInfo || wx.getStorageSync('userInfo');
      const teacherId = userInfo && (userInfo._id || userInfo.id || userInfo.userId);
      
      const res = await wx.cloud.callFunction({
        name: 'getDormitoryList',
        data: {
          counselorId: teacherId,
          scope: 'all'
        }
      });

      if (res.result && res.result.success) {
        this.setData({
          dormitories: res.result.data?.dormitories || []
        });
        console.log('🔍 加载寝室列表成功:', this.data.dormitories.length);
      } else {
        this.setData({ dormitories: [] });
      }
    } catch (error) {
      console.error('加载寝室列表失败:', error);
      this.setData({ dormitories: [] });
    }
  },

  // 筛选学生    
  onFilterChange(e) {
    const { field } = e.currentTarget.dataset;
    const value = e.detail.value;
    
    this.setData({
      [`filterOptions.${field}`]: value
    }, this.updateDerivedData);
  },

  // 搜索学生
  onSearchChange(e) {
    this.setData({
      'filterOptions.searchKeyword': e.detail.value
    }, this.updateDerivedData);
  },

  // 点击学生卡片：直接打开分配弹窗
  onStudentSelect(e) {
    const { student } = e.currentTarget.dataset;
    this.setData({
      currentStudent: student,
      dormitoryText: '',
      selectedDormitories: [], // 清空之前的选择
      showAssignDialog: true
    });
  },


  // 多行寝室输入（保留兼容性）
  onDormitoryTextChange(e) {
    this.setData({ dormitoryText: e.detail.value });
  },

  // 打开批量选择寝室页面
  openBatchSelect() {
    wx.navigateTo({
      url: '/pages/teacher/inspection-batch-select/inspection-batch-select?from=assign',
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
  },

  // 移除选中的寝室  
  removeSelectedDormitory(e) {
    const dormitoryId = e.currentTarget.dataset.dormitoryId;
    const selectedDormitories = this.data.selectedDormitories.filter(dorm => dorm.id !== dormitoryId);
    this.setData({ selectedDormitories });
    // 重新检查警告状态    
    this.checkWarningDormitory();
  },

  // 检查是否有警告寝室（与学生干部原寝室相同）
  checkWarningDormitory() {
    const { selectedDormitories, currentStudent } = this.data;
    if (!currentStudent || !currentStudent.dormitoryNumber) {
      this.setData({ hasWarningDormitory: false });
      return;
    }

    const hasWarning = selectedDormitories.some(dorm => 
      dorm.number === currentStudent.dormitoryNumber
    );
    
    this.setData({ hasWarningDormitory: hasWarning });
  },

  // 移除任务描述与截止时间逻辑

  // 确认分配
  confirmAssignment() {
    const { currentStudent, selectedDormitories, dormitoryText, hasWarningDormitory } = this.data;

    console.log('🔍 confirmAssignment 被调用');
    console.log('🔍 currentStudent:', currentStudent);
    console.log('🔍 selectedDormitories:', selectedDormitories);
    console.log('🔍 selectedDormitories.length:', selectedDormitories.length);
    console.log('🔍 hasWarningDormitory:', hasWarningDormitory);

    // 检查是否有警告寝室
    if (hasWarningDormitory) {
      console.log('🔍 检测到警告寝室，显示确认弹窗');
      wx.showModal({
        title: '警告',
        content: '检测到分配了学生干部的原寝室，是否继续分配？',
        confirmText: '继续分配',
        cancelText: '重新选择',
        success: (res) => {
          if (res.confirm) {
            console.log('🔍 用户确认继续分配');
            this.proceedWithAssignment();
          } else {
            console.log('🔍 用户取消分配');
          }
        }
      });
      return;
    }

    console.log('🔍 没有警告寝室，直接执行分配');
    this.proceedWithAssignment();
  },

  // 执行分配逻辑
  proceedWithAssignment() {
    const { currentStudent, selectedDormitories, dormitoryText } = this.data;

    console.log('🔍 开始执行分配逻辑');
    console.log('🔍 selectedDormitories:', selectedDormitories);
    console.log('🔍 dormitoryText:', dormitoryText);

    let dormList = [];

    // 优先使用批量选择的寝室    
    if (selectedDormitories.length > 0) {
      console.log('🔍 使用批量选择的寝室');
      dormList = selectedDormitories.map(dorm => {
        // 尝试多种可能的字段名
        const dormNumber = dorm.number || dorm.dormitoryNumber || dorm.roomNumber || dorm.room;
        console.log('🔍 寝室数据:', dorm, '提取的寝室号:', dormNumber);
        return dormNumber;
      }).filter(dormNumber => dormNumber && dormNumber.trim() !== ''); // 过滤掉空值和空字符串
      console.log('🔍 处理后的寝室列表:', dormList);
    } else {
      // 兼容手动输入的寝室号
      console.log('🔍 使用手动输入的寝室号');
      dormList = String(dormitoryText || '')
        .split(/\n|\r/)
        .map(s => s.trim())
        .filter(s => s);
    }

    console.log('🔍 最终寝室列表:', dormList);

    if (dormList.length === 0) {
      console.log('🔍 寝室列表为空，显示提示');
      wx.showToast({ title: '请选择至少一个寝室', icon: 'none' });
      return;
    }

    const nowIso = new Date().toISOString();
    const newAssignments = dormList.map(dn => ({
      studentId: currentStudent.id, // 使用数据库ID而不是学号
      studentName: currentStudent.name,
      dormitoryNumber: dn,
      assignedTime: nowIso
    }));

    this.setData({
      assignments: newAssignments,
      showAssignDialog: false
    });

    // 直接提交
    this.submitAssignments();
  },

  // 移除分配摘要确认流程，改为直接提交
  // 提交分配任务
  async submitAssignments() {
    try {
      wx.showLoading({ title: '提交...' });
      
      const userInfo = app.globalData.userInfo || wx.getStorageSync('userInfo');
      const teacherId = userInfo._id || userInfo.id || userInfo.userId;
      
      const res = await wx.cloud.callFunction({
        name: 'assignInspectionTasks',
        data: {
          teacherId: teacherId,
          assignments: this.data.assignments,
          assignedBy: 'teacher' // 标记为教师分配的任务
        }
      });

      if (res.result && res.result.success) {
        wx.hideLoading();
        wx.showToast({
          title: '分配成功',
          icon: 'success'
        });
        
        // 清空数据
        this.setData({
          assignments: [],
          selectedDormitories: [], // 清空选择的寝室          
          hasWarningDormitory: false // 清空警告状态        
          });
        
        // 刷新任务监督表格
        this.loadAssignedTasks();
      } else {
        throw new Error(res.result?.message || '分配失败');
      }
    } catch (error) {
      wx.hideLoading();
      console.error('提交分配任务失败:', error);
      wx.showToast({
        title: '分配失败',
        icon: 'error'
      });
    }
  },

  // 加载教师已分配任务列表  
  async loadAssignedTasks() {
    try {
      this.setData({ tasksLoading: true });
      const userInfo = app.globalData.userInfo || wx.getStorageSync('userInfo');
      const teacherId = userInfo._id || userInfo.id || userInfo.userId;

      const { currentPage, pageSize, taskStatusFilter } = this.data;

      const res = await wx.cloud.callFunction({
        name: 'getBatchList',
        data: {
          assignedBy: 'teacher',
          teacherId: teacherId,
          page: currentPage,
          pageSize: pageSize,
          statusFilter: taskStatusFilter
        }
      });

      if (res.result && res.result.success) {
        const { batches, total, totalPages, statistics } = res.result.data;

        console.log('🔍 教师端批次列表:', batches);

        this.setData({
          batches: batches,
          totalBatches: total,
          totalPages: totalPages,
          statistics: statistics,
          completedCount: statistics.completed
        }, () => {
          this.updateDerivedData();
        });
      } else {
        this.setData({ 
          batches: [], 
          totalBatches: 0,
          statistics: { assigned: 0, completed: 0, overdue: 0, revoked: 0, total: 0 },
          completedCount: 0
        }, this.updateDerivedData);
      }
    } catch (e) {
      console.error('加载已分配任务失败', e);
      wx.showToast({
        title: '加载失败',
        icon: 'error'
      });
    } finally {
      this.setData({ tasksLoading: false });
    }
  },

  reloadTasks() {
    this.loadAssignedTasks();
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
      showDetailPopup: false // 关闭详情弹窗
    });
  },

  // Tab 切换
  onTabChange(e) {
    const status = e.detail.value;
    this.setData({
      taskStatusFilter: status,
      currentPage: 1
    }, () => {
      this.loadAssignedTasks();
    });
  },

  // 翻页
  onPageChange(e) {
    this.setData({
      currentPage: e.detail.current
    }, () => {
      this.loadAssignedTasks();
    });
  },

  // 获取根据状态过滤后的任务列表  
  getDisplayedTasks(tasks, status) {  
    if (status === 'all') {
      // 显示所有非撤回状态的任务
      return tasks.filter(task => task.status !== 'revoked');
    } else if (status === 'completed') {
      return tasks.filter(task => task.status === 'completed');
    } else if (status === 'pending') {
      // 显示未完成且未撤回的任务
      return tasks.filter(task => task.status !== 'completed' && task.status !== 'revoked');
    }
    return tasks;
  },

  // 根据状态过滤任务列表  
  filterTasksByStatus(e) {
    const status = e.currentTarget.dataset.status;
    const displayedTasks = this.getDisplayedTasks(this.data.filteredTasks, status);
    
    this.setData({
      taskFilterStatus: status,
      displayedTasks: displayedTasks
    });
  },

  // 折叠面板切换
  onCollapseChange(e) {
    this.setData({ activePanels: e.detail.value });
  },

  // 取消分配
  cancelAssignment() {
    this.setData({
      showAssignDialog: false,
      assignments: [],
      selectedDormitories: [], // 清空选择的寝室      
      dormitoryText: '', // 清空手动输入的寝室号
      hasWarningDormitory: false // 清空警告状态    
      });
  },

  // 删除分配任务  
  removeAssignment(e) {
    const { index } = e.currentTarget.dataset;
    const assignments = [...this.data.assignments];
    assignments.splice(index, 1);
    this.setData({ assignments });
  },

  // 下拉刷新
  onPullDownRefresh() {
    this.setData({ refreshing: true });
    
    // 重新加载数据
    Promise.all([
      this.loadStudents(),
      this.loadAssignedTasks()
    ]).finally(() => {
      this.setData({ refreshing: false });
      wx.stopPullDownRefresh();
    });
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
      currentRevokeTask: null,
      revokeLoading: false
    });
  },

  // 确认撤回任务
  async confirmRevoke() {
    const { currentRevokeTask } = this.data;
    if (!currentRevokeTask) return;

    const taskId = currentRevokeTask.id || currentRevokeTask._id;

    if (!taskId) {
      wx.showToast({
        title: '任务ID不存在',
        icon: 'error'
      });
      return;
    }

    try {
      this.setData({ revokeLoading: true });
      
      console.log('🔍 教师撤回任务ID:', taskId);
      
      const res = await wx.cloud.callFunction({
        name: 'revokeInspectionTask',
        data: {
          taskId: taskId,
          assignedBy: 'teacher' // 标记为教师撤回
        }
      });

      console.log('🔍 教师撤回结果:', res.result);

      if (res.result && res.result.success) {
        const data = res.result.data;
        
        // 显示详细的撤回结果
        if (data && data.notificationSent) {
          wx.showToast({
            title: '撤回成功，已发送通知',
            icon: 'success',
            duration: 2000
          });
        } else if (data && data.notificationError) {
          // 如果通知发送失败，显示警告
          wx.showModal({
            title: '撤回成功',
            content: `任务已撤回，但通知发送失败：${data.notificationError}\n\n建议手动通知学生。`,
            showCancel: false,
            confirmText: '知道了'
          });
        } else {
          wx.showToast({
            title: res.result.message || '撤回成功',
            icon: 'success'
          });
        }
        
        // 关闭弹窗
        this.cancelRevoke();
        
        // 刷新任务列表
        this.loadAssignedTasks();
      } else {
        throw new Error(res.result?.message || '撤回失败');
      }
    } catch (error) {
      console.error('撤回任务失败:', error);
      wx.showToast({
        title: error.message || '撤回失败',
        icon: 'error'
      });
    } finally {
      this.setData({ revokeLoading: false });
    }
  },

  // 分享
  onShareAppMessage() {
    return {
      title: `查寝任务分配 - ${appName}`,
      path: '/pages/login/login'
    };
  },

  // 返回上一页  
  goBack() {
    wx.navigateBack();
  }
});
