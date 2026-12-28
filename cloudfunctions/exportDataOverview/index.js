// 导出数据总览
const cloud = require('wx-server-sdk');

cloud.init({
  env: cloud.DYNAMIC_CURRENT_ENV
});

const db = cloud.database();

exports.main = async (event, context) => {
  try {
    const { dateRange, dataType } = event;
    const [startDate, endDate] = dateRange;
    
    let exportData = [];
    let recordCount = 0;
    
    // 根据数据类型导出不同的数据
    switch (dataType) {
      case '查寝记录':
        exportData = await exportInspectionRecords(startDate, endDate);
        break;
      case '问题记录':
        exportData = await exportProblemRecords(startDate, endDate);
        break;
      default:
        // 导出全部数据
        const inspections = await exportInspectionRecords(startDate, endDate);
        const problems = await exportProblemRecords(startDate, endDate);
        
        exportData = {
          inspections,
          problems
        };
        recordCount = inspections.length + problems.length;
        break;
    }
    
    if (dataType !== '全部') {
      recordCount = exportData.length;
    }
    
    // 生成导出文件并上传到云存储
    const fileName = `data_export_${dataType}_${Date.now()}.json`;
    const fileContent = JSON.stringify(exportData, null, 2);
    
    // 上传到云存储
    const uploadResult = await cloud.uploadFile({
      cloudPath: `exports/${fileName}`,
      fileContent: Buffer.from(fileContent, 'utf8')
    });
    
    // 记录导出日志
    await db.collection('export_logs').add({
      data: {
        fileName,
        fileId: uploadResult.fileID,
        dataType,
        dateRange,
        recordCount,
        exportTime: new Date(),
        exportBy: cloud.getWXContext().OPENID
      }
    });
    
    return {
      success: true,
      data: {
        fileName,
        fileId: uploadResult.fileID,
        recordCount
      },
      message: '导出成功'
    };
  } catch (error) {
    console.error('导出数据总览失败:', error);
    return {
      success: false,
      message: '导出失败'
    };
  }
};

// 导出查寝记录
async function exportInspectionRecords(startDate, endDate) {
  const result = await db.collection('inspections')
    .where({
      inspectionDate: db.command.gte(startDate).and(db.command.lte(endDate))
    })
    .orderBy('inspectionDate', 'desc')
    .get();
  
  return result.data.map(item => ({
    寝室ID: item.dormitoryId,
    寝室名称: item.dormitoryName,
    检查时间: item.inspectionDate,
    检查状态: item.status,
    检查人: item.inspector,
    问题列表: item.issues ? item.issues.join(';') : '',
    整改状态: item.rectificationStatus || '未整改',
    创建时间: item.createTime
  }));
}

// 导出问题记录
async function exportProblemRecords(startDate, endDate) {
  const result = await db.collection('problems')
    .where({
      createTime: db.command.gte(new Date(startDate)).and(db.command.lte(new Date(endDate)))
    })
    .orderBy('createTime', 'desc')
    .get();
  
  return result.data.map(item => ({
    问题标题: item.title,
    问题描述: item.description,
    寝室ID: item.dormitoryId,
    寝室名称: item.dormitoryName,
    报告人: item.reporter,
    问题状态: item.status,
    优先级: item.priority,
    创建时间: item.createTime,
    更新时间: item.updateTime
  }));
}

exports.main = require('./_shared/guard').protect('exportDataOverview', cloud, exports.main);
