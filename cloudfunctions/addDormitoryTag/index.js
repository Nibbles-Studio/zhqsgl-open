// 添加寝室标签
const cloud = require('wx-server-sdk');

cloud.init({
  env: cloud.DYNAMIC_CURRENT_ENV
});

const db = cloud.database();

exports.main = async (event, context) => {
  try {
    const { dormitoryNumber, selectedTags, description, teacherId } = event;
    
    // 验证参数
    if (!dormitoryNumber || !teacherId) {
      return {
        success: false,
        message: '缺少必要参数'
      };
    }
    
    console.log('添加寝室标签，参数:', { dormitoryNumber, selectedTags, description, teacherId });
    
    // 1. 验证寝室是否存在于dormitories集合（不限制教师权限）
    const dormitoryResult = await db.collection('dormitories').where({
      dormitoryNumber: dormitoryNumber
    }).get();
    
    if (dormitoryResult.data.length === 0) {
      return {
        success: false,
        message: '寝室不存在'
      };
    }
    
    const dormitory = dormitoryResult.data[0];
    console.log('找到寝室:', dormitory);
    
    // 获取寝室学生信息
    let students = [];
    if (dormitory.students && dormitory.students.length > 0) {
      students = dormitory.students;
    } else if (dormitory.members && dormitory.members.length > 0) {
      students = dormitory.members;
    } else {
      // 如果dormitories表中没有学生信息，尝试从users表查询
      try {
        const usersResult = await db.collection('users')
          .where({
            dormitoryNumber: dormitoryNumber,
            role: 'student'
          })
          .get();
        
        if (usersResult.data && usersResult.data.length > 0) {
          students = usersResult.data.map(user => user.name || user.realName || '未知姓名').filter(name => name);
        }
      } catch (userError) {
        console.warn('从users表查询学生信息失败:', userError);
      }
    }
    
    console.log('获取到的学生信息:', students);
    
    // 2. 检查是否已有标签记录
    const existingResult = await db.collection('dormitory_tag_records')
      .where({
        dormitoryNumber: dormitoryNumber,
        teacherId: teacherId
      })
      .get();
    
    if (existingResult.data.length > 0) {
      return {
        success: false,
        message: '该寝室已存在标签，请使用编辑功能'
      };
    }
    
    // 处理标签数据，将description添加到每个标签中
    const processedTags = (selectedTags || []).map(tag => ({
      ...tag,
      description: description || ''
    }));

    // 添加新标签记录
    const result = await db.collection('dormitory_tag_records').add({
      data: {
        dormitoryNumber,
        tags: processedTags,
        students: students, // 保存学生信息
        teacherId,
        createTime: db.serverDate(),
        updateTime: db.serverDate()
      }
    });
    
    return {
      success: true,
      data: {
        id: result._id
      },
      message: '添加寝室标签成功'
    };
  } catch (error) {
    console.error('添加寝室标签失败:', error);
    return {
      success: false,
      message: '添加寝室标签失败: ' + error.message
    };
  }
};
exports.main = require('./_shared/guard').protect('addDormitoryTag', cloud, exports.main);
