const cloud = require('wx-server-sdk');

cloud.init({
  env: cloud.DYNAMIC_CURRENT_ENV
});

const db = cloud.database();
const inspectionRules = require('./_shared/inspection-rules');

exports.main = async (event, context) => {
  const { teacherId, employeeId, inspectorId, isStudentInspector } = event;
  let inspectionData = event && event.inspectionData;

  if (!inspectionData) {
    return {
      success: false,
      message: '缺少检查数据'
    };
  }

  if (!inspectionData.dormitoryNumber) {
    return {
      success: false,
      message: '缺少寝室号'
    };
  }

  const decision = await inspectionRules.decideInspectionScore(db, inspectionData);
  if (!decision.ok) {
    return {
      success: false,
      code: decision.code,
      message: decision.message
    };
  }
  inspectionData = decision.inspectionData;
  
  try {
    // 确定检查员ID - 支持多种ID字段
    let finalInspectorId = inspectorId || teacherId || employeeId;
    
    if (!finalInspectorId) {
      console.error('❌ 缺少检查员ID');
      return {
        success: false,
        message: '缺少检查员ID'
      };
    }
    
    // 检查是否为跨教师检查（检查其他老师负责的寝室）
    let isCrossTeacherInspection = false;
    try {
      // 查询该寝室的学生，看是否属于当前教师负责
      const studentsResult = await db.collection('users')
        .where({
          dormitoryNumber: inspectionData.dormitoryNumber,
          role: 'student'
        })
        .field({
          teacherId: true
        })
        .get();
      
      if (studentsResult.data.length > 0) {
        // 检查是否有学生属于当前教师负责
        const belongsToCurrentTeacher = studentsResult.data.some(student => 
          student.teacherId === teacherId || student.teacherId === finalInspectorId
        );
        
        if (!belongsToCurrentTeacher) {
          isCrossTeacherInspection = true;
        }
      }
    } catch (error) {
      console.warn('⚠️ 检查跨教师状态失败，继续执行:', error);
    }

    // 获取该寝室的所有学生姓名和负责教师ID数组
    let dormitoryStudentNames = [];
    let teacherIds = [];
    try {
      // 查询dormitories集合获取学生和教师信息
      const dormitoryResult = await db.collection('dormitories')
        .where({
          dormitoryNumber: inspectionData.dormitoryNumber
        })
        .get();
      
      if (dormitoryResult.data && dormitoryResult.data.length > 0) {
        const dormitory = dormitoryResult.data[0];
        const students = dormitory.students || [];
        dormitoryStudentNames = students.map(student => student.name).filter(name => name);

        // 提取该寝室所有负责教师的teacherId
        const teachers = dormitory.teachers || [];
        teacherIds = teachers.map(t => t.teacherId).filter(id => id);
      } else {
        console.log('⚠️ 未找到寝室信息，使用传入的学生姓名');
        dormitoryStudentNames = inspectionData.studentNames || [];
        // 如果查询失败，至少保留传入的teacherId（如果有）
        teacherIds = teacherId ? [teacherId] : [];
      }
    } catch (error) {
      console.warn('⚠️ 获取寝室学生姓名失败，使用传入的学生姓名:', error);
      dormitoryStudentNames = inspectionData.studentNames || [];
      // 如果查询失败，至少保留传入的teacherId（如果有）
      teacherIds = teacherId ? [teacherId] : [];
    }

    // 构建检查记录数据 - 根据实际数据库字段
    const inspectionRecord = {
      dormitoryNumber: inspectionData.dormitoryNumber,
      buildingName: inspectionData.buildingName || inspectionData.building || '',
      checkItems: inspectionData.checkItems || [],
      employeeId: employeeId,
      inspectionTime: inspectionData.inspectionTime || new Date(),
      inspectionTimeOriginal: inspectionData.inspectionTimeOriginal || inspectionData.inspectionTime || new Date(),
      inspector: inspectionData.inspector || '系统',
      inspectorPhone: inspectionData.inspectorPhone || '',
      isStudentInspector: inspectionData.isStudentInspector || false,
      issues: inspectionData.issues || [],
      overallNotes: inspectionData.overallNotes || '',
      photos: inspectionData.photos || [],
      status: inspectionData.status || 'completed',
      studentInspectorId: inspectionData.studentInspectorId || null,
      studentNames: dormitoryStudentNames, // 使用从dormitories集合获取的学生姓名
      teacherId: teacherIds, // 改为数组：该寝室所有负责教师的teacherId
      totalScore: inspectionData.totalScore,
      scoreRule: inspectionData.scoreRule || null,
      rectificationStatus: (inspectionData.issues && inspectionData.issues.length > 0) ? false : true, // 有问题为false，无问题为true
      isCrossTeacherInspection: isCrossTeacherInspection, // 标识是否为跨教师检查
      createdAt: new Date(),
      updatedAt: new Date()
    };
    
    // 保存检查记录
    const result = await db.collection('inspections').add({
      data: inspectionRecord
    });
    
    console.log('✅ 检查记录保存成功');
    
    // 如果是学生检查，更新对应的查寝任务状态为已完成
    let taskSource = 'teacher'; // 默认为教师分配
    
    // 确保 isStudentInspector 为 true 且 studentInspectorId 不为空（排除空字符串、"undefined"、"null"）
    const validStudentId = inspectionData.studentInspectorId && 
                          typeof inspectionData.studentInspectorId === 'string' && 
                          inspectionData.studentInspectorId.trim() !== '' &&
                          inspectionData.studentInspectorId !== 'undefined' &&
                          inspectionData.studentInspectorId !== 'null';
    
    if (isStudentInspector === true && validStudentId) {
      try {
        // 查找对应的查寝任务（包括 assigned 和 overdue 状态）
        const _ = db.command;
        const taskResult = await db.collection('inspection_stu')
          .where({
            studentId: inspectionData.studentInspectorId,
            dormitoryNumber: inspectionData.dormitoryNumber,
            status: _.in(['assigned', 'overdue']) // 同时查询 assigned 和 overdue 状态
          })
          .get();
        
        if (taskResult.data && taskResult.data.length > 0) {
          const task = taskResult.data[0];
          
          // 获取任务来源
          taskSource = task.assignedBy || 'teacher';
          
          // 更新任务状态为已完成
          await db.collection('inspection_stu').doc(task._id).update({
            data: {
              status: 'completed',
              completedTime: new Date(),
              inspectionId: result._id, // 关联检查记录ID
              updateTime: new Date()
            }
          });
          
        } else {
          console.log('⚠️ 未找到对应的查寝任务，可能任务已被撤回或不存在');
        }
      } catch (taskUpdateError) {
        console.error('❌ 更新学生查寝任务状态失败');
        // 任务状态更新失败不影响检查记录保存，只记录错误
      }
    }
    
    // 更新检查记录，添加任务来源标记
    await db.collection('inspections').doc(result._id).update({
      data: {
        taskSource: taskSource, // 标记查寝结果来源
        updatedAt: new Date()
      }
    });
    
    // 只有当检查发现问题时才创建整改记录和发送通知
    const hasIssues = inspectionData.issues && inspectionData.issues.length > 0;
    let notificationSent = false;
    
    if (hasIssues) {
      console.log('🔧 检查发现问题，创建整改记录');
      
      // 计算整改截止时间 - 只使用前端传递的时间，不设置默认值
      let deadline = null;
      if (inspectionData.deadline) {
        deadline = new Date(inspectionData.deadline);
      }
      
      const rectificationRecord = {
        inspectionId: result._id,
        dormitoryNumber: inspectionData.dormitoryNumber,
        status: 'pending',
        issues: inspectionData.issues,
        deadline: deadline, // 可能为null，由前端明确设置
        createdAt: new Date(),
        updatedAt: new Date()
      };
      
      const rectificationResult = await db.collection('rectifications').add({
        data: rectificationRecord
      });
      
      console.log('✅ 整改记录创建成功，ID:', rectificationResult._id);
      
      // 问题通知失败不回滚已经保存的检查和整改记录。
      try {
        const studentsResult = await db.collection('users')
          .where({
            dormitoryNumber: inspectionData.dormitoryNumber,
            role: 'student'
          })
          .field({
            _id: true,
            studentId: true
          })
          .get();

        if (studentsResult.data && studentsResult.data.length > 0) {
          const issueTitles = inspectionData.issues.map(issue => issue.title || issue.name || issue).join('、');
          let problemTitle = issueTitles || '查寝发现问题';
          if (problemTitle.length > 20) {
            problemTitle = inspectionData.issues.length === 1
              ? problemTitle.substring(0, 20)
              : `发现${inspectionData.issues.length}个问题`;
          }
          let eventLocation = inspectionData.dormitoryNumber || '未知位置';
          if (eventLocation.length > 20) eventLocation = eventLocation.substring(0, 20);
          const now = new Date();
          const reportTime = `${now.getFullYear()}年${(now.getMonth() + 1).toString().padStart(2, '0')}月${now.getDate().toString().padStart(2, '0')}日 ${now.getHours().toString().padStart(2, '0')}:${now.getMinutes().toString().padStart(2, '0')}`;
          let problemDescription = inspectionData.overallNotes || '请及时整改相关问题';
          if (problemDescription.length > 20) problemDescription = problemDescription.substring(0, 20);
          const notice = await inspectionRules.deliverNotice(cloud, db, 'problem', {
            studentIds: studentsResult.data.map(student => student._id),
            taskName: problemTitle,
            taskContent: problemDescription,
            assignTime: reportTime,
            assignerName: eventLocation,
            inspectionId: result._id
          });
          notificationSent = notice.sent === true;
        }
      } catch (notificationError) {
        notificationSent = false;
      }
    } else {
      console.log('✅ 检查无问题，无需创建整改记录和发送通知');
    }
    
    return {
      success: true,
      message: '检查结果保存成功',
      data: {
        inspectionId: result._id,
        inspectionTime: inspectionRecord.inspectionTime,
        totalScore: inspectionRecord.totalScore,
        notificationSent
      }
    };
    
  } catch (error) {
    console.error('❌ 保存检查结果失败:', error);
    return {
      success: false,
      message: '保存检查结果失败: ' + error.message
    };
  }
};
exports.main = require('./_shared/guard').protect('saveInspectionResult', cloud, exports.main);
