// 撤回查寝任务云函数
const cloud = require('wx-server-sdk');

cloud.init({
  env: cloud.DYNAMIC_CURRENT_ENV
});

const db = cloud.database();
const inspectionRules = require('./_shared/inspection-rules');

exports.main = async (event, context) => {
  const { taskId, assignedBy, studentEmployeeId, batchId } = event;
  
  try {
    console.log('🔍 撤回查寝任务');
    console.log('🔍 任务ID:', taskId);
    console.log('🔍 批次ID:', batchId);
    console.log('🔍 分配者类型:', assignedBy || 'teacher');
    
    // 批量撤回：通过学号撤回该学生的所有任务
    if (studentEmployeeId) {
      return await batchRevokeByStudentId(studentEmployeeId, batchId, assignedBy);
    }
    
    // 单个撤回
    if (!taskId) {
      return {
        success: false,
        message: '缺少必要参数：任务ID或学号'
      };
    }
    
    // 查询任务是否存在，并验证assignedBy匹配
    let whereCondition = {
      _id: taskId
    };
    
    // 如果指定了assignedBy，添加验证
    if (assignedBy) {
      whereCondition.assignedBy = assignedBy;
    }
    
    const taskResult = await db.collection('inspection_stu')
      .where(whereCondition)
      .get();
    
    if (taskResult.data.length === 0) {
      return {
        success: false,
        message: '任务不存在或无权限撤回'
      };
    }
    
    const task = taskResult.data[0];
    
    // 检查任务状态，只有未完成的任务才能撤回
    if (task.status === 'completed') {
      return {
        success: false,
        message: '任务已完成，无法撤回'
      };
    }
    
    // 更新任务状态为已撤回
    await db.collection('inspection_stu').doc(taskId).update({
      data: {
        status: 'revoked',
        revokeTime: new Date(),
        revokeReason: '教师主动撤回'
      }
    });
    
    // 发送撤回通知给学生
    let notificationSent = false;
    let notificationError = null;
    
    try {
      
      // 根据assignedBy确定撤回者名称
      const userName = assignedBy === 'admin' ? '管理员' : '老师';
      
      // 使用UTC+8时区的完整日期时间格式：年月日时分秒        
      const now = new Date();
      const utc8Time = new Date(now.getTime() + (8 * 60 * 60 * 1000));
      const year = utc8Time.getUTCFullYear();
      const month = (utc8Time.getUTCMonth() + 1).toString().padStart(2, '0');
      const day = utc8Time.getUTCDate().toString().padStart(2, '0');
      const hours = utc8Time.getUTCHours().toString().padStart(2, '0');
      const minutes = utc8Time.getUTCMinutes().toString().padStart(2, '0');
      const revokeTime = `${year}年${month}月${day}日 ${hours}:${minutes}`;
      
      // thing类型字段最多20字符，需要截断
      let taskContent = `已撤回${task.dormitoryNumber || '查寝任务'}`;
      if (taskContent.length > 20) {
        taskContent = taskContent.substring(0, 20);
      }
      
      const notice = await inspectionRules.deliverNotice(cloud, db, 'task', {
        studentIds: [task.studentId],
        taskName: '查寝任务撤回',
        taskContent: taskContent,
        assignTime: revokeTime,
        assignerName: userName
      });
      if (notice.sent) {
        notificationSent = true;
      } else {
        notificationError = notice.message || '通知发送失败';
      }
    } catch (subscriptionError) {
      notificationError = subscriptionError.message || '通知发送异常';
      console.error('发送撤回通知失败');
      // 不影响撤回任务的主要流程
    }
    
    console.log('✅ 任务撤回成功:', taskId);
    
    // 构建返回消息
    let message = '任务撤回成功';
    if (notificationSent) {
      message += '，已发送撤回通知';
    } else if (notificationError) {
      message += `，但通知发送失败：${notificationError}`;
    }
    
    return {
      success: true,
      message: message,
      data: {
        taskId: taskId,
        revokeTime: new Date(),
        notificationSent: notificationSent,
        notificationError: notificationError
      }
    };
    
  } catch (error) {
    console.error('撤回查寝任务失败:', error);
    return {
      success: false,
      message: '撤回任务失败: ' + error.message
    };
  }
};

// 批量撤回：通过学号撤回该学生的所有任务
async function batchRevokeByStudentId(studentEmployeeId, batchId, assignedBy) {
  try {
    
    let studentId = studentEmployeeId;
    let studentName = '';
    
    // 判断是否是MongoDB ObjectId格式（24位十六进制字符串）
    const isObjectId = /^[a-f\d]{24}$/i.test(studentEmployeeId);
    
    if (isObjectId) {
      // 如果是ObjectId格式，直接作为studentId使用
      console.log('✅ 识别为ObjectId格式，直接使用作为studentId');
      studentId = studentEmployeeId;
      
      // 尝试获取学生姓名（用于日志和通知）
      try {
        const userResult = await db.collection('users').doc(studentId).get();
        if (userResult.data) {
          studentName = userResult.data.name || userResult.data.studentName || '';
        }
      } catch (err) {
      }
    } else {
      // 如果不是ObjectId格式，按学号查询
      const _ = db.command;
      const userResult = await db.collection('users')
        .where(_.or([
          { employeeId: studentEmployeeId },
          { studentId: studentEmployeeId },
          { userId: studentEmployeeId },
          { phone: studentEmployeeId }
        ]))
        .get();
      
      console.log('🔍 查询到的用户数量:', userResult.data.length);
      
      if (userResult.data.length === 0) {
        return {
          success: false,
          message: `未找到学号为 ${studentEmployeeId} 的学生，请检查学号是否正确`
        };
      }
      
      const student = userResult.data[0];
      studentId = student._id;
      studentName = student.name || student.studentName || '';
    }
    
    // 2. 查询该学生的所有未完成任务
    let whereCondition = {
      studentId: studentId,
      status: 'assigned' // 只撤回未完成的任务
    };
    
    // 如果指定了批次ID，只撤回该批次的任务
    if (batchId) {
      whereCondition.batchId = batchId;
      console.log('🔍 限定批次ID:', batchId);
    }
    
    // 如果指定了assignedBy，只撤回对应来源的任务
    if (assignedBy) {
      whereCondition.assignedBy = assignedBy;
      console.log('🔍 限定分配者类型:', assignedBy);
    }
    
    const tasksResult = await db.collection('inspection_stu')
      .where(whereCondition)
      .get();
    
    if (tasksResult.data.length === 0) {
      return {
        success: false,
        message: '该学生没有可撤回的任务'
      };
    }
    
    console.log(`✅ 找到 ${tasksResult.data.length} 个待撤回任务`);
    
    // 3. 批量更新任务状态为已撤回
    const updateResult = await db.collection('inspection_stu')
      .where(whereCondition)
      .update({
        data: {
          status: 'revoked',
          revokeTime: new Date(),
          revokeReason: '管理员批量撤回'
        }
      });
    
    console.log('✅ 批量更新结果:', updateResult.stats);
    
    // 4. 发送撤回通知给学生
    let notificationSent = false;
    let notificationError = null;
    
    try {
      const userName = assignedBy === 'admin' ? '管理员' : '老师';
      
      // 使用UTC+8时区的完整日期时间格式
      const now = new Date();
      const utc8Time = new Date(now.getTime() + (8 * 60 * 60 * 1000));
      const year = utc8Time.getUTCFullYear();
      const month = (utc8Time.getUTCMonth() + 1).toString().padStart(2, '0');
      const day = utc8Time.getUTCDate().toString().padStart(2, '0');
      const hours = utc8Time.getUTCHours().toString().padStart(2, '0');
      const minutes = utc8Time.getUTCMinutes().toString().padStart(2, '0');
      const revokeTime = `${year}年${month}月${day}日 ${hours}:${minutes}`;
      
      let taskContent = `已批量撤回${tasksResult.data.length}个查寝任务`;
      if (taskContent.length > 20) {
        taskContent = taskContent.substring(0, 20);
      }
      
      const notice = await inspectionRules.deliverNotice(cloud, db, 'task', {
        studentIds: [studentId],
        taskName: '查寝任务撤回',
        taskContent: taskContent,
        assignTime: revokeTime,
        assignerName: userName
      });
      if (notice.sent) {
        notificationSent = true;
      } else {
        notificationError = notice.message || '通知发送失败';
      }
    } catch (subscriptionError) {
      notificationError = subscriptionError.message || '通知发送异常';
      console.error('发送撤回通知失败');
    }
    
    // 5. 返回结果
    let message = `成功撤回 ${tasksResult.data.length} 个任务`;
    if (notificationSent) {
      message += '，已发送撤回通知';
    } else if (notificationError) {
      message += `，但通知发送失败：${notificationError}`;
    }
    
    return {
      success: true,
      message: message,
      data: {
        studentName: studentName,
        studentEmployeeId: studentEmployeeId,
        revokedCount: tasksResult.data.length,
        revokeTime: new Date(),
        notificationSent: notificationSent,
        notificationError: notificationError,
        tasks: tasksResult.data.map(t => ({
          taskId: t._id,
          dormitoryNumber: t.dormitoryNumber
        }))
      }
    };
    
  } catch (error) {
    console.error('❌ 批量撤回失败:', error);
    return {
      success: false,
      message: '批量撤回失败: ' + error.message
    };
  }
}
exports.main = require('./_shared/guard').protect('revokeInspectionTask', cloud, exports.main);
