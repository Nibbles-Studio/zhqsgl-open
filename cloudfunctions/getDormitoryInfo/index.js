// 获取学生寝室信息
const cloud = require('wx-server-sdk');

cloud.init({
  env: cloud.DYNAMIC_CURRENT_ENV
});

const db = cloud.database();

exports.main = async (event, context) => {
  const { studentId, includeMembers = false } = event;
  
  console.log('getDormitoryInfo接收到的参数:', { studentId, includeMembers });
  
  try {
    let userResult;
    
    // 根据studentId获取用户信息，支持多种查询方式
    if (studentId) {
      // 支持多种查询方式
      userResult = await db.collection('users').where(
        db.command.or([
          { studentId: String(studentId) },
          { _id: String(studentId) },
          { phone: String(studentId) }
        ])
      ).get();
    } else {
      return {
        success: false,
        message: '缺少学生ID'
      };
    }
    
    console.log('查询到的用户数量:', userResult.data.length);
    
    if (userResult.data.length === 0) {
      return {
        success: false,
        message: '学生信息不存在'
      };
    }
    
    const user = userResult.data[0];
    
    // 获取学生的教师信息，以便获取学院信息
    let college = user.college || user.department || '';
    if (!college && user.teacherId) {
      try {
        const teacherResult = await db.collection('users').where({
          _id: user.teacherId,
          role: 'teacher'
        }).get();
        
        if (teacherResult.data.length > 0) {
          const teacher = teacherResult.data[0];
          college = teacher.department || teacher.college || '';
          console.log('从教师信息获取学院:', college);
        }
      } catch (teacherError) {
        console.warn('获取教师信息失败:', teacherError);
      }
    }
    
    // 检查寝室信息：优先使用dormitoryNumber，其次使用dormitoryId
    if (!user.dormitoryNumber && !user.dormitoryId) {
      console.log('学生未分配寝室');
      return {
        success: true,
        data: {
          number: '未分配',
          building: '未分配',
          college: college || '未设置学院',
          status: 'good',
          statusText: '未分配',
          problemCount: 0,
          pendingProblems: 0,
          solvedProblems: 0,
          dormitoryScore: 0
        }
      };
    }
    
    let dormitory = null;
    let dormitoryNumber = user.dormitoryNumber;
    let building = user.building || '';
    
    // 如果有dormitoryId，尝试从dormitories集合获取详细信息
    if (user.dormitoryId) {
      try {
        const dormitoryResult = await db.collection('dormitories').doc(user.dormitoryId).get();
        if (dormitoryResult.data) {
          dormitory = dormitoryResult.data;
          dormitoryNumber = dormitory.roomNumber || dormitory.number || user.dormitoryNumber;
          building = dormitory.buildingName || dormitory.building || user.building || '';
          console.log('从dormitories集合获取到寝室记录');
        }
      } catch (dormitoryError) {
        console.warn('获取dormitories集合信息失败，使用用户表中的信息:', dormitoryError);
      }
    }
    
    // 如果没有dormitoryId但有dormitoryNumber，尝试从dormitories集合查找
    if (!dormitory && dormitoryNumber && dormitoryNumber !== '未分配') {
      try {
        const dormitoryResult = await db.collection('dormitories').where({
          roomNumber: dormitoryNumber
        }).get();
        
        if (dormitoryResult.data.length > 0) {
          dormitory = dormitoryResult.data[0];
          building = dormitory.buildingName || dormitory.building || building;
          console.log('通过dormitoryNumber查找到寝室记录');
        }
      } catch (dormitoryError) {
        console.warn('通过dormitoryNumber查找寝室信息失败:', dormitoryError);
      }
    }
    
    // 初始化统计变量
    let totalProblems = 0;
    let pendingProblems = 0;
    let solvedProblems = 0;
    let dormitoryScore = 0;
    let averageScore = 0;
    let totalScore = 0;
    let scoreCount = 0;
    let inspections = [];
    let rectifications = [];
    
    if (dormitoryNumber && dormitoryNumber !== '未分配') {
      try {
        // 查询检查记录
        const inspectionsResult = await db.collection('inspections')
          .where({
            dormitoryNumber: dormitoryNumber
          })
          .orderBy('inspectionTime', 'desc')
          .limit(10)
          .get();
        
        console.log('查询到的检查记录数量:', inspectionsResult.data.length);
        
        // 查询相关的整改记录
        const rectificationRecords = [];
        const inspectionIds = inspectionsResult.data.map(inspection => inspection._id);
        if (inspectionIds.length > 0) {
          try {
            const rectResult = await db.collection('rectifications')
              .where({
                inspectionId: db.command.in(inspectionIds)
              })
              .get();
            rectificationRecords.push(...rectResult.data);
          } catch (rectError) {
            console.warn('获取整改记录失败:', rectError);
          }
        }

        inspections = inspectionsResult.data.map(inspection => {
          // 查找对应的整改记录
          const rectification = rectificationRecords.find(r => r.inspectionId === inspection._id);
          
          return {
            id: inspection._id,
            title: `${inspection.inspector || '未知检查员'}检查`,
            inspectionTime: inspection.inspectionTime ? formatTimeForDisplay(new Date(inspection.inspectionTime)) : '未知时间',
            score: inspection.totalScore || 0,
            level: getScoreLevelText(getScoreLevel(inspection.totalScore || 0)),
            status: inspection.status || 'completed',
            issues: inspection.issues || [],
            inspector: inspection.inspector || '未知检查员',
            isStudentInspector: typeof inspection.isStudentInspector === 'boolean' ? inspection.isStudentInspector : null,
            // 添加整改状态信息
            rectificationStatus: rectification ? rectification.status : null
          };
        });
        
        // 计算平均分和统计问题
        inspectionsResult.data.forEach(inspection => {
          if (inspection.totalScore !== undefined && inspection.totalScore !== null) {
            totalScore += inspection.totalScore;
            scoreCount++;
          }
          
          // 统计需要整改的问题（issues不为空的检查记录）
          if (inspection.issues && Array.isArray(inspection.issues) && inspection.issues.length > 0) {
            totalProblems++;
            // 检查是否有对应的整改记录
            // 这里暂时标记为待处理，后面会根据整改记录状态更新
            pendingProblems++;
          }
          
          // 获取最新的检查分数
          if (inspection.totalScore && (!dormitoryScore || inspection.totalScore > dormitoryScore)) {
            dormitoryScore = inspection.totalScore;
          }
        });
        
        // 计算平均分
        if (scoreCount > 0) {
          averageScore = Math.round(totalScore / scoreCount);
        }
        
        // 查询整改记录（只显示未完成的）
        const rectificationsResult = await db.collection('rectifications')
          .where({
            dormitoryNumber: dormitoryNumber,
            status: db.command.in(['pending', 'submitted']) // 只显示待处理和已提交的
          })
          .orderBy('createdAt', 'desc')
          .get();
        
        console.log('查询到的整改记录数量:', rectificationsResult.data.length);
        
        rectifications = rectificationsResult.data.map(rectification => ({
          id: rectification._id,
          inspectionId: rectification.inspectionId, // 添加检查ID字段
          title: `整改通知 - ${rectification.inspector || '未知检查员'}`,
          createTime: rectification.createdAt ? formatTimeForDisplay(new Date(rectification.createdAt)) : '未知时间',
          status: rectification.status || 'pending',
          statusText: getRectificationStatusText(rectification.status || 'pending'),
          score: rectification.totalScore || 0,
          deadline: rectification.deadline,
          issues: rectification.issues || []
        }));
        
        // 根据整改记录状态重新统计问题
        // 重置统计
        let allProblems = 0; // 所有历史问题总数（用于累计违规统计）
        pendingProblems = 0;
        solvedProblems = 0;
        
        console.log('🔍 开始统计整改问题...');
        
        // 统计整改记录中的问题
        rectificationsResult.data.forEach(rectification => {
          if (rectification.issues && rectification.issues.length > 0) {
            rectification.issues.forEach(issue => {
              allProblems++; // 所有问题数始终增加
              if (issue.status === 'pending' || issue.status === 'processing') {
                pendingProblems++;
              } else if (issue.status === 'completed') {
                solvedProblems++;
              }
            });
          } else {
            // 如果没有具体的问题项，但有整改记录，也算作一个问题
            allProblems++; // 所有问题数始终增加
            if (rectification.status === 'pending' || rectification.status === 'submitted') {
              // 待处理或已提交的，都算作待处理问题
              pendingProblems++;
            } else if (rectification.status === 'completed') {
              // 已完成的，算作已解决问题
              solvedProblems++;
            }
          }
        });
        
        // 累计违规统计 = 所有历史问题总数
        totalProblems = allProblems;
        
        // 如果没有整改记录，但有issues不为空的检查记录，也算作问题
        if (rectificationsResult.data.length === 0) {
          inspectionsResult.data.forEach(inspection => {
            // 判断检查记录是否有问题：issues字段不为空
            const hasIssues = inspection.issues && Array.isArray(inspection.issues) && inspection.issues.length > 0;
            if (hasIssues) {
              allProblems++; // 累计违规统计增加
              totalProblems++; // 总问题数增加
              pendingProblems++; // 待处理问题数增加
            }
          });
        }
        
        // 确保至少显示最新的寝室评分
        if (inspectionsResult.data.length > 0) {
          // 获取最新的检查分数作为寝室评分
          const latestInspection = inspectionsResult.data[0];
          if (latestInspection.totalScore !== undefined && latestInspection.totalScore !== null) {
            dormitoryScore = latestInspection.totalScore;
          }
        }
        
        console.log('🔍 问题统计结果:', {
          totalProblems,
          pendingProblems,
          solvedProblems,
          rectificationCount: rectificationsResult.data.length,
          inspectionCount: inspectionsResult.data.length
        });
        
      } catch (inspectionError) {
        console.warn('获取检查记录失败:', inspectionError);
      }
    }
    
    // 如果需要包含成员信息，查询寝室成员
    let members = [];
    if (includeMembers && dormitoryNumber && dormitoryNumber !== '未分配') {
      try {
        // 优先从dormitories表查询成员信息
        if (dormitory && dormitory.students) {
          members = dormitory.students.map(student => ({
            id: student._id || student.id,
            name: student.name || student.realName || student.username,
            studentId: student.studentId,
            isLeader: student.isDormitoryLeader || student.isLeader || false,
            isPartyMember: student.isPartyMember || false,
            isCadre: student.isCadre || false,
            isCurrentUser: false // 这里不判断当前用户，由前端处理
          }));
        } else {
          // 如果dormitories表没有成员信息，从users表查询
          const membersResult = await db.collection('users')
            .where({
              dormitoryNumber: dormitoryNumber,
              role: 'student'
            })
            .field({
              _id: true,
              name: true,
              realName: true,
              username: true,
              studentId: true,
              isDormitoryLeader: true,
              isLeader: true,
              isPartyMember: true,
              isCadre: true
            })
            .get();
          
          members = membersResult.data.map(member => ({
            id: member._id,
            name: member.name || member.realName || member.username,
            studentId: member.studentId,
            isLeader: member.isDormitoryLeader || member.isLeader || false,
            isPartyMember: member.isPartyMember || false,
            isCadre: member.isCadre || false,
            isCurrentUser: false
          }));
        }
        
        console.log('查询到的寝室成员数量:', members.length);
      } catch (memberError) {
        console.warn('查询寝室成员失败:', memberError);
        members = [];
      }
    }

    const result = {
      success: true,
      data: {
        dormitory: dormitory,
        number: dormitoryNumber || '未分配',
        building: building || '未分配',
        college: college || '未设置学院',
        status: dormitory?.status || 'good',
        statusText: dormitory?.status === 'warning' ? '需整改' : '正常',
        problemCount: totalProblems,
        pendingProblems: pendingProblems,
        solvedProblems: solvedProblems,
        dormitoryScore: dormitoryScore || (dormitory?.lastScore) || 0,
        averageScore: averageScore,
        lastInspectionDate: inspections.length > 0 ? inspections[0].inspectionTime : '无',
        inspections: inspections.slice(0, 3), // 只保留最新的3条记录
        rectifications: rectifications,
        members: members  // 添加成员信息
      }
    };
    
    console.log('返回的寝室摘要:', {
      number: result.data && result.data.number,
      memberCount: result.data && Array.isArray(result.data.members) ? result.data.members.length : 0,
      problemCount: result.data && result.data.problemCount
    });
    return result;
    
  } catch (error) {
    console.error('获取寝室信息失败', error);
    return {
      success: false,
      message: '获取寝室信息失败: ' + error.message
    };
  }
}

// 获取分数等级
function getScoreLevel(score) {
  if (score >= 95) return 'excellent'; // 95~100 五星
  if (score >= 90) return 'good';      // 90~95 四星
  if (score >= 85) return 'fair';      // 85~90 三星
  return 'poor'; // 85分以下 二星
}

// 获取分数等级文本
function getScoreLevelText(level) {
  const levelMap = {
    excellent: '五星',
    good: '四星',
    fair: '三星',
    poor: '二星'
  };
  return levelMap[level] || '未知';
}

// 统一的时间格式化函数（UTC+8，只显示日期）
function formatTimeForDisplay(date) {
  try {
    // 检查日期是否有效
    if (isNaN(date.getTime())) {
      return '时间格式错误';
    }
    // 转换为UTC+8时区（北京时间）
    const utc8Date = new Date(date.getTime() + (8 * 60 * 60 * 1000));
    // 获取UTC+8时间
    const year = utc8Date.getUTCFullYear();
    const month = String(utc8Date.getUTCMonth() + 1).padStart(2, '0');
    const day = String(utc8Date.getUTCDate()).padStart(2, '0');
    return `${year}/${month}/${day}`;
  } catch (e) {
    console.error('时间格式化失败:', e);
    return '时间格式错误';
  }
}

// 获取整改状态文本
function getRectificationStatusText(status) {
  const statusMap = {
    pending: '待处理',
    submitted: '已提交',
    approved: '已通过',
    rejected: '已驳回'
  };
  return statusMap[status] || '未知';
}
exports.main = require('./_shared/guard').protect('getDormitoryInfo', cloud, exports.main);
