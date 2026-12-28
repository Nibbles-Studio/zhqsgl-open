// 分配查寝任务
const cloud = require('wx-server-sdk');

cloud.init({
  env: cloud.DYNAMIC_CURRENT_ENV
});

const db = cloud.database();
const inspectionRules = require('./_shared/inspection-rules');

// 生成批次名称
async function generateBatchName(db, assignedBy, teacherId, studentName) {
  try {
    const now = new Date();
    // 格式化为 YYYY-MM-DD（精确到日）
    const year = now.getFullYear();
    const month = String(now.getMonth() + 1).padStart(2, '0');
    const day = String(now.getDate()).padStart(2, '0');
    const dateStr = `${year}-${month}-${day}`;
    
    // 如果是教师端分配且提供了学生名字，使用"日期+学生名字"格式
    if (assignedBy === 'teacher' && studentName) {
      return `${dateStr} ${studentName}`;
    }
    
    // 管理员端或其他情况：使用原来的"日期 第X批"格式
    // 查询今天已有批次数量
    const startOfDay = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0);
    const endOfDay = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59);
    
    const countResult = await db.collection('inspection_stu')
      .where({
        assignedBy: assignedBy,
        teacherId: teacherId,
        isBatchHeader: true,
        batchCreateTime: db.command.gte(startOfDay).and(db.command.lte(endOfDay))
      })
      .count();
    
    const batchNumber = countResult.total + 1;
    return `${dateStr} 第${batchNumber}批`;
  } catch (error) {
    console.error('生成批次名称失败:', error);
    // 失败时返回简单格式
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')} 批次`;
  }
}

exports.main = async (event, context) => {
  const { teacherId, assignments, assignedBy, batchId: providedBatchId, isPartialBatch } = event;
  
  try {
    console.log('分配查寝任务，数量:', Array.isArray(assignments) ? assignments.length : 0);
    
    if (!assignments || assignments.length === 0) {
      return {
        success: false,
        message: '没有分配任务'
      };
    }
    
    // 🔥 使用前端提供的批次ID，如果没有则自己生成（保持向后兼容）
    const batchId = providedBatchId || `${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
    
    // 🔥 如果是分批上传，需要检查批次名称是否已存在
    let batchName;
    let batchCreateTime;
    
    if (isPartialBatch && providedBatchId) {
      // 查询是否已经有该批次的任务（说明这不是第一批）
      const existingBatchResult = await db.collection('inspection_stu')
        .where({
          batchId: providedBatchId
        })
        .limit(1)
        .get();
      
      if (existingBatchResult.data.length > 0) {
        // 使用已存在的批次名称和创建时间
        batchName = existingBatchResult.data[0].batchName;
        batchCreateTime = existingBatchResult.data[0].batchCreateTime;
        console.log('🔍 使用已存在的批次名称');
      } else {
        // 第一批，生成新的批次名称
        const studentName = assignments.length > 0 ? assignments[0].studentName : null;
        batchName = await generateBatchName(db, assignedBy || 'teacher', teacherId, studentName);
        batchCreateTime = new Date();
        console.log('🔍 已生成新批次名称');
      }
    } else {
      // 非分批上传，按原逻辑生成批次名称
      const studentName = assignments.length > 0 ? assignments[0].studentName : null;
      batchName = await generateBatchName(db, assignedBy || 'teacher', teacherId, studentName);
      batchCreateTime = new Date();
      console.log('🔍 已生成批次名称');
    }
    
    console.log('🔍 最终批次ID:', batchId);
    console.log('🔍 批次名称已确定');
    
    // 🔥 检查该批次是否已经有批次头（用于分批上传）
    let hasBatchHeader = false;
    if (isPartialBatch && providedBatchId) {
      const headerCheckResult = await db.collection('inspection_stu')
        .where({
          batchId: providedBatchId,
          isBatchHeader: true
        })
        .limit(1)
        .get();
      hasBatchHeader = headerCheckResult.data.length > 0;
      console.log('🔍 该批次是否已有批次头:', hasBatchHeader);
    }
    
    // 准备插入到inspection_stu集合的数组    
    const tasksToInsert = assignments.map((assignment, index) => ({
      studentId: assignment.studentId,
      studentName: assignment.studentName,
      teacherId: teacherId,
      dormitoryNumber: assignment.dormitoryNumber,
      // 兼容：描述截止时间可能不存在      
      description: assignment.description || '',
      deadline: assignment.deadline ? new Date(assignment.deadline) : null,
      assignedTime: assignment.assignedTime ? new Date(assignment.assignedTime) : new Date(),
      status: 'assigned', // assigned, completed, overdue
      assignedBy: assignedBy || 'teacher', // 标识任务来源：admin 或 teacher
      // 批次相关字段
      batchId: batchId,
      batchName: batchName,
      batchCreateTime: batchCreateTime,
      // 🔥 只有在没有批次头的情况下，第一条才作为批次头
      isBatchHeader: !hasBatchHeader && index === 0,
      createTime: new Date(),
      updateTime: new Date()
    }));
    
    console.log('🔍 准备插入的任务数量:', tasksToInsert.length);
    
    // 批量插入到inspection_stu集合
    const insertResult = await db.collection('inspection_stu').add({
      data: tasksToInsert
    });
    
    console.log('🔍 插入结果:', insertResult);
    
    // 更新学生干部的任务状态（可选）
    const studentIds = assignments.map(a => a.studentId);
    await db.collection('users').where({
      _id: db.command.in(studentIds)
    }).update({
      data: {
        hasInspectionTask: true,
        updateTime: new Date()
      }
    });
    
    // 发送订阅消息通知学生。模板由服务端配置决定，失败不回滚已写入的任务。
    let notificationSent = false;
    let notificationCode = '';
    
    try {
      // 确定分配人姓名
      let teacherName = assignedBy === 'admin' ? '管理员' : '老师';
      
      // 如果有 teacherId，尝试查询教师信息
      if (teacherId) {
        console.log('📨 查询教师信息...');
        try {
          const teacherInfo = await db.collection('users').where({
            _id: teacherId
          }).field({
            name: true,
            realName: true
          }).get();
          
          console.log('📨 教师信息查询结果数量:', teacherInfo.data ? teacherInfo.data.length : 0);
          
          if (teacherInfo.data && teacherInfo.data.length > 0) {
            teacherName = teacherInfo.data[0].realName || teacherInfo.data[0].name || teacherName;
          }
        } catch (queryError) {
          console.log('📨 查询教师信息失败，使用默认名称');
        }
      } else {
        console.log('📨 未提供 teacherId，使用默认名称');
      }
      
      console.log('📨 已确定分配人');
      
      // 按学生分组任务，为每个学生生成具体的任务内容
      const studentTaskMap = {};
      assignments.forEach(assignment => {
        if (!studentTaskMap[assignment.studentId]) {
          studentTaskMap[assignment.studentId] = [];
        }
        studentTaskMap[assignment.studentId].push(assignment.dormitoryNumber);
      });
      
      console.log('📨 学生任务分组:', Object.keys(studentTaskMap).length, '个学生');
      
      // 为每个学生发送个性化的订阅消息       
      for (const [studentId, dormitoryNumbers] of Object.entries(studentTaskMap)) {
        // thing 类型字段最多20个字符，需要截断
        let taskContent = '';
        if (dormitoryNumbers.length === 1) {
          // 单个寝室：直接显示寝室号
          taskContent = `待查寝室${dormitoryNumbers[0]}`;
        } else if (dormitoryNumbers.length <= 3) {
          // 2-3个寝室：尝试列出所有寝室号
          const dormsText = dormitoryNumbers.join('、');
          taskContent = `待查${dormsText}`;
          // 如果超过20字符，改为数量显示
          if (taskContent.length > 20) {
            taskContent = `待查${dormitoryNumbers.length}个寝室`;
          }
        } else {
          // 4个及以上：只显示数量
          taskContent = `待查${dormitoryNumbers.length}个寝室`;
        }
        
        // 确保不超过20字符
        if (taskContent.length > 20) {
          taskContent = taskContent.substring(0, 20);
        }
        
        // 格式化下达时间（符合微信time.DATA格式要求，使用中国时区UTC+8）
        // 参考问题处理提醒中的"上报时间"实现方式
        const now = new Date();
        // 转换为中国时区（UTC+8）：获取UTC时间后加8小时
        const utcTime = now.getTime() + (now.getTimezoneOffset() * 60 * 1000);
        const chinaTime = new Date(utcTime + (8 * 60 * 60 * 1000));
        const year = chinaTime.getUTCFullYear();
        const month = (chinaTime.getUTCMonth() + 1).toString().padStart(2, '0');
        const day = chinaTime.getUTCDate().toString().padStart(2, '0');
        const hours = chinaTime.getUTCHours().toString().padStart(2, '0');
        const minutes = chinaTime.getUTCMinutes().toString().padStart(2, '0');
        const assignTime = `${year}年${month}月${day}日 ${hours}:${minutes}`;
        
        const notice = await inspectionRules.deliverNotice(cloud, db, 'task', {
          studentIds: [studentId],
          taskName: '查寝任务',
          taskContent: taskContent,
          assignTime: assignTime,
          assignerName: teacherName
        });
        if (notice.sent) notificationSent = true;
        else notificationCode = notice.code || 'NOTIFY_FAILED';
      }
      
      console.log('📨 订阅消息发送流程完成');
    } catch (subscriptionError) {
      console.error('❌ 发送订阅消息失败:', subscriptionError && subscriptionError.name);
      // 不影响任务分配的主要流程
    }
    
    return {
      success: true,
      message: `成功分配 ${assignments.length} 个查寝任务`,
      data: {
        taskCount: assignments.length,
        insertIds: insertResult._ids,
        notificationSent,
        notificationCode
      }
    };
    
  } catch (error) {
    console.error('分配查寝任务失败:', error);
    return {
      success: false,
      message: '分配查寝任务失败',
      error: error.message
    };
  }
};
exports.main = require('./_shared/guard').protect('assignInspectionTasks', cloud, exports.main);
