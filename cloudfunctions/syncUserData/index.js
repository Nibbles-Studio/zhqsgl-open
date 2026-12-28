// 同步用户数据
const cloud = require('wx-server-sdk');

cloud.init({
  env: cloud.DYNAMIC_CURRENT_ENV
});

const db = cloud.database();

exports.main = async (event, context) => {
  try {
    const { openid } = event;
    
    if (!openid) {
      return {
        success: false,
        message: '缺少必要参数'
      };
    }
    
    // 获取用户信息
    const userResult = await db.collection('users')
      .where({
        openid: openid
      })
      .get();
    
    if (userResult.data.length === 0) {
      return {
        success: false,
        message: '用户不存在'
      };
    }
    
    const user = userResult.data[0];
    
    
    return {
      success: true,
      message: '数据同步成功',
      data: {
        userId: user._id,
        name: user.name,
        role: user.role,
        syncTime: new Date()
      }
    };
    
  } catch (error) {
    console.error('同步用户数据失败:', error);
    return {
      success: false,
      message: '数据同步失败: ' + error.message
    };
  }
};
exports.main = require('./_shared/guard').protect('syncUserData', cloud, exports.main);
