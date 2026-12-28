// 添加照片到查寝记录云函数
const cloud = require('wx-server-sdk');

cloud.init({
  env: cloud.DYNAMIC_CURRENT_ENV
});

const db = cloud.database();

exports.main = async (event, context) => {
  console.log('添加照片到查寝记录函数开始执行，参数:', JSON.stringify(event));
  
  try {
    // 解构参数
    const { inspectionId, photoUrl } = event;
    
    // 检查必填参数
    if (!inspectionId || !photoUrl) {
      console.error('缺少必填参数');
      return {
        success: false,
        message: '缺少必填参数',
        missingFields: {
          inspectionId: !inspectionId,
          photoUrl: !photoUrl
        }
      };
    }
    
    // 查询查寝记录
    let inspection;
    try {
      const result = await db.collection('inspections').doc(inspectionId).get();
      inspection = result.data;
      
      if (!inspection) {
        return {
          success: false,
          message: '查寝记录不存在',
        };
      }
    } catch (error) {
      console.error('查询查寝记录失败:', error);
      
      // 尝试通过其他字段查询
      try {
        const result = await db.collection('inspections')
          .where({
            _id: inspectionId
          })
          .get();
        
        if (result.data && result.data.length > 0) {
          inspection = result.data[0];
        } else {
          return {
            success: false,
            message: '查寝记录不存在',
          };
        }
      } catch (err) {
        console.error('通过ID查询查寝记录失败:', err);
        return {
          success: false,
          message: '查询查寝记录失败'
        };
      }
    }
    
    // 更新查寝记录，添加照片
    const photos = inspection.photos || [];
    if (!photos.includes(photoUrl)) {
      photos.push(photoUrl);
      
      await db.collection('inspections').doc(inspection._id).update({
        data: {
          photos: photos,
          updateTime: db.serverDate()
        }
      });
      
      console.log('成功添加照片到查寝记录');
      return {
        success: true,
        message: '照片添加成功'
      };
    } else {
      console.log('照片已存在，无需添加');
      return {
        success: true,
        message: '照片已存在',
      };
    }
    
  } catch (error) {
      console.error('添加照片到查寝记录失败', error);
    return {
      success: false,
      message: '添加照片失败',
      error: error.message || '未知错误'
    };
  }
};

exports.main = require('./_shared/guard').protect('addPhotoToInspection', cloud, exports.main);
