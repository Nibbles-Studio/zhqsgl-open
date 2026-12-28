// 批量撤回指定寝室号的任务云函数
const cloud = require('wx-server-sdk');

cloud.init({
  env: cloud.DYNAMIC_CURRENT_ENV
});

const db = cloud.database();
const _ = db.command;

exports.main = async (event, context) => {
  const { studentId, batchId, dormitoryNumbers } = event;
  
  try {
    console.log('🔍 批量撤回指定寝室号的任务');
    console.log('🔍 学生ID:', studentId);
    console.log('🔍 批次ID:', batchId);
    console.log('🔍 寝室号列表:', dormitoryNumbers);
    
    if (!studentId || !dormitoryNumbers || dormitoryNumbers.length === 0) {
      return {
        success: false,
        message: '缺少必要参数：studentId 或 dormitoryNumbers'
      };
    }
    
    // 先查询所有匹配的任务（不限制状态），用于调试
    const debugCondition = {
      studentId: studentId,
      dormitoryNumber: _.in(dormitoryNumbers)
    };
    
    if (batchId) {
      debugCondition.batchId = batchId;
    }
    
    const debugResult = await db.collection('inspection_stu')
      .where(debugCondition)
      .get();
    
    console.log(`🔍 调试：找到 ${debugResult.data.length} 个匹配的任务（所有状态）`);
    debugResult.data.forEach((task, index) => {
      console.log(`🔍 任务 ${index + 1}:`, {
        _id: task._id,
        dormitoryNumber: task.dormitoryNumber,
        status: task.status,
        studentId: task.studentId,
        batchId: task.batchId
      });
    });
    
    // 查询需要撤回的任务（撤回所有未完成的任务：assigned 或 overdue）
    const whereCondition = {
      studentId: studentId,
      dormitoryNumber: _.in(dormitoryNumbers),
      status: _.in(['assigned', 'overdue']) // 撤回所有未完成的任务
    };
    
    // 如果提供了 batchId，添加到查询条件
    if (batchId) {
      whereCondition.batchId = batchId;
    }
    
    console.log('🔍 查询条件:', JSON.stringify(whereCondition, null, 2));
    
    const tasksResult = await db.collection('inspection_stu')
      .where(whereCondition)
      .get();
    
    console.log(`🔍 找到 ${tasksResult.data.length} 个未完成状态的任务（assigned 或 overdue）`);
    
    if (tasksResult.data.length === 0) {
      // 如果没有找到未完成的任务，检查是否有其他状态的任务
      const otherStatusTasks = debugResult.data.filter(t => 
        t.status !== 'assigned' && t.status !== 'overdue'
      );
      if (otherStatusTasks.length > 0) {
        console.log(`⚠️ 找到 ${otherStatusTasks.length} 个已完成或已撤回的任务:`, 
          otherStatusTasks.map(t => `${t.dormitoryNumber}: ${t.status}`).join(', '));
      }
      
      return {
        success: true,
        message: `没有找到需要撤回的任务（找到 ${debugResult.data.length} 个任务，但都不是未完成状态）`,
        data: {
          revokedCount: 0,
          debugInfo: {
            totalMatched: debugResult.data.length,
            pendingCount: tasksResult.data.length,
            otherStatusTasks: otherStatusTasks.map(t => ({
              dormitoryNumber: t.dormitoryNumber,
              status: t.status
            }))
          }
        }
      };
    }
    
    console.log(`✅ 找到 ${tasksResult.data.length} 个待撤回任务`);
    
    // 批量更新任务状态为已撤回
    const updateResult = await db.collection('inspection_stu')
      .where(whereCondition)
      .update({
        data: {
          status: 'revoked',
          revokeTime: new Date(),
          revokeReason: '学生强制结束查寝'
        }
      });
    
    console.log('✅ 批量更新结果:', updateResult.stats);
    
    return {
      success: true,
      message: `成功撤回 ${updateResult.stats.updated} 个任务`,
      data: {
        revokedCount: updateResult.stats.updated,
        tasks: tasksResult.data.map(t => ({
          taskId: t._id,
          dormitoryNumber: t.dormitoryNumber
        }))
      }
    };
    
  } catch (error) {
    console.error('❌ 批量撤回任务失败:', error);
    return {
      success: false,
      message: `撤回失败: ${error.message}`,
      error: error.message
    };
  }
};

exports.main = require('./_shared/guard').protect('revokeTasksByDormNumbers', cloud, exports.main);
