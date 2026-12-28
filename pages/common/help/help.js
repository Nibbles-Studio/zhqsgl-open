// 使用帮助页面
const { appName } = require('../../../config/app-info');
Page({
  data: {
    activeValues: [0],
    options: [
      { label: '基本操作', value: 0 },
      { label: '寝室管理', value: 1 },
      { label: '检查管理', value: 2 },
      { label: '统计分析', value: 3 },
      { label: '学生管理', value: 4 }
    ]
  },

  onLoad() {
    // 页面加载时执行
  },

  // 返回上一页
  goBack() {
    wx.navigateBack();
  },

  // 手风琴面板状态变化
  handleChange(e) {
    this.setData({
      activeValues: e.detail.value,
    });
  },

  // 联系客服 - 统一对接小程序客服
  contactService() {
    // 获取用户信息用于客服会话
    const app = getApp();
    const userInfo = app.globalData.userInfo;
    
    // 判断用户类型
    let userType = 'unknown';
    let userName = '用户';
    let contextInfo = {};
    
    if (userInfo) {
      if (userInfo.role === 'teacher' || userInfo.teacherId) {
        userType = 'teacher';
        userName = userInfo.realName || userInfo.name || '教师用户';
        contextInfo = {
          userType: 'teacher',
          userName: userName,
          userPhone: userInfo.phone || '',
          department: userInfo.department || '',
          timestamp: new Date().toISOString()
        };
      } else if (userInfo.role === 'student' || userInfo.studentId) {
        userType = 'student';
        userName = userInfo.realName || userInfo.name || '学生用户';
        contextInfo = {
          userType: 'student',
          userName: userName,
          userPhone: userInfo.phone || '',
          studentId: userInfo.studentId || '',
          dormitoryNumber: userInfo.dormitoryNumber || userInfo.dormitory || '',
          timestamp: new Date().toISOString()
        };
      } else if (userInfo.role === 'admin') {
        userType = 'admin';
        userName = userInfo.realName || userInfo.name || '管理员用户';
        contextInfo = {
          userType: 'admin',
          userName: userName,
          userPhone: userInfo.phone || '',
          department: userInfo.department || '自理会',
          timestamp: new Date().toISOString()
        };
      }
    }
    
  },

  // 记录反馈行为
  recordFeedbackAction(userType, status) {
    try {
      // 可以在这里记录用户反馈行为，用于统计分析
      console.log(`📊 反馈记录: ${userType} - ${status} - ${new Date().toLocaleString()}`);
    } catch (error) {
      console.warn('记录反馈行为失败:', error);
    }
  },


  // 分享
  onShareAppMessage() {
    return {
      title: `使用帮助 - ${appName}`,
      path: '/pages/common/help/help'
    };
  }
});