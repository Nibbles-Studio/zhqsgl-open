// 获取教师待处理任务
const cloud = require('wx-server-sdk');
cloud.init({
  env: cloud.DYNAMIC_CURRENT_ENV
});

const db = cloud.database();

exports.main = async (event, context) => {
  const { teacherOpenid, status, limit = 10, page = 1 } = event;
  
  try {
    console.log('获取教师任务，status:', status, 'limit:', limit, 'page:', page);
    
    // 根据openid获取教师信息
    const userResult = await db.collection('users').where({
      openid: teacherOpenid,
      role: 'teacher'
    }).get();
    
    // 如果没有找到用户，尝试使用_openid查询
    if (userResult.data.length === 0) {
      console.log('使用openid未找到教师，尝试使用_openid查询');
      const userResult2 = await db.collection('users').where({
        _openid: teacherOpenid,
        role: 'teacher'
      }).get();
      
      if (userResult2.data.length > 0) {
        console.log('使用_openid找到教师');
        return processTeacherData(userResult2.data[0]);
      }
      
      // 如果还是没找到，尝试使用phone查询
      console.log('使用_openid未找到教师，尝试使用phone查询');
      const userResult3 = await db.collection('users').where({
        phone: teacherOpenid,
        role: 'teacher'
      }).get();
      
      if (userResult3.data.length > 0) {
        console.log('使用phone找到教师');
        return processTeacherData(userResult3.data[0]);
      }
      
      return {
        success: false,
        message: '教师信息不存在'
      };
    }
    
    return processTeacherData(userResult.data[0]);
    
  } catch (error) {
    console.error('获取教师任务失败:', error);
    return {
      success: false,
      message: '获取任务失败: ' + error.message
    };
  }
};

async function processTeacherData(teacher) {
  try {
    console.log('处理教师数据');
    
    // 获取该教师负责的学生列表
    const studentsResult = await db.collection('users').where({
      teacherId: teacher._id,
      role: 'student'
    }).get();
    
    const students = studentsResult.data;
    console.log('负责的学生数量:', students.length);
    
    if (students.length === 0) {
      return {
        success: true,
        data: {
          tasks: [],
          total: 0
        }
      };
    }
    
    // 获取学生寝室号列表
    const dormitoryNumbers = students
      .map(s => s.dormitoryNumber)
      .filter(d => d && d !== '未分配');
    
    console.log('寝室号列表:', dormitoryNumbers);
    
    if (dormitoryNumbers.length === 0) {
      return {
        success: true,
        data: {
          tasks: [],
          total: 0
        }
      };
    }
    
    // 构建查询条件
    let whereCondition = {
      dormitoryNumber: db.command.in(dormitoryNumbers)
    };
    
    // 如果有状态筛选，添加状态条件
    if (status && status !== 'all') {
      whereCondition.status = status;
    }
    
    // 查询检查记录
    const inspectionsResult = await db.collection('inspections')
      .where(whereCondition)
      .orderBy('inspectionTime', 'desc')
      .limit(50)
      .get();
    
    const inspections = inspectionsResult.data;
    console.log('查询到的检查记录数量:', inspections.length);
    
    // 处理检查记录数据
    const tasks = inspections.map(inspection => {
      const score = inspection.totalScore || inspection.score || 0;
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
      
      return {
        id: inspection._id,
        type: 'inspection',
        title: `寝室检查 - ${inspection.dormitoryNumber}`,
        date: formatDate(inspection.inspectionTime),
        inspector: inspection.inspectorName || '系统',
        score: score,
        result: result,
        resultColor: resultColor,
        status: inspection.status || 'completed',
        statusText: getInspectionStatusText(inspection.status),
        dormitoryNumber: inspection.dormitoryNumber,
        hasProblems: (inspection.issues && inspection.issues.length > 0),
        problemCount: inspection.issues ? inspection.issues.length : 0,
        priority: score < 85 ? 'high' : score < 90 ? 'medium' : 'low'
      };
    });
    
    // 查询问题记录
    const problemsResult = await db.collection('problems')
      .where({
        dormitoryNumber: db.command.in(dormitoryNumbers),
        status: db.command.in(['pending', 'processing'])
      })
      .orderBy('createTime', 'desc')
      .limit(20)
      .get();
    
    const problems = problemsResult.data;
    console.log('查询到的问题数量:', problems.length);
    
    // 处理问题记录数据
    const problemTasks = problems.map(problem => ({
      id: problem._id,
      type: 'problem',
      title: `问题处理 - ${problem.title || '未命名问题'}`,
      date: formatDate(problem.createTime),
      reporter: problem.reporterName || '系统',
      status: problem.status || 'pending',
      statusText: getProblemStatusText(problem.status),
      dormitoryNumber: problem.dormitoryNumber,
      priority: problem.priority || 'medium',
      description: problem.description || ''
    }));
    
    // 合并任务列表
    const allTasks = [...tasks, ...problemTasks];
    
    // 按日期排序
    allTasks.sort((a, b) => new Date(b.date) - new Date(a.date));
    
    // 分页处理
    const startIndex = (page - 1) * limit;
    const endIndex = startIndex + limit;
    const paginatedTasks = allTasks.slice(startIndex, endIndex);
    
    return {
      success: true,
      data: {
        tasks: paginatedTasks,
        total: allTasks.length,
        hasMore: endIndex < allTasks.length
      }
    };
    
  } catch (error) {
    console.error('处理教师数据失败:', error);
    return {
      success: false,
      message: '处理数据失败: ' + error.message
    };
  }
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
exports.main = require('./_shared/guard').protect('getTeacherTasks', cloud, exports.main);
