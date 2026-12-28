// pages/teacher/dormitory-detail/dormitory-detail.js
const app = getApp();

Page({
  data: {
    dormitory: {}, // 寝室详情
    inspectionRecords: [], // 查寝记录
    loading: true,
    userRole: '', // 用户角色
    userDetailVisible: false, // 用户详情弹窗
    selectedUser: null, // 选中的用户信息
    canManageStudent: false, // 是否可以管理学生
    currentUserInfo: null, // 当前用户信息
    roleMap: {
      'super_admin': '超级管理员',
      'admin': '管理员',
      'teacher': '教师',
      'student': '学生'
    }
  },

  onLoad: function(options) {
    // 获取用户角色
    this.getUserRole();
    
    // 支持通过id或dormitoryNumber参数跳转
    const dormitoryId = options.id || options.dormitoryNumber;
    
    if (dormitoryId) {
      this.loadDormitoryDetail(dormitoryId);
    } else {
      wx.showToast({
        title: '参数错误',
        icon: 'error'
      });
      setTimeout(() => {
        wx.navigateBack();
      }, 1500);
    }
  },

  // 获取用户角色
  getUserRole: function() {
    const userInfo = app.globalData.userInfo;
    if (userInfo) {
      this.setData({
        userRole: userInfo.role || 'teacher',
        currentUserInfo: userInfo
      });
    } else {
      // 尝试从本地存储获取
      const storedUserInfo = wx.getStorageSync('userInfo');
      if (storedUserInfo && storedUserInfo.role) {
        this.setData({
          userRole: storedUserInfo.role,
          currentUserInfo: storedUserInfo
        });
      } else {
        this.setData({
          userRole: 'teacher', // 默认为教师
          currentUserInfo: null
        });
      }
    }
  },

  // 加载寝室详情
  loadDormitoryDetail: function(dormitoryId) {
    this.setData({ loading: true });
    
    console.log('🔍 开始加载寝室详情，dormitoryId:', dormitoryId);
    
    // 调用云函数获取寝室详情
    wx.cloud.callFunction({
      name: 'getDormitoryDetail',
      data: { dormitoryId },
      success: res => {
        console.log('📥 寝室详情云函数返回结果', JSON.stringify(res, null, 2));
        
        if (res.result && res.result.data) {
          console.log('✅ 寝室详情获取成功:', JSON.stringify(res.result.data, null, 2));
          
          // 处理寝室详情数据，确保字段一致性
          const dormitoryData = res.result.data;
          
          const processedDormitory = {
            ...dormitoryData,
            // 确保基本字段存在
            number: dormitoryData.number || dormitoryData._id || '',
            building: dormitoryData.building || '',
            floor: dormitoryData.floor || '',
            capacity: dormitoryData.capacity || 4,
            occupied: dormitoryData.occupied || dormitoryData.members?.length || 0,
            counselor: dormitoryData.counselor || '未分配',
            status: dormitoryData.status || 'normal',
            tags: dormitoryData.tags || [],
            // 确保成员信息字段存在
            members: dormitoryData.members || dormitoryData.students || [],
            // 确保整改状态字段存在
            hasUnresolvedIssues: dormitoryData.hasUnresolvedIssues || false,
            rectificationStatus: dormitoryData.rectificationStatus || null
          };
          
          this.setData({
            dormitory: processedDormitory,
            loading: false
          });
          
          // 加载该寝室的标签信息
          this.loadDormitoryTags(dormitoryId);
          
          // 加载该寝室的查寝记录
          this.loadInspectionRecords(dormitoryId);
        } else {
          console.error('❌ 寝室详情获取失败:', res.result);
          wx.showToast({
            title: '寝室信息获取失败',
            icon: 'error'
          });
          setTimeout(() => {
            wx.navigateBack();
          }, 1500);
        }
      },
      fail: err => {
        console.error('❌ 获取寝室详情失败', err);
        wx.showToast({
          title: '网络错误',
          icon: 'error'
        });
        this.setData({ loading: false });
      }
    });
  },

  // 加载寝室标签信息
  loadDormitoryTags: function(dormitoryId) {
    console.log('🔍 开始加载寝室标签信息，dormitoryId:', dormitoryId);
    
    wx.cloud.callFunction({
      name: 'getDormitoryTags',
      data: {
        dormitoryNumbers: [dormitoryId]
      },
      success: res => {
        console.log('📥 寝室标签云函数返回结果', res);
        
        if (res.result && res.result.success) {
          const dormitoryTagsMap = res.result.data;
          const dormitoryTags = dormitoryTagsMap[dormitoryId] || [];
          
          console.log('✅ 寝室标签获取成功（去重前）:', dormitoryTags);
          
          // 对标签进行去重处理
          const uniqueTags = this.deduplicateTags(dormitoryTags);
          
          console.log('✅ 寝室标签去重后:', uniqueTags);
          
          // 更新寝室数据中的标签信息
          this.setData({
            'dormitory.dormitoryTags': uniqueTags
          });
        } else {
          console.error('❌ 寝室标签获取失败:', res.result);
        }
      },
      fail: err => {
        console.error('❌ 寝室标签云函数调用失败:', err);
      }
    });
  },

  // 标签去重方法
  deduplicateTags: function(tags) {
    if (!tags || !Array.isArray(tags)) {
      return [];
    }
    
    console.log('🔍 开始标签去重处理，原始标签数量:', tags.length);
    
    // 使用Map来去重，以标签名称为key
    const tagMap = new Map();
    
    tags.forEach(tag => {
      if (tag && tag.name) {
        // 如果标签名称已存在，保留最新的（或第一个）
        if (!tagMap.has(tag.name)) {
          tagMap.set(tag.name, tag);
          console.log('✅ 添加标签:', tag.name);
        } else {
          console.log('🔄 跳过重复标签:', tag.name);
        }
      }
    });
    
    // 将Map转换为数组
    const uniqueTags = Array.from(tagMap.values());
    
    console.log('✅ 标签去重完成，去重后数量:', uniqueTags.length);
    console.log('✅ 去重后的标签列表:', uniqueTags.map(tag => tag.name));
    
    return uniqueTags;
  },

  // 加载查寝记录
  loadInspectionRecords: function(dormitoryNumber) {
    console.log('🔍 开始加载查寝记录，寝室号:', dormitoryNumber);
    const { callPageData } = require('../../../utils/page-data');

    callPageData('teacherDormitoryInspections', {
      dormitoryNumber: dormitoryNumber
    }).then(data => {
      const studentNames = data.studentNames || [];
      const res = { data: data.records || [] };
      console.log('🔍 寝室学生姓名列表:', studentNames);
      console.log('📥 查寝记录结果:', JSON.stringify(res, null, 2));

          if (res.data && res.data.length > 0) {
            console.log('✅ 查寝记录获取成功，记录数:', res.data.length);
            
            // 过滤出学生姓名有交集的检查记录
            const filteredRecords = res.data.filter(record => {
              if (!record.studentNames || !Array.isArray(record.studentNames) || record.studentNames.length === 0) {
                return false; // 没有学生姓名信息的记录不显示
              }
              
              // 检查是否有学生姓名交集
              const hasCommonStudent = record.studentNames.some(inspectionStudentName => 
                studentNames.includes(inspectionStudentName)
              );
              
              console.log('🔍 检查记录学生姓名:', record.studentNames, '寝室学生姓名:', studentNames, '有交集:', hasCommonStudent);
              return hasCommonStudent;
            });
            
            console.log('✅ 过滤后的查寝记录数:', filteredRecords.length);
            
            if (filteredRecords.length > 0) {
              // 处理查寝记录数据
              const processedRecords = filteredRecords.map(record => {
                console.log('🔍 处理查寝记录:', record);
                
                // 评分制移除：统一显示"已检查"，颜色使用默认
                let result = '已检查';
                let resultColor = 'primary';
                
                const processedRecord = {
                  id: record._id,
                  date: record.inspectionTime ? this.formatDate(record.inspectionTime) : '未知时间',
                  inspector: record.inspector || '系统',
                  result: result,
                  resultColor: resultColor,
                  problems: record.issues ? record.issues.map(issue => ({
                    name: issue.name || issue.description,
                    severity: issue.severity || 'danger'
                  })).filter(issue => issue.name) : [],
                  status: record.status || 'completed',
                  type: record.type || 'routine'
                };
                console.log('✅ 处理后的记录:', processedRecord);
                return processedRecord;
              });
              
              console.log('🔍 最终设置的查寝记录数据:', processedRecords);
              this.setData({
                inspectionRecords: processedRecords
              });
              console.log('✅ 查寝记录数据设置完成，当前数据', this.data.inspectionRecords);
            } else {
              console.log('📊 没有找到匹配学生姓名的查寝记录');
              this.setData({
                inspectionRecords: []
              });
            }
          } else {
            console.log('📊 没有找到查寝记录');
            this.setData({
              inspectionRecords: []
            });
          }
        })
        .catch(err => {
          console.error('❌ 获取查寝记录失败', err);
          this.loadInspectionRecordsFallback(dormitoryNumber, []);
        });
  },

  // 获取寝室学生姓名列表
  getDormitoryStudents: function(dormitoryNumber) {
    const { callPageData } = require('../../../utils/page-data');
    console.log('🔍 获取寝室学生信息，寝室号:', dormitoryNumber);
    return callPageData('teacherDormitoryInspections', {
      dormitoryNumber: dormitoryNumber
    }).then(data => {
      const studentNames = data.studentNames || [];
      console.log('✅ 获取到寝室学生姓名:', studentNames);
      return studentNames;
    });
  },

  // 备选方案：使用getTeacherInspections获取查寝记录
  loadInspectionRecordsFallback: function(dormitoryNumber, studentNames = []) {
    console.log('🔍 使用备选方案加载查寝记录，寝室号:', dormitoryNumber, '学生姓名:', studentNames);
    
    wx.cloud.callFunction({
      name: 'getTeacherInspections',
      data: { 
        limit: 100 // 获取更多记录以便筛选
      },
      success: res => {
        console.log('📥 备选方案云函数返回结果:', JSON.stringify(res, null, 2));
        
        if (res.result && res.result.data) {
          // 筛选出指定寝室的记录
          let filteredRecords = res.result.data.filter(record => 
            record.dormitoryNumber === dormitoryNumber
          );
          
          // 如果有学生姓名列表，进一步过滤
          if (studentNames.length > 0) {
            filteredRecords = filteredRecords.filter(record => {
              if (!record.studentNames || !Array.isArray(record.studentNames) || record.studentNames.length === 0) {
                return false; // 没有学生姓名信息的记录不显示
              }
              
              // 检查是否有学生姓名交集
              const hasCommonStudent = record.studentNames.some(inspectionStudentName => 
                studentNames.includes(inspectionStudentName)
              );
              
              console.log('🔍 备选方案：检查记录学生姓名:', record.studentNames, '寝室学生姓名:', studentNames, '有交集:', hasCommonStudent);
              return hasCommonStudent;
            });
          }
          
          console.log('✅ 备选方案筛选结果，记录数:', filteredRecords.length);
          
          // 处理查寝记录数据
          const processedRecords = filteredRecords.map(record => {
            console.log('🔍 处理备选记录:', record);
            
            // 根据整改状态显示标签
            let result = '正常';
            let resultColor = 'success';
            
            // 如果有问题且未整改通过，显示待整改
            if (record.issues && record.issues.length > 0) {
              if (record.rectificationStatus === true) {
                result = '正常';
                resultColor = 'success';
              } else {
                result = '待整改';
                resultColor = 'warning';
              }
            }
            
            return {
              id: record._id,
              date: record.inspectionTime ? this.formatDate(record.inspectionTime) : '未知时间',
              inspector: record.inspectorName || record.inspector || '系统',
              // 移除分数字段
              result: result,
              resultColor: resultColor,
              problems: record.issues ? record.issues.map(issue => issue.name || issue.description).filter(Boolean) : [],
              status: record.status || 'completed',
              type: record.type || 'routine'
            };
          });
          
          this.setData({
            inspectionRecords: processedRecords
          });
          console.log('✅ 备选方案查寝记录数据设置完成');
        } else {
          console.error('❌ 备选方案也失败:', res.result);
        }
      },
      fail: err => {
        console.error('❌ 备选方案获取查寝记录失败:', err);
      }
    });
  },

  // 格式化日期
  formatDate: function(date) {
    if (!date) return '未知时间';
    
    try {
      const d = new Date(date);
      const year = d.getFullYear();
      const month = String(d.getMonth() + 1).padStart(2, '0');
      const day = String(d.getDate()).padStart(2, '0');
      const hours = String(d.getHours()).padStart(2, '0');
      const minutes = String(d.getMinutes()).padStart(2, '0');
      
      return `${year}-${month}-${day} ${hours}:${minutes}`;
    } catch (error) {
      console.error('日期格式化失败:', error);
      return '时间格式错误';
    }
  },

  // 格式化时间（用于学生信息显示）
  formatTime: function(date) {
    if (!date) return '未知时间';
    
    try {
      const d = new Date(date);
      const year = d.getFullYear();
      const month = String(d.getMonth() + 1).padStart(2, '0');
      const day = String(d.getDate()).padStart(2, '0');
      const hours = String(d.getHours()).padStart(2, '0');
      const minutes = String(d.getMinutes()).padStart(2, '0');
      
      return `${year}-${month}-${day} ${hours}:${minutes}`;
    } catch (error) {
      console.error('时间格式化失败:', error);
      return '时间格式错误';
    }
  },

  // 查看学生详情
  viewStudentDetail: function(e) {
    const student = e.currentTarget.dataset.student;
    
    if (!student) {
      console.error('❌ 学生数据为空');
      wx.showToast({
        title: '学生数据错误',
        icon: 'error'
      });
      return;
    }
    
    console.log('🔍 准备调用getUserInfo，studentId:', student.id || student._id);
    
    // 调用getUserInfo云函数获取完整用户信息
    wx.cloud.callFunction({
      name: 'getUserInfo',
      data: {
        userId: student.id || student._id,
        name: student.name
      }
    }).then(res => {
      console.log('🔍 getUserInfo 返回结果:', res.result);
      if (res.result.success) {
        console.log('🔍 设置用户详情数据:', res.result.data);
        
        // 格式化用户数据中的时间字段
        const userData = {
          ...res.result.data,
          createTimeFormatted: this.formatTime(res.result.data.createTime),
          lastLoginFormatted: this.formatTime(res.result.data.lastLogin),
          updateTimeFormatted: this.formatTime(res.result.data.updateTime)
        };
        
        // 确保selectedUser包含_id字段
        const selectedUserData = {
          ...userData,
          _id: userData.id || userData._id || student.id || student._id
        };
        
        // 检查是否可以管理学生
        const canManage = this.checkStudentManagementPermission(selectedUserData);
        
        this.setData({
          selectedUser: selectedUserData,
          userDetailVisible: true,
          canManageStudent: canManage
        });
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

  // 检查学生管理权限
  checkStudentManagementPermission: function(student) {
    // 如果不是管理员，不能管理学生
    if (this.data.userRole !== 'admin') {
      return false;
    }
    
    // 如果没有当前用户信息，不能管理学生
    if (!this.data.currentUserInfo) {
      return false;
    }
    
    // 如果学生没有辅导员信息，不能管理学生
    if (!student.teacherName || student.teacherName === '未分配') {
      return false;
    }
    
    // 如果学生的辅导员和当前用户不是同一个人，不能管理学生
    const currentUserName = this.data.currentUserInfo.realName || this.data.currentUserInfo.name;
    if (student.teacherName !== currentUserName) {
      return false;
    }
    
    return true;
  },

  // 关闭用户详情弹窗
  onUserDetailVisibleChange: function(e) {
    if (e.detail.visible === false) {
      this.setData({
        userDetailVisible: false,
        selectedUser: null
      });
    }
  },

  // 点击关闭按钮关闭弹窗
  closeUserDetail: function() {
    this.setData({
      userDetailVisible: false,
      selectedUser: null
    });
  },

  // 查看学生管理（管理员专用）
  viewStudentManagement: function() {
    if (this.data.selectedUser && this.data.canManageStudent) {
      // 跳转到学生管理页面
      wx.navigateTo({
        url: `/pages/admin/students/students?action=viewStudent&studentId=${this.data.selectedUser._id}`
      });
      // 关闭弹窗
      this.setData({
        userDetailVisible: false,
        selectedUser: null
      });
    } else {
      wx.showToast({
        title: '无权限管理该学生',
        icon: 'none'
      });
    }
  },

  // 查看查寝详情
  viewInspectionDetail: function(e) {
    const record = e.currentTarget.dataset.record;
    
    // 根据记录类型跳转到不同页面
    if (record.type === 'import') {
      // 超管导入的记录
      wx.navigateTo({
        url: `/pages/teacher/inspection-detail/inspection-detail?id=${record.id}`
      });
    } else {
      // 辅导员检查的记录
      if (record.score < 90 && (record.status === 'rectifying' || record.status === 'unrectified')) {
        // 分数<90且需要整改的记录
        wx.navigateTo({
          url: `/pages/teacher/inspection-detail/inspection-detail?id=${record.id}`
        });
      } else {
        // 分数>=90或正常的检查记录
        wx.navigateTo({
          url: `/pages/teacher/inspection-detail/inspection-detail?id=${record.id}`
        });
      }
    }
  },

  // 返回上一页
  goBack: function() {
    wx.navigateBack();
  },

  onPullDownRefresh: function() {
    if (this.data.dormitory && this.data.dormitory._id) {
      this.loadDormitoryDetail(this.data.dormitory._id);
      setTimeout(() => {
        wx.stopPullDownRefresh();
      }, 1000);
    } else {
      wx.stopPullDownRefresh();
    }
  },

  onShareAppMessage: function() {
    return {
      title: `寝室详情 - ${this.data.dormitory.number || ''}`,
      path: `/pages/teacher/dormitory-detail/dormitory-detail?id=${this.data.dormitory._id || ''}`
    };
  }
});