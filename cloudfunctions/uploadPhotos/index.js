// 上传照片云函数
const cloud = require('wx-server-sdk');

cloud.init({
  env: cloud.DYNAMIC_CURRENT_ENV
});

const db = cloud.database();

exports.main = async (event, context) => {
  console.log('上传照片函数开始执行，参数:', JSON.stringify(event));
  
  try {
    // 解构参数
    const { 
      type, 
      relatedId, 
      description, 
      photos 
    } = event;
    
    // 检查必填参数
    if (!type || !relatedId || !photos || !Array.isArray(photos) || photos.length === 0) {
      console.error('缺少必填参数');
      return {
        success: false,
        message: '缺少必填参数',
        missingFields: {
          type: !type,
          relatedId: !relatedId,
          photos: !photos || !Array.isArray(photos) || photos.length === 0
        }
      };
    }
    
    // 验证照片类型
    const validTypes = ['inspection', 'dormitory', 'student'];
    if (!validTypes.includes(type)) {
      console.error('无效的照片类型:', type);
      return {
        success: false,
        message: '无效的照片类型'
      };
    }
    
    // 获取当前用户信息
    const wxContext = cloud.getWXContext();
    const { OPENID } = wxContext;
    
    // 获取操作者信息
    let operatorInfo = {
      openid: OPENID,
      name: '系统',
      role: 'unknown'
    };
    
    try {
      const userResult = await db.collection('users').where({
        openid: OPENID
      }).get();
      
      if (userResult.data.length > 0) {
        const user = userResult.data[0];
        operatorInfo = {
          openid: OPENID,
          name: user.name || user.realName || '系统',
          role: user.role || 'unknown'
        };
      }
    } catch (userError) {
      console.log('获取用户信息失败，使用默认值:', userError.message);
    }
    
    // 处理照片数据
    const processedPhotos = photos.map((photo, index) => ({
      id: `photo_${Date.now()}_${index}`,
      url: photo.url || photo,
      description: photo.description || description || '',
      uploadTime: new Date(),
      uploader: operatorInfo.name,
      uploaderOpenid: operatorInfo.openid
    }));
    
    // 根据类型保存到不同的集合
    let saveResult = null;
    
    switch (type) {
      case 'inspection':
        // 保存到检查记录
        saveResult = await db.collection('inspections').doc(relatedId).update({
          data: {
            photos: processedPhotos,
            updateTime: new Date()
          }
        });
        break;
        
      case 'dormitory':
        // 保存到寝室记录
        saveResult = await db.collection('dormitories').doc(relatedId).update({
          data: {
            photos: processedPhotos,
            updateTime: new Date()
          }
        });
        break;
        
      case 'student':
        // 保存到学生记录
        saveResult = await db.collection('users').doc(relatedId).update({
          data: {
            photos: processedPhotos,
            updateTime: new Date()
          }
        });
        break;
        
      default:
        return {
          success: false,
          message: '不支持的照片类型'
        };
    }
    
    console.log('照片保存成功:', saveResult);
    
    return {
      success: true,
      message: '照片上传成功',
      data: {
        type: type,
        relatedId: relatedId,
        photos: processedPhotos,
        uploadTime: new Date(),
        uploader: operatorInfo.name
      }
    };
    
  } catch (error) {
    console.error('上传照片失败:', error);
    return {
      success: false,
      message: '上传照片失败: ' + error.message
    };
  }
};
exports.main = require('./_shared/guard').protect('uploadPhotos', cloud, exports.main);
