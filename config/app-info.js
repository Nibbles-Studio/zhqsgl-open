// 修改应用名称时，同步更新 app.json 中的导航栏标题。
const appName = '智慧寝室管理';

module.exports = {
  appName,
  about: {
    title: `${appName} v1.0.0`,
    content: '基于微信云开发，支持寝室管理、查寝和整改跟进。',
    showCancel: false,
    confirmText: '确定'
  }
};
