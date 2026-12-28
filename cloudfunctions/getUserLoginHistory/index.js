// 获取用户登录历史云函数
const cloud = require('wx-server-sdk');

cloud.init({
  env: cloud.DYNAMIC_CURRENT_ENV
});

const db = cloud.database();
const _ = db.command;
const $ = db.command.aggregate;

exports.main = async (event, context) => {
  const { userId, page = 1, pageSize = 20 } = event;
  
  if (!userId) {
    return {
      success: false,
      message: '缺少用户ID'
    };
  }
  
  try {
    // 由于不需要日志功能，返回空数据
    return {
      success: true,
      data: [],
      total: 0,
      page: page,
      pageSize: pageSize,
      totalPages: 0,
      message: '登录历史功能已禁用'
    };
    
  } catch (error) {
    console.error('获取用户登录历史失败:', error);
    return {
      success: false,
      message: '获取登录历史失败: ' + error.message
    };
  }
};
exports.main = require('./_shared/guard').protect('getUserLoginHistory', cloud, exports.main);
