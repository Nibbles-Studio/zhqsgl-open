// 未配置或暂时读不到学校配置时，学院选项回退到这份独立列表。
// 已登录页面优先使用 getSchoolConfig 返回的学院，不在这里写入楼栋或模板。
const colleges = [
  '计算机学院',
  '电子工程学院',
  '机械工程学院',
  '经济管理学院'
];

module.exports = {
  colleges
};
