const cloud = require('wx-server-sdk');
const xlsx = require('node-xlsx').default;

cloud.init({
  env: cloud.DYNAMIC_CURRENT_ENV
});

const db = cloud.database();
const _ = db.command;

exports.main = async (event, context) => {
  const { dateRange } = event;
  
  try {
    const [startDateStr, endDateStr] = dateRange;
    
    // 解析日期范围（精确到天，北京时间）
    const startDate = new Date(startDateStr + ' 00:00:00');
    const endDate = new Date(endDateStr + ' 23:59:59');
    
    console.log('导出时间范围:', { startDate, endDate });
    
    // 查询检查记录（分批查询，避免超时）
    let allRecords = [];
    const MAX_LIMIT = 100;
    let hasMore = true;
    let skip = 0;
    
    while (hasMore) {
      const result = await db.collection('inspections')
        .where({
          inspectionTime: _.gte(startDate).and(_.lte(endDate))
        })
        .orderBy('inspectionTime', 'desc')
        .skip(skip)
        .limit(MAX_LIMIT)
        .get();
      
      allRecords = allRecords.concat(result.data);
      
      if (result.data.length < MAX_LIMIT) {
        hasMore = false;
      } else {
        skip += MAX_LIMIT;
      }
    }
    
    console.log(`查询到 ${allRecords.length} 条记录`);
    
    if (allRecords.length === 0) {
      return {
        success: false,
        message: '该时间范围内没有查寝记录'
      };
    }
    
    // 获取所有寝室号，批量查询寝室信息
    const dormitoryNumbers = [...new Set(allRecords.map(r => r.dormitoryNumber || r.dormitoryName).filter(Boolean))];
    const dormitoryMap = await getDormitoryInfo(dormitoryNumbers);
    
    // 处理数据，生成Excel格式
    const excelData = await formatExcelData(allRecords, dormitoryMap);
    
    // 生成Excel文件
    const buffer = xlsx.build([{
      name: '查寝记录',
      data: excelData,
      options: {}
    }]);
    
    // 上传到云存储
    const fileName = `查寝记录_${startDateStr}_${endDateStr}_${Date.now()}.xlsx`;
    const uploadResult = await cloud.uploadFile({
      cloudPath: `exports/${fileName}`,
      fileContent: buffer
    });
    
    console.log('文件上传成功:', uploadResult.fileID);
    
    return {
      success: true,
      data: {
        fileUrl: uploadResult.fileID,
        fileName: fileName,
        recordCount: allRecords.length
      },
      message: '导出成功'
    };
  } catch (error) {
    console.error('导出失败:', error);
    return {
      success: false,
      message: `导出失败: ${error.message}`,
      error: error.message
    };
  }
};

// 获取寝室信息
async function getDormitoryInfo(dormitoryNumbers) {
  const map = {};
  
  if (dormitoryNumbers.length === 0) {
    return map;
  }
  
  // 分批查询（每批20个）
  const batchSize = 20;
  for (let i = 0; i < dormitoryNumbers.length; i += batchSize) {
    const batch = dormitoryNumbers.slice(i, i + batchSize);
    const result = await db.collection('dormitories')
      .where({
        dormitoryNumber: _.in(batch)
      })
      .get();
    
    result.data.forEach(dorm => {
      map[dorm.dormitoryNumber] = dorm;
    });
  }
  
  return map;
}

// 格式化Excel数据
async function formatExcelData(records, dormitoryMap) {
  // Excel表头
  const headers = [
    '检查时间',
    '寝室号',
    '寝室成员',
    '班级',
    '负责辅导员',
    '检查问题',
    '总体备注',
    '整改状态',
    '整改日期',
    '整改备注'
  ];
  
  // 数据行
  const rows = records.map(record => {
    const dormNumber = record.dormitoryNumber || record.dormitoryName || '';
    const dormInfo = dormitoryMap[dormNumber] || {};
    
    // 检查时间（北京时间，精确到天）
    const inspectionTime = formatDateBeijing(record.inspectionTime);
    
    // 寝室成员
    const students = dormInfo.students || [];
    const studentNames = students.map(s => s.name || s.studentId).filter(Boolean).join('、') || '暂无';
    
    // 班级（去重）
    const classes = [...new Set(students.map(s => s.class || s.className).filter(Boolean))];
    const classNames = classes.join('、') || '暂无';
    
    // 负责辅导员
    let teacherName = '暂无';
    if (dormInfo.teachers && Array.isArray(dormInfo.teachers) && dormInfo.teachers.length > 0) {
      // 从 teachers 数组中获取第一个教师的名字
      teacherName = dormInfo.teachers.map(t => t.teacherName).filter(Boolean).join('、') || '暂无';
    } else if (dormInfo.teacherName) {
      teacherName = dormInfo.teacherName;
    } else if (dormInfo.teacher) {
      teacherName = dormInfo.teacher;
    }
    
    // 检查问题
    const issues = record.issues || record.problemTags || [];
    let problemText = '';
    if (Array.isArray(issues) && issues.length > 0) {
      problemText = issues.map(issue => {
        if (typeof issue === 'string') return issue;
        return issue.name || issue.type || issue.id || '';
      }).filter(Boolean).join('；');
    } else {
      problemText = '无';
    }
    
    // 总体备注
    const remarkRaw = record.remark || record.remarks || record.note || 
                      record.overallNotes || record.overall_notes || '';
    const remark = remarkRaw.trim() || '无';
    
    // 整改状态
    let rectificationStatus = '';
    if (!issues || issues.length === 0 || problemText === '无') {
      rectificationStatus = '无需整改';
    } else {
      const status = record.rectificationStatus || 
                     record.rectification_status || 
                     (record.rectification && record.rectification.status) || '';
      
      // 处理布尔值和数字类型的状态
      // 如果是 true 或 1，表示已整改；如果是 false 或 0，表示待整改
      if (status === true || status === 1 || status === '1' || status === 'true') {
        rectificationStatus = '已整改';
      } else if (status === false || status === 0 || status === '0' || status === 'false') {
        rectificationStatus = '待整改';
      } else {
        // 确保 status 是字符串类型
        const statusStr = String(status || '').toLowerCase();
        
        if (['approved', 'completed', 'done', 'passed', 'resolved', 'ok', '已通过', '已完成', '已整改'].includes(statusStr)) {
          rectificationStatus = '已整改';
        } else if (['pending', 'processing', 'in_progress', 'rejected', '待整改', '整改中', '未通过'].includes(statusStr)) {
          rectificationStatus = '待整改';
        } else if (statusStr && statusStr !== 'undefined' && statusStr !== 'null' && statusStr !== '') {
          // 如果有值但不匹配，显示该值（但排除undefined、null、空字符串）
          rectificationStatus = statusStr;
        } else {
          // 默认为待整改
          rectificationStatus = '待整改';
        }
      }
    }
    
    // 整改日期
    let rectificationDate = '未设定';
    if (rectificationStatus === '已整改' || rectificationStatus === '待整改') {
      const rectDate = record.rectificationDate || 
                       record.deadline ||
                       (record.rectification && record.rectification.date) ||
                       (record.rectification && record.rectification.deadline) ||
                       (record.rectification && record.rectification.completeTime);
      if (rectDate) {
        rectificationDate = formatDateBeijing(rectDate);
      }
    } else {
      // 无需整改的情况下显示"无"
      rectificationDate = '无';
    }
    
    // 整改备注
    let rectificationRemark = '无';
    if (rectificationStatus === '已整改' || rectificationStatus === '待整改') {
      const rectRemarkRaw = record.rectificationRemark || 
                            record.rectificationNote ||
                            (record.rectification && record.rectification.remark) || 
                            (record.rectification && record.rectification.note) || '';
      rectificationRemark = rectRemarkRaw.trim() || '无';
    }
    
    return [
      inspectionTime,
      dormNumber,
      studentNames,
      classNames,
      teacherName,
      problemText,
      remark,
      rectificationStatus,
      rectificationDate,
      rectificationRemark
    ];
  });
  
  return [headers, ...rows];
}

// 格式化日期为北京时间（精确到天）
function formatDateBeijing(dateInput) {
  if (!dateInput) return '';
  
  try {
    let date;
    if (dateInput instanceof Date) {
      date = dateInput;
    } else if (typeof dateInput === 'string') {
      // 处理ISO格式和其他格式
      date = new Date(dateInput.replace(' ', 'T'));
    } else {
      return '';
    }
    
    // 转换为北京时间（UTC+8）
    const beijingTime = new Date(date.getTime() + 8 * 60 * 60 * 1000);
    
    const year = beijingTime.getUTCFullYear();
    const month = String(beijingTime.getUTCMonth() + 1).padStart(2, '0');
    const day = String(beijingTime.getUTCDate()).padStart(2, '0');
    
    return `${year}-${month}-${day}`;
  } catch (error) {
    console.error('日期格式化错误:', error);
    return String(dateInput);
  }
}

exports.main = require('./_shared/guard').protect('exportInspectionRecords', cloud, exports.main);
