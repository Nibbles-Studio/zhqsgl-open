// 管理端 - 账户管理 - TDesign规范版
const schoolConfig = require('../../../utils/school-config');
const session = require('../../../utils/session');

let collegeSource = null;

function createDepartmentOptions(currentCollege) {
  const names = schoolConfig.collegeNames(collegeSource, currentCollege ? [currentCollege] : []);
  return names.map((name) => ({ label: name, value: name }));
}

const ADD_ACCOUNT_FIELDS = [
  'name', 'phone', 'role', 'studentId', 'teacherId', 'teacherName', 'department',
  'college', 'gender', 'dormitoryNumber', 'dormitory', 'className', 'class',
  'enrollmentYear', 'identity', 'isPartyMember', 'isCadre', 'isZlx', 'isLeader',
  'title', 'classes', 'buildings', 'workTime', 'remark'
];

const UPDATE_ACCOUNT_FIELDS = [
  'name', 'phone', 'email', 'department', 'college', 'major', 'grade', 'class',
  'className', 'dormitoryNumber', 'building', 'role', 'gender',
  'enrollmentYear', 'identity', 'isPartyMember', 'isCadre', 'isLeader', 'isZlx',
  'tags', 'studentId', 'teacherId', 'classes'
];

function blankUser() {
  return {
    name: '',
    phone: '',
    college: '',
    role: '',
    remark: '',
    dormitoryNumber: '',
    studentId: '',
    className: '',
    gender: '',
    enrollmentYear: '',
    identity: '',
    isPartyMember: false,
    isCadre: false,
    isLeader: false,
    isZlx: false,
    teacherName: '',
    classes: '',
    teacherId: '',
    buildings: '',
    workTime: ''
  };
}

function displayAccountStatus(status) {
  const text = typeof status === 'string' ? status.trim() : '';
  if (text === 'active' || text.toLowerCase() === 'active' || text === '正常') return '正常';
  if (text === 'disabled' || text === 'inactive' || text === '禁用') return '禁用';
  if (text === 'locked' || text === '锁定') return '锁定';
  return text;
}

function buildAccountPayload(userToSave, isEditMode) {
  const source = userToSave && typeof userToSave === 'object' ? userToSave : {};
  const fields = isEditMode ? UPDATE_ACCOUNT_FIELDS : ADD_ACCOUNT_FIELDS;
  const payload = {};
  for (const field of fields) {
    if (source[field] !== undefined) payload[field] = source[field];
  }
  const college = typeof source.college === 'string'
    ? source.college
    : (typeof source.department === 'string' ? source.department : '');
  if (college || !isEditMode) {
    payload.department = college;
    if (college) payload.college = college;
  }
  if (isEditMode) {
    const id = source._id || source.id || source.userId;
    if (id) payload._id = id;
  }
  delete payload.status;
  delete payload.password;
  delete payload.passwordHash;
  delete payload.temporaryPassword;
  return payload;
}

Page({
  data: {
    // 当前选中的底部导航项
    current: 'users',
    
    // 弹窗状态控制
    userDetailVisible: false,
    addUserVisible: false,
    resetPasswordVisible: false,
    loginHistoryVisible: false,
    batchOperationVisible: false,
    batchImportVisible: false,
    deleteUserVisible: false,
    batchAssociateStudentsVisible: false,
    
    // 批量关联学生步骤控制
    associateStep: 0,
    associateProgress: {
      running: false,
      current: 0,
      total: 0,
      percent: 0
    },
    dormitoryAssociateProgress: {
      running: false,
      current: 0,
      total: 0,
      percent: 0
    },
    associateCompleted: false,
    associateResult: {
      studentsCount: 0,
      dormitoriesCount: 0
    },
    
    // 编辑模式标识
    isEditMode: false,
    
    // 搜索和筛选
    searchKeyword: '',
    roleFilter: '',
    statusFilter: '',
    activeTab: 'all',
    
    // 选项数据
    roleOptions: [
      { label: '全部角色', value: '' },
      { label: '管理员', value: 'admin' },
      { label: '教师', value: 'teacher' },
      { label: '学生', value: 'student' }
    ],
    
    statusOptions: [
      { label: '全部状态', value: '' },
      { label: '正常', value: '正常' },
      { label: '禁用', value: '禁用' },
      { label: '锁定', value: '锁定' }
    ],
    
    departmentOptions: createDepartmentOptions(),
    schoolLabel: '',
    schoolConfigStatus: '',
    schoolConfigRetry: false,
    
    // 未选择前不指向示例学院
    collegeIndex: 0,
    

    
    // 用户列表数据
    userList: [],
    
    // 当前操作的用户
    selectedUser: null,
    
    // 新用户/编辑用户数据。状态由服务端写入，表单不提交 status。
    newUser: blankUser(),
    
    // 删除用户确认相关
    deleteConfirmName: '',
    deleteNameError: '',
    
    // 登录历史数据
    loginHistory: [],
    
    // 批量操作相关
    selectedUsers: [],
    batchOperationType: '',
    batchNewRole: '',
    batchNewDepartment: '',
    
    // 导入相关
    importStep: 0,
    importFiles: [],
    importPreviewData: [],
    batchImportVisible: false,
    // 导入进度
    importProgress: { total: 0, current: 0, percent: 0, running: false },
    // 导入结果
    importResult: { importedCount: 0, errorCount: 0 },
    // 寝室关联进度
    dormitorySyncProgress: { total: 0, current: 0, percent: 0, running: false, currentBatch: 0 },
    // 寝室关联结果
    dormitorySyncResult: null,
    
    // 加载状态
    loading: false,
    saving: false,
    hasMore: true,
    
    // 角色映射（英文到中文）
    roleMap: {
      'admin': '管理员',
      'teacher': '教师',
      'student': '学生'
    },
    
    // 角色映射（中文到英文）
    roleMapReverse: {
      '管理员': 'admin',
      '教师': 'teacher',
      '学生': 'student'
    }
  },

  async onLoad(options) {
    const user = await session.requireRole(getApp(), 'admin');
    if (!user) return;
    this.loadSchoolConfigState();
    this.loadUserData();
    if (options && options.openImport === '1') {
      setTimeout(() => this.showBatchImport(), 300);
    }
  },

  retrySchoolConfig() {
    return this.loadSchoolConfigState();
  },

  async loadSchoolConfigState() {
    const current = this.data.newUser && typeof this.data.newUser.college === 'string'
      ? this.data.newUser.college
      : '';
    try {
      const data = await schoolConfig.loadSchoolConfig({ role: 'admin' });
      const view = schoolConfig.subscriptionView(data);
      const configuredColleges = data && data.configured === true && data.config ? data.config.colleges : null;
      if (data && data.configured === true && schoolConfig.collegeNames(configuredColleges, []).length) {
        collegeSource = configuredColleges;
      } else {
        collegeSource = null;
      }
      let status = '';
      if (!data || data.configured !== true || !data.config) {
        status = '学校尚未配置，学院选项使用默认列表';
      } else if (!schoolConfig.collegeNames(configuredColleges, []).length) {
        status = '学校配置未提供学院，学院选项使用默认列表';
      }
      this.applyCollegeOptions(current, {
        schoolLabel: view.schoolLabel,
        schoolConfigStatus: status,
        schoolConfigRetry: false
      });
    } catch (error) {
      collegeSource = null;
      this.applyCollegeOptions(current, {
        schoolLabel: '',
        schoolConfigStatus: (error && error.message) || '学校配置暂时无法读取，请重试',
        schoolConfigRetry: true
      });
    }
  },

  applyCollegeOptions(currentCollege, extra) {
    const options = createDepartmentOptions(currentCollege);
    let collegeIndex = 0;
    if (currentCollege) {
      const found = options.findIndex((item) => item.value === currentCollege);
      if (found >= 0) collegeIndex = found;
    }
    this.setData(Object.assign({
      departmentOptions: options,
      collegeIndex: collegeIndex
    }, extra || {}));
  },

  // 格式化时间显示
  formatTime(timeStr) {
    if (!timeStr) return '暂无数据';
    
    try {
      const date = new Date(timeStr);
      if (isNaN(date.getTime())) return '时间格式错误';
      
      const now = new Date();
      const diff = now - date;
      const oneDay = 24 * 60 * 60 * 1000;
      
      // 如果是今天
      if (diff < oneDay && date.getDate() === now.getDate()) {
        return `今天 ${date.getHours().toString().padStart(2, '0')}:${date.getMinutes().toString().padStart(2, '0')}`;
      }
      
      // 如果是昨天
      if (diff < 2 * oneDay && date.getDate() === now.getDate() - 1) {
        return `昨天 ${date.getHours().toString().padStart(2, '0')}:${date.getMinutes().toString().padStart(2, '0')}`;
      }
      
      // 其他情况显示完整日期
      const year = date.getFullYear();
      const month = (date.getMonth() + 1).toString().padStart(2, '0');
      const day = date.getDate().toString().padStart(2, '0');
      const hours = date.getHours().toString().padStart(2, '0');
      const minutes = date.getMinutes().toString().padStart(2, '0');
      
      return `${year}-${month}-${day} ${hours}:${minutes}`;
    } catch (error) {
      console.error('时间格式化错误:', error);
      return '时间格式错误';
    }
  },

  // 返回上一页
  goBack() {
    wx.navigateBack();
  },
  
  // 加载用户数据
  loadUserData() {
    this.setData({ loading: true });
    
    const { roleFilter = '', statusFilter = '', searchKeyword = '', activeTab = 'all' } = this.data || {};

    wx.cloud.callFunction({
      name: 'getAdminUsersList',
      data: {
        roleFilter,
        statusFilter,
        searchKeyword,
        activeTab,
        page: 1,
        pageSize: 20
      }
    }).then(res => {
      if (res.result && res.result.success) {
        const roleMap = this.data.roleMap || {
          'admin': '管理员',
          'teacher': '教师',
          'student': '学生'
        };
        const userList = (res.result.data.userList || []).map(user => {
          const safe = session.toPublicUser(user) || {};
          if (!safe.role) safe.role = 'student';
          return Object.assign({}, safe, {
            displayRole: roleMap[safe.role] || safe.role,
            displayStatus: displayAccountStatus(safe.status),
            role: safe.role
          });
        });

        this.setData({
          userList: userList,
          hasMore: res.result.data.hasMore,
          loading: false
        });
      } else {
        console.error('加载用户列表失败:', res.result && (res.result.message || res.result.code || 'unknown'));
        wx.showToast({
          title: '加载失败',
          icon: 'error'
        });
        this.setData({ loading: false });
      }
    }).catch(err => {
      console.error('加载用户数据失败:', err);
      wx.showToast({
        title: '加载失败',
        icon: 'error'
      });
      this.setData({ loading: false });
    });
  },

  // 搜索功能
  onSearchChange(e) {
    this.setData({
      searchKeyword: e.detail.value
    });
  },

  onSearch() {
    this.loadUserData();
  },

  // 筛选功能
  onRoleFilterChange(e) {
    const roleFilter = e.detail.value;
    this.setData({
      roleFilter: roleFilter
    });
    this.loadUserData();
  },

  onStatusFilterChange(e) {
    const raw = e && e.detail ? e.detail.value : '';
    let statusFilter = '';
    if (typeof raw === 'number' || (typeof raw === 'string' && /^\d+$/.test(raw))) {
      const option = this.data.statusOptions[Number(raw)];
      statusFilter = option ? option.value : '';
    } else {
      statusFilter = raw || '';
    }
    this.setData({ statusFilter });
    this.loadUserData();
  },

  // 标签页切换
  onTabChange(e) {
    this.setData({
      activeTab: e.detail.value
    });
    this.loadUserData();
  },

  // 显示添加用户弹窗
  showAddUser() {
    this.setData({
      addUserVisible: true,
      isEditMode: false,
      departmentOptions: createDepartmentOptions(),
      collegeIndex: 0,
      newUser: blankUser()
    });
  },

  // 跳转到寝室列表页面
  navigateToDormitoryList() {
    wx.navigateTo({
      url: '/pages/teacher/dormitory-list/dormitory-list?userRole=admin&viewAll=true'
    });
  },

  // 显示批量操作弹窗
  showBatchOperation() {
    if ((this.data?.selectedUsers || []).length === 0) {
      wx.showToast({
        title: '请先选择用户',
        icon: 'error'
      });
      return;
    }
    
    this.setData({
      batchOperationVisible: true,
      batchOperationType: ''
    });
  },

  // 查看用户详情
  viewUserDetail(e) {
    const item = e.currentTarget.dataset.item;
    if (!item) {
      wx.showToast({
        title: '用户数据错误',
        icon: 'error'
      });
      return;
    }

    wx.cloud.callFunction({
      name: 'getUserInfo',
      data: {
        userId: item._id
      }
    }).then(res => {
      if (res.result && res.result.success) {
        const raw = res.result.data || {};
        const userData = session.toPublicUser(Object.assign({}, raw, {
          createTimeFormatted: this.formatTime(raw.createTime),
          lastLoginFormatted: this.formatTime(raw.lastLogin),
          updateTimeFormatted: this.formatTime(raw.updateTime)
        }));
        const selectedUserData = Object.assign({}, userData, {
          _id: (userData && (userData.id || userData._id)) || item._id
        });
        
        this.setData({
          selectedUser: selectedUserData,
          userDetailVisible: true
        });
        
        // 加载登录历史和权限信息
        this.loadLoginHistory(item._id);
      } else {
        console.error('❌ getUserInfo 失败:', res.result);
        wx.showToast({
          title: '获取用户信息失败',
          icon: 'error'
        });
      }
    }).catch(err => {
      console.error('获取用户详情失败:', err);
      wx.showToast({
        title: '获取用户信息失败',
        icon: 'error'
      });
    });
  },

  // 编辑用户
  editUser() {
    const { selectedUser } = this.data;
    const college = selectedUser.college || selectedUser.department || '';
    const departmentOptions = createDepartmentOptions(college);
    
    // 查找学院在选项中的索引；不在示例列表中的存量学院仍保留原值
    let collegeIndex = 0;
    if (college) {
      for (let i = 0; i < departmentOptions.length; i++) {
        if (departmentOptions[i].value === college) {
          collegeIndex = i;
          break;
        }
      }
    }
    
    const formUser = Object.assign(blankUser(), selectedUser, {
      _id: selectedUser._id,
      college: college
    });
    delete formUser.status;
    delete formUser.password;
    delete formUser.passwordHash;
    delete formUser.temporaryPassword;
    this.setData({
      addUserVisible: true,
      isEditMode: true,
      departmentOptions: departmentOptions,
      collegeIndex: collegeIndex,
      newUser: formUser,
      userDetailVisible: false
    });
  },

  // 重置密码
  resetPassword() {
    this.setData({
      resetPasswordVisible: true
    });
  },

  // 查看登录历史
  viewLoginHistory() {
    this.setData({
      loginHistoryVisible: true
    });
  },



  // 更换导员
  changeCounselor() {
    // 获取所有教师列表
    wx.cloud.callFunction({
      name: 'getAdminUsersList',
      data: {
        roleFilter: 'teacher',
        page: 1,
        pageSize: 100
      }
    }).then(res => {
      if (res.result.success) {
        const teachers = res.result.data.userList || [];
        if (teachers.length === 0) {
          wx.showToast({
            title: '暂无教师数据',
            icon: 'none'
          });
          return;
        }

        // 显示选择教师的弹窗
        const teacherNames = teachers.map(teacher => teacher.name);
        wx.showActionSheet({
          itemList: teacherNames,
          itemColor: '#000000',
          success: (res) => {
            if (!res.cancel) {
              const selectedIndex = res.tapIndex;
              const selectedTeacher = teachers[selectedIndex];
              
              // 更新学生的导员信息
              this.updateStudentCounselor(selectedTeacher);
            }
          },
          fail: (err) => {
            console.error('选择导员失败:', err);
          }
        });
      } else {
        wx.showToast({
          title: '获取教师列表失败',
          icon: 'error'
        });
      }
    }).catch(err => {
      console.error('获取教师列表失败:', err);
      wx.showToast({
        title: '获取教师列表失败',
        icon: 'error'
      });
    });
  },

  // 更新学生的导员信息
  updateStudentCounselor(teacher) {
    const { selectedUser } = this.data;
    
    wx.showLoading({ title: '更新中...' });
    
    // 调用专门的更换导员云函数
    wx.cloud.callFunction({
      name: 'changeStudentTeacher',
      data: {
        studentId: selectedUser._id,
        teacherId: teacher._id,
        teacherName: teacher.name
      }
    }).then(res => {
      wx.hideLoading();
      if (res.result.success) {
        wx.showToast({
          title: '导员更换成功',
          icon: 'success'
        });
        
        // 更新本地数据
        this.setData({
          'selectedUser.teacherId': teacher._id,
          'selectedUser.teacherName': teacher.name
        });
        
      } else {
        wx.showToast({
          title: res.result.message || '更换导员失败',
          icon: 'error'
        });
      }
    }).catch(err => {
      wx.hideLoading();
      console.error('更换导员失败:', err);
      wx.showToast({
        title: '更换导员失败',
        icon: 'error'
      });
    });
  },



  // 删除用户（从用户详情弹窗调用）
  deleteUser() {
    this.setData({
      deleteUserVisible: true
    });
  },

  // 确认删除用户
  async confirmDeleteUser() {
    const user = this.data.selectedUser;
    const confirmName = this.data.deleteConfirmName;
    
    if (!user) {
      wx.showToast({
        title: '用户信息不存在',
        icon: 'error'
      });
      return;
    }

    // 校验输入的用户名
    if (!confirmName || confirmName.trim() !== user.name) {
      this.setData({
        deleteNameError: '请输入正确的用户姓名'
      });
      return;
    }

    const operator = await session.requireRole(getApp(), 'admin');
    if (!operator) return;
    const operatorId = operator._id || operator.id || operator.userId;
    if (!operatorId) {
      wx.showToast({
        title: '获取操作者信息失败',
        icon: 'none'
      });
      return;
    }

    const userId = user._id || user.id || user.userId;
    if (!userId) {
      wx.showToast({
        title: '用户ID不存在，无法删除',
        icon: 'none'
      });
      return;
    }

    wx.showLoading({ title: '删除中...' });
    
    wx.cloud.callFunction({
      name: 'deleteUser',
      data: {
        userId: userId,
        operatorId: operatorId
      }
    }).then(res => {
      wx.hideLoading();
      if (res.result.success) {
        wx.showToast({
          title: '删除成功',
          icon: 'success'
        });
        // 关闭所有弹窗
        this.setData({
          deleteUserVisible: false,
          userDetailVisible: false
        });
        // 重新加载用户数据
        this.loadUserData();
      } else {
        wx.showToast({
          title: res.result.message || '删除失败',
          icon: 'error'
        });
      }
    }).catch(err => {
      wx.hideLoading();
      console.error('删除用户失败:', err);
      wx.showToast({
        title: '删除失败',
        icon: 'error'
      });
    });
  },

  // 取消删除用户
  cancelDeleteUser() {
    this.setData({
      deleteUserVisible: false,
      deleteConfirmName: '',
      deleteNameError: ''
    });
  },

  // 删除确认输入变化
  onDeleteConfirmNameChange(e) {
    const value = e.detail.value;
    this.setData({
      deleteConfirmName: value,
      deleteNameError: '' // 清除错误信息
    });
  },



  // 表单输入处理
  onNameChange(e) {
    this.setData({
      'newUser.name': e.detail.value
    });
  },

  onPhoneChange(e) {
    this.setData({
      'newUser.phone': e.detail.value
    });
  },

  onCollegeChange(e) {
    const selectedIndex = e.detail.value;
    const selectedCollege = this.data.departmentOptions[selectedIndex];
    this.setData({
      collegeIndex: selectedIndex,
      'newUser.college': selectedCollege ? selectedCollege.value : ''
    });
  },

  onRoleChange(e) {
    this.setData({
      'newUser.role': e.detail.value
    });
  },

  // 学生特有信息处理
  onDormitoryNumberChange(e) {
    this.setData({
      'newUser.dormitoryNumber': e.detail.value
    });
  },
  
  onStudentIdChange(e) {
    this.setData({
      'newUser.studentId': e.detail.value
    });
  },
  
  onClassNameChange(e) {
    this.setData({
      'newUser.className': e.detail.value
    });
  },

  // 学生：性别
  onGenderChange(e) {
    this.setData({
      'newUser.gender': e.detail.value
    });
  },

  // 学生：入学年份
  onEnrollmentYearChange(e) {
    this.setData({
      'newUser.enrollmentYear': e.detail.value
    });
  },

  // 学生：身份（本科生/研究生/专升本/第二学位）
  onIdentityChange(e) {
    this.setData({
      'newUser.identity': e.detail.value
    });
  },

  // 学生：特殊身份（党员、学生干部、寝室长、自理会干部）
  onSpecialIdentitiesChange(e) {
    const values = e.detail.value || [];
    this.setData({
      'newUser.isPartyMember': values.includes('party'),
      'newUser.isCadre': values.includes('cadre'),
      'newUser.isLeader': values.includes('leader'),
      'newUser.isZlx': values.includes('zlx')
    });
  },
  
  // 选择导员
  onSelectCounselor() {
    // 获取所有教师列表
    wx.cloud.callFunction({
      name: 'getAdminUsersList',
      data: {
        roleFilter: 'teacher',
        page: 1,
        pageSize: 100
      }
    }).then(res => {
      if (res.result.success) {
        const teachers = res.result.data.userList || [];
        if (teachers.length === 0) {
          wx.showToast({
            title: '暂无教师数据',
            icon: 'none'
          });
          return;
        }

        // 显示选择教师的弹窗
        const teacherNames = teachers.map(teacher => teacher.name);
        wx.showActionSheet({
          itemList: teacherNames,
          itemColor: '#000000',
          success: (res) => {
            if (!res.cancel) {
              const selectedIndex = res.tapIndex;
              const selectedTeacher = teachers[selectedIndex];
              
              // 更新表单中的导员信息
              this.setData({
                'newUser.teacherId': selectedTeacher._id,
                'newUser.teacherName': selectedTeacher.name
              });
            }
          },
          fail: (err) => {
            console.error('选择导员失败:', err);
          }
        });
      } else {
        wx.showToast({
          title: '获取教师列表失败',
          icon: 'error'
        });
      }
    }).catch(err => {
      console.error('获取教师列表失败:', err);
      wx.showToast({
        title: '获取教师列表失败',
        icon: 'error'
      });
    });
  },
  // 教师特有信息处理
  onClassesChange(e) {
    this.setData({
      'newUser.classes': e.detail.value
    });
  },
  
  onTeacherIdChange(e) {
    this.setData({
      'newUser.teacherId': e.detail.value
    });
  },
  
  // 宿管特有信息处理
  onBuildingsChange(e) {
    this.setData({
      'newUser.buildings': e.detail.value
    });
  },
  
  onWorkTimeChange(e) {
    this.setData({
      'newUser.workTime': e.detail.value
    });
  },


  onRemarkChange(e) {
    this.setData({
      'newUser.remark': e.detail.value
    });
  },

  // 保存用户
  saveUser() {
    const { newUser, isEditMode } = this.data;

    //表单验证
    if ( !newUser.phone || !newUser.name) {
      wx.showToast({
        title: '请填写完整信息',
        icon: 'error'
      });
      return;
    }
    
    // 手机号格式验证
    if (newUser.phone && !/^1[3-9]\d{9}$/.test(newUser.phone)) {
      wx.showToast({
        title: '手机号格式不正确',
        icon: 'error'
      });
      return;
    }
    
    this.setData({ saving: true });
    
    // 学生自动继承辅导员的学院
    if (newUser.role === 'student' && newUser.teacherId) {
      // 先查找辅导员信息
      wx.cloud.callFunction({
        name: 'getUserInfo',
        data: { userId: newUser.teacherId }
      }).then(res => {
        if (res.result.success && res.result.data && res.result.data.college) {
          newUser.college = res.result.data.college;
        }
        this._doSaveUser(newUser, isEditMode);
      }).catch(() => {
        this._doSaveUser(newUser, isEditMode);
      });
      return;
    }
    this._doSaveUser(newUser, isEditMode);
  },

  // 实际保存用户的逻辑
  _doSaveUser(userToSave, isEditMode) {
    this.setData({ saving: true });
    const functionName = isEditMode ? 'updateUser' : 'addUser';
    const payload = buildAccountPayload(userToSave, isEditMode);

    wx.cloud.callFunction({
      name: functionName,
      data: payload
    }).then(res => {
      this.setData({ saving: false });
      const result = res && res.result;
      if (result && result.success) {
        this.setData({ addUserVisible: false });
        this.loadUserData();
        if (!isEditMode) {
          const dialog = session.temporaryPasswordDialog(result);
          wx.showModal({
            title: dialog.title,
            content: dialog.content,
            showCancel: false,
            confirmText: '我已记录'
          });
        } else {
          wx.showToast({ title: '更新成功', icon: 'success' });
        }
      } else {
        wx.showToast({
          title: (result && (result.message || result.error)) || '操作失败',
          icon: 'none'
        });
      }
    }).catch(() => {
      this.setData({ saving: false });
      wx.showToast({
        title: '操作失败',
        icon: 'none'
      });
    });
  },

  // 确认重置密码。临时口令只由服务端生成，页面不提交自定义口令。
  confirmResetPassword() {
    const built = session.buildResetPasswordRequest(this.data.selectedUser);
    if (!built.ok) {
      wx.showToast({ title: built.message, icon: 'none' });
      return;
    }

    wx.showLoading({ title: '重置中...' });
    wx.cloud.callFunction({
      name: 'resetUserPassword',
      data: built.data
    }).then(res => {
      wx.hideLoading();
      const result = res && res.result;
      if (result && result.success) {
        this.setData({
          resetPasswordVisible: false
        });
        const dialog = session.temporaryPasswordDialog(result);
        wx.showModal({
          title: dialog.title,
          content: dialog.content,
          showCancel: false,
          confirmText: '我已记录'
        });
      } else {
        wx.showToast({
          title: (result && result.message) || '重置失败',
          icon: 'none'
        });
      }
    }).catch((error) => {
      wx.hideLoading();
      wx.showToast({
        title: session.isTimeoutError(error) ? '重置超时，请稍后重试' : '重置失败',
        icon: 'none'
      });
    });
  },

  // 加载登录历史
  loadLoginHistory(userId) {
    wx.cloud.callFunction({
      name: 'getUserLoginHistory',
      data: {
        userId
      }
    }).then(res => {
      if (res.result.success) {
        // 格式化登录历史中的时间
        const loginHistory = res.result.data.map(item => ({
          ...item,
          loginTimeFormatted: this.formatTime(item.loginTime)
        }));
        
        this.setData({
          loginHistory: loginHistory
        });
      }
    }).catch(err => {
      console.error('加载登录历史失败:', err);
    });
  },


  // 批量操作相关方法
  onBatchOperationTypeChange(e) {
    this.setData({
      batchOperationType: e.detail.value
    });
  },

  onBatchNewRoleChange(e) {
    this.setData({
      batchNewRole: e.detail.value
    });
  },

  onBatchNewDepartmentChange(e) {
    this.setData({
      batchNewDepartment: e.detail.value
    });
  },

  removeSelectedUser(e) {
    const id = e.currentTarget.dataset.id;
    const selectedUsers = this.data.selectedUsers.filter(user => user.id !== id);
    this.setData({
      selectedUsers
    });
  },

  confirmBatchOperation() {
    const { batchOperationType, selectedUsers } = this.data;
    
    if (!batchOperationType) {
      wx.showToast({
        title: '请选择操作类型',
        icon: 'error'
      });
      return;
    }

    if (!session.isSupportedBatchOperation(batchOperationType)) {
      wx.showToast({
        title: '不支持批量重置密码，请逐人重置',
        icon: 'none'
      });
      return;
    }
    
    wx.showLoading({ title: '执行中...' });
    
    wx.cloud.callFunction({
      name: 'batchOperateUsers',
      data: {
        operationType: batchOperationType,
        userIds: selectedUsers.map(user => user._id || user.id), // 使用_id或id
        newRole: this.data.batchNewRole,
        newDepartment: this.data.batchNewDepartment
      }
    }).then(res => {
      wx.hideLoading();
      if (res.result.success) {
        wx.showToast({
          title: `批量操作成功，影响${selectedUsers.length}个用户`,
          icon: 'success'
        });
        
        this.setData({
          batchOperationVisible: false,
          selectedUsers: []
        });
        
        this.loadUserData();
      } else {
        wx.showToast({
          title: res.result.error || '批量操作失败',
          icon: 'error'
        });
      }
    }).catch(err => {
      wx.hideLoading();
      console.error('批量操作失败:', err);
      wx.showToast({
        title: '批量操作失败',
        icon: 'error'
      });
    });
  },

  // 加载更多数据
  loadMoreData() {
    if (this.data.loading || !this.data.hasMore) return;
    
    this.setData({ loading: true });
    
    const { roleFilter, statusFilter, searchKeyword, activeTab, userList } = this.data;
    const page = Math.floor(userList.length / 20) + 1;
    
    wx.cloud.callFunction({
      name: 'getAdminUsersList',
      data: {
        roleFilter,
        statusFilter,
        searchKeyword,
        activeTab,
        page,
        pageSize: 20
      }
    }).then(res => {
      if (res.result.success) {
        // 转换新加载数据的角色值为中文显示
        const roleMap = this.data.roleMap || {
          'admin': '管理员',
          'teacher': '教师',
          'student': '学生'
        };
        
        const newUserList = (res.result.data.userList || []).map(user => {
          // 确保role字段存在
          if (!user.role) {
            user.role = 'student'; // 默认为学生角色
          }
          
          return {
            ...user,
            displayRole: roleMap[user.role] || user.role,
            displayStatus: displayAccountStatus(user.status),
            role: user.role
          };
        });
        
        this.setData({
          userList: [...userList, ...newUserList],
          hasMore: res.result.data.hasMore,
          loading: false
        });
      } else {
        this.setData({ loading: false });
      }
    }).catch(err => {
      console.error('加载更多数据失败:', err);
      this.setData({ loading: false });
    });
  },

  // 弹窗显示状态变化处理
  onUserDetailVisibleChange(e) {
    this.setData({
      userDetailVisible: e.detail.visible
    });
  },

  onAddUserVisibleChange(e) {
    this.setData({
      addUserVisible: e.detail.visible
    });
  },

  onLoginHistoryVisibleChange(e) {
    this.setData({
      loginHistoryVisible: e.detail.visible
    });
  },

  // 关闭弹窗方法
  closeUserDetail() {
    this.setData({
      userDetailVisible: false
    });
  },

  closeAddUser() {
    this.setData({
      addUserVisible: false
    });
  },

  closeResetPassword() {
    this.setData({
      resetPasswordVisible: false
    });
  },

  closeLoginHistory() {
    this.setData({
      loginHistoryVisible: false
    });
  },

  closeBatchOperation() {
    this.setData({
      batchOperationVisible: false
    });
  },

  // 批量导入弹窗显示状态变化处理
  onBatchImportVisibleChange(e) {
    this.setData({
      batchImportVisible: e.detail.visible
    });
  },

  // 批量关联学生弹窗显示状态变化处理
  onBatchAssociateStudentsVisibleChange(e) {
    this.setData({
      batchAssociateStudentsVisible: e.detail.visible
    });
  },

  closeBatchImport() {
    this.setData({
      batchImportVisible: false
    });
  },

  // 显示批量关联学生弹窗
  showBatchAssociateStudents() {
    this.setData({
      batchAssociateStudentsVisible: true,
      studentPhoneNumbers: ''
    });
  },

  // 关闭批量关联学生弹窗
  closeBatchAssociateStudents() {
    this.setData({
      batchAssociateStudentsVisible: false,
      studentPhoneNumbers: '',
      associateStep: 0,
      associateProgress: {
        running: false,
        current: 0,
        total: 0,
        percent: 0
      },
      dormitoryAssociateProgress: {
        running: false,
        current: 0,
        total: 0,
        percent: 0
      },
      associateCompleted: false,
      associateResult: {
        studentsCount: 0,
        dormitoriesCount: 0
      }
    });
  },

  // 学生手机号输入处理
  onStudentPhoneNumbersChange(e) {
    this.setData({
      studentPhoneNumbers: e.detail.value
    });
  },

  // 开始关联学生（步骤一）
  startAssociateStudents() {
    const { studentPhoneNumbers, selectedUser } = this.data;
    
    if (!studentPhoneNumbers) {
      wx.showToast({
        title: '请输入学生手机号',
        icon: 'error'
      });
      return;
    }
    
    // 解析手机号列表
    const phoneNumbers = studentPhoneNumbers
      .split('\n')
      .map(phone => phone.trim())
      .filter(phone => phone.length > 0);
    
    if (phoneNumbers.length === 0) {
      wx.showToast({
        title: '请输入有效的手机号',
        icon: 'error'
      });
      return;
    }
    
    // 验证手机号格式
    const invalidPhones = phoneNumbers.filter(phone => !/^1[3-9]\d{9}$/.test(phone));
    if (invalidPhones.length > 0) {
      wx.showToast({
        title: `存在无效手机号: ${invalidPhones[0]}`,
        icon: 'error'
      });
      return;
    }
    
    wx.showLoading({ title: '关联中...' });
    
    // 确保获取正确的教师ID（users表中的_id字段）
    const app = getApp();
    const appUser = (app && app.globalData && app.globalData.userInfo) ? app.globalData.userInfo : {};
    
    // 优先使用selectedUser的_id，这是users表中的真实_id
    let effectiveTeacherId = '';
    let effectiveTeacherName = '';
    
    if (selectedUser && selectedUser._id) {
      effectiveTeacherId = selectedUser._id;
      effectiveTeacherName = selectedUser.name || selectedUser.realName || '';
    } else if (appUser && appUser._id) {
      effectiveTeacherId = appUser._id;
      effectiveTeacherName = appUser.name || appUser.realName || '';
    }
    
    if (!effectiveTeacherId) {
      wx.hideLoading();
      wx.showToast({ title: '教师ID缺失，请重新选择教师', icon: 'error' });
      return;
    }
    if (!effectiveTeacherName) {
      wx.hideLoading();
      wx.showToast({ title: '教师姓名缺失，请完善教师信息', icon: 'error' });
      return;
    }
    
    // 初始化进度
    this.setData({
      associateProgress: {
        running: true,
        current: 0,
        total: phoneNumbers.length,
        percent: 0
      }
    });
    
    // 使用新的分批处理机制，每批5个学生
    const batchSize = 5;
    const totalBatches = Math.ceil(phoneNumbers.length / batchSize);
    let totalUpdated = 0;
    let failedBatches = 0;
    
    (async () => {
      try {
        for (let batchIndex = 0; batchIndex < totalBatches; batchIndex++) {
          try {
            const res = await wx.cloud.callFunction({
              name: 'batchAssociateStudents',
              data: {
                teacherId: effectiveTeacherId,
                teacherName: effectiveTeacherName,
                studentPhoneNumbers: phoneNumbers, // 传递完整列表
                batchIndex: batchIndex // 传递批次索引
              }
            });
            
            if (res.result && res.result.success) {
              totalUpdated += (res.result.updatedCount || 0);
              console.log(`第 ${batchIndex + 1}/${totalBatches} 批处理完成，更新了 ${res.result.updatedCount} 个学生`);
            } else {
              failedBatches += 1;
              console.error(`第 ${batchIndex + 1} 批处理失败:`, res.result?.error);
            }
          } catch (e) {
            console.error(`第 ${batchIndex + 1} 批处理异常:`, e);
            failedBatches += 1;
          }
          
          // 更新进度
          const current = Math.min((batchIndex + 1) * batchSize, phoneNumbers.length);
          const percent = Math.round((current / phoneNumbers.length) * 100);
          this.setData({
            associateProgress: {
              running: true,
              current: current,
              total: phoneNumbers.length,
              percent: percent
            }
          });
        }
        
        // 完成第一步，切换到第二步
        this.setData({
          associateProgress: {
            running: false,
            current: phoneNumbers.length,
            total: phoneNumbers.length,
            percent: 100
          },
          associateStep: 1,
          associateResult: {
            studentsCount: totalUpdated,
            dormitoriesCount: 0
          }
        });
        
        if (failedBatches === 0) {
          wx.showToast({ title: `成功关联${totalUpdated}个学生`, icon: 'success' });
        } else {
          wx.showToast({ title: `部分失败，成功${totalUpdated}`, icon: 'none' });
        }
      } catch (err) {
        console.error('批量关联学生失败:', err);
        wx.showToast({ title: '关联失败', icon: 'error' });
        this.setData({
          associateProgress: {
            running: false,
            current: 0,
            total: phoneNumbers.length,
            percent: 0
          }
        });
      }
    })();
  },

  // 开始关联寝室（步骤二）
  startAssociateDormitories() {
    const { selectedUser, studentPhoneNumbers } = this.data;
    
    // 确保获取正确的教师ID（users表中的_id字段）
    const app = getApp();
    const appUser = (app && app.globalData && app.globalData.userInfo) ? app.globalData.userInfo : {};
    
    // 优先使用selectedUser的_id，这是users表中的真实_id
    let effectiveTeacherId = '';
    let effectiveTeacherName = '';
    
    if (selectedUser && selectedUser._id) {
      effectiveTeacherId = selectedUser._id;
      effectiveTeacherName = selectedUser.name || selectedUser.realName || '';
    } else if (appUser && appUser._id) {
      effectiveTeacherId = appUser._id;
      effectiveTeacherName = appUser.name || appUser.realName || '';
    }
    
    if (!effectiveTeacherId || !effectiveTeacherName) {
      wx.showToast({ title: '教师信息缺失', icon: 'error' });
      return;
    }
    
    // 解析手机号列表
    const phoneNumbers = studentPhoneNumbers
      .split('\n')
      .map(phone => phone.trim())
      .filter(phone => phone.length > 0);
    
    // 初始化进度
    this.setData({
      dormitoryAssociateProgress: {
        running: true,
        current: 0,
        total: phoneNumbers.length,
        percent: 0
      }
    });
    
    // 分片处理，每批20个学生
    const chunkSize = 20;
    let totalDormitoriesUpdated = 0;
    let failedBatches = 0;
    const chunks = [];
    for (let i = 0; i < phoneNumbers.length; i += chunkSize) {
      chunks.push(phoneNumbers.slice(i, i + chunkSize));
    }
    
    (async () => {
      try {
        for (let idx = 0; idx < chunks.length; idx++) {
          const batch = chunks[idx];
          try {
            const res = await wx.cloud.callFunction({
              name: 'batchAssociateDormitories',
              data: {
                teacherId: effectiveTeacherId,
                teacherName: effectiveTeacherName,
                studentPhoneNumbers: batch
              }
            });
            if (res.result && res.result.success) {
              totalDormitoriesUpdated += (res.result.updatedDormitoriesCount || 0);
            } else {
              failedBatches += 1;
            }
          } catch (e) {
            console.error('批量关联寝室-分片失败:', e);
            failedBatches += 1;
          }
          
          // 更新进度
          const current = Math.min((idx + 1) * chunkSize, phoneNumbers.length);
          const percent = Math.round((current / phoneNumbers.length) * 100);
          this.setData({
            dormitoryAssociateProgress: {
              running: true,
              current: current,
              total: phoneNumbers.length,
              percent: percent
            }
          });
        }
        
        // 完成关联
        this.setData({
          dormitoryAssociateProgress: {
            running: false,
            current: phoneNumbers.length,
            total: phoneNumbers.length,
            percent: 100
          },
          associateCompleted: true,
          associateResult: {
            studentsCount: this.data.associateResult.studentsCount,
            dormitoriesCount: totalDormitoriesUpdated
          }
        });
        
        if (failedBatches === 0) {
          wx.showToast({ title: `成功关联${totalDormitoriesUpdated}个寝室`, icon: 'success' });
        } else {
          wx.showToast({ title: `部分失败，成功${totalDormitoriesUpdated}`, icon: 'none' });
        }
      } catch (err) {
        console.error('批量关联寝室失败:', err);
        wx.showToast({ title: '关联寝室失败', icon: 'error' });
        this.setData({
          dormitoryAssociateProgress: {
            running: false,
            current: 0,
            total: phoneNumbers.length,
            percent: 0
          }
        });
      }
    })();
  },

  // 显示批量导入弹窗
  showBatchImport() {
    this.setData({
      batchImportVisible: true,
      importStep: 0,
      importFiles: [],
      importPreviewData: []
    });
  },

  // 关闭批量导入弹窗
  closeBatchImport() {
    this.setData({
      batchImportVisible: false,
      importStep: 0,
      importFiles: [],
      importPreviewData: [],
      importProgress: { total: 0, current: 0, percent: 0, running: false },
      importResult: { importedCount: 0, errorCount: 0 },
      dormitorySyncProgress: { total: 0, current: 0, percent: 0, running: false, currentBatch: 0 },
      dormitorySyncResult: null
    });
  },


  // 开始寝室关联
  startDormitorySync() {
    this.setData({
      dormitorySyncProgress: { total: 0, current: 0, percent: 0, running: true, currentBatch: 0 },
      dormitorySyncResult: null
    });

    // 调用寝室关联云函数
    this.syncDormitoriesData();
  },

  // 同步寝室数据
  async syncDormitoriesData() {
    try {
      wx.showLoading({ title: '正在关联寝室...' });
      
      let offset = 0;
      const limit = 20;
      let totalStudents = 0;
      let currentBatch = 0;
      let hasMore = true;
      
      // 初始化进度
      this.setData({
        dormitorySyncProgress: { 
          total: 0, 
          current: 0, 
          percent: 0, 
          running: true, 
          currentBatch: 0 
        }
      });
      
      while (hasMore) {
        currentBatch++;
        
        // 更新进度显示
        this.setData({
          dormitorySyncProgress: { 
            total: totalStudents, 
            current: offset, 
            percent: totalStudents > 0 ? Math.round((offset / totalStudents) * 100) : 0, 
            running: true, 
            currentBatch: currentBatch 
          }
        });
        
        console.log(`开始处理第 ${currentBatch} 批，offset: ${offset}, limit: ${limit}`);
        
        const result = await wx.cloud.callFunction({
          name: 'batchDormitorySync',
          data: { offset, limit }
        });

        if (result.result && result.result.success) {
          totalStudents = result.result.total || totalStudents;
          hasMore = result.result.hasMore || false;
          offset = result.result.nextOffset || (offset + limit);
          
          console.log(`第 ${currentBatch} 批完成`);
          
          // 批次间稍作延迟，避免请求过于频繁
          if (hasMore) {
            await new Promise(resolve => setTimeout(resolve, 200));
          }
        } else {
          throw new Error(result.result?.message || '寝室关联失败');
        }
      }

      wx.hideLoading();

      // 设置最终结果
      this.setData({
        dormitorySyncResult: {
          success: true,
          message: '学生寝室信息已关联完成'
        },
        dormitorySyncProgress: { 
          total: totalStudents, 
          current: totalStudents, 
          percent: 100, 
          running: false, 
          currentBatch: currentBatch 
        }
      });
      
      wx.showToast({
        title: '寝室关联完成！',
        icon: 'success'
      });
      
    } catch (error) {
      wx.hideLoading();
      console.error('寝室关联失败:', error);
      
      this.setData({
        dormitorySyncResult: {
          success: false,
          message: '寝室关联失败：' + error.message
        },
        dormitorySyncProgress: { total: 0, current: 0, percent: 0, running: false, currentBatch: 0 }
      });
      
      wx.showToast({
        title: '寝室关联失败',
        icon: 'error'
      });
    }
  },

  // 完成批量导入
  completeBatchImport() {
    this.closeBatchImport();
    wx.showModal({
      title: '批量导入完成',
      content: session.IMPORT_LOGIN_HINT,
      showCancel: false
    });
  },

  // 选择导入文件
  onSelectImportFile() {
    wx.chooseMessageFile({
      count: 1,
      type: 'file',
      extension: ['xlsx', 'xls', 'csv'],
      success: (res) => {
        const tempFilePath = res.tempFiles[0].path;
        const fileName = res.tempFiles[0].name;
        
        this.setData({
          importFiles: [{
            path: tempFilePath,
            name: fileName
          }]
        });
        
        // 解析文件并预览数据
        this.parseImportFile(tempFilePath);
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

  // 下载学生导入Excel模板
  downloadStudentTemplate() {
    wx.showLoading({ title: '生成模板中...' });
    
    // 调用云函数生成学生导入Excel模板
    wx.cloud.callFunction({
      name: 'generateStudentImportTemplate',
      data: {
        type: 'student'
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
                  console.log('学生导入模板文件打开成功');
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
      console.error('生成学生导入Excel模板失败:', err);
      wx.showToast({
        title: '生成模板失败: ' + err.message,
        icon: 'error'
      });
    });
  },

  // 解析导入文件
  parseImportFile(filePath) {
    wx.showLoading({ title: '解析文件中...' });
    
    // 读取文件内容
    wx.getFileSystemManager().readFile({
      filePath: filePath,
      success: (res) => {
        // 将文件内容转换为base64
        const base64Data = wx.arrayBufferToBase64(res.data);
        
        // 调用云函数解析文件
        wx.cloud.callFunction({
          name: 'batchImportUsers',
          data: {
            fileData: base64Data,
            parseOnly: true // 只解析不导入
          }
        }).then(parseRes => {
          wx.hideLoading();
          
          if (parseRes.result.success) {
            this.setData({
              importPreviewData: parseRes.result.data,
              importStep: 1,
              importTotal: parseRes.result.total,
              isPreview: parseRes.result.isPreview || false,
              previewCount: parseRes.result.previewCount || 0
            });
            
            // 如果是预览数据，显示提示
            if (parseRes.result.isPreview) {
              wx.showToast({
                title: `文件较大，仅显示前${parseRes.result.previewCount}条数据预览`,
                icon: 'none',
                duration: 3000
              });
            }
          } else {
            wx.showToast({
              title: parseRes.result.error || '解析文件失败',
              icon: 'error'
            });
          }
        }).catch(parseErr => {
          wx.hideLoading();
          console.error('解析文件失败:', parseErr);
          wx.showToast({
            title: '解析文件失败',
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

  // 确认导入
  confirmImport() {
    if (this.data.importFiles.length === 0) {
      wx.showToast({
        title: '请先选择文件',
        icon: 'error'
      });
      return;
    }
    
    wx.showLoading({ title: '导入中...' });
    
    const filePath = this.data.importFiles[0].path;
    
    // 读取文件内容
    wx.getFileSystemManager().readFile({
      filePath: filePath,
      success: (res) => {
        // 将文件内容转换为base64
        const base64Data = wx.arrayBufferToBase64(res.data);
        
        // 获取当前用户信息
        (async () => {
          try {
            // 先获取总行数
            const totalRes = await wx.cloud.callFunction({
              name: 'batchImportUsers',
              data: { fileData: base64Data, dryRun: true }
            });
            const total = (totalRes && totalRes.result && totalRes.result.total) || 0;
            if (!total) {
              wx.hideLoading();
              wx.showToast({ title: '文件中没有数据', icon: 'error' });
              return;
            }

            // 分片导入
            const batchSize = 20;
            let imported = 0;
            let failed = 0;
            let errors = [];
            this.setData({ importProgress: { total, current: 0, percent: 0, running: true } });

            for (let offset = 0; offset < total;) {
              const limit = Math.min(batchSize, total - offset);
              wx.showLoading({ title: `导入中 ${offset + 1}-${offset + limit}` });
              const callOnce = async () => {
                return await wx.cloud.callFunction({
                  name: 'batchImportUsers',
                  data: {
                    fileData: base64Data,
                    offset,
                    limit
                  }
                });
              };
              try {
                // 简单重试机制：最多重试2次，每次间隔200ms
                let r;
                for (let attempt = 0; attempt < 3; attempt++) {
                  try {
                    r = await callOnce();
                    break;
                  } catch (e) {
                    if (attempt === 2) throw e;
                    await new Promise(res2 => setTimeout(res2, 200));
                  }
                }
                if (r.result && r.result.success) {
                  imported += r.result.importedCount || 0;
                  failed += r.result.errorCount || 0;
                  if (Array.isArray(r.result.errors) && r.result.errors.length) {
                    errors = errors.concat(r.result.errors.slice(0, 5));
                  }
                  const end = (r.result.slice && typeof r.result.slice.end === 'number') ? r.result.slice.end : (offset + limit);
                  offset = end;
                  const progressed = Math.min(end, total);
                  const percent = Math.round((progressed / total) * 100);
                  this.setData({ importProgress: { total, current: progressed, percent, running: true } });
                } else {
                  failed += limit;
                  offset += limit;
                  const progressed = Math.min(offset, total);
                  const percent = Math.round((progressed / total) * 100);
                  this.setData({ importProgress: { total, current: progressed, percent, running: true } });
                }
                // 片间间隔，减轻抖动
                await new Promise(res2 => setTimeout(res2, 100));
              } catch (e) {
                console.error('分片导入失败:', e);
                failed += limit;
                offset += limit;
                const progressed = Math.min(offset, total);
                const percent = Math.round((progressed / total) * 100);
                this.setData({ importProgress: { total, current: progressed, percent, running: true } });
                await new Promise(res2 => setTimeout(res2, 100));
              }
            }

            wx.hideLoading();
            this.setData({ 
              importProgress: { total: 0, current: 0, percent: 0, running: false },
              importResult: { importedCount: imported, errorCount: failed }
            });
            
            if (imported > 0) {
              this.setData({ importStep: 2 });
              wx.showModal({
                title: '导入完成',
                content: `成功 ${imported} 人，失败 ${failed} 人。${session.IMPORT_LOGIN_HINT}`,
                showCancel: false
              });
              this.loadUserData();
            } else {
              const detail = errors.length ? `\n示例错误：${errors.map(e => `第${e.row}行:${e.error}`).join('；')}` : '';
              wx.showModal({
                title: '导入失败',
                content: `没有成功导入任何用户${detail}`,
                showCancel: false,
                confirmText: '确定'
              });
            }
          } catch (e) {
            wx.hideLoading();
            console.error('导入失败:', e);
            wx.showToast({ title: '导入失败', icon: 'error' });
            this.setData({ importProgress: { total: 0, current: 0, percent: 0, running: false } });
          }
        })();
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
  }
});

module.exports = {
  ADD_ACCOUNT_FIELDS,
  UPDATE_ACCOUNT_FIELDS,
  blankUser,
  buildAccountPayload,
  displayAccountStatus
};
