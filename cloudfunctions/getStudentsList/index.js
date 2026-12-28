// 获取学生列表
const cloud = require('wx-server-sdk');
cloud.init({
  env: cloud.DYNAMIC_CURRENT_ENV
});

const db = cloud.database();

exports.main = async (event, context) => {
  const { teacherId, page = 1, pageSize = 50, searchKeyword = '', filterCondition = {} } = event;
  
  console.log('getStudentsList接收到的参数:', { teacherId });
  
  try {
    // 验证教师权限 - 支持多种ID类型查询
    const _ = db.command;
    
    // 兼容多种ID字段查询教师
    const teacherResult = await db.collection('users').where(
      _.and([
        _.or([
          { _id: String(teacherId) },
          { teacherId: String(teacherId) },
          { phone: String(teacherId) },
          { id: String(teacherId) }
        ]),
        { role: 'teacher' }
      ])
    ).get();
    
    console.log('通过ID查询教师结果:', teacherResult.data.length);
    
    if (teacherResult.data.length === 0) {
      return {
        success: false,
        message: '无教师权限'
      };
    }
    
    const teacher = teacherResult.data[0];
    
    console.log('已找到教师');
    
    // 构建基础查询条件 - 使用更灵活的教师ID查询
    const baseTeacherConditions = [
      { role: 'student', teacherId: teacher._id },
      { role: 'student', teacherId: teacher.id },
      { role: 'student', teacherId: teacher.userId },
      { role: 'student', teacherId: teacher.teacherId }
    ].filter(condition => condition.teacherId); // 过滤掉空的teacherId

    // 添加筛选条件
    let finalConditions = baseTeacherConditions;
    if (Object.keys(filterCondition).length > 0) {
      console.log('应用筛选条件:', filterCondition);
      finalConditions = baseTeacherConditions.map(condition => 
        _.and([condition, filterCondition])
      );
    } else {
      console.log('无筛选条件，显示全部学生');
    }

    // 如果有搜索关键词，添加搜索条件
    let teacherQueryConditions = finalConditions;
    if (searchKeyword && searchKeyword.trim()) {
      const keyword = searchKeyword.trim();
      // 构建搜索条件
      const searchConditions = [
        { name: new RegExp(keyword, 'i') },
        { realName: new RegExp(keyword, 'i') },
        { studentId: new RegExp(keyword, 'i') },
        { dormitoryNumber: new RegExp(keyword, 'i') }
      ];
      
      // 将教师条件、筛选条件和搜索条件组合
      teacherQueryConditions = finalConditions.map(condition => 
        _.and([condition, _.or(searchConditions)])
      );
    }
    
    console.log('教师查询条件:', teacherQueryConditions);
    
    // 统计数据使用基础条件（不包含搜索条件，但包含筛选条件）
    let totalCount = 0;
    if (finalConditions.length > 0) {
      const totalRes = await db.collection('users')
        .where(_.or(finalConditions))
        .count();
      totalCount = totalRes.total || 0;
    }

    // 分页查询当前页
    const safePageSize = Math.max(10, Math.min(Number(pageSize) || 50, 100));
    const safePage = Math.max(1, Number(page) || 1);
    const skip = (safePage - 1) * safePageSize;
    const pageRes = await db.collection('users')
      .where(_.or(teacherQueryConditions))
      .field({
        _id: true,
        name: true,
        realName: true,
        studentId: true,
        phone: true,
        email: true,
        gender: true,
        college: true,
        department: true,
        major: true,
        grade: true,
        class: true,
        className: true,
        enrollmentYear: true,
        identity: true,
        dormitoryNumber: true,
        building: true,
        isCadre: true,
        isPartyMember: true,
        isLeader: true,
        tags: true,
        createTime: true,
        lastLoginTime: true
      })
      .skip(skip)
      .limit(safePageSize)
      .get();
    const studentsData = Array.isArray(pageRes.data) ? pageRes.data : [];

    // 计算该教师负责的寝室数量（去重）- 仅提取寝室号以降低负载
    let totalDormitoriesCount = 0;
    try {
      const dormSet = new Set();
      const COUNT_PAGE = 200;
      const rounds = Math.ceil(totalCount / COUNT_PAGE) || 1;
      for (let r = 0; r < rounds; r++) {
        const part = await db.collection('users')
          .where(_.or(finalConditions))
          .field({ dormitoryNumber: true })
          .skip(r * COUNT_PAGE)
          .limit(COUNT_PAGE)
          .get();
        (part.data || []).forEach(s => {
          if (s.dormitoryNumber && s.dormitoryNumber !== '未分配') {
            dormSet.add(s.dormitoryNumber);
          }
        });
      }
      totalDormitoriesCount = dormSet.size;
    } catch (e) {
      console.warn('统计寝室数失败，返回0:', e.message);
      totalDormitoriesCount = 0;
    }

    // 统计男女生总数（全量）
    let maleCount = 0;
    let femaleCount = 0;
    try {
      const maleConditions = finalConditions.map(condition => 
        _.and([condition, { gender: '男' }])
      );
      const femaleConditions = finalConditions.map(condition => 
        _.and([condition, { gender: '女' }])
      );
      
      const [maleRes, femaleRes] = await Promise.all([
        db.collection('users').where(_.or(maleConditions)).count(),
        db.collection('users').where(_.or(femaleConditions)).count()
      ]);
      maleCount = maleRes.total || 0;
      femaleCount = femaleRes.total || 0;
    } catch (e) {
      console.warn('统计男女生数量失败:', e.message);
      maleCount = 0;
      femaleCount = 0;
    }
    
    // 格式化学生数据
    const students = studentsData.map(student => ({
      id: student._id,
      name: student.name || student.realName,
      studentId: student.studentId,
      phone: student.phone,
      email: student.email,
      gender: student.gender || '未知',
      college: student.college || student.department,
      major: student.major,
      grade: student.grade,
      class: student.class,
      className: student.className || student.class,
      enrollmentYear: student.enrollmentYear,
      identity: student.identity,
      dormitoryNumber: student.dormitoryNumber,
      building: student.building,
      isCadre: student.isCadre || false,
      isPartyMember: student.isPartyMember || false,
      isLeader: student.isLeader || false,
      tags: student.tags || [],
      createTime: student.createTime,
      lastLoginTime: student.lastLoginTime
    }));
    
    const result = {
      success: true,
      data: {
        students,
        totalCount,
        page: safePage,
        pageSize: safePageSize,
        totalDormitoriesCount,
        maleCount,
        femaleCount
      }
    };
    
    console.log('getStudentsList返回统计:', {
      totalCount,
      page: safePage,
      pageSize: safePageSize,
      totalDormitoriesCount,
      maleCount,
      femaleCount
    });
    
    return result;
    
  } catch (error) {
    console.error('获取学生列表失败:', error);
    return {
      success: false,
      message: '获取学生列表失败: ' + error.message
    };
  }
};
exports.main = require('./_shared/guard').protect('getStudentsList', cloud, exports.main);
