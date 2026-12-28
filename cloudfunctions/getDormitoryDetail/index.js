// 获取寝室详情
const cloud = require('wx-server-sdk');
cloud.init({
  env: cloud.DYNAMIC_CURRENT_ENV
});

const db = cloud.database();

exports.main = async (event, context) => {
  const { dormitoryId } = event;
  
  try {
    // 检查必要参数    
    if (!dormitoryId) {
      return {
        success: false,
        message: '缺少必要参数：寝室ID'
      };
    }
    
    console.log('查询寝室详情，dormitoryId:', dormitoryId);
    
    // 首先尝试通过ID直接查询dormitories表
    let dormitoryData = null;
    let dormitoryNumber = null;
    
    try {
      const dormitoryResult = await db.collection('dormitories').doc(dormitoryId).get();
      if (dormitoryResult.data) {
        dormitoryData = dormitoryResult.data;
        dormitoryNumber = dormitoryData.dormitoryNumber;
        console.log('✅ 通过ID查询到寝室:', dormitoryNumber);
      }
    } catch (error) {
      console.log('通过ID查询寝室失败，尝试通过寝室号查询:', error.message);
    }
    
    // 如果通过ID查询失败，尝试通过寝室号查询
    if (!dormitoryData) {
      // 如果传入的是生成的ID格式 "dorm_XXX"，提取寝室号
      if (dormitoryId.startsWith('dorm_')) {
        dormitoryNumber = dormitoryId.substring(5); // 移除 "dorm_" 前缀
      } else {
        dormitoryNumber = dormitoryId;
      }
      
      console.log('通过寝室号查询:', dormitoryNumber);
      
      const dormitoryResult = await db.collection('dormitories')
        .where({ dormitoryNumber: dormitoryNumber })
        .get();
      
      if (dormitoryResult.data && dormitoryResult.data.length > 0) {
        dormitoryData = dormitoryResult.data[0];
        console.log('✅ 通过寝室号查询到寝室:', dormitoryNumber);
      }
    }
    
    if (!dormitoryData) {
      console.log('寝室不存在');
      return {
        success: false,
        message: '寝室不存在'
      };
    }
    
    // 获取寝室中的学生信息
    console.log('🔍 查询寝室学生，寝室号:', dormitoryNumber);
    
    let studentsResult = { data: [] };
    
    // 始终从users表查询完整的学生信息，确保包含班级等字段
    console.log('🔍 从users表查询学生信息');
    studentsResult = await db.collection('users')
      .where({
        dormitoryNumber: dormitoryNumber,
        role: 'student'
      })
      .field({
        _id: true,
        name: true,
        studentId: true,
        dormitoryNumber: true,
        teacherName: true,
        teacherId: true,
        tags: true,
        phone: true,
        email: true,
        major: true,
        grade: true,
        class: true,
        className: true, // 添加className字段
        isCadre: true,
        isPartyMember: true,
        isLeader: true
      })
      .get()
      .catch(err => {
        console.error('查询寝室学生失败', err);
        throw new Error('查询寝室信息失败');
      });
    
    console.log('📋 查询到的学生数量:', studentsResult.data.length);
    if (studentsResult.data.length > 0) {
      const firstStudent = studentsResult.data[0];
      console.log('📋 学生记录包含班级字段:', Boolean(firstStudent.class || firstStudent.className));
    }
    
    // 即使没有学生，也要返回寝室信息
    if (studentsResult.data.length === 0) {
      console.log('⚠️ 寝室存在但没有学生信息');
    }
    
    // 构建寝室基本信息，使用从dormitories表获取的数据
    const dormitory = {
      _id: dormitoryData._id || dormitoryId,
      number: dormitoryNumber,
      capacity: dormitoryData.capacity || 4, // 使用实际容量或默认4人间
      status: dormitoryData.status || 'normal',
      building: dormitoryData.building || '',
      floor: dormitoryData.floor || '',
      // 从teachers数组中获取教师信息
      teachers: dormitoryData.teachers || [],
      currentCount: dormitoryData.currentCount || studentsResult.data.length
    };
    
    // 获取学生详细信息
    const students = studentsResult.data.map(student => {
      console.log('🔍 处理学生身份标记:', Boolean(student.isCadre), Boolean(student.isPartyMember), Boolean(student.isLeader));
      
      return {
        id: student._id,
        studentId: student.studentId,
        name: student.name,
        phone: student.phone || '',
        email: student.email || '',
        major: student.major || '',
        grade: student.grade || '',
        class: student.class || '',
        className: student.className || '', // 添加className字段
        teacherName: student.teacherName,
        teacherId: student.teacherId,
        tags: student.tags || [],
        isPartyMember: student.isPartyMember || false,
        isCadre: student.isCadre || false,
        isLeader: student.isLeader || false
      };
    });
    
    console.log('🔍 处理后的学生数量:', students.length);
    
    // 从寝室的teachers数组中获取辅导员信息
    const teachers = dormitoryData.teachers || [];
    const counselors = teachers.map(teacher => ({
      id: teacher.teacherId,
      name: teacher.teacherName,
      associateTime: teacher.associateTime
    }));
    const counselorName = counselors.length > 0 ? counselors.map(c => c.name).join('、') : '未分配';
    
    // 获取最近的检查记录
    const recentInspectionsResult = await db.collection('inspections')
      .where({
        dormitoryNumber: dormitoryNumber
      })
      .orderBy('inspectionTime', 'desc')
      .limit(5)
      .get()
      .catch(err => {
        console.error('获取检查记录失败', err);
        return { data: [] };
      });
    
    // 获取最新的检查记录来判断整改状态
    let hasUnresolvedIssues = false;
    let rectificationStatus = null;
    if (recentInspectionsResult.data.length > 0) {
      const latestInspection = recentInspectionsResult.data[0];
      const issues = latestInspection.issues || latestInspection.problemTags || [];
      
      // 修复：直接使用检查记录中的rectificationStatus字段（布尔值）
      // 确保正确处理布尔值，包括字符串'true'的情况
      const approved = latestInspection.rectificationStatus === true || latestInspection.rectificationStatus === 'true';
      hasUnresolvedIssues = Array.isArray(issues) && issues.length > 0 && !approved;
      
      // 设置整改状态
      if (Array.isArray(issues) && issues.length > 0) {
        rectificationStatus = latestInspection.rectificationStatus || 'pending';
      }
      
      console.log(`🔍 寝室详情 ${dormitoryNumber} 整改状态判断:`, {
        hasIssues: Array.isArray(issues) && issues.length > 0,
        issuesCount: issues.length,
        inspectionRectificationStatus: latestInspection.rectificationStatus,
        approved: approved,
        hasUnresolvedIssues: hasUnresolvedIssues,
        rectificationStatus: rectificationStatus
      });
    }
    
    // 处理检查记录
    const inspections = recentInspectionsResult.data.map(inspection => {
      const score = inspection.score || 0;
      let result = '良好';
      if (score >= 95) result = '五星';
      else if (score >= 90) result = '四星';
      else if (score >= 85) result = '三星';
      else result = '二星';
      
      return {
        id: inspection._id,
        date: formatDate(inspection.inspectionTime),
        inspector: inspection.inspectorName || '系统',
        score: score,
        result: result,
        problems: inspection.problems || [],
        images: inspection.images || []
      };
    });
    
    // 统计信息
    const totalInspections = await db.collection('inspections')
      .where({
        dormitoryNumber: dormitoryNumber
      })
      .count()
      .catch(err => {
        console.error('统计检查次数失败', err);
        return { total: 0 };
      });
    
    // 获取未解决的问题数量
    const pendingProblemsResult = await db.collection('inspections')
      .where({
        dormitoryNumber: dormitoryNumber,
        'problems.status': db.command.in(['pending', 'processing'])
      })
      .count()
      .catch(err => {
        console.error('获取未解决问题数量失败', err);
        return { total: 0 };
      });
    
    // 解析寝室号格式，优先使用dormitories表中的数据
    let building = dormitoryData.building || '';
    let room = dormitoryNumber;
    let floor = dormitoryData.floor || '';
    
    // 如果dormitories表中没有building和floor信息，则从寝室号解析
    if (!building || !floor) {
      if (dormitoryNumber.includes('-')) {
        const parts = dormitoryNumber.split('-');
        building = building || parts[0];
        room = parts[1];
        floor = floor || room.charAt(0);
      } else {
        building = building || '';
        room = dormitoryNumber;
        floor = floor || '';
      }
    }
    
    // 计算入住率
    const occupancyRate = dormitory.capacity ? 
      Math.round((students.length / dormitory.capacity) * 100) : 0;
    
    // 自动生成标签
    let autoTags = [];
    const hasCadre = students.some(student => student.isCadre);
    const hasPartyMember = students.some(student => student.isPartyMember);
    const hasModel = students.some(student => student.isModel);
    
    if (hasCadre) autoTags.push('学生干部寝室');
    if (hasPartyMember) autoTags.push('党员寝室');
    if (hasModel) autoTags.push('模范寝室');
    
    // 组装返回数据
    const dormitoryDetail = {
      _id: dormitory._id,
      number: dormitoryNumber,
      building: building,
      room: room,
      floor: floor,
      type: `${dormitory.capacity}人间`,
      capacity: dormitory.capacity,
      occupied: students.length,
      occupancyRate: occupancyRate,
      status: dormitory.status,
      statusText: getStatusText(dormitory.status),
      tags: autoTags,
      students: students, // 保持原有字段
      members: students, // 添加模板期望的字段名
      counselor: counselorName, // 从学生信息中获取辅导员名称
      counselors: counselors, // 多个辅导员信息
      recentInspections: inspections,
      statistics: {
        totalInspections: totalInspections.total,
        pendingProblems: pendingProblemsResult.total,
        averageScore: inspections.length > 0 ? 
          Math.round(inspections.reduce((sum, item) => sum + item.score, 0) / inspections.length) : 0
      },
      facilities: [],
      notes: '',
      hasUnresolvedIssues: hasUnresolvedIssues,
      rectificationStatus: rectificationStatus
    };
    
    return {
      success: true,
      data: dormitoryDetail
    };
    
  } catch (error) {
    console.error('获取寝室详情失败', error);
    return {
      success: false,
      message: '获取寝室详情失败: ' + (error.message || '未知错误')
    };
  }
};

// 获取状态文本
function getStatusText(status) {
  const statusMap = {
    'normal': '正常',
    'warning': '预警',
    'problem': '问题',
    'violation': '违规'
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
    console.error('日期格式化失败', error);
    return '时间格式错误';
  }
}
exports.main = require('./_shared/guard').protect('getDormitoryDetail', cloud, exports.main);
