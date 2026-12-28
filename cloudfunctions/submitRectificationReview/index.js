// 提交整改审核
const cloud = require('wx-server-sdk');

cloud.init({
  env: cloud.DYNAMIC_CURRENT_ENV
});

const db = cloud.database();

exports.main = async (event, context) => {
  const { rectificationId, status, notes, reviewerId, reviewerName } = event;
  
  console.log('📝 提交整改审核:', {
    rectificationId,
    status,
    notes,
    reviewerId,
    reviewerName
  });

  try {
    // 验证参数
    if (!rectificationId || !status) {
      return {
        success: false,
        message: '缺少必要参数'
      };
    }

    if (!['approved', 'rejected'].includes(status)) {
      return {
        success: false,
        message: '审核状态无效'
      };
    }

    // 检查整改记录是否存在
    const rectificationResult = await db.collection('rectifications').doc(rectificationId).get();
    
    if (!rectificationResult.data) {
      return {
        success: false,
        message: '整改记录不存在'
      };
    }

    const rectification = rectificationResult.data;
    
    // 检查是否已经审核过
    if (rectification.status === 'approved' || rectification.status === 'rejected') {
      return {
        success: false,
        message: '该整改记录已经审核过'
      };
    }

    // 权限验证：检查审核人是否是该寝室的负责教师
    if (reviewerId && rectification.inspectionId) {
      try {
        console.log('🔍 验证审核权限，查询检查记录:', rectification.inspectionId);
        const inspectionResult = await db.collection('inspections').doc(rectification.inspectionId).get();
        
        if (inspectionResult.data) {
          const inspection = inspectionResult.data;
          const teacherIds = inspection.teacherId || [];
          
          console.log('🔍 检查记录的负责教师ID数组:', teacherIds);
          console.log('🔍 当前审核人ID:', reviewerId);
          
          // teacherId 现在是数组，检查审核人是否在数组中
          if (Array.isArray(teacherIds) && teacherIds.length > 0) {
            if (!teacherIds.includes(reviewerId)) {
              console.log('⚠️ 审核权限不足，审核人不是该寝室的负责教师');
              return {
                success: false,
                message: '您没有权限审核该整改记录（不是该寝室的负责教师）'
              };
            }
            console.log('✅ 审核权限验证通过');
          } else {
            // 如果 teacherId 为空或不是数组，允许审核（兼容旧数据）
            console.log('⚠️ 检查记录的 teacherId 为空，跳过权限验证（兼容旧数据）');
          }
        } else {
          console.log('⚠️ 未找到对应的检查记录，跳过权限验证');
        }
      } catch (permissionError) {
        console.error('❌ 权限验证失败:', permissionError);
        // 权限验证失败不影响审核流程，只记录日志
        console.log('⚠️ 权限验证异常，继续审核流程');
      }
    }

    // 更新整改记录
    await db.collection('rectifications').doc(rectificationId).update({
      data: {
        status: status,
        reviewNotes: notes || '',
        reviewerId: reviewerId || '',
        reviewerName: reviewerName || '系统',
        reviewedAt: new Date(),
        updatedAt: new Date()
      }
    });

    // 如果审核通过，更新相关检查记录状态
    if (status === 'approved') {
      await db.collection('inspections').doc(rectification.inspectionId).update({
        data: {
          status: 'completed',
          rectificationStatus: true, // 标记为已整改
          updatedAt: new Date()
        }
      });
    }

    console.log('✅ 整改审核完成:', status);

    return {
      success: true,
      message: '审核提交成功',
      data: {
        rectificationId: rectificationId,
        status: status,
        reviewedAt: new Date()
      }
    };

  } catch (error) {
    console.error('❌ 提交整改审核失败:', error);
    return {
      success: false,
      message: '审核提交失败: ' + error.message
    };
  }
};
exports.main = require('./_shared/guard').protect('submitRectificationReview', cloud, exports.main);
