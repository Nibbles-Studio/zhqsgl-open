const cloud = require('wx-server-sdk');

cloud.init({
  env: cloud.DYNAMIC_CURRENT_ENV // 使用当前云环境
});

const db = cloud.database();

exports.main = async (event, context) => {
  const { id } = event;
  
  try {
    console.log('🔍 开始获取整改详情，整改ID:', id);
    
    // 获取整改详情
    console.log('🔍 查询整改记录，ID:', id);
    
    let rectification;
    try {
      const rectificationResult = await db.collection('rectifications').doc(id).get();
      console.log('📋 整改记录查询结果:', JSON.stringify(rectificationResult, null, 2));
      
      if (!rectificationResult.data) {
        console.log('❌ 整改记录不存在');
        return {
          success: false,
          message: '整改记录不存在'
        };
      }
      
      rectification = rectificationResult.data;
    } catch (docError) {
      console.log('❌ 整改记录查询失败，尝试通过检查ID查询');
      
      // 如果直接查询失败，尝试通过检查ID查询
      const rectificationResult = await db.collection('rectifications')
        .where({
          inspectionId: id
        })
        .get();
      
      console.log('📋 通过检查ID查询整改记录结果:', JSON.stringify(rectificationResult, null, 2));
      
      if (rectificationResult.data.length === 0) {
        console.log('❌ 通过检查ID也未找到整改记录');
        return {
          success: false,
          message: '整改记录不存在'
        };
      }
      
      rectification = rectificationResult.data[0];
    }
    
    console.log('📋 整改记录数据:', JSON.stringify(rectification, null, 2));
    
    // 获取相关的检查记录
    let inspection = null;
    if (rectification.inspectionId) {
      try {
        const inspectionResult = await db.collection('inspections').doc(rectification.inspectionId).get();
        if (inspectionResult.data) {
          inspection = inspectionResult.data;
          console.log('📋 已关联检查记录');
        }
      } catch (inspectionError) {
        console.log('⚠️ 获取检查记录失败:', inspectionError.message);
      }
    }
    
    // 获取学生信息（通过寝室号查询）
    const studentsResult = await db.collection('users')
      .where({
        $or: [
          { dormitoryNumber: rectification.dormitoryNumber },
          { dormitory: rectification.dormitoryNumber }
        ],
        role: 'student'
      })
      .get();
    
    const students = studentsResult.data;
    console.log('📋 学生数量:', students.length);
    
    // 获取检查员信息（如果存在inspectorId）
    let inspector = null;
    if (rectification.inspectorId) {
      try {
        const inspectorResult = await db.collection('users').doc(rectification.inspectorId).get();
        inspector = inspectorResult.data;
      } catch (err) {
        console.log('⚠️ 获取检查员信息失败，使用默认值');
      }
    }
    
    // 解析寝室号获取楼栋和楼层
    let building = '';
    let floor = '';
    if (rectification.dormitoryNumber) {
      if (rectification.dormitoryNumber.includes('-')) {
        const parts = rectification.dormitoryNumber.split('-');
        building = parts[0];
        floor = parts[1].charAt(0);
      } else if (rectification.dormitoryNumber.includes('栋')) {
        // 处理 "X栋XXX" 格式
        const match = rectification.dormitoryNumber.match(/(\d+)栋(\d+)/);
        if (match) {
          building = match[1] + '栋';
          floor = match[2].charAt(0);
        }
      } else {
        // 如果无法解析，直接使用原始值
        building = rectification.dormitoryNumber;
      }
    }
    
    // 处理整改照片
    const processedPhotos = (rectification.rectificationPhotos || rectification.photos || []).map(photo => {
      // 如果photo已经是URL格式，直接使用
      if (typeof photo === 'string' && (photo.startsWith('http') || photo.startsWith('https'))) {
        return {
          url: photo,
          description: '整改照片'
        };
      }
      // 如果photo是fileID，获取临时访问URL
      else if (typeof photo === 'string') {
        return {
          url: photo, // 保持fileID，前端可能需要处理
          description: '整改照片'
        };
      }
      // 如果photo是对象且包含url字段
      else if (photo && photo.url) {
        return photo;
      }
      // 其他情况，返回原始值
      else {
        return {
          url: photo,
          description: '整改照片'
        };
      }
    });
    
    // 构建返回数据
    const rectificationDetail = {
      id: rectification._id,
      inspectionId: rectification.inspectionId,
      dormitoryNumber: rectification.dormitoryNumber,
      building: building,
      floor: floor,
      studentNames: students.map(s => s.name || s.realName || '未知学生'),
      status: rectification.status || 'pending',
      statusText: getRectificationStatusText(rectification.status || 'pending'),
      createTime: rectification.createdAt || rectification.createTime,
      createTimeFormatted: formatTimeForDisplay(rectification.createdAt || rectification.createTime),
      rectificationTime: rectification.rectificationTime,
      rectificationTimeFormatted: formatTimeForDisplay(rectification.rectificationTime),
      reviewedAt: rectification.reviewedAt,
      reviewedAtFormatted: formatTimeForDisplay(rectification.reviewedAt),
      inspector: inspector ? (inspector.name || inspector.realName) : (rectification.inspector || '系统'),
      inspectorId: rectification.inspectorId || '',
      rectificationContent: rectification.rectificationContent || rectification.content || '',
      reviewNotes: rectification.reviewNotes || rectification.notes || '',
      photos: processedPhotos,
      issues: rectification.issues || [],
      deadline: rectification.deadline,
      totalScore: rectification.totalScore || 0,
      // 相关检查记录信息
      inspection: inspection ? {
        id: inspection._id,
        inspectionTime: inspection.inspectionTime,
        inspector: inspection.inspector || inspection.inspectorName || '系统',
        score: inspection.totalScore || inspection.score || 0,
        issues: inspection.issues || []
      } : null
    };
    
    return {
      success: true,
      data: rectificationDetail
    };
    
  } catch (error) {
    console.error('获取整改详情失败:', error);
    return {
      success: false,
      message: '获取整改详情失败: ' + error.message
    };
  }
};

// 获取整改状态文本
function getRectificationStatusText(status) {
  const statusMap = {
    pending: '待处理',
    submitted: '已提交',
    approved: '已通过',
    rejected: '已驳回'
  };
  return statusMap[status] || '未知';
}

// 统一的时间格式化函数
function formatTimeForDisplay(date) {
  if (!date) return '';
  
  const d = new Date(date);
  if (isNaN(d.getTime())) return '';
  
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  const hours = String(d.getHours()).padStart(2, '0');
  const minutes = String(d.getMinutes()).padStart(2, '0');
  
  return `${year}/${month}/${day} ${hours}:${minutes}`;
}
exports.main = require('./_shared/guard').protect('getRectificationDetail', cloud, exports.main);
