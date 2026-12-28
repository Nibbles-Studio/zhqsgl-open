// 获取管理员用户统计数据
const cloud = require('wx-server-sdk');

cloud.init({
  env: cloud.DYNAMIC_CURRENT_ENV
});

const db = cloud.database();

exports.main = async (event, context, actor) => {
  if (!actor || actor.role !== 'admin' || !actor._id) {
    return { success: false, message: '无管理员权限' };
  }

  try {
    const today = new Date();
    const todayStart = new Date(today.getFullYear(), today.getMonth(), today.getDate());
    
    // 由于不需要日志功能，使用默认值
    const todayLogin = 0;
    const totalOperations = 0;
    const lastLoginResult = { data: [] };
    
    let lastLoginDays = 0;
    if (lastLoginResult.data.length > 0) {
      // 计算连续登录天数的简单逻辑
      const loginDates = lastLoginResult.data.map(log => {
        const date = new Date(log.createTime);
        return `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`;
      });
      
      const uniqueDates = [...new Set(loginDates)];
      lastLoginDays = Math.min(uniqueDates.length, 30);
    }
    
    return {
      success: true,
      data: {
        todayLogin,
        totalOperations,
        lastLoginDays
      }
    };
    
  } catch (error) {
    console.error('获取管理员统计数据失败', error);
    return {
      success: false,
      message: '获取管理员统计数据失败'
    };
  }
};
exports.main = require('./_shared/guard').protect('getAdminUserStats', cloud, exports.main);
