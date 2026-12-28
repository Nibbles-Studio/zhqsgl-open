// 获取寝室列表 - 从dormitories表直接查询
const cloud = require('wx-server-sdk');
cloud.init({
  env: cloud.DYNAMIC_CURRENT_ENV
});

const db = cloud.database();

exports.main = async (event, context) => {
  const { 
    counselorId, 
    teacherId, // 新增teacherId参数支持
    filter, 
    search, 
    page = 1, 
    pageSize = 20,
    // 检查页面的筛选参数
    scope,
    dormitoryNumber,
    floor,
    building,
    className, // 单选班级（兼容旧接口）
    classNames, // 多选班级（新接口）
    onlyResponsible,
    selectedDormitories,
    // 学生检查相关参数
    isStudentInspector,
    studentId,
    // 搜索和筛选参数
    searchKeyword,
    status,
    tag, // 标签名称（用于批量选择页面）
    tagType, // 单选标签（兼容旧接口）
    tagTypes // 多选标签（新接口）
  } = event;
  
  // 优先使用teacherId，其次使用counselorId
  let targetTeacherId = teacherId || counselorId;
  
  console.log('接收到的参数:', {
    counselorId,
    teacherId,
    targetTeacherId,
    page,
    pageSize,
    scope,
    dormitoryNumber,
    floor,
    building,
    className,
    onlyResponsible,
    selectedDormitories,
    searchKeyword,
    status,
    tagType
  });
  
  try {
    // 检查必要参数 - 管理端可以不需要教师ID，或者当onlyResponsible=false时查询所有寝室
    if (!targetTeacherId || onlyResponsible === false) {
      console.log('未提供教师ID或onlyResponsible=false，将查询所有寝室');
      // 管理端模式或允许检查所有寝室，查询所有寝室
      targetTeacherId = 'all';
    }
    
    console.log('开始从dormitories表查询寝室列表，teacherId:', targetTeacherId, 'onlyResponsible:', onlyResponsible);
    
    // 构建查询条件
    let queryCondition = {};
    
    // 如果不是管理员查看所有寝室，则按教师ID筛选
    if (targetTeacherId && targetTeacherId !== 'all') {
    // 尝试多种条件查找教师：_id、phone、teacherId
    const teacherQuery = await db.collection('users').where(
      db.command.and([
        db.command.or([
            { _id: targetTeacherId },
            { phone: targetTeacherId },
            { teacherId: targetTeacherId }
        ]),
        { role: 'teacher' }
      ])
    ).get().catch(err => {
      console.error('查询教师信息失败', err);
      return { data: [] };
    });
    
    if (teacherQuery.data.length === 0) {
        console.log('教师信息不存在，查找条件:', targetTeacherId);
      return {
        success: false,
        message: '教师信息不存在，请检查登录状态'
      };
    }
    
      const teacherInfo = teacherQuery.data[0];
    console.log('已找到教师');
    
    // 使用教师的真实_id作为查询条件，检查teachers数组中是否包含该教师ID
      queryCondition['teachers.teacherId'] = teacherInfo._id;
    }

    // 批量选择的寝室号查询（用于学生辅助查寝等场景）
    if (selectedDormitories && Array.isArray(selectedDormitories) && selectedDormitories.length > 0) {
      console.log('查询选定的寝室列表:', selectedDormitories);
      const selectedCondition = {
        dormitoryNumber: db.command.in(selectedDormitories)
      };
      
      console.log('批量寝室查询条件:', selectedCondition);
      
      // 如果已有查询条件，使用db.command.and组合
      if (Object.keys(queryCondition).length > 0) {
        queryCondition = db.command.and([queryCondition, selectedCondition]);
      } else {
        queryCondition = selectedCondition;
      }
    }
    // 特定寝室号查询（优先级次之）
    else if (dormitoryNumber) {
      console.log('查询特定寝室号:', dormitoryNumber);
      const dormitoryCondition = {
        dormitoryNumber: dormitoryNumber
      };
      
      console.log('寝室号查询条件:', dormitoryCondition);
      
      // 如果已有查询条件，使用db.command.and组合
      if (Object.keys(queryCondition).length > 0) {
        queryCondition = db.command.and([queryCondition, dormitoryCondition]);
      } else {
        queryCondition = dormitoryCondition;
      }
    }
    // 搜索关键词 - 独立处理，不与教师ID条件冲突
    if (searchKeyword) {
      console.log('执行搜索，关键词:', searchKeyword);
      
      // 使用正则表达式进行寝室号搜索
      const searchRegExp = new RegExp(searchKeyword, 'i'); // 不区分大小写
      const searchCondition = {
        dormitoryNumber: searchRegExp
      };
      
      console.log('搜索条件:', searchCondition);
      
      // 如果已有查询条件，使用db.command.and组合
      if (Object.keys(queryCondition).length > 0) {
        queryCondition = db.command.and([queryCondition, searchCondition]);
      } else {
        queryCondition = searchCondition;
      }
    }


    // 楼栋筛选 - 使用索引优化查询
    if (building && building !== 'all') {
      console.log('楼栋筛选:', building);
      const buildingNumber = building.replace('楼', '');
      const buildingCondition = { building: buildingNumber };
      console.log('楼栋筛选条件:', buildingCondition);
      
      // 如果已有查询条件，使用db.command.and组合
      if (Object.keys(queryCondition).length > 0) {
        queryCondition = db.command.and([queryCondition, buildingCondition]);
      } else {
        queryCondition = buildingCondition;
      }
    }

    // 楼层筛选 - 使用索引优化查询
    if (floor && floor !== 'all') {
      console.log('楼层筛选:', floor);
      const floorNumber = floor.replace('层', '');
      const floorCondition = { floor: floorNumber };
      console.log('楼层筛选条件:', floorCondition);
      
      // 如果已有查询条件，使用db.command.and组合
      if (Object.keys(queryCondition).length > 0) {
        queryCondition = db.command.and([queryCondition, floorCondition]);
      } else {
        queryCondition = floorCondition;
      }
    }
    
    // 班级筛选 - 支持多选
    const finalClassNames = classNames || (className && className !== 'all' ? [className] : null);
    if (finalClassNames && finalClassNames.length > 0) {
      console.log('班级筛选（多选）:', finalClassNames);
      
      // 使用 $or 查询，只要寝室中有任一学生的班级在选择列表中即匹配
      const classConditions = finalClassNames.map(className => ({
        'students.class': className
      }));
      
      const classCondition = {
        _or: classConditions
      };
      
      console.log('班级筛选条件:', classCondition);
      
      // 如果已有查询条件，使用db.command.and组合
      if (Object.keys(queryCondition).length > 0) {
        queryCondition = db.command.and([queryCondition, db.command.or(classConditions)]);
      } else {
        queryCondition = db.command.or(classConditions);
      }
    }
    
    // 标签名称筛选（用于批量选择页面等）- 直接使用标签名称
    if (tag && tag !== 'all') {
      console.log('标签名称筛选:', tag);
      
      try {
        // 查询dormitory_tag_records表，找到包含该标签的寝室
        let tagQuery = db.collection('dormitory_tag_records');
        
        // 如果有教师ID，只查询该教师的标签
        if (targetTeacherId && targetTeacherId !== 'all') {
          tagQuery = tagQuery.where({
            teacherId: targetTeacherId
          });
        }
        
        const tagRecords = await tagQuery.get();
        console.log('查询到的标签记录数量:', tagRecords.data.length);
        
        // 根据标签名称筛选寝室号
        const filteredDormitoryNumbers = [];
        
        tagRecords.data.forEach(record => {
          if (record.tags && record.tags.length > 0) {
            // 检查是否有匹配的标签名称
            const hasMatchingTag = record.tags.some(t => t.name === tag);
            
            if (hasMatchingTag) {
              filteredDormitoryNumbers.push(record.dormitoryNumber);
            }
          }
        });
        
        console.log('标签筛选后的寝室号:', filteredDormitoryNumbers);
        
        // 如果有匹配的寝室，添加寝室号筛选条件
        if (filteredDormitoryNumbers.length > 0) {
          const tagCondition = {
            dormitoryNumber: db.command.in(filteredDormitoryNumbers)
          };
          
          if (Object.keys(queryCondition).length > 0) {
            queryCondition = db.command.and([queryCondition, tagCondition]);
          } else {
            queryCondition = tagCondition;
          }
        } else {
          // 如果没有匹配的寝室，返回空结果
          console.log('没有找到匹配的标签，返回空结果');
          return {
            success: true,
            data: {
              dormitories: [],
              total: 0,
              page: page,
              pageSize: pageSize,
              hasMore: false
            }
          };
        }
      } catch (tagError) {
        console.error('标签筛选查询失败:', tagError);
        // 标签筛选失败时，继续执行其他筛选条件
      }
    }
    // 标签类型筛选 - 支持多选（兼容旧接口）
    else if (tagTypes || (tagType && tagType !== 'all')) {
      const finalTagTypes = tagTypes || [tagType];
      console.log('标签类型筛选（多选）:', finalTagTypes);
      
      try {
        // 根据标签类型查询对应的标签记录
        let tagQuery = db.collection('dormitory_tag_records');
        
        // 如果有教师ID，只查询该教师的标签
        if (targetTeacherId && targetTeacherId !== 'all') {
          tagQuery = tagQuery.where({
            teacherId: targetTeacherId
          });
        }
        
        const tagRecords = await tagQuery.get();
        console.log('查询到的标签记录数量:', tagRecords.data.length);
        
        // 标签类型到标签名称的映射
        const tagTypeToNameMap = {
          'party': '党员寝室',
          'cadre': '学生干部寝室',
          'smoking': '存在吸烟行为',
          'safety': '存在安全隐患',
          'fire': '存在消防隐患'
        };
        
        // 根据标签类型筛选寝室号
        const filteredDormitoryNumbers = [];
        
        tagRecords.data.forEach(record => {
          if (record.tags && record.tags.length > 0) {
            // 检查是否有任一选中的标签类型
            const hasMatchingTag = record.tags.some(tag => {
              return finalTagTypes.some(tagType => {
                const expectedName = tagTypeToNameMap[tagType];
                return expectedName && tag.name === expectedName;
              });
            });
            
            if (hasMatchingTag) {
              filteredDormitoryNumbers.push(record.dormitoryNumber);
            }
          }
        });
        
        console.log('标签筛选后的寝室号:', filteredDormitoryNumbers);
        
        // 如果有匹配的寝室，添加寝室号筛选条件
        if (filteredDormitoryNumbers.length > 0) {
          const tagCondition = {
            dormitoryNumber: db.command.in(filteredDormitoryNumbers)
          };
          
          if (Object.keys(queryCondition).length > 0) {
            queryCondition = db.command.and([queryCondition, tagCondition]);
          } else {
            queryCondition = tagCondition;
          }
        } else {
          // 如果没有匹配的寝室，返回空结果
          console.log('没有找到匹配的标签，返回空结果');
          return {
            success: true,
            data: {
              dormitories: [],
              total: 0,
              page: page,
              pageSize: pageSize,
              hasMore: false
            }
          };
        }
      } catch (tagError) {
        console.error('标签筛选查询失败:', tagError);
        // 标签筛选失败时，继续执行其他筛选条件
      }
    }
    
    // 注意：状态筛选（status）不在数据库层面进行，因为 hasUnresolvedIssues 和 hasWarningIssues
    // 是根据检查记录和整改记录动态计算的，不存在于 dormitories 表中。
    // 状态筛选将在查询所有相关数据后，在内存中进行过滤。
    
    
    console.log('dormitories表查询条件:', JSON.stringify(queryCondition, null, 2));
    
    // 测试查询：查看数据库中的实际数据格式
    if (building || floor || className) {
      const testResult = await db.collection('dormitories').limit(5).get();
      console.log('测试查询：数据库中前5个寝室的完整数据:');
      testResult.data.forEach((d, index) => {
        console.log(`寝室${index + 1}:`, {
          dormitoryNumber: d.dormitoryNumber,
          building: d.building,
          floor: d.floor,
          buildingType: typeof d.building,
          floorType: typeof d.floor
        });
      });
      
      // 测试筛选条件
      if (building && building !== 'all') {
        const buildingNumber = building.replace('栋', '');
        console.log('测试楼栋筛选条件:', { building: buildingNumber });
        const testBuildingResult = await db.collection('dormitories').where({ building: buildingNumber }).limit(3).get();
        console.log('楼栋筛选测试结果数量:', testBuildingResult.data.length);
        if (testBuildingResult.data.length > 0) {
          console.log('楼栋筛选测试结果:', testBuildingResult.data.map(d => ({ dormitoryNumber: d.dormitoryNumber, building: d.building })));
        }
      }
      
      if (floor && floor !== 'all') {
        const floorNumber = floor.replace('楼', '');
        console.log('测试楼层筛选条件:', { floor: floorNumber });
        const testFloorResult = await db.collection('dormitories').where({ floor: floorNumber }).limit(3).get();
        console.log('楼层筛选测试结果数量:', testFloorResult.data.length);
        if (testFloorResult.data.length > 0) {
          console.log('楼层筛选测试结果:', testFloorResult.data.map(d => ({ dormitoryNumber: d.dormitoryNumber, floor: d.floor })));
        }
      }
      
      if (className && className !== 'all') {
        console.log('测试班级筛选条件:', { 'students.class': className });
        const testClassResult = await db.collection('dormitories').where({ 'students.class': className }).limit(3).get();
        console.log('班级筛选测试结果数量:', testClassResult.data.length);
        console.log('班级筛选测试命中寝室数量:', testClassResult.data.length);
      }
    }
    
    // 直接从dormitories表查询寝室数据
    console.log('从dormitories表查询寝室数据');
    
    // 先查询总数（用于分页判断）
    let countQuery = db.collection('dormitories');
    if (Object.keys(queryCondition).length > 0) {
      countQuery = countQuery.where(queryCondition);
    }
    const countResult = await countQuery.count();
    const totalCount = countResult.total;
    
    console.log('总寝室数量:', totalCount);
    
    // 计算分页参数
    const skip = (page - 1) * pageSize;
    
    // 使用索引优化的查询方式
    let query = db.collection('dormitories');
    
    // 应用筛选条件
    if (Object.keys(queryCondition).length > 0) {
      query = query.where(queryCondition);
    }
    
    // ⚠️ 重要：如果有status筛选，需要先获取所有数据再筛选（因为status是动态计算的）
    // ⚠️ 重要：微信云数据库单次查询最多返回100条记录！
    // 如果需要进行status筛选，需要分批查询所有数据
    let needFullQuery = status && status !== 'all';
    const MAX_BATCH_SIZE = 100; // 微信云数据库单次查询最大限制
    let actualLimit = needFullQuery ? MAX_BATCH_SIZE : pageSize;
    let actualSkip = needFullQuery ? 0 : skip;
    
    console.log(`🔍 查询策略: ${needFullQuery ? '全量查询后筛选（分批）' : '直接分页'}, limit=${actualLimit}, skip=${actualSkip}`);
    console.log(`🔍 status参数: ${status}, needFullQuery: ${needFullQuery}`);
    
    // 如果需要进行status筛选，需要分批查询所有数据
    let allDormitories = [];
    if (needFullQuery) {
      console.log(`🔍 开始分批查询所有寝室数据（用于status筛选）...`);
      console.log(`🔍 数据库中符合条件的寝室总数: ${totalCount}`);
      
      // 分批查询所有数据
      let batchSkip = 0;
      let batchCount = 0;
      while (batchSkip < totalCount) {
        console.log(`🔍 查询第 ${batchCount + 1} 批，skip=${batchSkip}, limit=${MAX_BATCH_SIZE}`);
        
        let batchQuery = db.collection('dormitories');
        if (Object.keys(queryCondition).length > 0) {
          batchQuery = batchQuery.where(queryCondition);
        }
        const batchResult = await batchQuery
          .orderBy('dormitoryNumber', 'asc')
          .skip(batchSkip)
          .limit(MAX_BATCH_SIZE)
          .get();
        
        const batchData = batchResult.data || [];
        console.log(`🔍 第 ${batchCount + 1} 批查询到 ${batchData.length} 条记录`);
        
        if (batchData.length === 0) {
          break; // 没有更多数据了
        }
        
        allDormitories = allDormitories.concat(batchData);
        batchSkip += batchData.length;
        batchCount++;
        
        // 如果返回的数据少于限制，说明已经查询完所有数据
        if (batchData.length < MAX_BATCH_SIZE) {
          break;
        }
      }
      
      console.log(`🔍 分批查询完成，共查询 ${batchCount} 批，总计 ${allDormitories.length} 条记录`);
    }
    
    // 使用索引优化的查询方式
    let dormitories = [];
    
    if (needFullQuery && allDormitories.length > 0) {
      // 如果已经分批查询了所有数据，直接使用
      dormitories = allDormitories;
      console.log(`🔍 使用分批查询的结果，共 ${dormitories.length} 条记录`);
    } else {
      // 普通查询（不需要status筛选时）
      let query = db.collection('dormitories');
      
      // 应用筛选条件
      if (Object.keys(queryCondition).length > 0) {
        query = query.where(queryCondition);
      }
      
      // 应用排序和分页
      query = query.orderBy('dormitoryNumber', 'asc').skip(actualSkip).limit(actualLimit);
      
      const dormitoriesResult = await query.get();
      dormitories = dormitoriesResult.data || [];
      console.log(`🔍 普通查询结果，共 ${dormitories.length} 条记录`);
    }
    
    // 如果是搜索模式，添加调试信息
    if (searchKeyword) {
      console.log('搜索模式：查询结果数量:', dormitories.length);
      if (dormitories.length === 0) {
        // 尝试简单查询看看是否有数据
        const testResult = await db.collection('dormitories').limit(5).get();
        console.log('测试查询：数据库中总共有', testResult.data.length, '个寝室');
        console.log('测试查询样本数量:', testResult.data.length);
      }
    }
    
    // 如果是筛选模式，添加调试信息
    if (building || floor || className) {
      console.log('筛选模式：查询结果数量:', dormitories.length);
      if (dormitories.length > 0) {
        console.log('筛选查询结果示例:', dormitories.slice(0, 3).map(d => ({
          dormitoryNumber: d.dormitoryNumber,
          building: d.building,
          floor: d.floor
        })));
      } else {
        console.log('筛选查询结果为空，可能筛选条件不正确');
      }
    }
    
    // 获取总数（如果不需要status筛选，可以直接使用count；否则需要在后面重新计算）
    let total = 0;
    if (!needFullQuery) {
      const totalResult = await db.collection('dormitories')
        .where(queryCondition)
        .count();
      total = totalResult.total || 0;
    } else {
      // 如果需要全量查询（status筛选），total将在筛选后重新计算
      total = dormitories.length;
    }
    
    console.log(`从dormitories表查询到 ${dormitories.length} 个寝室，总数: ${total}`);
    
    // 调试：检查第一个寝室的学生数据
    if (dormitories.length > 0) {
      const firstDormitory = dormitories[0];
      console.log('第一个寝室的学生数量:', Array.isArray(firstDormitory.students) ? firstDormitory.students.length : 0);
    }
    
    // 搜索已在数据库查询层面处理，无需客户端过滤
    
    if (dormitories.length === 0) {
      console.log('没有找到匹配的寝室数据');
      return {
        success: true,
        data: {
          dormitories: [],
          total: 0
        },
        message: '没有找到匹配的寝室数据'
      };
    }
    
    // 处理寝室数据，确保包含所有必要字段
    const processedDormitories = dormitories.map(dormitory => {
      // 确保学生信息完整
      const students = dormitory.students || [];
      console.log(`处理寝室 ${dormitory.dormitoryNumber} 的学生数量:`, students.length);
      
      const studentsDetail = students.map(student => ({
        _id: student._id,
        name: student.name || '未知姓名',
        studentId: student.studentId || '',
        phone: student.phone || '',
        email: student.email || '',
        major: student.major || '',
        grade: student.grade || '',
        class: student.class || '',
        className: student.className || student.class || '未知班级',
        college: student.college || '',
        isCadre: student.isCadre || false,
        isPartyMember: student.isPartyMember || false,
        isLeader: student.isLeader || false,
        tags: student.tags || []
      }));
      
      console.log(`寝室 ${dormitory.dormitoryNumber} 处理后的学生数量:`, studentsDetail.length);

      return {
        _id: dormitory._id,
        id: dormitory._id, // 添加id字段，用于前端选中状态判断
        number: dormitory.dormitoryNumber,
        dormitoryNumber: dormitory.dormitoryNumber,
        building: dormitory.building || '',
        floor: dormitory.floor || '',
        capacity: dormitory.capacity || 4,
        currentCount: dormitory.currentCount || 0,
        students: studentsDetail,
        studentsDetail: studentsDetail, // 添加详细学生信息字段
        studentCount: studentsDetail.length,
        status: dormitory.status || 'normal',
        tags: dormitory.tags || [],
        hasUnresolvedIssues: dormitory.hasUnresolvedIssues || false,
        hasWarningIssues: dormitory.hasWarningIssues || false,
        rectificationStatus: dormitory.rectificationStatus || 'none',
        violationTags: dormitory.violationTags || [],
        // 从teachers数组中获取教师信息
        teachers: dormitory.teachers || [],
        createTime: dormitory.createTime,
        updateTime: dormitory.updateTime
      };
    });

    // 动态计算每个寝室的状态字段
    const dormitoryNumbers = processedDormitories.map(d => d.dormitoryNumber);
    
    // 获取寝室标签信息
    const dormitoryTagsResult = await db.collection('dormitory_tag_records')
      .where({
        dormitoryNumber: db.command.in(dormitoryNumbers)
      })
      .get();
    const dormitoryTagsData = dormitoryTagsResult.data;
    
    // 构建寝室标签映射
    const dormitoryTagsMap = {};
    dormitoryTagsData.forEach(record => {
      dormitoryTagsMap[record.dormitoryNumber] = record.tags || [];
    });
    
    console.log(`🔍 准备查询检查记录，寝室数量: ${dormitoryNumbers.length}`);
    console.log(`🔍 寝室号列表（前10个）:`, dormitoryNumbers.slice(0, 10));
    
    // 分批查询检查记录（避免in查询超过限制）
    let inspections = [];
    const MAX_IN_QUERY_SIZE = 100; // in查询的最大数量限制
    
    if (dormitoryNumbers.length > 0) {
      for (let i = 0; i < dormitoryNumbers.length; i += MAX_IN_QUERY_SIZE) {
        const batchNumbers = dormitoryNumbers.slice(i, i + MAX_IN_QUERY_SIZE);
        console.log(`🔍 查询检查记录批次 ${Math.floor(i / MAX_IN_QUERY_SIZE) + 1}，寝室数量: ${batchNumbers.length}`);
        
        const batchResult = await db.collection('inspections')
          .where({
            dormitoryNumber: db.command.in(batchNumbers)
          })
          .get();
        
        if (batchResult.data && batchResult.data.length > 0) {
          inspections = inspections.concat(batchResult.data);
        }
      }
    }
    
    console.log(`🔍 查询到的检查记录数量: ${inspections.length}`);
    if (inspections.length > 0) {
      console.log(`🔍 检查记录示例（前3条）:`, inspections.slice(0, 3).map(i => ({
        _id: i._id,
        dormitoryNumber: i.dormitoryNumber,
        issuesCount: i.issues ? i.issues.length : 0,
        hasIssues: !!(i.issues && i.issues.length > 0)
      })));
      
      // 统计有问题的检查记录
      const inspectionsWithIssues = inspections.filter(i => i.issues && i.issues.length > 0);
      console.log(`🔍 有问题的检查记录数量: ${inspectionsWithIssues.length}`);
      if (inspectionsWithIssues.length > 0) {
        console.log(`🔍 有问题的检查记录示例:`, inspectionsWithIssues.slice(0, 3).map(i => ({
          dormitoryNumber: i.dormitoryNumber,
          issues: i.issues.map(issue => ({
            name: issue.name || issue.description,
            severity: issue.severity
          }))
        })));
      }
    }

    const inspectionIds = inspections.map(i => i._id);
    let rectifications = [];
    if (inspectionIds.length > 0) {
      console.log(`🔍 准备查询整改记录，检查记录ID数量: ${inspectionIds.length}`);
      
      // 分批查询整改记录（避免in查询超过限制）
      for (let i = 0; i < inspectionIds.length; i += MAX_IN_QUERY_SIZE) {
        const batchIds = inspectionIds.slice(i, i + MAX_IN_QUERY_SIZE);
        const batchResult = await db.collection('rectifications')
          .where({
            inspectionId: db.command.in(batchIds)
          })
          .get();
        
        if (batchResult.data && batchResult.data.length > 0) {
          rectifications = rectifications.concat(batchResult.data);
        }
      }
      
      console.log(`🔍 查询到的整改记录数量: ${rectifications.length}`);
    } else {
      console.log(`⚠️ 没有检查记录，跳过整改记录查询`);
    }

    const finalProcessedDormitories = processedDormitories.map(dormitory => {
      const dormitoryInspections = inspections.filter(i => i.dormitoryNumber === dormitory.dormitoryNumber);
      const dormitoryRectifications = rectifications.filter(r => 
        dormitoryInspections.some(i => i._id === r.inspectionId)
      );

      let hasUnresolvedIssues = false; // 用于前端状态标签显示
      let hasWarningIssues = false; // 用于前端状态标签显示
      let violationTags = [];
      let rectificationStatus = 'none';

      // 按时间排序检查记录，只处理最新的一条
      const sortedInspections = dormitoryInspections.sort((a, b) => {
        const timeA = new Date(a.inspectionTime || a.createTime).getTime();
        const timeB = new Date(b.inspectionTime || b.createTime).getTime();
        return timeB - timeA; // 降序，最新的在前
      });

      // 只处理最新的检查记录
      if (sortedInspections.length > 0) {
        const latestInspection = sortedInspections[0];
        
        console.log(`🔍 [${dormitory.dormitoryNumber}] 处理检查记录:`, {
          inspectionId: latestInspection._id,
          inspectionTime: latestInspection.inspectionTime,
          issuesCount: latestInspection.issues ? latestInspection.issues.length : 0,
          issues: latestInspection.issues
        });
        
        if (latestInspection.issues && latestInspection.issues.length > 0) {
          // 查找对应的整改记录
          const rectification = dormitoryRectifications.find(r => r.inspectionId === latestInspection._id);
          
          console.log(`🔍 [${dormitory.dormitoryNumber}] 整改记录:`, {
            hasRectification: !!rectification,
            rectificationStatus: rectification ? rectification.status : 'none'
          });
          
          // 先确定整改状态
          if (rectification) {
            if (rectification.status === 'approved') {
              rectificationStatus = 'approved';
            } else if (rectification.status === 'completed') {
              rectificationStatus = 'completed';
            } else if (rectification.status === 'rejected') {
              rectificationStatus = 'rejected';
            } else if (rectification.status === 'pending') {
              rectificationStatus = 'pending';
            }
          }
          
          // 收集问题标签，并判断是否需要标记为"待整改"状态
          latestInspection.issues.forEach((issue, index) => {
            console.log(`🔍 [${dormitory.dormitoryNumber}] 处理问题 ${index + 1}:`, {
              issue: issue,
              severity: issue.severity,
              name: issue.name || issue.description || '未知问题'
            });
            
            if (issue.severity === 'danger') {
              // 红色标签：严重问题（违规）
              violationTags.push({
                name: issue.name || issue.description || '未知问题',
                severity: 'danger',
                type: 'violation'
              });
              
              console.log(`✅ [${dormitory.dormitoryNumber}] 添加违规标签 (danger)`);
              
              // 只有在未整改或整改被拒绝时，才标记为"待整改"状态（用于前端状态标签）
              if (!rectification || rectification.status === 'pending' || rectification.status === 'rejected') {
                hasUnresolvedIssues = true;
                console.log(`⚠️ [${dormitory.dormitoryNumber}] 标记为未解决问题 (danger)`);
              } else {
                console.log(`✅ [${dormitory.dormitoryNumber}] 违规问题已整改 (status: ${rectification.status})`);
              }
            } else if (issue.severity === 'warning') {
              // 黄色标签：一般问题（警告）
              violationTags.push({
                name: issue.name || issue.description || '未知问题',
                severity: 'warning',
                type: 'warning'
              });
              
              console.log(`✅ [${dormitory.dormitoryNumber}] 添加警告标签 (warning)`);
              
              // 只有在未整改或整改被拒绝时，才标记为"待整改"状态（用于前端状态标签）
              if (!rectification || rectification.status === 'pending' || rectification.status === 'rejected') {
                hasWarningIssues = true;
                console.log(`⚠️ [${dormitory.dormitoryNumber}] 标记为未解决问题 (warning)`);
              } else {
                console.log(`✅ [${dormitory.dormitoryNumber}] 警告问题已整改 (status: ${rectification.status})`);
              }
            } else {
              // 默认按警告处理
              const issueSeverity = issue.severity || 'unknown';
              console.log(`⚠️ [${dormitory.dormitoryNumber}] 未知severity值: "${issueSeverity}", 按warning处理`);
              
              violationTags.push({
                name: issue.name || issue.description || '未知问题',
                severity: 'warning',
                type: 'warning'
              });
              
              console.log(`✅ [${dormitory.dormitoryNumber}] 添加警告标签 (warning, 默认)`);
              
              if (!rectification || rectification.status === 'pending' || rectification.status === 'rejected') {
                hasWarningIssues = true;
                console.log(`⚠️ [${dormitory.dormitoryNumber}] 标记为未解决问题 (warning, 默认)`);
              } else {
                console.log(`✅ [${dormitory.dormitoryNumber}] 警告问题已整改 (status: ${rectification.status})`);
              }
            }
          });
        } else {
          console.log(`✅ [${dormitory.dormitoryNumber}] 无问题，violationTags为空`);
        }
      } else {
        console.log(`⚠️ [${dormitory.dormitoryNumber}] 无检查记录`);
      }

      // 去重处理（基于问题名称）
      const uniqueViolationTags = violationTags.filter((tag, index, self) => 
        index === self.findIndex(t => t.name === tag.name)
      );

      console.log(`📊 [${dormitory.dormitoryNumber}] 最终状态:`, {
        violationTagsCount: uniqueViolationTags.length,
        violationTags: uniqueViolationTags,
        hasUnresolvedIssues,
        hasWarningIssues,
        rectificationStatus,
        dangerTags: uniqueViolationTags.filter(t => t.severity === 'danger').length,
        warningTags: uniqueViolationTags.filter(t => t.severity === 'warning').length
      });

      return {
        ...dormitory,
        dormitoryTags: dormitoryTagsMap[dormitory.dormitoryNumber] || [],
        hasUnresolvedIssues,
        hasWarningIssues,
        violationTags: uniqueViolationTags,
        rectificationStatus
      };
    });

    // 根据status参数筛选寝室
    let filteredDormitories = finalProcessedDormitories;
    let finalTotal = totalCount; // 默认使用原始总数
    
    if (status && status !== 'all') {
      console.log('🔍 ========== 开始筛选寝室 ==========');
      console.log('🔍 筛选类型:', status);
      console.log('🔍 筛选前寝室数量:', finalProcessedDormitories.length);
      
      // 统计所有寝室的violationTags情况
      const violationStats = {
        total: finalProcessedDormitories.length,
        withDangerTags: 0,
        withWarningTags: 0,
        withBothTags: 0,
        noTags: 0
      };
      
      finalProcessedDormitories.forEach(dorm => {
        const hasDanger = dorm.violationTags && dorm.violationTags.some(tag => tag.severity === 'danger');
        const hasWarning = dorm.violationTags && dorm.violationTags.some(tag => tag.severity === 'warning');
        
        if (hasDanger && hasWarning) {
          violationStats.withBothTags++;
        } else if (hasDanger) {
          violationStats.withDangerTags++;
        } else if (hasWarning) {
          violationStats.withWarningTags++;
        } else {
          violationStats.noTags++;
        }
      });
      
      console.log('📊 筛选前统计:', violationStats);
      
      // 先过滤出符合条件的所有寝室
      filteredDormitories = finalProcessedDormitories.filter(dormitory => {
        let matched = false;
        const hasDanger = dormitory.violationTags && dormitory.violationTags.some(tag => tag.severity === 'danger');
        const hasWarning = dormitory.violationTags && dormitory.violationTags.some(tag => tag.severity === 'warning');
        const tagsCount = dormitory.violationTags ? dormitory.violationTags.length : 0;
        
        switch (status) {
          case 'normal':
            // 正常状态：没有违规和警告标签
            matched = !dormitory.violationTags || dormitory.violationTags.length === 0;
            break;
          case 'violation':
            // 违规状态：有红色标签（danger）
            matched = hasDanger;
            break;
          case 'warning':
            // 警告状态：只有黄色标签（warning），没有红色标签
            matched = hasWarning && !hasDanger;
            break;
          default:
            matched = true;
        }
        
        // 详细的调试日志：显示每个寝室的匹配情况
        if (matched) {
          console.log(`✅ [${dormitory.dormitoryNumber}] 匹配 ${status}:`, {
            violationTags: dormitory.violationTags,
            tagsCount: tagsCount,
            hasDanger: hasDanger,
            hasWarning: hasWarning,
            hasUnresolvedIssues: dormitory.hasUnresolvedIssues,
            hasWarningIssues: dormitory.hasWarningIssues,
            rectificationStatus: dormitory.rectificationStatus
          });
        } else {
          // 记录未匹配的寝室，帮助调试
          if (tagsCount > 0) {
            console.log(`❌ [${dormitory.dormitoryNumber}] 未匹配 ${status}:`, {
              violationTags: dormitory.violationTags,
              tagsCount: tagsCount,
              hasDanger: hasDanger,
              hasWarning: hasWarning,
              expectedStatus: status,
              reason: status === 'violation' ? (hasDanger ? '未知原因' : '没有danger标签') :
                       status === 'warning' ? (hasWarning && !hasDanger ? '未知原因' : hasDanger ? '有danger标签' : '没有warning标签') :
                       status === 'normal' ? (tagsCount > 0 ? '有标签' : '未知原因') : '未知状态'
            });
          }
        }
        
        return matched;
      });
      
      console.log(`🔍 status筛选后剩余寝室数量: ${filteredDormitories.length}`);
      console.log('🔍 ========== 筛选完成 ==========');
      
      // 更新总数为筛选后的数量
      finalTotal = filteredDormitories.length;
      
      // 如果查询了全部数据（needFullQuery=true），需要在这里应用分页
      if (needFullQuery) {
        console.log(`🔍 应用分页: page=${page}, pageSize=${pageSize}, skip=${skip}`);
        filteredDormitories = filteredDormitories.slice(skip, skip + pageSize);
        console.log(`🔍 分页后返回数量: ${filteredDormitories.length}`);
      }
    }


    // 返回过滤后的结果
    console.log(`📦 最终返回: dormitories=${filteredDormitories.length}, total=${finalTotal}`);
    return {
      success: true,
      data: {
        dormitories: filteredDormitories,
        total: finalTotal
      }
    };
    
  } catch (error) {
    console.error('获取寝室列表失败', error);
    return {
      success: false,
      message: '获取寝室列表失败: ' + (error.message || '未知错误')
    };
  }
};
exports.main = require('./_shared/guard').protect('getDormitoryList', cloud, exports.main);
