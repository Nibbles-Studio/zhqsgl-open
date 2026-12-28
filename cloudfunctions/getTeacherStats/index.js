// 简化版的教师统计数据云函数
const cloud = require('wx-server-sdk');

// 使用更稳定的初始化方式
cloud.init({
  env: cloud.DYNAMIC_CURRENT_ENV
});

const db = cloud.database();

exports.main = async (event, context) => {
  console.log('🔍 getTeacherStats开始执行');
  
  try {
    const { teacherOpenid } = event;
    
    if (!teacherOpenid) {
      console.log('❌ 缺少teacherOpenid参数');
      return {
        success: false,
        message: '缺少必要参数'
      };
    }
    
    console.log('🔍 查询教师信息，已提供身份参数:', Boolean(teacherOpenid));
    console.log('🔍 传入值类型:', typeof teacherOpenid);
    
    // 增强的教师查询逻辑 - 支持多种字段查询
    let teacher = null;
    const queryAttempts = [];
    
    // 尝试1：通过phone查询
    try {
      console.log('🔍 尝试通过phone字段查询...');
      const phoneResult = await db.collection('users').where({
        phone: teacherOpenid,
        role: 'teacher'
      }).limit(1).get();
      
      queryAttempts.push(`phone查询: ${phoneResult.data.length}条结果`);
      
      if (phoneResult.data.length > 0) {
        teacher = phoneResult.data[0];
        console.log('✅ 通过手机号找到教师');
      }
    } catch (phoneError) {
      console.log('❌ phone查询失败:', phoneError.message);
      queryAttempts.push(`phone查询失败: ${phoneError.message}`);
    }
    
    // 尝试2：通过openid查询
    if (!teacher) {
      try {
        console.log('🔍 尝试通过openid字段查询...');
        const openidResult = await db.collection('users').where({
          openid: teacherOpenid,
          role: 'teacher'
        }).limit(1).get();
        
        queryAttempts.push(`openid查询: ${openidResult.data.length}条结果`);
        
        if (openidResult.data.length > 0) {
          teacher = openidResult.data[0];
          console.log('✅ 通过身份标识找到教师');
        }
      } catch (openidError) {
        console.log('❌ openid查询失败:', openidError.message);
        queryAttempts.push(`openid查询失败: ${openidError.message}`);
      }
    }
    
    // 尝试3：通过_openid查询
    if (!teacher) {
      try {
        console.log('🔍 尝试通过_openid字段查询...');
        const _openidResult = await db.collection('users').where({
          _openid: teacherOpenid,
          role: 'teacher'
        }).limit(1).get();
        
        queryAttempts.push(`_openid查询: ${_openidResult.data.length}条结果`);
        
        if (_openidResult.data.length > 0) {
          teacher = _openidResult.data[0];
          console.log('✅ 通过备用身份标识找到教师');
        }
      } catch (_openidError) {
        console.log('❌ _openid查询失败:', _openidError.message);
        queryAttempts.push(`_openid查询失败: ${_openidError.message}`);
      }
    }
    
    // 尝试4：通过_id查询
    if (!teacher) {
      try {
        console.log('🔍 尝试通过_id字段查询...');
        const idResult = await db.collection('users').where({
          _id: teacherOpenid,
          role: 'teacher'
        }).limit(1).get();
        
        queryAttempts.push(`_id查询: ${idResult.data.length}条结果`);
        
        if (idResult.data.length > 0) {
          teacher = idResult.data[0];
          console.log('✅ 通过用户标识找到教师');
        }
      } catch (idError) {
        console.log('❌ _id查询失败:', idError.message);
        queryAttempts.push(`_id查询失败: ${idError.message}`);
      }
    }
    
    console.log('🔍 所有查询尝试结果:', queryAttempts);
    
    if (!teacher) {
      console.log('❌ 所有查询方式都未找到教师');
      return {
        success: false,
        message: '未找到教师信息',
        debug: {
          queryAttempts,
          inputValue: teacherOpenid,
          inputType: typeof teacherOpenid
        }
      };
    }
    
    console.log('✅ 已找到教师');
    
    // 获取该教师负责的学生列表
    const studentsResult = await db.collection('users').where({
      teacherId: teacher._id,
      role: 'student'
    }).get();
    
    const students = studentsResult.data;
    console.log('📊 负责的学生数量:', students.length);
    
    if (students.length === 0) {
      return {
        success: true,
        data: {
          totalInspections: 0,
          totalStudents: 0,
          averageScore: 0,
          passRate: 0,
          problemCount: 0,
          recentInspections: [],
          dormitoryStats: []
        }
      };
    }
    
    // 获取学生寝室号列表
    const dormitoryNumbers = students
      .map(s => s.dormitoryNumber)
      .filter(d => d && d !== '未分配');
    
    console.log('🏠 寝室号列表:', dormitoryNumbers);
    
    if (dormitoryNumbers.length === 0) {
      return {
        success: true,
        data: {
          totalInspections: 0,
          totalStudents: students.length,
          averageScore: 0,
          passRate: 0,
          problemCount: 0,
          recentInspections: [],
          dormitoryStats: []
        }
      };
    }
    
    // 查询最近的检查记录（最近30天）
    const thirtyDaysAgo = new Date();
    thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);
    
    const inspectionsResult = await db.collection('inspections')
      .where({
        dormitoryNumber: db.command.in(dormitoryNumbers),
        inspectionTime: db.command.gte(thirtyDaysAgo)
      })
      .orderBy('inspectionTime', 'desc')
      .limit(50)
      .get();
    
    const inspections = inspectionsResult.data;
    console.log('📊 查询到的检查记录数量:', inspections.length);
    
    // 计算统计数据
    const totalInspections = inspections.length;
    const totalStudents = students.length;
    
    // 计算平均分
    const validScores = inspections
      .map(i => i.totalScore || i.score)
      .filter(score => score !== undefined && score !== null);
    
    const averageScore = validScores.length > 0 
      ? Math.round(validScores.reduce((sum, score) => sum + score, 0) / validScores.length)
      : 0;
    
    // 计算合格率（90分以上为合格）
    const passCount = validScores.filter(score => score >= 90).length;
    const passRate = validScores.length > 0 ? Math.round((passCount / validScores.length) * 100) : 0;
    
    // 计算问题数量
    const problemCount = inspections.reduce((count, inspection) => {
      return count + (inspection.issues ? inspection.issues.length : 0);
    }, 0);
    
    // 处理最近的检查记录
    const recentInspections = inspections.slice(0, 10).map(inspection => ({
      id: inspection._id,
      dormitoryNumber: inspection.dormitoryNumber,
      date: formatDate(inspection.inspectionTime),
      score: inspection.totalScore || inspection.score || 0,
      inspector: inspection.inspectorName || '系统',
      status: inspection.status || 'completed',
      hasProblems: (inspection.issues && inspection.issues.length > 0)
    }));
    
    // 生成寝室统计
    const dormitoryStats = generateDormitoryStats(inspections, dormitoryNumbers);
    
    const statistics = {
      totalInspections,
      totalStudents,
      averageScore,
      passRate,
      problemCount,
      recentInspections,
      dormitoryStats
    };
    
    console.log('📊 统计结果:', statistics);
    
    return {
      success: true,
      data: statistics
    };
    
  } catch (error) {
    console.error('❌ getTeacherStats执行失败:', error);
    return {
      success: false,
      message: '获取统计数据失败: ' + error.message
    };
  }
};

// 生成寝室统计
function generateDormitoryStats(inspections, dormitoryNumbers) {
  const dormitoryMap = new Map();
  
  // 初始化所有寝室
  dormitoryNumbers.forEach(dormitoryNumber => {
    dormitoryMap.set(dormitoryNumber, {
      dormitoryNumber,
      inspectionCount: 0,
      averageScore: 0,
      totalScore: 0,
      lastInspection: null,
      hasProblems: false
    });
  });
  
  // 统计每个寝室的数据
  inspections.forEach(inspection => {
    const dormitoryNumber = inspection.dormitoryNumber;
    if (dormitoryMap.has(dormitoryNumber)) {
      const dormitoryData = dormitoryMap.get(dormitoryNumber);
      dormitoryData.inspectionCount += 1;
      dormitoryData.totalScore += (inspection.totalScore || inspection.score || 0);
      dormitoryData.averageScore = Math.round(dormitoryData.totalScore / dormitoryData.inspectionCount);
      
      if (!dormitoryData.lastInspection || new Date(inspection.inspectionTime) > new Date(dormitoryData.lastInspection)) {
        dormitoryData.lastInspection = inspection.inspectionTime;
      }
      
      if (inspection.issues && inspection.issues.length > 0) {
        dormitoryData.hasProblems = true;
      }
    }
  });
  
  return Array.from(dormitoryMap.values());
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
exports.main = require('./_shared/guard').protect('getTeacherStats', cloud, exports.main);
