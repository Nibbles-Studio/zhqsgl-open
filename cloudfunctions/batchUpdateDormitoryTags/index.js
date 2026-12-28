// 批量更新寝室标签
const cloud = require('wx-server-sdk');

cloud.init({
  env: cloud.DYNAMIC_CURRENT_ENV
});

const db = cloud.database();

exports.main = async (event, context) => {
  try {
    const { tagIds, batchEditForm, teacherId } = event;
    const { type, selectedTags, description, options } = batchEditForm;
    
    // 验证参数
    if (!tagIds || !Array.isArray(tagIds) || tagIds.length === 0) {
      return {
        success: false,
        message: '缺少有效的标签ID列表'
      };
    }
    
    // 构建更新数据
    const updateData = {
      updateTime: db.serverDate()
    };
    
    // 如果类型不是"不变"且有选择标签，则更新标签
    if (type !== 'nochange' && selectedTags && selectedTags.length > 0) {
      // 根据选项决定如何更新标签
      if (options && options.includes('replace')) {
        // 替换所有标签
        updateData.tags = selectedTags;
      } else {
        // 合并标签 - 需要先获取每个记录的现有标签
        const updatePromises = tagIds.map(async (tagId) => {
          try {
            // 获取当前记录
            const record = await db.collection('dormitory_tag_records').doc(tagId).get();
            
            if (record.data) {
              // 合并标签，避免重复
              const existingTags = record.data.tags || [];
              const newTagNames = selectedTags.map(tag => tag.name);
              
              // 过滤掉同名标签
              const filteredExistingTags = existingTags.filter(tag => 
                !newTagNames.includes(tag.name)
              );
              
              // 合并标签
              const mergedTags = [...filteredExistingTags, ...selectedTags];
              
              // 更新记录
              await db.collection('dormitory_tag_records').doc(tagId).update({
                data: {
                  tags: mergedTags,
                  updateTime: db.serverDate()
                }
              });
            }
          } catch (err) {
            console.error(`更新标签ID ${tagId} 失败:`, err);
          }
        });
        
        await Promise.all(updatePromises);
        
        // 如果只是合并标签，不需要在外层更新tags字段
        delete updateData.tags;
      }
    }
    
    // 如果有描述且选择了更新描述选项
    if (description && description.trim() && options && options.includes('updateDesc')) {
      updateData.description = description.trim();
    }
    
    // 如果有需要更新的数据字段
      if (Object.keys(updateData).length > 1) { // 至少有updateTime以外的字段
      // 批量更新
      const promises = tagIds.map(tagId => 
        db.collection('dormitory_tag_records').doc(tagId).update({
          data: updateData
        })
      );
      
      await Promise.all(promises);
    }
    
    return {
      success: true,
      data: {
        updatedCount: tagIds.length
      },
      message: `成功更新${tagIds.length}个寝室标签`
    };
  } catch (error) {
    console.error('批量更新寝室标签失败:', error);
    return {
      success: false,
      message: '批量更新寝室标签失败: ' + error.message
    };
  }
};
exports.main = require('./_shared/guard').protect('batchUpdateDormitoryTags', cloud, exports.main);
