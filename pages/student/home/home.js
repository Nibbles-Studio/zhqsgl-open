// pages/student/home/home.js - TDesign规范版
const app = getApp();
const session = require('../../../utils/session');
const { appName } = require('../../../config/app-info');

Page({
  data: {
    appName,
    userInfo: {},
    // 学生干部任务提醒
    isStudentCadre: false,
    pendingTaskCount: 0,
    // 寝室信息
    dormitoryInfo: {
      number: '',
      building: '',
      status: 'good',
      statusText: '正常'
    },
    members: [],
    inspections: [],
    rectifications: []
  },

  onLoad() {
    this._alive = true;
    this._skipShow = true;
    return this.bootstrap();
  },

  onShow() {
    if (this._skipShow) {
      this._skipShow = false;
      return;
    }
    const currentTime = Date.now();
    if (currentTime - (this.lastRefreshTime || 0) > 30000 || this.data.members.length === 0) {
      this.lastRefreshTime = currentTime;
      this.bootstrap();
    }
  },

  onUnload() {
    this._alive = false;
    this._gen = (this._gen || 0) + 1;
  },

  onPullDownRefresh() {
    this.bootstrap();
    wx.stopPullDownRefresh();
  },

  bootstrap() {
    if (this._boot) return this._boot;
    const gen = (this._gen || 0) + 1;
    this._gen = gen;
    this._boot = this._loadScoped(gen).finally(() => {
      this._boot = null;
    });
    return this._boot;
  },

  displayUser(user) {
    const safe = session.toPublicUser(user) || {};
    return Object.assign({}, safe, {
      name: safe.name || safe.realName || '同学',
      studentId: safe.studentId || '学号未设置',
      dormitoryNumber: safe.dormitoryNumber || safe.dormitory || '未分配寝室',
      college: safe.college || safe.department || '未设置学院'
    });
  },

  async _loadScoped(gen) {
    const actor = await session.requireRole(app, 'student');
    if (this._alive === false || gen !== this._gen || !actor) return;
    const userInfo = this.displayUser(actor);
    this.setData({
      userInfo,
      isStudentCadre: !!(userInfo.isStudentCadre || userInfo.role === 'student_cadre')
    });
    this.lastRefreshTime = Date.now();
    await Promise.all([
      this.loadDormitoryData(gen),
      this.loadPendingTasks(gen)
    ]);
  },

  loadPendingTasks(gen) {
    if (!this.data.isStudentCadre) {
      this.setData({ pendingTaskCount: 0 });
      return Promise.resolve();
    }
    return wx.cloud.callFunction({
      name: 'getStudentInspectionTasks',
      data: {}
    }).then((res) => {
      if (this._alive === false || gen !== this._gen) return;
      const tasks = res.result && res.result.success && Array.isArray(res.result.data) ? res.result.data : [];
      this.setData({ pendingTaskCount: tasks.length });
    }).catch(() => {
      if (this._alive === false || gen !== this._gen) return;
      this.setData({ pendingTaskCount: 0 });
    });
  },


  // 加载寝室数据（优化版本 - 合并寝室信息和成员信息查询）
  loadDormitoryData(gen) {
    return wx.cloud.callFunction({
      name: 'getDormitoryInfo',
      data: {
        includeMembers: true
      }
    }).then((dormitoryRes) => {
       if (this._alive === false || gen !== this._gen) return;
       
       // 处理寝室信息
       if (dormitoryRes.result && dormitoryRes.result.success) {
         const data = dormitoryRes.result.data || {};
         
         // 处理检查记录，基于最新检查记录确定状态
         const inspections = data.inspections || [];
         const latestInspection = inspections.length > 0 ? inspections[0] : null;
         
         // 根据最新检查记录确定寝室状态
         let status = 'good';
         let statusText = '正常';
         
         if (latestInspection) {
           const issues = latestInspection.issues || latestInspection.problemTags || [];
           const hasIssues = Array.isArray(issues) && issues.length > 0;
           const approved = latestInspection.rectificationStatus === 'approved';
           const hasUnresolvedIssues = hasIssues && !approved;
           
           if (hasUnresolvedIssues) {
             // 检查是否有严重问题（danger）或一般问题（warning）
             const hasDangerIssues = issues.some(issue => 
               (typeof issue === 'object' && issue.severity === 'danger') ||
               (typeof issue === 'string' && issue.includes('违规'))
             );
             
             if (hasDangerIssues) {
               status = 'danger';
               statusText = '违规';
             } else {
               status = 'warning';
               statusText = '警告';
             }
           } else {
             status = 'good';
             statusText = '正常';
           }
         }
         
         const dormitoryInfo = {
           number: data.number || data.dormitory?.roomNumber || '',
           building: data.building || data.dormitory?.buildingName || '',
           college: data.college || '未设置学院',
           status: status,
           statusText: statusText,
           averageScore: data.averageScore || 0,
           lastInspectionDate: data.lastInspectionDate || '未知日期',
           inspectionCount: inspections.length || 0,
           problemCount: data.problemCount || 0,
           inspections: this.processInspectionsForDisplay(inspections),
           rectifications: this.generateRectificationsFromInspections(inspections)
         };
         
         this.setData({
           dormitoryInfo: dormitoryInfo,
           members: data.members || []  // 直接设置成员信息
         });
         
         // 如果寝室信息包含学院信息，更新用户信息
         if (data.college || data.number || data.building) {
           const updatedUserInfo = {
             ...this.data.userInfo,
             dormitoryNumber: data.number || this.data.userInfo.dormitoryNumber,
             building: data.building || this.data.userInfo.building,
             college: data.college || this.data.userInfo.college
           };
           
           this.setData({
             userInfo: updatedUserInfo
           });
         }
       }
     }).catch(() => {
       if (this._alive === false || gen !== this._gen) return;
       wx.showToast({
         title: '加载数据失败',
         icon: 'none'
       });
     });
   },

  
  


  // 处理检查记录用于显示
  processInspectionsForDisplay(inspections) {
    if (!inspections || !Array.isArray(inspections)) {
      return [];
    }
    
    return inspections.map(inspection => {
      // 判断是否有问题
      const hasIssues = (inspection.issues && inspection.issues.length > 0) || 
                       (inspection.problemTags && inspection.problemTags.length > 0);

      const inspectorDisplay = this.getInspectorLabelForList(inspection);
      
      // 根据整改状态确定显示状态
      let statusText = '检查通过';
      let statusTheme = 'success';
      
      if (hasIssues) {
        if (inspection.rectificationStatus === 'approved') {
          statusText = '已整改';
          statusTheme = 'success';
        } else if (inspection.rectificationStatus === 'completed') {
          statusText = '待审核';
          statusTheme = 'primary';
        } else if (inspection.rectificationStatus === 'rejected') {
          statusText = '整改被驳回';
          statusTheme = 'danger';
        } else {
          statusText = '待整改';
          statusTheme = 'warning';
        }
      }
      
      return {
        ...inspection,
        hasIssues,
        statusText,
        statusTheme,
        inspectorDisplay,
        title: inspectorDisplay
      };
    });
  },

  // 基于检查记录生成整改通知
  generateRectificationsFromInspections(inspections) {
    if (!inspections || !Array.isArray(inspections)) {
      return [];
    }
    
    // 从检查记录中筛选出需要整改的记录
    return inspections
      .filter(inspection => {
        // 判断是否有问题
        const hasIssues = (inspection.issues && inspection.issues.length > 0) || 
                         (inspection.problemTags && inspection.problemTags.length > 0);
        
        // 只显示有问题的检查记录，且未完成整改的
        return hasIssues && inspection.rectificationStatus !== 'approved';
      })
      .map(inspection => {
        // 处理整改通知的显示状态
        let statusText = '待整改';
        let statusTheme = 'warning';

        const inspectorDisplay = this.getInspectorLabelForList(inspection);
        
        if (inspection.rectificationStatus === 'completed') {
          statusText = '待审核';
          statusTheme = 'primary';
        } else if (inspection.rectificationStatus === 'rejected') {
          statusText = '整改被驳回';
          statusTheme = 'danger';
        } else if (inspection.rectificationStatus === 'pending' || !inspection.rectificationStatus) {
          statusText = '待整改';
          statusTheme = 'warning';
        }
        
        return {
          id: inspection.id,
          title: `${inspectorDisplay}整改通知`,
          createTime: inspection.inspectionTime,
          status: inspection.rectificationStatus || 'pending',
          statusText,
          statusTheme,
          inspectionId: inspection.id, // 用于跳转到检查详情页面
          issues: inspection.issues || inspection.problemTags || [],
          inspectorDisplay
        };
      });
  },

  getInspectorLabelForList(inspection) {
    return inspection && inspection.isStudentInspector === false ? '辅导员' : '自理会查寝';
  },

  // 查看成员详情
  viewMemberDetail(e) {
    const member = e.currentTarget.dataset.member;
    console.log('查看成员详情:', member);
    // 这里可以跳转到成员详情页
  },

  // 查看检查详情
  viewInspectionDetail(e) {
    const inspection = e.currentTarget.dataset.inspection;
    console.log('查看检查详情:', inspection);
    wx.navigateTo({
      url: `/pages/student/inspection-detail/inspection-detail?id=${inspection.id}`
    });
  },

  // 查看整改详情（跳转到对应的检查详情页面）
  viewRectificationDetail(e) {
    const rectification = e.currentTarget.dataset.rectification;
    console.log('查看整改详情:', rectification);
    
    // 如果有inspectionId，跳转到检查详情页
    if (rectification.inspectionId) {
      wx.navigateTo({
        url: `/pages/student/inspection-detail/inspection-detail?id=${rectification.inspectionId}`
      });
    } else {
      // 如果没有inspectionId，显示提示
      wx.showToast({
        title: '无法找到对应的检查记录',
        icon: 'none'
      });
    }
  },


  // 页面分享
  onShareAppMessage() {
    return {
      title: `${appName} - 学生`,
      path: '/pages/login/login'
    };
  }
});
