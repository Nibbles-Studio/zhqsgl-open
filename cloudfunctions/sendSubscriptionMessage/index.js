// 发送订阅消息。模板只从学校配置读取，调用方不能指定任意模板。
const cloud = require('wx-server-sdk');
const inspectionRules = require('./_shared/inspection-rules');

cloud.init({
  env: cloud.DYNAMIC_CURRENT_ENV
});

const db = cloud.database();

function truncateThing(text, maxLength = 20) {
  if (!text) return '';
  const value = String(text);
  return value.length > maxLength ? value.substring(0, maxLength) : value;
}

function formatNow() {
  const now = new Date();
  const year = now.getFullYear();
  const month = (now.getMonth() + 1).toString().padStart(2, '0');
  const day = now.getDate().toString().padStart(2, '0');
  const hours = now.getHours().toString().padStart(2, '0');
  const minutes = now.getMinutes().toString().padStart(2, '0');
  return `${year}年${month}月${day}日 ${hours}:${minutes}`;
}

function messageBody(notice, templateId, openid, event) {
  const taskName = truncateThing(event.taskName || (notice === 'problem' ? '查寝发现问题' : '查寝任务'));
  const taskContent = truncateThing(event.taskContent || (notice === 'problem' ? '请及时整改相关问题' : '请及时完成查寝任务'));
  const assignerName = truncateThing(event.assignerName || (notice === 'problem' ? '未知位置' : '系统'));
  const assignTime = event.assignTime || formatNow();
  if (notice === 'problem') {
    const pageUrl = event.inspectionId
      ? `pages/student/inspection-detail/inspection-detail?id=${event.inspectionId}`
      : 'pages/student/inspection-detail/inspection-detail';
    return {
      touser: openid,
      template_id: templateId,
      page: pageUrl,
      data: {
        thing4: { value: taskName },
        thing11: { value: assignerName },
        time12: { value: assignTime },
        thing13: { value: taskContent }
      }
    };
  }
  return {
    touser: openid,
    template_id: templateId,
    page: 'pages/student/report-menu/report-menu',
    data: {
      thing2: { value: taskName },
      time13: { value: assignTime },
      thing15: { value: taskContent },
      thing21: { value: assignerName }
    }
  };
}

exports.main = async (event) => {
  const studentIds = event && event.studentIds;
  if (!Array.isArray(studentIds) || studentIds.length === 0) {
    return { success: false, message: '参数不完整' };
  }
  const notice = event.notice;
  if (notice !== 'task' && notice !== 'problem') {
    return { success: false, code: 'TEMPLATE_REJECTED', message: '不能指定订阅模板' };
  }
  const requested = typeof event.templateId === 'string' ? event.templateId : '';
  const selected = await inspectionRules.selectNoticeTemplate(db, notice, requested);
  if (!selected.ok) {
    return { success: false, code: selected.code, message: selected.message };
  }
  const sender = cloud.openapi && cloud.openapi.subscribeMessage && cloud.openapi.subscribeMessage.send;
  if (typeof sender !== 'function') {
    return { success: false, code: 'NOTIFY_FAILED', message: '通知发送失败' };
  }

  try {
    const studentsResult = await db.collection('users').where(
      db.command.or([
        { _id: db.command.in(studentIds) },
        { studentId: db.command.in(studentIds) }
      ])
    ).field({
      _id: true,
      studentId: true,
      _openid: true,
      openid: true
    }).get();

    if (!studentsResult.data || studentsResult.data.length === 0) {
      return { success: false, message: '未找到学生信息' };
    }

    const sendResults = [];
    for (const student of studentsResult.data) {
      const openid = student._openid || student.openid;
      if (!openid) {
        sendResults.push({
          studentId: student._id || student.studentId,
          success: false,
          errorType: 'missing_openid'
        });
        continue;
      }
      try {
        const messageData = messageBody(notice, selected.templateId, openid, event);
        await sender.call(cloud.openapi.subscribeMessage, messageData);
        sendResults.push({
          studentId: student._id || student.studentId,
          success: true
        });
      } catch (sendError) {
        let errorType = 'unknown';
        let errorMessage = '通知发送失败';
        if (sendError && sendError.errCode === 43101) {
          errorType = 'subscription_expired';
          errorMessage = '用户订阅消息已过期，需要重新订阅';
        } else if (sendError && sendError.errCode === 43102) {
          errorType = 'user_reject';
          errorMessage = '用户拒绝接收订阅消息';
        }
        sendResults.push({
          studentId: student._id || student.studentId,
          success: false,
          error: errorMessage,
          errorType,
          errCode: sendError && sendError.errCode
        });
      }
    }

    const successCount = sendResults.filter((item) => item.success).length;
    const failCount = sendResults.length - successCount;
    const expiredCount = sendResults.filter((item) => item.errorType === 'subscription_expired').length;
    const rejectCount = sendResults.filter((item) => item.errorType === 'user_reject').length;
    if (successCount === 0) {
      return {
        success: false,
        code: 'NOTIFY_FAILED',
        message: '通知发送失败',
        data: {
          total: sendResults.length,
          success: 0,
          failed: failCount,
          expired: expiredCount,
          rejected: rejectCount,
          results: sendResults
        }
      };
    }
    let message = `消息发送完成，成功${successCount}条，失败${failCount}条`;
    if (expiredCount > 0) message += `，其中${expiredCount}条因订阅过期失败`;
    if (rejectCount > 0) message += `，其中${rejectCount}条因用户拒绝失败`;
    return {
      success: true,
      message,
      data: {
        total: sendResults.length,
        success: successCount,
        failed: failCount,
        expired: expiredCount,
        rejected: rejectCount,
        results: sendResults
      }
    };
  } catch (error) {
    return { success: false, code: 'NOTIFY_FAILED', message: '通知发送失败' };
  }
};
exports.main = require('./_shared/guard').protect('sendSubscriptionMessage', cloud, exports.main);
