const cloud = require('wx-server-sdk');

cloud.init({
  env: cloud.DYNAMIC_CURRENT_ENV
});

const db = cloud.database();

// 计算统计信息的辅助函数
async function calculateStatistics(teacherId) {
  try {
    // 查询所有标签记录
    const allTagRecordsResult = await db.collection('dormitory_tag_records').where({
      teacherId: teacherId
    }).get();
    
    const allTagRecords = allTagRecordsResult.data || [];
    const allTags = allTagRecords.map(record => {
      let studentsNames = '暂无学生';
      if (record.students && record.students.length > 0) {
        studentsNames = record.students.map(s => s.name).filter(name => name).join(';');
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
           record.tags[0].type === 'special' ? '特殊标记' : '普通标记') : '普通标记',
        creator: '系统'
      };
    });
    
    const statistics = {
      totalTags: allTags.length,
      warningTags: allTags.filter(tag => tag.tags.some(t => t.type === 'warning')).length,
      specialTags: allTags.filter(tag => tag.tags.some(t => t.type === 'special')).length,
      normalTags: allTags.filter(tag => tag.tags.length > 0 && tag.tags.every(t => t.type === 'normal')).length,
      partyTags: allTags.filter(tag => tag.tags.some(t => t.name === '党员寝室')).length,
      cadreTags: allTags.filter(tag => tag.tags.some(t => t.name === '学生干部寝室')).length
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

exports.main = async (event, context) => {
  try {
    const { teacherId, page = 1, pageSize = 10, filter = 'all', keyword = '' } = event;
    
    console.log('getDormitoryTagsPaginated 参数:', { teacherId, page, pageSize, filter, keyword });
    
    if (!teacherId) {
      return {
        success: false,
        message: '缺少教师ID参数'
      };
    }
    
    // 构建基础查询条件
    let whereCondition = {
      teacherId: teacherId
    };
    
    // 如果有搜索关键词，添加搜索条件
    if (keyword) {
      // 使用正则表达式进行模糊搜索
      whereCondition = {
        teacherId: teacherId,
        $or: [
          { dormitoryNumber: new RegExp(keyword, 'i') },
          { 'tags.name': new RegExp(keyword, 'i') },
          { 'tags.description': new RegExp(keyword, 'i') }
        ]
      };
    }
    
    // 根据筛选类型添加额外的查询条件
    if (filter === 'party') {
      // 筛选党员寝室 - 在数据库层面筛选
      whereCondition['tags.name'] = '党员寝室';
    } else if (filter === 'cadre') {
      // 筛选干部寝室 - 在数据库层面筛选
      whereCondition['tags.name'] = '学生干部寝室';
    } else if (filter === 'warning') {
      // 筛选预警标记 - 在数据库层面筛选
      whereCondition['tags.type'] = 'warning';
    } else if (filter === 'special') {
      // 筛选特殊标记 - 在数据库层面筛选
      whereCondition['tags.type'] = 'special';
    } else if (filter === 'normal') {
      // 筛选普通标记 - 在数据库层面筛选
      whereCondition['tags.type'] = 'normal';
    }
    
    console.log('最终查询条件:', whereCondition);
    
    // 查询符合条件的总记录数
    const totalCountResult = await db.collection('dormitory_tag_records').where(whereCondition).count();
    const totalCount = totalCountResult.total;
    
    console.log('查询到的符合条件的总记录数:', totalCount);
    
    // 如果符合条件的记录数小于等于10，直接返回所有记录
    if (totalCount <= 10) {
      const allTagRecordsResult = await db.collection('dormitory_tag_records').where(whereCondition).get();
      const allTagRecords = allTagRecordsResult.data || [];
      
      // 格式化标签数据
      const allTags = allTagRecords.map(record => {
        // 处理学生姓名显示
        let studentsNames = '暂无学生';
        if (record.students && record.students.length > 0) {
          studentsNames = record.students.map(s => s.name).filter(name => name).join(';');
        }
        
        // 处理描述信息，从tags中获取第一个标签的描述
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
             record.tags[0].type === 'special' ? '特殊标记' : '普通标记') : '普通标记',
          creator: '系统'
        };
      });
      
      // 对结果进行分页
      const skip = (page - 1) * pageSize;
      const filteredTags = allTags.slice(skip, skip + pageSize);
      
      console.log(`第${page}页筛选结果:`, filteredTags.length);
      
      return {
        success: true,
        data: {
          tags: filteredTags,
          statistics: await calculateStatistics(teacherId),
          totalCount: totalCount,
          currentPage: page,
          pageSize: pageSize,
          hasMore: skip + pageSize < totalCount,
          filteredCount: filteredTags.length
        }
      };
    }
    
    // 如果符合条件的记录数大于10，进行分页查询
    const skip = (page - 1) * pageSize;
    const tagRecordsResult = await db.collection('dormitory_tag_records').where(whereCondition)
      .skip(skip).limit(pageSize).get();
    
    const tagRecords = tagRecordsResult.data || [];
    console.log(`第${page}页查询结果:`, tagRecords.length);
    
    // 格式化标签数据
    const filteredTags = tagRecords.map(record => {
      // 处理学生姓名显示
      let studentsNames = '暂无学生';
      if (record.students && record.students.length > 0) {
        studentsNames = record.students.map(s => s.name).filter(name => name).join(';');
      }
      
      // 处理描述信息，从tags中获取第一个标签的描述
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
           record.tags[0].type === 'special' ? '特殊标记' : '普通标记') : '普通标记',
        creator: '系统'
      };
    });
    
    return {
      success: true,
      data: {
        tags: filteredTags,
        statistics: await calculateStatistics(teacherId),
        totalCount: totalCount,
        currentPage: page,
        pageSize: pageSize,
        hasMore: skip + pageSize < totalCount,
        filteredCount: filteredTags.length
      }
    };
    
  } catch (error) {
    console.error('getDormitoryTagsPaginated 错误:', error);
    return {
      success: false,
      message: error.message || '获取数据失败'
    };
  }
};
exports.main = require('./_shared/guard').protect('getDormitoryTagsPaginated', cloud, exports.main);
