// 获取教师管理中心统计数据
const cloud = require("wx-server-sdk");

cloud.init({
  env: cloud.DYNAMIC_CURRENT_ENV
});

const db = cloud.database();

exports.main = async (event, context) => {
  try {
    console.log("获取教师管理中心统计数据");
    
    const wxContext = cloud.getWXContext();
    let teacherId = wxContext.OPENID;
    
    // 首先获取教师信息
    let userResult;
    
    // 如果提供了userId，优先使用它
    if (event.userId) {
      console.log("使用提供的用户标识查询教师");
      
      // 尝试通过phone查询
      userResult = await db.collection("users").where({
        phone: event.userId,
        role: "teacher"
      }).get();
      
      // 如果没找到，尝试通过openid查询
      if (userResult.data.length === 0) {
        console.log("通过phone未找到教师，尝试通过openid查询");
        userResult = await db.collection("users").where({
          openid: event.userId,
          role: "teacher"
        }).get();
      }
      
      // 如果没找到，尝试通过_openid查询
      if (userResult.data.length === 0) {
        console.log("通过openid未找到教师，尝试通过_openid查询");
        userResult = await db.collection("users").where({
          _openid: event.userId,
          role: "teacher"
        }).get();
      }
    } else {
      // 使用context中的openid
      console.log("使用上下文身份查询教师");
      userResult = await db.collection("users").where({
        openid: teacherId,
        role: "teacher"
      }).get();
    }
    
    if (userResult.data.length === 0) {
      console.log("未找到教师信息");
      return {
        success: false,
        message: "未找到教师信息"
      };
    }
    
    const teacher = userResult.data[0];
    console.log("已找到教师");
    
    // 获取该教师负责的学生列表
    const studentsResult = await db.collection("users").where({
      teacherId: teacher._id,
      role: "student"
    }).get();
    
    const students = studentsResult.data;
    console.log("负责的学生数量:", students.length);
    
    if (students.length === 0) {
      return {
        success: true,
        data: {
          totalStudents: 0,
          totalDormitories: 0,
          totalInspections: 0,
          totalProblems: 0,
          pendingProblems: 0,
          resolvedProblems: 0,
          averageScore: 0,
          passRate: 0,
          recentInspections: [],
          problemTrend: []
        }
      };
    }
    
    // 获取学生寝室号列表
    const dormitoryNumbers = students
      .map(s => s.dormitoryNumber)
      .filter(d => d && d !== "未分配");
    
    console.log("寝室号列表:", dormitoryNumbers);
    
    if (dormitoryNumbers.length === 0) {
      return {
        success: true,
        data: {
          totalStudents: students.length,
          totalDormitories: 0,
          totalInspections: 0,
          totalProblems: 0,
          pendingProblems: 0,
          resolvedProblems: 0,
          averageScore: 0,
          passRate: 0,
          recentInspections: [],
          problemTrend: []
        }
      };
    }
    
    // 获取最近的检查记录（最近30天）
    const thirtyDaysAgo = new Date();
    thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);
    
    const inspectionsResult = await db.collection("inspections")
      .where({
        dormitoryNumber: db.command.in(dormitoryNumbers),
        inspectionTime: db.command.gte(thirtyDaysAgo)
      })
      .orderBy("inspectionTime", "desc")
      .limit(50)
      .get();
    
    const inspections = inspectionsResult.data;
    console.log("查询到的检查记录数量:", inspections.length);
    
    // 获取问题记录
    const problemsResult = await db.collection("problems")
      .where({
        dormitoryNumber: db.command.in(dormitoryNumbers),
        createTime: db.command.gte(thirtyDaysAgo)
      })
      .get();
    
    const problems = problemsResult.data;
    console.log("查询到的问题数量:", problems.length);
    
    // 计算统计数据
    const totalStudents = students.length;
    const totalDormitories = dormitoryNumbers.length;
    const totalInspections = inspections.length;
    const totalProblems = problems.length;
    
    // 计算问题状态统计
    const pendingProblems = problems.filter(p => p.status === "pending").length;
    const resolvedProblems = problems.filter(p => p.status === "resolved").length;
    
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
    
    // 处理最近的检查记录
    const recentInspections = inspections.slice(0, 10).map(inspection => ({
      id: inspection._id,
      dormitoryNumber: inspection.dormitoryNumber,
      date: formatDate(inspection.inspectionTime),
      score: inspection.totalScore || inspection.score || 0,
      inspector: inspection.inspectorName || "系统",
      status: inspection.status || "completed",
      hasProblems: (inspection.issues && inspection.issues.length > 0)
    }));
    
    // 生成问题趋势数据（按天统计）
    const problemTrend = generateProblemTrend(problems, thirtyDaysAgo, new Date());
    
    const statistics = {
      totalStudents,
      totalDormitories,
      totalInspections,
      totalProblems,
      pendingProblems,
      resolvedProblems,
      averageScore,
      passRate,
      recentInspections,
      problemTrend
    };
    
    console.log("统计结果:", statistics);
    
    return {
      success: true,
      data: statistics
    };
    
  } catch (error) {
    console.error("获取教师管理中心统计数据失败:", error);
    return {
      success: false,
      message: "获取统计数据失败: " + error.message
    };
  }
};

// 生成问题趋势数据
function generateProblemTrend(problems, startDate, endDate) {
  const trendMap = new Map();
  
  // 初始化所有日期
  const currentDate = new Date(startDate);
  while (currentDate <= endDate) {
    const dateKey = currentDate.toISOString().split("T")[0];
    trendMap.set(dateKey, {
      date: dateKey,
      count: 0
    });
    currentDate.setDate(currentDate.getDate() + 1);
  }
  
  // 统计每天的问题数量
  problems.forEach(problem => {
    const date = new Date(problem.createTime);
    const dateKey = date.toISOString().split("T")[0];
    
    if (trendMap.has(dateKey)) {
      const dayData = trendMap.get(dateKey);
      dayData.count += 1;
    }
  });
  
  return Array.from(trendMap.values());
}

// 格式化日期
function formatDate(date) {
  if (!date) return "未知时间";
  
  try {
    const d = new Date(date);
    const year = d.getFullYear();
    const month = String(d.getMonth() + 1).padStart(2, "0");
    const day = String(d.getDate()).padStart(2, "0");
    const hours = String(d.getHours()).padStart(2, "0");
    const minutes = String(d.getMinutes()).padStart(2, "0");
    
    return `${year}-${month}-${day} ${hours}:${minutes}`;
  } catch (error) {
    console.error("日期格式化失败:", error);
    return "时间格式错误";
  }
}
exports.main = require('./_shared/guard').protect('getTeacherManageStats', cloud, exports.main);
