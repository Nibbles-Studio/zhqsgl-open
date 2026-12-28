const cloud = require('wx-server-sdk');

cloud.init({
  env: cloud.DYNAMIC_CURRENT_ENV
});

const db = cloud.database();

exports.main = async (event, context) => {
  const { inspectionId } = event;
  
  try {
    if (!inspectionId) {
      return {
        success: false,
        message: '缺少检查记录ID'
      };
    }
    
    console.log('正在删除检查记录:', inspectionId);
    
    // 删除检查记录
    const result = await db.collection('inspections')
      .doc(inspectionId)
      .remove();
    
    if (result.stats && result.stats.removed > 0) {
      console.log('删除检查记录成功:', inspectionId);
      return {
        success: true,
        message: '删除成功'
      };
    } else {
      console.log('未找到检查记录:', inspectionId);
      return {
        success: false,
        message: '未找到该检查记录'
      };
    }
  } catch (error) {
    console.error('删除检查记录失败:', error);
    return {
      success: false,
      message: error.message || '删除失败',
      error: error.message
    };
  }
};

exports.main = require('./_shared/guard').protect('deleteInspectionRecord', cloud, exports.main);
