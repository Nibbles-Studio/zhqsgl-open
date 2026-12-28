// 更新检查记录详情（照片和总体备注）
const cloud = require('wx-server-sdk');

cloud.init({
  env: cloud.DYNAMIC_CURRENT_ENV
});

const db = cloud.database();

exports.main = async (event, context) => {
  const { inspectionId, photos, overallNotes } = event;
  
  console.log('🔧 更新检查记录详情:', {
    inspectionId,
    photosCount: photos ? photos.length : 0,
    overallNotes: overallNotes ? overallNotes.substring(0, 50) + '...' : ''
  });

  try {
    // 验证参数
    if (!inspectionId) {
      return {
        success: false,
        message: '缺少检查记录ID'
      };
    }

    // 构建更新数据
    const updateData = {
      updatedAt: new Date()
    };

    // 如果提供了照片，更新照片
    if (photos !== undefined) {
      updateData.photos = photos;
    }

    // 如果提供了总体备注，更新总体备注
    if (overallNotes !== undefined) {
      updateData.overallNotes = overallNotes;
    }

    // 更新检查记录
    await db.collection('inspections').doc(inspectionId).update({
      data: updateData
    });

    console.log('✅ 检查记录更新成功');

    return {
      success: true,
      message: '更新成功',
      data: {
        inspectionId: inspectionId,
        updatedAt: new Date()
      }
    };

  } catch (error) {
    console.error('❌ 更新检查记录失败:', error);
    return {
      success: false,
      message: '更新失败: ' + error.message
    };
  }
};

exports.main = require('./_shared/guard').protect('updateInspectionDetail', cloud, exports.main);
