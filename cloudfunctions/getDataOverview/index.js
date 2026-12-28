const cloud = require('wx-server-sdk');

cloud.init({
  env: cloud.DYNAMIC_CURRENT_ENV
});

const db = cloud.database();

exports.main = async (event, context) => {
  const { dateRange, dataType, page = 1, pageSize = 20, searchKeyword = '' } = event;
  
  try {
    // 获取核心统计数据
    const coreStats = await getCoreStats(dateRange);
    
    // 获取查寝记录（支持分页和搜索）
    const inspectionRecordsResult = await getInspectionRecords(dateRange, dataType, page, pageSize, searchKeyword);
    
    // 获取问题记录
    const problemRecords = await getProblemRecords(dateRange, dataType);
    
    return {
      success: true,
      data: {
        coreStats,
        inspectionRecords: inspectionRecordsResult.records,
        total: inspectionRecordsResult.total,
        problemRecords
      }
    };
  } catch (error) {
    console.error('获取数据总览失败:', error);
    return {
      success: false,
      error: '获取数据总览失败',
      message: error.message || '未知错误',
      stack: error.stack
    };
  }
};

// 获取核心统计数据
async function getCoreStats(dateRange) {
  try {
    let [startDate, endDate] = dateRange;
    const start = new Date(startDate);
    const end = new Date(endDate);
    // 若只给到日期（无时间），则将结束时间扩展到当天末尾    
    if (endDate.length <= 10) {
      end.setHours(23, 59, 59, 999);
    }
    
    // 获取用户总数（全量）
    let totalUsers = { total: 0 };
    let totalDormitories = { total: 0 };
    let inspectionsTotal = { total: 0 };
    
    try {
      totalUsers = await db.collection('users').count();
      inspectionsTotal = await db.collection('inspections').count();
      
      // 获取寝室总数 - 直接查询dormitories表记录总数
      totalDormitories = await db.collection('dormitories').count();
      console.log('🔍 寝室总数查询结果:', totalDormitories);
    } catch (e) {
      console.log('获取用户和寝室数据失败，使用默认值:', e.message);
      totalUsers = { total: 0 };
      totalDormitories = { total: 0 };
      inspectionsTotal = { total: 0 };
    }
    
    // 获取检查记录数据（用于问题统计）
    let inspections = [];
    let totalProblems = { total: 0 };
    try {
      // 分批获取检查记录（用于问题统计）
      const MAX_BATCH_SIZE = 1000;
      let skip = 0;
      let hasMore = true;
      
      while (hasMore) {
        const batchResult = await db.collection('inspections')
          .where({
            inspectionTime: db.command.gte(start).and(db.command.lte(end))
          })
          .skip(skip)
          .limit(MAX_BATCH_SIZE)
          .get();
        
        if (batchResult.data && batchResult.data.length > 0) {
          inspections = inspections.concat(batchResult.data);
          skip += batchResult.data.length;
          hasMore = batchResult.data.length === MAX_BATCH_SIZE;
        } else {
          hasMore = false;
        }
      }
      
      // 计算问题总数
      let problemCount = 0;
      inspections.forEach(inspection => {
        if (inspection.issues && Array.isArray(inspection.issues)) {
          problemCount += inspection.issues.length;
        }
      });
      totalProblems = { total: problemCount };
    } catch (e) {
      console.log('获取检查记录数据失败，使用默认值:', e.message);
      inspections = [];
      totalProblems = { total: 0 };
    }
    
    // 生成问题类型统计
    const problemTypeStats = generateProblemTypeStats(inspections);
    
    // 生成检查频率统计（按星期）- 使用聚合查询
    const inspectionFrequency = await generateInspectionFrequencyByAggregate(start, end);
    
    const result = {
      totalUsers: totalUsers.total,
      usersTrend: 0,
      totalDormitories: totalDormitories.total,
      dormitoriesTrend: 0,
      totalInspections: inspectionsTotal.total,
      totalProblems: totalProblems.total,
      problemsTrend: 0,
      problemTypeStats: problemTypeStats,
      inspectionFrequency: inspectionFrequency
    };
    console.log('🔍 返回的核心统计数据:', result);
    return result;
  } catch (error) {
    console.error('获取核心统计数据失败:', error);
    throw error;
  }
}

// 生成问题类型统计
function generateProblemTypeStats(inspections) {
  console.log('🔍 开始生成问题类型统计...');
  console.log('🔍 检查记录数量:', inspections.length);
  
  // 统一映射（英文ID ←→ 中文名称），并定义严重程度/颜色
  const typeCatalog = [
    { ids: ['hygiene_poor', '卫生较差', '寝室内卫生较差'], name: '寝室内卫生较差', severity: 'warning', color: '#ffd633' },
    { ids: ['smoking', '烟头', '寝室有烟头'], name: '寝室有烟头', severity: 'danger', color: '#ff3333' },
    { ids: ['balcony_clutter', '杂物堆积', '阳台有杂物堆积'], name: '阳台有杂物堆积', severity: 'warning', color: '#ffcc00' },
    { ids: ['electrical_hazard', '私拉电线'], name: '私拉电线', severity: 'warning', color: '#ffeb99' },
    { ids: ['fire_hazard', '违规电器', '有违规电器'], name: '有违规电器', severity: 'danger', color: '#ff5c5c' },
    { ids: ['weapon', '管制刀具', '有违规藏匿管制刀具'], name: '有违规藏匿管制刀具', severity: 'danger', color: '#ff8585' },
    { ids: ['pet', '饲养宠物', '擅自饲养宠物'], name: '擅自饲养宠物', severity: 'danger', color: '#ffadad' }
  ];

  // 反向索引表（任何同义ID/名称 → 标准键）
  const aliasToKey = new Map();
  const stats = {};
  typeCatalog.forEach((entry) => {
    const key = entry.ids[0];
    stats[key] = { name: entry.name, severity: entry.severity, color: entry.color, count: 0 };
    entry.ids.forEach(a => aliasToKey.set(String(a).toLowerCase(), key));
  });

  // 兜底分类
  stats['other_warning'] = { name: '其他（一般）', severity: 'warning', color: '#fff7cc', count: 0 };
  stats['other_danger'] = { name: '其他（严重）', severity: 'danger', color: '#ffd6d6', count: 0 };

  const seen = new Map(); // 统计遇到的原始标识
  inspections.forEach((inspection, idx) => {
    const issues = Array.isArray(inspection.issues) ? inspection.issues : [];
    issues.forEach((issue, j) => {
      const rawId = (issue.id || issue.type || issue.name || issue.category || '').toString();
      const severity = (issue.severity || '').toString();
      const key = aliasToKey.get(rawId.toLowerCase());
      const bucket = key ? stats[key] : (severity === 'danger' ? stats['other_danger'] : stats['other_warning']);
      bucket.count += 1;
      const k = rawId || '(empty)';
      seen.set(k, (seen.get(k) || 0) + 1);
    });
  });

  const result = Object.values(stats).filter(item => item.count > 0);
  console.log('🔍 原始问题键统计（调试）:', Array.from(seen.entries()));
  console.log('🔍 问题类型统计结果（非零）:', result);
  return result;
}

// 生成检查频率统计（按星期）- 分批获取所有记录后统计
async function generateInspectionFrequencyByAggregate(startDate, endDate) {
  console.log('🔍 开始分批获取所有检查记录并统计星期频率...');
  
  const weekDays = ['周一', '周二', '周三', '周四', '周五', '周六', '周日'];
  
  try {
    // 分批获取所有检查记录（避免1000条限制）
    let allInspections = [];
    const MAX_BATCH_SIZE = 1000;
    let skip = 0;
    let hasMore = true;
    
    while (hasMore) {
      const batchResult = await db.collection('inspections')
        .where({
          inspectionTime: db.command.gte(startDate).and(db.command.lte(endDate))
        })
        .field({
          inspectionTime: true // 只获取时间字段，减少数据传输
        })
        .skip(skip)
        .limit(MAX_BATCH_SIZE)
        .get();
      
      if (batchResult.data && batchResult.data.length > 0) {
        allInspections = allInspections.concat(batchResult.data);
        skip += batchResult.data.length;
        hasMore = batchResult.data.length === MAX_BATCH_SIZE;
        console.log(`🔍 已获取 ${allInspections.length} 条检查记录...`);
      } else {
        hasMore = false;
      }
    }
    
    console.log(`🔍 总共获取 ${allInspections.length} 条检查记录，开始统计星期频率...`);
    
    // 初始化频率映射
    const frequency = {};
    weekDays.forEach(day => {
      frequency[day] = 0;
    });
    
    // 统计每天的检查次数
    allInspections.forEach(inspection => {
      if (inspection.inspectionTime) {
        const date = new Date(inspection.inspectionTime);
        const dayOfWeek = date.getDay(); // 0=周日, 1=周一, ..., 6=周六
        const dayName = weekDays[dayOfWeek === 0 ? 6 : dayOfWeek - 1]; // 转换为周一到周日
        frequency[dayName]++;
      }
    });
    
    // 计算最大值和百分比（百分比用于柱状图高度，应该相对于最大值）
    const counts = Object.values(frequency);
    const maxCount = Math.max(...counts, 0);
    const result = weekDays.map(day => ({
      day: day,
      count: frequency[day],
      percentage: maxCount > 0 ? Math.round((frequency[day] / maxCount) * 100) : 0
    }));
    
    // 计算总数（用于日志）
    const total = Object.values(frequency).reduce((sum, count) => sum + count, 0);
    console.log('🔍 检查频率统计结果:', result);
    console.log('🔍 总计:', total);
    console.log('🔍 最大值:', maxCount);
    return result;
  } catch (error) {
    console.error('🔍 分批获取检查记录失败:', error);
    // 返回空数据
    return weekDays.map(day => ({
      day: day,
      count: 0,
      percentage: 0
    }));
  }
}

// 生成检查频率统计（按星期）- 降级方案（内存统计）
function generateInspectionFrequency(inspections) {
  console.log('🔍 开始生成检查频率统计（内存统计）...');
  
  const weekDays = ['周一', '周二', '周三', '周四', '周五', '周六', '周日'];
  const frequency = {};
  
  // 初始化
  weekDays.forEach(day => {
    frequency[day] = 0;
  });
  
  // 统计每天的检查次数
  inspections.forEach(inspection => {
    if (inspection.inspectionTime) {
      const date = new Date(inspection.inspectionTime);
      const dayOfWeek = date.getDay(); // 0=周日, 1=周一, ..., 6=周六
      const dayName = weekDays[dayOfWeek === 0 ? 6 : dayOfWeek - 1]; // 转换为周一到周日
      frequency[dayName]++;
    }
  });
  
  // 计算总数和百分比
  const total = Object.values(frequency).reduce((sum, count) => sum + count, 0);
  const result = weekDays.map(day => ({
    day: day,
    count: frequency[day],
    percentage: total > 0 ? Math.round((frequency[day] / total) * 100) : 0
  }));
  
  console.log('🔍 检查频率统计结果:', result);
  return result;
}

// 获取查寝记录（支持分页和搜索）
async function getInspectionRecords(dateRange, dataType, page = 1, pageSize = 20, searchKeyword = '') {
  try {
    if (dataType !== '全部' && dataType !== '查寝记录') {
      return { records: [], total: 0 };
    }
    
    const [startDate, endDate] = dateRange;
    const start = new Date(startDate);
    const end = new Date(endDate);
    if (typeof endDate === 'string' && endDate.length <= 10) {
      end.setHours(23, 59, 59, 999);
    }
    
    // 构建查询条件
    let whereCondition = {
      inspectionTime: db.command.gte(start).and(db.command.lte(end))
    };
    
    // 如果有搜索关键词，添加搜索条件
    if (searchKeyword && searchKeyword.trim()) {
      const keyword = searchKeyword.trim();
      const regExp = new db.RegExp({
        regexp: keyword,
        options: 'i'
      });
      
      // 搜索寝室号、检查人等字段
      whereCondition = db.command.and([
        whereCondition,
        db.command.or([
          { dormitoryNumber: regExp },
          { dormitoryName: regExp },
          { inspectorName: regExp },
          { inspector: regExp }
        ])
      ]);
    }
    
    // 获取总数
    const countResult = await db.collection('inspections')
      .where(whereCondition)
      .count();
    
    const total = countResult.total;
    
    // 获取分页数据
    const skip = (page - 1) * pageSize;
    const result = await db.collection('inspections')
      .where(whereCondition)
      .orderBy('inspectionTime', 'desc')
      .skip(skip)
      .limit(pageSize)
      .get();
    
    const records = result.data.map(item => ({
      id: item._id,
      // 兼容字段：优先使用dormitoryNumber，无则回退 dormitoryName
      dormitoryName: item.dormitoryNumber || item.dormitoryName || '',
      inspectionTime: formatDate(item.inspectionTime),
      // 状态统一映射到中文      
      status: mapInspectionStatus(item.status),
      inspector: item.inspectorName || item.inspector || '系统',
      // 分数统一映射到 totalScore 字段
      score: typeof item.totalScore === 'number' ? item.totalScore : (parseInt(item.totalScore, 10) || 0),
      // 包含问题标签和整改状态用于前端显示
      issues: item.issues || [],
      problemTags: item.problemTags || [],
      rectificationStatus: item.rectificationStatus || item.rectification_status || (item.rectification && item.rectification.status) || ''
    }));
    
    return { records, total };
  } catch (error) {
    console.error('获取查寝记录失败:', error);
    return { records: [], total: 0 };
  }
}

// 获取问题记录
async function getProblemRecords(dateRange, dataType) {
  try {
    if (dataType !== '全部' && dataType !== '问题记录') {
      return [];
    }
    
    const [startDate, endDate] = dateRange;
    const start = new Date(startDate);
    const end = new Date(endDate);
    if (typeof endDate === 'string' && endDate.length <= 10) {
      end.setHours(23, 59, 59, 999);
    }
    
    let result = await db.collection('problems')
      .where({
        createTime: db.command.gte(start).and(db.command.lte(end))
      })
      .orderBy('createTime', 'desc')
      .limit(50)
      .get();
    
    // 若因 createTime 存为字符串导致无匹配，则退化为不加时间条件查询并在内存过滤
    if (!result.data || result.data.length === 0) {
      const fallback = await db.collection('problems')
        .orderBy('createTime', 'desc')
        .limit(200)
        .get();
      const startMs = start.getTime();
      const endMs = end.getTime();
      result.data = (fallback.data || []).filter(item => {
        const raw = item.createTime;
        const t = raw instanceof Date ? raw.getTime() : new Date(raw).getTime();
        return !isNaN(t) && t >= startMs && t <= endMs;
      });
    }
    
    return result.data.map(item => ({
      id: item._id,
      title: item.title,
      dormitoryName: item.dormitoryName || item.dormitoryNumber || '',
      createTime: formatDate(item.createTime),
      // 状态统一映射到中文（确保最终为中文）      
      status: mapProblemStatus(item.status),
      // 问题分类字段（映射为中文）      
      category: mapProblemCategory(item.category),
      reporter: item.reporter || item.reporterName || ''
    }));
  } catch (error) {
    console.error('获取问题记录失败:', error);
    return [];
  }
}

// 状态映射 - 查寝
function mapInspectionStatus(status) {
  const s = (status || '').toString().toLowerCase();
  const map = {
    'completed': '已完结',
    'rectifying': '整改中',
    'unrectified': '未整改',
    'cancelled': '已取消',
    // 兼容已有中文入库
    '正常': '正常',
    '异常': '异常',
    '严重异常': '严重异常'
  };
  return map[s] || status || '未知';
}

// 状态映射 - 问题
function mapProblemStatus(status) {
  const s = (status || '').toString().toLowerCase();
  const map = {
    'pending': '待处理',
    'processing': '处理中',
    'resolved': '已解决',
    'completed': '已解决',
    'closed': '已关闭',
    'ignored': '已忽略',
    // 兼容已有中文入库''
    '待处理': '待处理',
    '处理中': '处理中',
    '已解决': '已解决',
    '已忽略': '已忽略'
  };
  return map[s] || status || '未知';
}

// 分类映射 - 问题
function mapProblemCategory(category) {
  const c = (category || '').toString().toLowerCase();
  const map = {
    'facility': '设施维修',
    'hygiene': '卫生问题',
    'safety': '安全隐患',
    'discipline': '纪律问题',
    'noise': '噪音问题',
    'other': '其他问题',
    // 兼容已有中文入库''     
    '设施维修': '设施维修',
    '卫生问题': '卫生问题',
    '安全隐患': '安全隐患',
    '纪律问题': '纪律问题',
    '噪音问题': '噪音问题',
    '其他问题': '其他问题'
  };
  return map[c] || '其他问题';
}

// 格式化日期
function formatDate(date) {
  if (!date) return '';
  const d = new Date(date);
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  const hours = String(d.getHours()).padStart(2, '0');
  const minutes = String(d.getMinutes()).padStart(2, '0');
  const seconds = String(d.getSeconds()).padStart(2, '0');
  return `${year}-${month}-${day} ${hours}:${minutes}:${seconds}`;
}

// 获取角色显示名称
function getRoleDisplayName(role) {
  const roleMap = {
    'student': '学生',
    'teacher': '教师',
    'admin': '管理员',
    'super_admin': '超级管理员',
  };
  return roleMap[role] || role;
}
exports.main = require('./_shared/guard').protect('getDataOverview', cloud, exports.main);
