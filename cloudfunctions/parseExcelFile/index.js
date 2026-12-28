// 解析Excel文件
const cloud = require('wx-server-sdk');
cloud.init({
  env: cloud.DYNAMIC_CURRENT_ENV
});

const XLSX = require('xlsx');

exports.main = async (event, context) => {
  try {
    const { fileData, type } = event; // 添加type参数
    
    console.log('解析Excel文件，数据长度:', fileData ? fileData.length : 0, '类型:', type);
    
    if (!fileData) {
      return {
        success: false,
        message: '文件数据不能为空'
      };
    }
    
    // 将base64数据转换为Buffer
    const buffer = Buffer.from(fileData, 'base64');
    
    // 解析Excel文件
    const workbook = XLSX.read(buffer, { type: 'buffer' });
    const sheetName = workbook.SheetNames[0];
    const worksheet = workbook.Sheets[sheetName];
    
    // 转换为JSON
    const jsonData = XLSX.utils.sheet_to_json(worksheet, { header: 1 });
    
    if (jsonData.length < 2) {
      return {
        success: false,
        message: 'Excel文件数据不足，至少需要标题行和一行数据'
      };
    }
    
    // 获取标题行
    const headers = jsonData[0];
    console.log('Excel标题行:', headers);
    
    // 根据类型验证不同的列
    let requiredColumns, resultData;
    
    if (type === 'inspection_task') {
      // 查寝任务模板
      requiredColumns = ['学号', '学生姓名', '寝室号'];
      const columnIndexes = {};
      
      for (const requiredCol of requiredColumns) {
        const index = headers.findIndex(header => 
          header && header.toString().trim() === requiredCol
        );
        if (index === -1) {
          return {
            success: false,
            message: `缺少必需的列: ${requiredCol}`
          };
        }
        columnIndexes[requiredCol] = index;
      }
      
      // 解析查寝任务数据
      const tasks = [];
      for (let i = 1; i < jsonData.length; i++) {
        const row = jsonData[i];
        
        // 跳过空行
        if (!row || row.every(cell => !cell || cell.toString().trim() === '')) {
          continue;
        }
        
        const task = {
          studentId: row[columnIndexes['学号']] ? row[columnIndexes['学号']].toString().trim() : '',
          studentName: row[columnIndexes['学生姓名']] ? row[columnIndexes['学生姓名']].toString().trim() : '',
          dormitoryNumber: row[columnIndexes['寝室号']] ? row[columnIndexes['寝室号']].toString().trim() : ''
        };
        
        // 验证数据完整性
        if (!task.studentId || !task.studentName || !task.dormitoryNumber) {
          console.warn(`第${i+1}行数据不完整:`, task);
          continue;
        }
        
        tasks.push(task);
      }
      
      console.log(`解析完成，共${tasks.length}条有效查寝任务数据`);
      resultData = tasks;
      
    } else {
      // 寝室调换模板（默认）
      requiredColumns = ['姓名', '手机号', '学号', '原寝室号', '现寝室号'];
      const columnIndexes = {};
      
      for (const requiredCol of requiredColumns) {
        const index = headers.findIndex(header => 
          header && header.toString().trim() === requiredCol
        );
        if (index === -1) {
          return {
            success: false,
            message: `缺少必需的列: ${requiredCol}`
          };
        }
        columnIndexes[requiredCol] = index;
      }
      
      // 解析数据行
      const students = [];
      for (let i = 1; i < jsonData.length; i++) {
        const row = jsonData[i];
        
        // 跳过空行
        if (!row || row.every(cell => !cell || cell.toString().trim() === '')) {
          continue;
        }
        
        const student = {
          name: row[columnIndexes['姓名']] ? row[columnIndexes['姓名']].toString().trim() : '',
          phone: row[columnIndexes['手机号']] ? row[columnIndexes['手机号']].toString().trim() : '',
          studentId: row[columnIndexes['学号']] ? row[columnIndexes['学号']].toString().trim() : '',
          oldDormitory: row[columnIndexes['原寝室号']] ? row[columnIndexes['原寝室号']].toString().trim() : '',
          newDormitory: row[columnIndexes['现寝室号']] ? row[columnIndexes['现寝室号']].toString().trim() : ''
        };
        
        // 验证数据完整性
        if (!student.name || !student.phone || !student.studentId || !student.oldDormitory || !student.newDormitory) {
          console.warn(`第${i+1}行数据不完整:`, student);
          continue;
        }
        
        students.push(student);
      }
      
      console.log(`解析完成，共${students.length}条有效数据`);
      resultData = students;
    }
    
    return {
      success: true,
      data: resultData
    };
    
  } catch (error) {
    console.error('解析Excel文件失败:', error);
    return {
      success: false,
      message: '解析文件失败: ' + error.message
    };
  }
};
exports.main = require('./_shared/guard').protect('parseExcelFile', cloud, exports.main);
