const cloud = require('wx-server-sdk');

cloud.init({
  env: cloud.DYNAMIC_CURRENT_ENV
});

const db = cloud.database();

exports.main = async (event, context) => {
  const wxContext = cloud.getWXContext();
  const { openid } = event;
  
  try {
    // 获取用户报修统计
    const problemsResult = await db.collection('problems').where({
      studentId: String(openid || wxContext.OPENID)
    }).get();
    
    const reportCount = problemsResult.data.length;
    const resolvedCount = problemsResult.data.filter(problem => 
      problem.status === 'resolved' || problem.status === 'completed'
    ).length;
    
    return {
      success: true,
      data: {
        reportCount,
        resolvedCount
      }
    };
  } catch (error) {
    console.error('获取用户统计数据失败:', error);
    return {
      success: false,
      message: '获取统计数据失败'
    };
  }
};
exports.main = require('./_shared/guard').protect('getUserStats', cloud, exports.main);
