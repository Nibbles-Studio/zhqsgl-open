// 云函数入口文件
const cloud = require('wx-server-sdk');

cloud.init({
  env: cloud.DYNAMIC_CURRENT_ENV
});

const db = cloud.database();

// 云函数入口函数
exports.main = async (event, context) => {
  try {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    
    // 获取紧急问题数量
    const urgentProblems = await db.collection('problems').where({
      priority: 'high',
      status: db.command.in(['pending', 'processing'])
    }).count();
    
    // 获取预警信息数量
    const warnings = await db.collection('warnings').where({
      status: 'active',
      level: db.command.in(['medium', 'high'])
    }).count();
    
    // 获取处理中问题数量
    const processingProblems = await db.collection('problems').where({
      status: 'processing'
    }).count();
    
    // 获取今日完成问题数量
    const completedToday = await db.collection('problems').where({
      status: 'completed',
      completedTime: db.command.gte(today)
    }).count();

    return {
      success: true,
      data: {
        urgentProblems: urgentProblems.total,
        warnings: warnings.total,
        processingProblems: processingProblems.total,
        completedToday: completedToday.total
      }
    };

  } catch (error) {
    console.error('获取实时数据失败:', error);
    return {
      success: false,
      message: '获取实时数据失败: ' + error.message
    };
  }
};
exports.main = require('./_shared/guard').protect('getRealtimeData', cloud, exports.main);
