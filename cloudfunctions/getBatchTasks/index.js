// 获取批次任务明细云函数
const cloud = require('wx-server-sdk');

cloud.init({
  env: cloud.DYNAMIC_CURRENT_ENV
});

const db = cloud.database();

exports.main = async (event, context) => {
  const { batchId, statusFilter } = event;

  try {
    if (!batchId) {
      return {
        success: false,
        message: '批次ID不能为空'
      };
    }
    
    // 构建查询条件
    let whereCondition = {
      batchId: batchId
    };
    
    // 如果有状态筛选
    if (statusFilter && statusFilter !== 'all') {
      whereCondition.status = statusFilter;
    }
    
    // 查询该批次的所有任务
    const tasksResult = await db.collection('inspection_stu')
      .where(whereCondition)
      .orderBy('status', 'asc') // 未完成的排前面
      .orderBy('createTime', 'asc')
      .get();
    
    const tasks = tasksResult.data || [];

    // 统计信息
    const statistics = {
      total: tasks.length,
      assigned: tasks.filter(t => t.status === 'assigned').length,
      completed: tasks.filter(t => t.status === 'completed').length,
      revoked: tasks.filter(t => t.status === 'revoked').length,
      overdue: tasks.filter(t => t.status === 'overdue').length
    };
    
    return {
      success: true,
      data: {
        tasks: tasks,
        statistics: statistics,
        batchId: batchId
      }
    };
    
  } catch (_error) {
    return {
      success: false,
      message: '获取批次任务明细失败'
    };
  }
};

exports.main = require('./_shared/guard').protect('getBatchTasks', cloud, exports.main);
