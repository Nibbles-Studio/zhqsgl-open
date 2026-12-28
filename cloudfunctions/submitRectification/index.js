const cloud = require('wx-server-sdk');

cloud.init({
  env: cloud.DYNAMIC_CURRENT_ENV
});

const db = cloud.database();

exports.main = async (event, context) => {
  const wxContext = cloud.getWXContext();
  const { inspectionId, content, photos, time, userInfo } = event;
  
  console.log('🔍 提交整改 - 接收到的参数:', {
    hasInspectionId: Boolean(inspectionId),
    contentLength: content ? content.length : 0,
    photosCount: photos ? photos.length : 0,
    hasUserInfo: Boolean(userInfo),
    hasOpenId: Boolean(wxContext && wxContext.OPENID)
  });
  
  try {
    // 验证参数
    if (!inspectionId || !content || !photos || photos.length === 0) {
      return {
        success: false,
        message: '缺少必要参数'
      };
    }

    // 获取用户信息 - 使用前端传递的用户ID（_id）或phone
    let user;
    console.log('🔍 开始查询用户信息');
    
    if (!userInfo) {
      return {
        success: false,
        message: '用户信息不存在，请重新登录'
      };
    }
    
    // 验证前端传递的用户信息
    // 注意：前端传递的 studentId 字段实际上是用户的 _id，不是学号
    if (!userInfo.studentId && !userInfo.phone) {
      return {
        success: false,
        message: '用户信息不完整，请重新登录'
      };
    }
    
    // 优先使用 _id 查询（前端传递的 studentId 字段实际上是 _id）
    if (userInfo.studentId) {
      console.log('🔍 使用 _id 查询用户');
      try {
        const userResult = await db.collection('users').doc(userInfo.studentId).get();
        
        if (userResult.data && userResult.data.role === 'student') {
          user = userResult.data;
          // 添加 _id 字段
          user._id = userInfo.studentId;
          console.log('✅ 通过 _id 找到用户');
        } else {
          console.log('⚠️ 通过 _id 查询到的用户角色不是 student');
        }
      } catch (error) {
        console.log('⚠️ 通过 _id 查询失败，改为按手机号查询:', error && error.name);
      }
    }
    
    // 如果通过 _id 没找到，尝试通过 phone 查询
    if (!user && userInfo.phone) {
      console.log('🔍 使用手机号查询用户');
      const userResult = await db.collection('users').where({
        phone: String(userInfo.phone),
        role: 'student'
      }).get();
      
      if (userResult.data.length > 0) {
        user = userResult.data[0];
        console.log('✅ 通过手机号找到用户');
      }
    }
    
    if (!user) {
      console.log('❌ 未找到用户信息');
      return {
        success: false,
        message: '未找到用户信息，请检查登录状态'
      };
    }
    
    console.log('✅ 已找到用户');
    
    // 验证检查记录是否存在
    const inspectionResult = await db.collection('inspections').doc(inspectionId).get();
    
    if (!inspectionResult.data) {
      return {
        success: false,
        message: '检查记录不存在'
      };
    }
    
    const inspection = inspectionResult.data;
    console.log('✅ 找到检查记录:', inspection.dormitoryNumber, inspection.totalScore);
    
    // 验证用户是否有权限提交整改（检查记录中的寝室号与用户寝室号一致）
    if (inspection.dormitoryNumber !== user.dormitoryNumber) {
      return {
        success: false,
        message: '无权限提交该寝室的整改'
      };
    }
    
    // 检查是否已有整改记录
    const existingRectification = await db.collection('rectifications').where({
      inspectionId: inspectionId
    }).get();
    
    if (existingRectification.data.length > 0) {
      // 更新现有整改记录
      const rectification = existingRectification.data[0];
      console.log('🔍 更新现有整改记录:', rectification._id);
      
      await db.collection('rectifications').doc(rectification._id).update({
        data: {
          submitterId: user._id, // 提交人的 _id（用于查询和关联）
          rectificationContent: content,
          rectificationPhotos: photos,
          rectificationTime: time || new Date(),
          status: 'completed', // 学生提交后状态为待审核
          updatedAt: new Date()
        }
      });
      
      console.log('✅ 整改记录更新成功');
      
      return {
        success: true,
        message: '整改提交成功',
        data: {
          rectificationId: rectification._id,
          status: 'completed'
        }
      };
    } else {
      // 创建新的整改记录
      console.log('🔍 创建新的整改记录');
      
      const rectificationData = {
        inspectionId: inspectionId,
        dormitoryNumber: user.dormitoryNumber,
        submitterId: user._id, // 提交人的 _id（用于查询和关联）
        studentId: user.studentId, // 学号（用于显示）
        studentName: user.name || user.realName,
        rectificationContent: content,
        rectificationPhotos: photos,
        rectificationTime: time || new Date(),
        status: 'completed', // 学生提交后状态为待审核
        createdAt: new Date(),
        updatedAt: new Date()
      };
      
      const result = await db.collection('rectifications').add({
        data: rectificationData
      });
      
      console.log('✅ 整改记录创建成功:', result._id);
      
      return {
        success: true,
        message: '整改提交成功',
        data: {
          rectificationId: result._id,
          status: 'completed'
        }
      };
    }
    
  } catch (error) {
    console.error('❌ 提交整改失败:', error);
    return {
      success: false,
      message: '提交整改失败: ' + error.message
    };
  }
};
exports.main = require('./_shared/guard').protect('submitRectification', cloud, exports.main);
