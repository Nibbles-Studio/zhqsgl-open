// 获取管理员趋势数据
const cloud = require('wx-server-sdk');
cloud.init({
  env: cloud.DYNAMIC_CURRENT_ENV
});

const db = cloud.database();

exports.main = async (event, context, actor) => {
  const period = event && event.period ? event.period : 'week';

  if (!actor || actor.role !== 'admin' || !actor._id) {
    return {
      success: false,
      message: '无管理员权限'
    };
  }

  try {
    
    // 计算时间范围
    const now = new Date();
    let startDate = new Date();
    
    switch (period) {
      case 'week':
        startDate.setDate(now.getDate() - 7);
        break;
      case 'month':
        startDate.setMonth(now.getMonth() - 1);
        break;
      case 'quarter':
        startDate.setMonth(now.getMonth() - 3);
        break;
      default:
        startDate.setDate(now.getDate() - 7);
    }
    
    // 获取新增问题数量
    const newProblemsResult = await db.collection('problems').where({
      createTime: db.command.gte(startDate).and(db.command.lte(now))
    }).count();
    
    // 获取已解决问题数
    const solvedProblemsResult = await db.collection('problems').where({
      status: 'completed',
      updateTime: db.command.gte(startDate).and(db.command.lte(now))
    }).count();
    
    const newProblems = newProblemsResult.total;
    const solvedProblems = solvedProblemsResult.total;
    const solveRate = newProblems > 0 ? Math.round((solvedProblems / newProblems) * 100) : 0;
    
    return {
      success: true,
      data: {
        newProblems,
        solvedProblems,
        solveRate
      }
    };
  } catch (error) {
    console.error('获取趋势数据失败', error);
    return {
      success: false,
      message: '获取趋势数据失败'
    };
  }
};
exports.main = require('./_shared/guard').protect('getAdminTrendData', cloud, exports.main);
