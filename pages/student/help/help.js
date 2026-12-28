// pages/student/help/help.js - TDesign规范版
Page({
  data: {
    defaultExpandItems: [], // 默认不展开任何问题
    faqList: [
      {
        title: '如何查看宿舍问题且提交整改?',
        content: '"寝室"首页中，在整改通知内会看到需要整改的检查记录，点击后可以在提交整改的弹窗内的提交解决问题的凭证',
      },
      {
        title: '如何修改个人信息?',
        content: '学生端暂不支持个人信息的更改，如果有需要请联系系统管理员。',
      },
      {
        title: '忘记密码怎么办？',
        content: '请联系系统管理员重置密码',
      },
      {
        title: '学生干部如何提交查寝记录?',
        content: '【推荐先绑定微信号且开启通知】在教师端进行查寝任务分配后，学生端的"上报"页面内会显示查寝入口，即可开始查寝',
      }, 
    ]
  },

  // 返回上一页
  goBack() {
    wx.navigateBack();
  }
});
