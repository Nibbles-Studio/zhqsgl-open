// 获取检查记录
const cloud = require('wx-server-sdk');
cloud.init({
  env: cloud.DYNAMIC_CURRENT_ENV
});

const db = cloud.database();

exports.main = async (event, context) => {
  const { dormitoryId, limit = 20, skip = 0 } = event;
  
  try {
    // 检查必要参数
    if (!dormitoryId) {
      return {
        success: false,
        message: '缺少必要参数：寝室ID'
      };
    }
    
    // 根据传入的ID类型判断查询方式
    let dormitoryNumber = dormitoryId;
    
    // 如果传入的是生成的ID格式 "dorm_XXX"，提取寝室号
    if (dormitoryId.startsWith('dorm_')) {
      dormitoryNumber = dormitoryId.substring(5); // 移除 "dorm_" 前缀
    }
    
    console.log('查询检查记录，寝室号:', dormitoryNumber);
    
    // 获取检查记录
    const inspectionsResult = await db.collection('inspections')
      .where({
        dormitoryNumber: dormitoryNumber
      })
      .orderBy('inspectionTime', 'desc')
      .skip(skip)
      .limit(limit)
      .get()
      .catch(err => {
        console.error('查询检查记录失败:', err);
        throw new Error('查询检查记录失败');
      });
    
    console.log('📊 查询到的记录数:', inspectionsResult.data.length);
    if (inspectionsResult.data.length > 0) {
      console.log('📊 第一条原始记录示例:', {
        _id: inspectionsResult.data[0]._id,
        dormitoryNumber: inspectionsResult.data[0].dormitoryNumber,
        inspectionTime: inspectionsResult.data[0].inspectionTime,
        inspectorName: inspectionsResult.data[0].inspectorName,
        score: inspectionsResult.data[0].score
      });
    }
    
    // 处理检查记录数据
    const records = inspectionsResult.data.map(inspection => {
      const score = inspection.score || 0;
      let result = '良好';
      let resultColor = 'success';
      
      if (score >= 95) {
        result = '五星';
        resultColor = 'success';
      } else if (score >= 90) {
        result = '四星';
        resultColor = 'success';
      } else if (score >= 85) {
        result = '三星';
        resultColor = 'warning';
      } else {
        result = '二星';
        resultColor = 'danger';
      }
      
      // 处理问题列表
      const problems = (inspection.problems || []).map(problem => ({
        id: problem.id || problem._id,
        type: problem.type || '其他',
        description: problem.description || '',
        severity: problem.severity || 'medium',
        status: problem.status || 'pending',
        statusText: getProblemStatusText(problem.status),
        images: problem.images || [],
        createTime: problem.createTime || inspection.inspectionTime,
        resolveTime: problem.resolveTime || null
      }));
      
      return {
        id: inspection._id,
        type: inspection.type || 'routine', // routine: 日常检查 import: 导入记录
        date: formatDate(inspection.inspectionTime), // 格式化日期显示
        inspector: inspection.inspectorName || '系统',
        inspectorId: inspection.inspectorId || '',
        score: score,
        result: result,
        resultColor: resultColor,
        status: inspection.status || 'completed',
        statusText: getInspectionStatusText(inspection.status),
        problems: problems.map(p => p.description).filter(Boolean), // 转换为字符串数组用于显示
        problemsDetail: problems, // 保留完整问题对象
        images: inspection.images || [],
        notes: inspection.notes || '',
        duration: inspection.duration || 0, // 检查耗时（分钟）
        weather: inspection.weather || '', // 天气情况
        temperature: inspection.temperature || '', // 温度
        hasProblems: problems.length > 0,
        problemCount: problems.length,
        unresolvedCount: problems.filter(p => p.status === 'pending' || p.status === 'processing').length
      };
    });
    
    // 获取总记录数
    const totalResult = await db.collection('inspections')
      .where({
        dormitoryNumber: dormitoryNumber
      })
      .count()
      .catch(err => {
        console.error('获取记录总数失败', err);
        return { total: 0 };
      });
    
    return {
      success: true,
      data: records,
      total: totalResult.total,
      hasMore: (skip + limit) < totalResult.total
    };
    
  } catch (error) {
    console.error('获取检查记录失败:', error);
    return {
      success: false,
      message: '获取检查记录失败: ' + (error.message || '未知错误')
    };
  }
};

// 获取问题状态文本
function getProblemStatusText(status) {
  const statusMap = {
    'pending': '待处理',
    'processing': '处理中',
    'resolved': '已解决',
    'ignored': '已忽略'
  };
  return statusMap[status] || '未知';
}

// 获取检查状态文本
function getInspectionStatusText(status) {
  const statusMap = {
    'completed': '已完成',
    'rectifying': '整改中',
    'unrectified': '未整改',
    'cancelled': '已取消'
  };
  return statusMap[status] || '未知';
}

// 格式化日期
function formatDate(date) {
  if (!date) return '未知时间';
  
  try {
    const d = new Date(date);
    const year = d.getFullYear();
    const month = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    const hours = String(d.getHours()).padStart(2, '0');
    const minutes = String(d.getMinutes()).padStart(2, '0');
    
    return `${year}-${month}-${day} ${hours}:${minutes}`;
  } catch (error) {
    console.error('日期格式化失败:', error);
    return '时间格式错误';
  }
}
exports.main = require('./_shared/guard').protect('getInspectionRecords', cloud, exports.main);
