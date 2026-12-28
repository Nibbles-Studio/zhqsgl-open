// 获取管理员分配的查寝任务
const cloud = require('wx-server-sdk');

cloud.init({
  env: cloud.DYNAMIC_CURRENT_ENV
});

const db = cloud.database();

exports.main = async (event, context) => {
  const { page = 1, limit = 20, status = 'all' } = event;
  
  try {
    console.log('获取管理员分配的任务，page:', page, 'limit:', limit, 'status:', status);
    
    // 构建查询条件
    let whereCondition = {
      assignedBy: 'admin' // 只查询管理员分配的任务
    };
    
    // 如果有状态筛选，添加状态条件
    if (status && status !== 'all') {
      whereCondition.status = status;
    }
    
    // 获取总数
    const countResult = await db.collection('inspection_stu')
      .where(whereCondition)
      .count();
    
    const total = countResult.total;
    
    // 查询任务列表
    const skip = (page - 1) * limit;
    const tasksResult = await db.collection('inspection_stu')
      .where(whereCondition)
      .orderBy('createTime', 'desc')
      .skip(skip)
      .limit(limit)
      .get();
    
    const tasks = tasksResult.data;
    console.log('查询到的任务数量:', tasks.length);
    
    // 统计各状态的任务数量
    const assignedCount = await db.collection('inspection_stu')
      .where({ assignedBy: 'admin', status: 'assigned' })
      .count();
    
    const completedCount = await db.collection('inspection_stu')
      .where({ assignedBy: 'admin', status: 'completed' })
      .count();
    
    const overdueCount = await db.collection('inspection_stu')
      .where({ assignedBy: 'admin', status: 'overdue' })
      .count();
    
    const revokedCount = await db.collection('inspection_stu')
      .where({ assignedBy: 'admin', status: 'revoked' })
      .count();
    
    return {
      success: true,
      data: {
        tasks: tasks,
        total: total,
        page: page,
        limit: limit,
        totalPages: Math.ceil(total / limit),
        statistics: {
          assigned: assignedCount.total,
          completed: completedCount.total,
          overdue: overdueCount.total,
          revoked: revokedCount.total,
          total: total
        }
      }
    };
    
  } catch (error) {
    console.error('获取管理员任务失败:', error);
    return {
      success: false,
      message: '获取任务失败: ' + error.message
    };
  }
};

exports.main = require('./_shared/guard').protect('getAdminAssignedTasks', cloud, exports.main);
