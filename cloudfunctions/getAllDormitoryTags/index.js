// 云函数入口文件
const cloud = require('wx-server-sdk');

cloud.init({
  env: cloud.DYNAMIC_CURRENT_ENV
});

const db = cloud.database();

// 计算统计信息的辅助函数
async function calculateStatistics() {
  try {
    // 查询所有标签记录（分批查询，避免1000条限制）
    let allTagRecords = [];
    const MAX_BATCH_SIZE = 1000;
    let skip = 0;
    let hasMore = true;
    
    while (hasMore) {
      const batchResult = await db.collection('dormitory_tag_records')
        .skip(skip)
        .limit(MAX_BATCH_SIZE)
        .get();
      
      if (batchResult.data && batchResult.data.length > 0) {
        allTagRecords = allTagRecords.concat(batchResult.data);
        skip += batchResult.data.length;
        hasMore = batchResult.data.length === MAX_BATCH_SIZE;
      } else {
        hasMore = false;
      }
    }
    
    console.log(`查询到 ${allTagRecords.length} 条标签记录`);
    
    // 统计各类标签数量
    let totalTags = 0;
    let warningTags = 0;
    let specialTags = 0;
    let normalTags = 0;
    let partyTags = 0;
    let cadreTags = 0;
    
    allTagRecords.forEach(record => {
      if (!record.tags || record.tags.length === 0) {
        return; // 跳过没有标签的记录
      }
      
      totalTags++;
      
      // 检查是否有预警标签
      const hasWarning = record.tags.some(t => t.type === 'warning');
      if (hasWarning) {
        warningTags++;
      }
      
      // 检查是否有特殊标签
      const hasSpecial = record.tags.some(t => t.type === 'special');
      if (hasSpecial) {
        specialTags++;
      }
      
      // 检查是否只有普通标签
      const allNormal = record.tags.every(t => t.type === 'normal');
      if (allNormal) {
        normalTags++;
      }
      
      // 检查是否有党员寝室标签
      const hasParty = record.tags.some(t => t.name === '党员寝室');
      if (hasParty) {
        partyTags++;
      }
      
      // 检查是否有学生干部寝室标签
      const hasCadre = record.tags.some(t => t.name === '学生干部寝室');
      if (hasCadre) {
        cadreTags++;
      }
    });
    
    const statistics = {
      totalTags: totalTags,
      warningTags: warningTags,
      specialTags: specialTags,
      normalTags: normalTags,
      partyTags: partyTags,
      cadreTags: cadreTags
    };
    
    console.log('统计信息:', statistics);
    return statistics;
  } catch (error) {
    console.error('计算统计信息失败:', error);
    return {
      totalTags: 0,
      warningTags: 0,
      specialTags: 0,
      normalTags: 0,
      partyTags: 0,
      cadreTags: 0
    };
  }
}

// 云函数入口函数
exports.main = async (event, context) => {
  try {
    const { page = 1, pageSize = 20, filter = 'all', keyword = '' } = event;
    
    console.log('getAllDormitoryTags 参数:', { page, pageSize, filter, keyword });
    
    // 构建查询条件
    let whereCondition = {};
    
    // 根据筛选类型添加数据库查询条件（在数据库层面筛选，避免1000条限制）
    if (filter === 'party') {
      // 筛选党员寝室 - 使用数组查询
      whereCondition['tags.name'] = '党员寝室';
    } else if (filter === 'cadre') {
      // 筛选学生干部寝室 - 使用数组查询
      whereCondition['tags.name'] = '学生干部寝室';
    } else if (filter === 'warning') {
      // 筛选预警标签 - 使用数组查询
      whereCondition['tags.type'] = 'warning';
    } else if (filter === 'special') {
      // 筛选特殊标签 - 使用数组查询
      whereCondition['tags.type'] = 'special';
    }
    // normal 类型不添加数据库查询条件，后续在内存中筛选
    
    // 如果有搜索关键词，添加搜索条件（与筛选条件组合）
    if (keyword) {
      const regExp = new db.RegExp({
        regexp: keyword,
        options: 'i'
      });
      
      // 如果已经有筛选条件，需要组合查询
      if (Object.keys(whereCondition).length > 0) {
        // 有筛选条件时，搜索条件需要与筛选条件组合
        const searchCondition = db.command.or([
          { dormitoryNumber: regExp },
          { 'tags.name': regExp },
          { 'tags.description': regExp }
        ]);
        // 使用 and 组合筛选条件和搜索条件
        whereCondition = db.command.and([
          whereCondition,
          searchCondition
        ]);
      } else {
        // 没有筛选条件时，直接使用搜索条件
        whereCondition = db.command.or([
          { dormitoryNumber: regExp },
          { 'tags.name': regExp },
          { 'tags.description': regExp }
        ]);
      }
    }
    
    // 查询符合条件的记录（分批查询，避免1000条限制）
    let allRecords = [];
    const MAX_BATCH_SIZE = 1000;
    let skip = 0;
    let hasMore = true;
    
    while (hasMore) {
      const batchResult = await db.collection('dormitory_tag_records')
        .where(whereCondition)
        .skip(skip)
        .limit(MAX_BATCH_SIZE)
        .get();
      
      if (batchResult.data && batchResult.data.length > 0) {
        allRecords = allRecords.concat(batchResult.data);
        skip += batchResult.data.length;
        hasMore = batchResult.data.length === MAX_BATCH_SIZE;
      } else {
        hasMore = false;
      }
    }
    
    // 对于 normal 类型，需要在内存中进一步筛选（确保所有标签都是normal类型）
    if (filter === 'normal') {
      allRecords = allRecords.filter(record => 
        record.tags && record.tags.length > 0 && record.tags.every(t => t.type === 'normal')
      );
    }
    
    // 对于 party、cadre、warning、special 类型，也需要在内存中再次确认（因为数据库查询可能不够精确）
    if (filter === 'party') {
      allRecords = allRecords.filter(record => 
        record.tags && record.tags.some(t => t.name === '党员寝室')
      );
    } else if (filter === 'cadre') {
      allRecords = allRecords.filter(record => 
        record.tags && record.tags.some(t => t.name === '学生干部寝室')
      );
    } else if (filter === 'warning') {
      allRecords = allRecords.filter(record => 
        record.tags && record.tags.some(t => t.type === 'warning')
      );
    } else if (filter === 'special') {
      allRecords = allRecords.filter(record => 
        record.tags && record.tags.some(t => t.type === 'special')
      );
    }
    
    const totalCount = allRecords.length;
    
    // 分页
    const skipPage = (page - 1) * pageSize;
    const paginatedRecords = allRecords.slice(skipPage, skipPage + pageSize);
    
    // 格式化标签数据
    const tags = paginatedRecords.map(record => {
      let studentsNames = '暂无学生';
      if (record.students && record.students.length > 0) {
        studentsNames = record.students.map(s => s.name).filter(name => name).join('、');
      }
      
      let description = '';
      if (record.tags && record.tags.length > 0 && record.tags[0].description) {
        description = record.tags[0].description;
      }
      
      return {
        id: record._id,
        dormitoryNumber: record.dormitoryNumber,
        tags: record.tags || [],
        description: description,
        students: record.students || [],
        studentsNames: studentsNames,
        teacherUserId: record.teacherId,
        createTime: record.createTime,
        updateTime: record.updateTime,
        typeText: record.tags && record.tags.length > 0 ? 
          (record.tags[0].type === 'warning' ? '预警标记' : 
           record.tags[0].type === 'special' ? '特殊标记' : '普通标记') : '普通标记'
      };
    });
    
    return {
      success: true,
      data: {
        tags: tags,
        statistics: await calculateStatistics(),
        totalCount: totalCount,
        currentPage: page,
        pageSize: pageSize,
        hasMore: skip + pageSize < totalCount
      }
    };
    
  } catch (error) {
    console.error('getAllDormitoryTags 错误:', error);
    return {
      success: false,
      message: error.message || '获取数据失败'
    };
  }
};

exports.main = require('./_shared/guard').protect('getAllDormitoryTags', cloud, exports.main);
