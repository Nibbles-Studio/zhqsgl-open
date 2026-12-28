// 获取学生干部列表
const cloud = require('wx-server-sdk');

cloud.init({
  env: cloud.DYNAMIC_CURRENT_ENV
});

const db = cloud.database();

exports.main = async (event, context) => {
  const { teacherId } = event;
  
  try {
    console.log('🔍 获取学生干部列表，教师ID:', teacherId);
    
    // 查询该教师负责的学生中，具有学生干部身份的学生
    const result = await db.collection('users')
      .where({
        role: 'student',
        teacherId: teacherId, // 该教师负责的学生
        isCadre: true // 学生干部标识
      })
      .field({
        _id: true,
        name: true,
        realName: true,
        studentId: true,
        phone: true,
        college: true,
        department: true,
        grade: true,
        class: true,
        gender: true,
        sex: true, // 备用性别字段
        dormitoryNumber: true,
        dormitory: true,
        building: true,
        isCadre: true,
        cadrePosition: true
      })
      .orderBy('name', 'asc')
      .get();
    
    const students = result.data || [];
    console.log('🔍 找到学生干部数量:', students.length);
    const missingGender = students.filter((student) => !student.gender && !student.sex).length;
    console.log('🔍 缺少性别字段的学生数量:', missingGender);
    
    // 格式化学生数据
    const formattedStudents = students.map(student => {
      // 尝试多个可能的性别字段
      let gender = student.gender || student.sex;
      
      // 如果性别字段为空，设置为未知
      if (!gender || gender === 'undefined' || gender === 'null') {
        gender = '未知';
      }
      
      return {
        id: student._id,
        name: student.name || student.realName,
        studentId: student.studentId,
        phone: student.phone,
        college: student.college || student.department,
        grade: student.grade,
        class: student.class,
        gender: gender,
        dormitoryNumber: student.dormitoryNumber || student.dormitory,
        building: student.building,
        isCadre: student.isCadre,
        cadrePosition: student.cadrePosition || '学生干部'
      };
    });
    
    return {
      success: true,
      data: {
        students: formattedStudents,
        totalCount: formattedStudents.length
      }
    };
    
  } catch (error) {
    console.error('获取学生干部列表失败:', error);
    return {
      success: false,
      message: '获取学生干部列表失败: ' + error.message
    };
  }
};
exports.main = require('./_shared/guard').protect('getStudentCadres', cloud, exports.main);
