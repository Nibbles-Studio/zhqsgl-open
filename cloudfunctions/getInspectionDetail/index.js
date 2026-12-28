const cloud = require('wx-server-sdk');

cloud.init({
  env: cloud.DYNAMIC_CURRENT_ENV
});

const db = cloud.database();

exports.main = async (event, context) => {
  const { id } = event;
  
  try {
    console.log('🔍 开始获取检查详情，检查ID:', id);
    console.log('🔍 检查ID类型:', typeof id);
    console.log('🔍 检查ID长度:', id ? id.length : 'null');
    
    // 获取检查详情（尝试多个集合和查询方式）
    let inspectionResult;
    let inspection = null;
    
    // 方式1：从inspections集合查询
    try {
      console.log('🔍 尝试从inspections集合查询ID:', id);
      inspectionResult = await db.collection('inspections').doc(id).get();
      console.log('✅ inspections集合查询成功，数据:', inspectionResult.data ? '存在' : '不存在');
      if (inspectionResult.data) {
        inspection = inspectionResult.data;
      }
    } catch (err) {
      console.log('⚠️ 从inspections集合查询失败，错误:', err.message);
    }
    
    // 方式2：从inspection_reports集合查询
    if (!inspection) {
      try {
        console.log('🔍 尝试从inspection_reports集合查询ID:', id);
        inspectionResult = await db.collection('inspection_reports').doc(id).get();
        console.log('✅ inspection_reports集合查询成功，数据:', inspectionResult.data ? '存在' : '不存在');
        if (inspectionResult.data) {
          inspection = inspectionResult.data;
        }
      } catch (err2) {
        console.log('⚠️ 从inspection_reports集合查询失败，错误:', err2.message);
      }
    }
    
    // 方式3：通过where查询（可能ID是字符串格式）
    if (!inspection) {
      try {
        console.log('🔍 尝试通过where查询inspections集合，ID:', id);
        const whereResult = await db.collection('inspections').where({
          _id: id
        }).get();
        console.log('✅ where查询inspections结果:', whereResult.data.length, '条记录');
        if (whereResult.data.length > 0) {
          inspection = whereResult.data[0];
        }
      } catch (err3) {
        console.log('⚠️ where查询inspections失败，错误:', err3.message);
      }
    }
    
    // 方式4：通过where查询inspection_reports集合
    if (!inspection) {
      try {
        console.log('🔍 尝试通过where查询inspection_reports集合，ID:', id);
        const whereResult = await db.collection('inspection_reports').where({
          _id: id
        }).get();
        console.log('✅ where查询inspection_reports结果:', whereResult.data.length, '条记录');
        if (whereResult.data.length > 0) {
          inspection = whereResult.data[0];
        }
      } catch (err4) {
        console.log('⚠️ where查询inspection_reports失败，错误:', err4.message);
      }
    }
    
    // 方式5：通过inspectionId字段查询（可能ID是检查记录的ID，但存储在整改记录中）
    if (!inspection) {
      try {
        console.log('🔍 尝试通过inspectionId字段查询，ID:', id);
        const inspectionIdResult = await db.collection('rectifications').where({
          inspectionId: id
        }).get();
        console.log('✅ inspectionId查询结果:', inspectionIdResult.data.length, '条记录');
        if (inspectionIdResult.data.length > 0) {
          // 如果找到整改记录，尝试通过inspectionId查找原始检查记录
          const rectification = inspectionIdResult.data[0];
          console.log('🔍 找到整改记录，inspectionId:', rectification.inspectionId);
          
          // 再次尝试查找原始检查记录
          try {
            const originalResult = await db.collection('inspections').doc(rectification.inspectionId).get();
            if (originalResult.data) {
              inspection = originalResult.data;
              console.log('✅ 通过整改记录找到原始检查记录');
            }
          } catch (err5) {
            console.log('⚠️ 通过整改记录查找原始检查记录失败:', err5.message);
          }
        }
      } catch (err5) {
        console.log('⚠️ inspectionId查询失败，错误:', err5.message);
      }
    }
    
    // 方式6：直接通过整改记录ID查询（如果传递的就是整改记录ID）
    if (!inspection) {
      try {
        console.log('🔍 尝试直接通过整改记录ID查询，ID:', id);
        const rectificationResult = await db.collection('rectifications').doc(id).get();
        console.log('✅ 整改记录查询结果:', rectificationResult.data ? '存在' : '不存在');
        if (rectificationResult.data) {
          const rectification = rectificationResult.data;
          console.log('🔍 找到整改记录，inspectionId:', rectification.inspectionId);
          
          // 通过inspectionId查找原始检查记录
          try {
            const originalResult = await db.collection('inspections').doc(rectification.inspectionId).get();
            if (originalResult.data) {
              inspection = originalResult.data;
              console.log('✅ 通过整改记录ID找到原始检查记录');
            }
          } catch (err6) {
            console.log('⚠️ 通过整改记录ID查找原始检查记录失败:', err6.message);
          }
        }
      } catch (err6) {
        console.log('⚠️ 整改记录ID查询失败，错误:', err6.message);
      }
    }
    
    // 如果所有方式都找不到记录
    if (!inspection) {
      console.log('❌ 所有查询方式都未找到检查记录');
      return {
        success: false,
        message: '检查记录不存在'
      };
    }
    
    console.log('📋 检查记录数据:', JSON.stringify(inspection, null, 2));
    
    // 直接使用检查记录中的studentNames字段
    const studentNames = Array.isArray(inspection.studentNames) ? inspection.studentNames : [];
    console.log('📋 检查记录中的学生姓名:', studentNames);
    
    // 获取检查员信息（如果存在inspectorId）
    let inspector = null;
    if (inspection.inspectorId) {
      try {
        const inspectorResult = await db.collection('users').doc(inspection.inspectorId).get();
        inspector = inspectorResult.data;
      } catch (err) {
        console.log('⚠️ 获取检查员信息失败，使用默认值');
      }
    }
    
    // 获取负责教师列表（teacherId 现在是数组）
    let teacherNames = [];
    if (inspection.teacherId && Array.isArray(inspection.teacherId) && inspection.teacherId.length > 0) {
      try {
        console.log('🔍 获取负责教师信息，teacherId数组:', inspection.teacherId);
        const teachersResult = await db.collection('users')
          .where({
            _id: db.command.in(inspection.teacherId)
          })
          .field({
            name: true,
            _id: true
          })
          .get();
        
        teacherNames = teachersResult.data.map(teacher => teacher.name).filter(name => name);
        console.log('✅ 获取到负责教师姓名列表:', teacherNames);
      } catch (err) {
        console.log('⚠️ 获取负责教师信息失败:', err.message);
        teacherNames = [];
      }
    }
    
    // 获取历史检查记录（从两个集合查询）
    let historyResult;
    try {
      // 先从inspections集合查询
      historyResult = await db.collection('inspections')
        .where({
          dormitoryNumber: inspection.dormitoryNumber,
          _id: db.command.neq(id)
        })
        .orderBy('inspectionTime', 'desc')
        .limit(5)
        .get();
    } catch (err) {
      console.log('⚠️ 从inspections集合查询历史记录失败，尝试从inspection_reports集合查询');
      try {
        historyResult = await db.collection('inspection_reports')
          .where({
            dormitoryNumber: inspection.dormitoryNumber,
            _id: db.command.neq(id)
          })
          .orderBy('inspectionTime', 'desc')
          .limit(5)
          .get();
      } catch (err2) {
        console.log('❌ 从inspection_reports集合查询历史记录也失败');
        historyResult = { data: [] };
      }
    }
    
    const history = historyResult.data.map(item => ({
      date: item.inspectionTime || item.createdAt,
      score: item.totalScore || item.score || 0,
      inspector: item.inspector || item.inspectorName || '系统',
      issues: (item.issues || []).map(issue => issue.name || issue.description || issue).filter(Boolean)
    }));
    
    // 解析寝室号获取楼栋和楼层
    let building = '';
    let floor = '';
    if (inspection.dormitoryNumber) {
      if (inspection.dormitoryNumber.includes('-')) {
        const parts = inspection.dormitoryNumber.split('-');
        building = parts[0];
        floor = parts[1].charAt(0);
      } else if (inspection.dormitoryNumber.includes('栋')) {
        // 处理 "X栋XXX" 格式
        const match = inspection.dormitoryNumber.match(/(\d+)栋(\d+)/);
        if (match) {
          building = match[1] + '栋';
          floor = match[2].charAt(0);
        }
      } else {
        // 如果无法解析，直接使用原始值
        building = inspection.dormitoryNumber;
      }
    }
    
    // 处理图片URL，确保它们可以正确显示
    const processedPhotos = (inspection.photos || []).map(photo => {
      // 如果photo已经是URL格式，直接使用
      if (typeof photo === 'string' && (photo.startsWith('http') || photo.startsWith('https'))) {
        return {
          url: photo,
          description: '检查照片'
        };
      }
      // 如果photo是fileID，获取临时访问URL
      else if (typeof photo === 'string') {
        return {
          url: photo, // 保持fileID，前端可能需要处理
          description: '检查照片'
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
          description: '检查照片'
        };
      }
    });
    
    // 获取整改信息
    let rectification = null;
    try {
      console.log('🔍 查询整改信息，检查ID:', inspection._id);
      const rectificationResult = await db.collection('rectifications').where({
        inspectionId: inspection._id
      }).get();
      
      if (rectificationResult.data && rectificationResult.data.length > 0) {
        const rectificationData = rectificationResult.data[0];
        console.log('✅ 找到整改记录:', rectificationData._id);
        console.log('🔍 整改记录原始数据:', rectificationData);
        
        // 处理整改数据 - 与学生端保持一致的字段映射
        console.log('🔍 整改记录原始deadline字段:', rectificationData.deadline);
        console.log('🔍 整改记录deadline字段类型:', typeof rectificationData.deadline);
        
        rectification = {
          ...rectificationData,
          // 时间格式化
          rectificationTimeFormatted: rectificationData.rectificationTime ? formatTimeForDisplay(rectificationData.rectificationTime) : 
                                     (rectificationData.createdAt ? formatTimeForDisplay(rectificationData.createdAt) : null),
          reviewedAtFormatted: rectificationData.reviewedAt ? formatTimeForDisplay(rectificationData.reviewedAt) : null,
          // 字段映射 - 与学生端保持一致
          rectificationContent: rectificationData.rectificationContent || rectificationData.content || '',
          rectificationPhotos: rectificationData.rectificationPhotos || rectificationData.photos || [],
          status: rectificationData.status || 'pending',
          reviewNotes: rectificationData.reviewNotes || rectificationData.notes || '',
          // 处理整改截止时间
          deadline: rectificationData.deadline || null
        };
        
        console.log('🔍 处理后的整改数据deadline:', rectification.deadline);
        
        console.log('🔍 处理后的整改数据:', rectification);
      } else {
        console.log('ℹ️ 未找到整改记录');
      }
    } catch (err) {
      console.log('⚠️ 查询整改信息失败:', err.message);
    }
    
    // 构建返回数据
    const inspectionDetail = {
      id: inspection._id,
      dormitoryNumber: inspection.dormitoryNumber,
      building: building,
      floor: floor,
      studentNames: studentNames,
      teacherNames: teacherNames, // 添加负责教师姓名列表（数组）
      inspectionType: inspection.type || 'routine',
      inspectionTypeText: getInspectionTypeText(inspection.type || 'routine'),
      inspectionTime: inspection.inspectionTime || inspection.createdAt,
      inspector: inspector ? (inspector.name || inspector.realName) : (inspection.inspector || '系统'),
      isStudentInspector: typeof inspection.isStudentInspector === 'boolean' ? inspection.isStudentInspector : null,
      status: inspection.status || 'completed',
      statusText: getStatusText(inspection.status || 'completed'),
      checkItems: inspection.checkItems || [],
      totalScore: inspection.totalScore || inspection.score || 0,
      scoreLevel: getScoreLevel(inspection.totalScore || inspection.score || 0),
      scoreLevelText: getScoreLevelText(getScoreLevel(inspection.totalScore || inspection.score || 0)),
      issues: inspection.issues || [],
      photos: processedPhotos,
      overallNotes: inspection.overallNotes || '',
      followUpRequired: inspection.followUpRequired || false,
      nextInspectionDate: inspection.nextInspectionDate,
      history,
      rectification: rectification // 添加整改信息
    };
    
    return {
      success: true,
      data: inspectionDetail
    };
    
  } catch (error) {
    console.error('获取检查详情失败:', error);
    return {
      success: false,
      message: '获取检查详情失败'
    };
  }
};

function getInspectionTypeText(type) {
  const typeMap = {
    routine: '常规检查',
    special: '专项检查',
    random: '随机检查',
    followup: '复查'
  };
  return typeMap[type] || '未知';
}

function getScoreLevel(score) {
  if (score >= 95) return 'excellent'; // 95~100 五星
  if (score >= 90) return 'good';      // 90~95 四星
  if (score >= 85) return 'fair';      // 85~90 三星
  return 'poor'; // 85分以下 二星
}

function getStatusText(status) {
  const statusMap = {
    pending: '待检查',
    inProgress: '检查中',
    completed: '已完成',
    cancelled: '已取消'
  };
  return statusMap[status] || '未知';
}

function getScoreLevelText(level) {
  const levelMap = {
    excellent: '五星',
    good: '四星',
    fair: '三星',
    poor: '二星'
  };
  return levelMap[level] || '未知';
}

function formatTimeForDisplay(date) {
  if (!date) return '';
  
  const d = new Date(date);
  if (isNaN(d.getTime())) return '';
  
  // 转换为UTC+8时区（北京时间）
  const utc8Date = new Date(d.getTime() + (8 * 60 * 60 * 1000));
  
  // 获取UTC+8时间
  const year = utc8Date.getUTCFullYear();
  const month = String(utc8Date.getUTCMonth() + 1).padStart(2, '0');
  const day = String(utc8Date.getUTCDate()).padStart(2, '0');
  
  return `${year}/${month}/${day}`;
}
exports.main = require('./_shared/guard').protect('getInspectionDetail', cloud, exports.main);
