// 生成Excel模板
const cloud = require('wx-server-sdk');
cloud.init({
  env: cloud.DYNAMIC_CURRENT_ENV
});

const XLSX = require('xlsx');

exports.main = async (event, context) => {
  try {
    const { type } = event;
    
    console.log('生成Excel模板，类型:', type);
    
    let templateData = [];
    let fileName = '';
    
    if (type === 'dormitory') {
      // 寝室调换模板
      templateData = [
        ['姓名', '手机号', '学号', '原寝室号', '现寝室号'],
        ['张三', '13800000000', '2021001', '39-101', '39-102'],
        ['李四', '13800000000', '2021002', '39-101', '39-103'],
        ['王五', '13800000000', '2021003', '39-102', '39-104']
      ];
      fileName = '寝室调换模板.xlsx';
    } else if (type === 'inspection_task') {
      // 查寝任务分配模板
      templateData = [
        ['学号', '学生姓名', '寝室号'],
        ['2021001', '张三', '39-101'],
        ['2021002', '李四', '39-102'],
        ['2021003', '王五', '39-103']
      ];
      fileName = '查寝任务分配模板.xlsx';
    } else {
      return {
        success: false,
        message: '不支持的模板类型'
      };
    }
    
    // 创建工作簿
    const workbook = XLSX.utils.book_new();
    const worksheet = XLSX.utils.aoa_to_sheet(templateData);
    
    // 设置列宽
    let colWidths;
    if (type === 'dormitory') {
      colWidths = [
        { wch: 10 }, // 姓名
        { wch: 15 }, // 手机号
        { wch: 12 }, // 学号
        { wch: 12 }, // 原寝室号
        { wch: 12 }  // 现寝室号
      ];
    } else if (type === 'inspection_task') {
      colWidths = [
        { wch: 12 }, // 学号
        { wch: 10 }, // 学生姓名
        { wch: 12 }  // 寝室号
      ];
    }
    worksheet['!cols'] = colWidths;
    
    // 添加工作表
    XLSX.utils.book_append_sheet(workbook, worksheet, '数据');
    
    // 生成Excel文件
    const excelBuffer = XLSX.write(workbook, { type: 'buffer', bookType: 'xlsx' });
    
    // 上传到云存储
    const uploadResult = await cloud.uploadFile({
      cloudPath: `templates/${fileName}`,
      fileContent: excelBuffer
    });
    
    console.log('模板文件上传成功:', uploadResult.fileID);
    
    // 获取下载链接
    const downloadResult = await cloud.getTempFileURL({
      fileList: [uploadResult.fileID]
    });
    
    if (downloadResult.fileList && downloadResult.fileList.length > 0) {
      return {
        success: true,
        data: {
          templateUrl: downloadResult.fileList[0].tempFileURL,
          fileName: fileName
        }
      };
    } else {
      throw new Error('获取下载链接失败');
    }
    
  } catch (error) {
    console.error('生成Excel模板失败:', error);
    return {
      success: false,
      message: '生成模板失败: ' + error.message
    };
  }
};
exports.main = require('./_shared/guard').protect('generateExcelTemplate', cloud, exports.main);
