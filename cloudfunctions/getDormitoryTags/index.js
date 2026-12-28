// 获取寝室标签信息
const cloud = require('wx-server-sdk');

cloud.init({
  env: cloud.DYNAMIC_CURRENT_ENV
});

const db = cloud.database();

exports.main = async (event, context) => {
  const { dormitoryNumbers } = event;
  
  try {
    console.log('获取寝室标签信息请求:', { dormitoryNumbers });
    
    if (!dormitoryNumbers || !Array.isArray(dormitoryNumbers) || dormitoryNumbers.length === 0) {
      return {
        success: false,
        message: '寝室号列表不能为空',
        data: []
      };
    }
    
    // 查询寝室标签记录
    const result = await db.collection('dormitory_tag_records')
      .where({
        dormitoryNumber: db.command.in(dormitoryNumbers)
      })
      .get();
    
    console.log('查询到的标签记录:', result.data);
    
    // 格式化标签数据
    const dormitoryTagsMap = {};
    
    result.data.forEach(record => {
      const dormitoryNumber = record.dormitoryNumber;
      if (!dormitoryTagsMap[dormitoryNumber]) {
        dormitoryTagsMap[dormitoryNumber] = [];
      }
      
      // 处理标签数组
      if (record.tags && Array.isArray(record.tags)) {
        record.tags.forEach(tag => {
          dormitoryTagsMap[dormitoryNumber].push({
            name: tag.name,
            type: tag.type,
            description: tag.description || '',
            createTime: record.createTime
          });
        });
      }
    });
    
    // 为没有标签的寝室返回空数组
    dormitoryNumbers.forEach(dormitoryNumber => {
      if (!dormitoryTagsMap[dormitoryNumber]) {
        dormitoryTagsMap[dormitoryNumber] = [];
      }
    });
    
    console.log('格式化后的标签数据:', dormitoryTagsMap);
    
    return {
      success: true,
      message: '获取寝室标签信息成功',
      data: dormitoryTagsMap
    };
    
  } catch (error) {
    console.error('获取寝室标签信息失败:', error);
    return {
      success: false,
      message: '获取寝室标签信息失败: ' + error.message,
      data: {}
    };
  }
};
exports.main = require('./_shared/guard').protect('getDormitoryTags', cloud, exports.main);
