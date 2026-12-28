'use strict';

const cloud = require('wx-server-sdk');
cloud.init({
  env: cloud.DYNAMIC_CURRENT_ENV
});

const XLSX = require('xlsx');

const HEADERS = ['姓名', '手机号', '学号', '学院', '班级', '入学年份', '性别', '角色', '身份', '邮箱', '寝室号', '是否党员', '是否学生干部', '是否寝室长'];

// 示例只放在第二张表。姓名以「示例」开头且邮箱是 user@example.com 时，导入会跳过，不会写成学生。
const SAMPLE_ROWS = [
  ['示例甲', '13800001001', '0012022001', '计算机学院', '计算机一班', '2022', '男', '学生', '本科生', 'user@example.com', '1-101', '否', '否', '否'],
  ['示例乙', '13800001002', '0012022002', '计算机学院', '计算机一班', '2022', '女', '学生', '研究生', 'user@example.com', '1-102', '是', '否', '否'],
  ['示例丙', '13800001003', '0012022003', '计算机学院', '计算机一班', '2022', '男', '学生', '专升本', 'user@example.com', '1-103', '否', '是', '是']
];

function buildWorkbook() {
  const workbook = XLSX.utils.book_new();
  const sheet = XLSX.utils.aoa_to_sheet([HEADERS]);
  const widths = HEADERS.map((header) => ({ wch: Math.max(String(header).length * 2, 12) }));
  sheet['!cols'] = widths;
  XLSX.utils.book_append_sheet(workbook, sheet, '学生数据');

  const sample = XLSX.utils.aoa_to_sheet([HEADERS].concat(SAMPLE_ROWS));
  sample['!cols'] = widths;
  XLSX.utils.book_append_sheet(workbook, sample, '示例');
  return workbook;
}

exports.main = async (event, context, actor) => {
  try {
    const type = event && event.type;
    if (type !== 'student') {
      return {
        success: false,
        message: '不支持的模板类型'
      };
    }

    const fileName = '学生导入模板.xlsx';
    const excelBuffer = XLSX.write(buildWorkbook(), { type: 'buffer', bookType: 'xlsx' });
    const uploadResult = await cloud.uploadFile({
      cloudPath: 'templates/' + fileName,
      fileContent: excelBuffer
    });
    const downloadResult = await cloud.getTempFileURL({
      fileList: [uploadResult.fileID]
    });
    const file = downloadResult && Array.isArray(downloadResult.fileList) ? downloadResult.fileList[0] : null;
    if (!file || !file.tempFileURL) {
      return {
        success: false,
        message: '获取下载链接失败'
      };
    }

    return {
      success: true,
      data: {
        templateUrl: file.tempFileURL,
        fileName: fileName
      }
    };
  } catch (error) {
    console.error('生成学生导入模板失败');
    return {
      success: false,
      message: '生成模板失败'
    };
  }
};
exports.main = require('./_shared/guard').protect('generateStudentImportTemplate', cloud, exports.main);
