// 删除寝室标签
const cloud = require('wx-server-sdk');
cloud.init({
  env: cloud.DYNAMIC_CURRENT_ENV
});

const db = cloud.database();

exports.main = async (event, context) => {
  try {
    const { tags } = event;
    
    console.log('删除寝室标签，标签数据:', tags);
    
    if (!tags || !Array.isArray(tags) || tags.length === 0) {
      return {
        success: false,
        message: '标签数据不能为空'
      };
    }
    
    const results = {
      successCount: 0,
      failedCount: 0,
      failedDetails: []
    };
    
    // 批量删除标签
    for (const tag of tags) {
      try {
        console.log('删除标签:', tag.dormitoryNumber, tag.tagType);
        
        // 删除标签记录
        await db.collection('dormitory_tag_records').doc(tag.recordId).remove();
        
        results.successCount++;
        console.log('成功删除标签:', tag.dormitoryNumber, tag.tagType);
        
      } catch (error) {
        console.error('删除标签失败:', tag, error);
        results.failedCount++;
        results.failedDetails.push({
          dormitoryNumber: tag.dormitoryNumber,
          tagType: tag.tagType,
          error: error.message
        });
      }
    }
    
    console.log('删除标签结果:', results);
    
    return {
      success: true,
      data: results
    };
    
  } catch (error) {
    console.error('删除寝室标签失败:', error);
    return {
      success: false,
      message: '删除标签失败: ' + error.message
    };
  }
};
exports.main = require('./_shared/guard').protect('deleteDormitoryTags', cloud, exports.main);
