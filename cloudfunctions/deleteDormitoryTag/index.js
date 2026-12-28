// 删除寝室标签
const cloud = require('wx-server-sdk');

cloud.init({
  env: cloud.DYNAMIC_CURRENT_ENV
});

const db = cloud.database();

exports.main = async (event, context) => {
  try {
    const { tagId, teacherId } = event;
    
    // 验证参数
    if (!tagId) {
      return {
        success: false,
        message: '缺少标签ID'
      };
    }
    
    // 验证权限
    if (teacherId) {
      const tagResult = await db.collection('dormitory_tag_records').doc(tagId).get();
      
      if (!tagResult.data) {
        return {
          success: false,
          message: '标签不存在'
        }; 
      }
      
      // 检查是否是该教师创建的标签
      if (tagResult.data.teacherId !== teacherId) {
        return {
          success: false,
          message: '无权删除此标签'
        };
      }
    }
    
    // 删除标签
    await db.collection('dormitory_tag_records').doc(tagId).remove();
    
    return {
      success: true,
      message: '删除标签成功'
    };
  } catch (error) {
    console.error('删除寝室标签失败:', error);
    return {
      success: false,
      message: '删除寝室标签失败: ' + error.message
    };
  }
};
exports.main = require('./_shared/guard').protect('deleteDormitoryTag', cloud, exports.main);
