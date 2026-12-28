// 更新寝室标签
const cloud = require('wx-server-sdk');

cloud.init({
  env: cloud.DYNAMIC_CURRENT_ENV
});

const db = cloud.database();

exports.main = async (event, context) => {
  try {
    const { tagId, dormitoryNumber, selectedTags, description, teacherId } = event;
    
    console.log('updateDormitoryTag 接收参数:', {
      tagId,
      dormitoryNumber,
      selectedTags: selectedTags?.length || 0,
      description,
      teacherId,
      hasTagId: !!tagId,
      tagIdType: typeof tagId
    });
    
    // 验证参数
    if (!dormitoryNumber || !teacherId) {
      return {
        success: false,
        message: '缺少必要参数'
      };
    }
    
    // 检查tagId是否为临时ID
    const isTemporaryId = !tagId || tagId.startsWith('temp_');
    console.log('是否为临时ID:', isTemporaryId, 'tagId:', tagId);
    
    console.log('更新寝室标签，参数:', { tagId, dormitoryNumber, selectedTags, description, teacherId });
    
    // 验证寝室是否存在于dormitories集合中（不限制教师权限）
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
    
    if (isTemporaryId) {
      // 创建新的标签记录
      console.log('创建新的标签记录');
      
      // 处理标签数据，将description添加到每个标签中
      const processedTags = (selectedTags || []).map(tag => ({
        ...tag,
        description: description || ''
      }));

      const tagData = {
        dormitoryNumber: dormitoryNumber,
        teacherId: teacherId,
        tags: processedTags,
        students: students, // 保存学生信息
        createTime: db.serverDate(),
        updateTime: db.serverDate()
      };
      
      const result = await db.collection('dormitory_tag_records').add({
        data: tagData
      });
      
      console.log('✅ 标签记录创建成功:', result._id);
      
      return {
        success: true,
        message: '标签创建成功',
        data: {
          tagId: result._id,
          dormitoryNumber: dormitoryNumber,
          selectedTags: selectedTags,
          description: description
        }
      };
      
    } else {
      // 更新现有标签记录
      console.log('更新现有标签记录:', tagId);
      
      // 处理标签数据，将description添加到每个标签中
      const processedTags = (selectedTags || []).map(tag => ({
        ...tag,
        description: description || ''
      }));
      
      await db.collection('dormitory_tag_records').doc(tagId).update({
        data: {
          tags: processedTags,
          updateTime: db.serverDate()
        }
      });
      
      console.log('✅ 标签记录更新成功');
      
      return {
        success: true,
        message: '标签更新成功',
        data: {
          tagId: tagId,
          dormitoryNumber: dormitoryNumber,
          selectedTags: selectedTags,
          description: description
        }
      };
    }
    
  } catch (error) {
    console.error('❌ 更新寝室标签失败:', error);
    return {
      success: false,
      message: '更新寝室标签失败: ' + error.message
    };
  }
};
exports.main = require('./_shared/guard').protect('updateDormitoryTag', cloud, exports.main);
