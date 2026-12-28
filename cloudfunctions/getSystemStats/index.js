// 云函数入口文件
const cloud = require('wx-server-sdk');

cloud.init({
  env: cloud.DYNAMIC_CURRENT_ENV
});

const db = cloud.database();

// 云函数入口函数
exports.main = async (event, context) => {
  try {
    // 获取楼栋总数
    const buildingsCount = await db.collection('buildings').count();
    
    // 获取寝室总数
    const dormitoriesCount = await db.collection('dormitories').count();
    
    // 获取学生总数
    const studentsCount = await db.collection('users').where({
      role: 'student',
      status: 'active'
    }).count();
    
    // 获取辅导员总数
    const teachersCount = await db.collection('users').where({
      role: 'teacher',
      status: 'active'
    }).count();

    return {
      success: true,
      data: {
        totalBuildings: buildingsCount.total,
        totalDormitories: dormitoriesCount.total,
        totalStudents: studentsCount.total,
        totalTeachers: teachersCount.total
      }
    };

  } catch (error) {
    console.error('获取系统统计失败:', error);
    return {
      success: false,
      message: '获取系统统计失败'
    };
  }
};
exports.main = require('./_shared/guard').protect('getSystemStats', cloud, exports.main);
