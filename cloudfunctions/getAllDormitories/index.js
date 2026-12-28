// 获取所有寝室列表 - 直接从dormitories表查询
const cloud = require('wx-server-sdk')
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })
const db = cloud.database()

exports.main = async (event, context) => {
  try {
    const { 
      page = 1, 
      pageSize = 50, 
      searchKeyword, 
      building, 
      floor, 
      status, 
      tagType, // 单选标签（兼容旧接口）
      tagTypes, // 多选标签（新接口）
      className, // 单选班级（兼容旧接口）
      classNames // 多选班级（新接口）
    } = event
    const skip = (page - 1) * pageSize

    console.log('🔍 getAllDormitories 被调用，参数:', event)
    console.log('🔍 接收到的筛选参数:', { building, floor, searchKeyword, status, tagType, tagTypes, className, classNames })
    console.log('🔍 标签类型筛选参数:', tagType, tagTypes)

    // 构建寝室查询条件 - 使用索引优化查询
    let dormitoryQueryCondition = {};
    
    // 添加楼栋筛选条件
    if (building && building !== 'all') {
      console.log('楼栋筛选:', building);
      const buildingNumber = building.replace('楼', '');
      dormitoryQueryCondition.building = buildingNumber;
      console.log('楼栋筛选条件:', { building: buildingNumber });
    }
    
    // 添加楼层筛选条件
    if (floor && floor !== 'all') {
      console.log('楼层筛选:', floor);
      const floorNumber = floor.replace('层', '');
      dormitoryQueryCondition.floor = floorNumber;
      console.log('楼层筛选条件:', { floor: floorNumber });
    }
    
    // 班级筛选 - 支持多选
    const finalClassNames = classNames || (className && className !== 'all' ? [className] : null);
    if (finalClassNames && finalClassNames.length > 0) {
      console.log('班级筛选（多选）:', finalClassNames);
      
      // 使用 $or 查询，只要寝室中有任一学生的班级在选择列表中即匹配
      const classConditions = finalClassNames.map(className => ({
        'students.class': className
      }));
      
      console.log('班级筛选条件:', classConditions);
      
      // 如果已有查询条件，使用db.command.and组合
      if (Object.keys(dormitoryQueryCondition).length > 0) {
        dormitoryQueryCondition = db.command.and([
          dormitoryQueryCondition,
          db.command.or(classConditions)
        ]);
      } else {
        dormitoryQueryCondition = db.command.or(classConditions);
      }
    }
    
    // 标签类型筛选 - 支持多选
    const finalTagTypes = tagTypes || (tagType && tagType !== 'all' ? [tagType] : null);
    if (finalTagTypes && finalTagTypes.length > 0) {
      console.log('🔍 开始标签类型筛选（多选）:', finalTagTypes);
      
      try {
        // 根据标签类型查询对应的标签记录
        const tagRecords = await db.collection('dormitory_tag_records').get();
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
        
        console.log('🔍 标签筛选后的寝室号:', filteredDormitoryNumbers);
        console.log('🔍 标签筛选后的寝室号数量:', filteredDormitoryNumbers.length);
        
        // 如果有匹配的寝室，添加寝室号筛选条件
        if (filteredDormitoryNumbers.length > 0) {
          const tagCondition = {
            dormitoryNumber: db.command.in(filteredDormitoryNumbers)
          };
          
          // 如果已有查询条件，使用db.command.and组合
          if (Object.keys(dormitoryQueryCondition).length > 0 && !dormitoryQueryCondition._and) {
            dormitoryQueryCondition = db.command.and([
              dormitoryQueryCondition,
              tagCondition
            ]);
          } else if (dormitoryQueryCondition._and) {
            dormitoryQueryCondition._and.push(tagCondition);
          } else {
            dormitoryQueryCondition = tagCondition;
          }
          console.log('🔍 设置寝室号筛选条件');
        } else {
          // 如果没有匹配的寝室，返回空结果
          console.log('🔍 没有找到匹配的标签，返回空结果');
          return {
            success: true,
            data: {
              dormitories: [],
              total: 0
            }
          };
        }
      } catch (tagError) {
        console.error('标签筛选查询失败:', tagError);
        // 标签筛选失败时，继续执行其他筛选条件
      }
    }
    
    
    // 测试查询：先查看数据库中的实际数据
    if (building || floor) {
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
         const buildingNumber = building.replace('楼', '');
         console.log('测试楼栋筛选条件:', { building: buildingNumber });
         const testBuildingResult = await db.collection('dormitories').where({ building: buildingNumber }).limit(3).get();
         console.log('楼栋筛选测试结果数量:', testBuildingResult.data.length);
         if (testBuildingResult.data.length > 0) {
           console.log('楼栋筛选测试结果:', testBuildingResult.data.map(d => ({ dormitoryNumber: d.dormitoryNumber, building: d.building })));
         }
       }
       
       if (floor && floor !== 'all') {
         const floorNumber = floor.replace('层', '');
         console.log('测试楼层筛选条件:', { floor: floorNumber });
         const testFloorResult = await db.collection('dormitories').where({ floor: floorNumber }).limit(3).get();
         console.log('楼层筛选测试结果数量:', testFloorResult.data.length);
         if (testFloorResult.data.length > 0) {
           console.log('楼层筛选测试结果:', testFloorResult.data.map(d => ({ dormitoryNumber: d.dormitoryNumber, floor: d.floor })));
         }
       }
    }

    // 注意：状态筛选（status）不在数据库层面进行，因为 hasUnresolvedIssues 和 hasWarningIssues
    // 是根据检查记录和整改记录动态计算的，不存在于 dormitories 表中。
    // 状态筛选将在查询所有相关数据后，在内存中进行过滤。
    
    // ⚠️ 如果有status筛选，需要先获取所有数据再筛选（因为status是动态计算的）
    // 为了性能考虑，限制最大查询数量
    let needFullQuery = status && status !== 'all';
    // ⚠️ 重要：微信云数据库单次查询最多返回100条记录！
    // 如果需要进行status筛选，需要分批查询所有数据
    const MAX_BATCH_SIZE = 100; // 微信云数据库单次查询最大限制
    let actualLimit = needFullQuery ? MAX_BATCH_SIZE : pageSize;
    let actualSkip = needFullQuery ? 0 : skip;
    
    console.log(`🔍 查询策略: ${needFullQuery ? '全量查询后筛选（分批）' : '直接分页'}, limit=${actualLimit}, skip=${actualSkip}`);
    console.log(`🔍 status参数: ${status}, needFullQuery: ${needFullQuery}`);
    
    // 如果需要进行status筛选，需要分批查询所有数据
    let allDormitories = [];
    if (needFullQuery) {
      console.log(`🔍 开始分批查询所有寝室数据（用于status筛选）...`);
      
      // 先获取总数
      let countQuery = db.collection('dormitories');
      if (Object.keys(dormitoryQueryCondition).length > 0) {
        countQuery = countQuery.where(dormitoryQueryCondition);
      }
      const totalCountResult = await countQuery.count();
      const totalCount = totalCountResult.total || 0;
      console.log(`🔍 数据库中符合条件的寝室总数: ${totalCount}`);
      
      // 分批查询所有数据
      let batchSkip = 0;
      let batchCount = 0;
      while (batchSkip < totalCount) {
        console.log(`🔍 查询第 ${batchCount + 1} 批，skip=${batchSkip}, limit=${MAX_BATCH_SIZE}`);
        
        let batchQuery = db.collection('dormitories');
        if (Object.keys(dormitoryQueryCondition).length > 0) {
          batchQuery = batchQuery.where(dormitoryQueryCondition);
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
    
    // 添加搜索关键词筛选
    if (searchKeyword && searchKeyword.trim()) {
      console.log('搜索关键词:', searchKeyword);
      // 使用正则表达式进行模糊搜索
      const keyword = searchKeyword.trim();
      // 如果已经有标签筛选的寝室号条件，需要合并条件
      if (dormitoryQueryCondition.dormitoryNumber && Array.isArray(dormitoryQueryCondition.dormitoryNumber.$in)) {
        // 如果已经有标签筛选的寝室号列表，需要在这个列表中搜索
        console.log('标签筛选和搜索关键词同时存在，需要在标签筛选结果中搜索');
        // 这里暂时只使用标签筛选，搜索功能在标签筛选结果中实现
        console.log('当前使用标签筛选结果，忽略搜索关键词');
      } else {
        // 没有标签筛选，直接使用搜索关键词
        dormitoryQueryCondition.dormitoryNumber = new RegExp(keyword, 'i');
        console.log('搜索条件:', { dormitoryNumber: new RegExp(keyword, 'i') });
      }
    }
    
    // 使用索引优化的查询方式
    let dormitories = [];
    
    if (needFullQuery && allDormitories.length > 0) {
      // 如果已经分批查询了所有数据，直接使用
      dormitories = allDormitories;
      console.log(`🔍 使用分批查询的结果，共 ${dormitories.length} 条记录`);
    } else {
      // 普通查询（不需要status筛选时）
      console.log('🔍 开始查询dormitories表，查询条件:', dormitoryQueryCondition);
      
      let query = db.collection('dormitories');
      
      // 应用筛选条件
      if (Object.keys(dormitoryQueryCondition).length > 0) {
        query = query.where(dormitoryQueryCondition);
      }
      
      // 应用排序和分页
      query = query.orderBy('dormitoryNumber', 'asc').skip(actualSkip).limit(actualLimit);
      
      const dormitoriesResult = await query.get();
      dormitories = dormitoriesResult.data || [];
      console.log(`🔍 普通查询结果，共 ${dormitories.length} 条记录`);
    }
    
    console.log('查询到寝室总数:', dormitories.length);
    console.log('最终查询条件:', JSON.stringify(dormitoryQueryCondition, null, 2));
    
    if (dormitories.length > 0) {
      console.log('寝室数据示例:', dormitories.slice(0, 2));
    } else {
      console.log('筛选查询结果为空，可能筛选条件不正确');
      // 调试：查看数据库中的实际数据
      const testAllResult = await db.collection('dormitories').limit(3).get();
      console.log('无筛选条件查询结果数量:', testAllResult.data.length);
      if (testAllResult.data.length > 0) {
        console.log('无筛选条件查询结果示例:', testAllResult.data.map(d => ({
          dormitoryNumber: d.dormitoryNumber,
          building: d.building,
          floor: d.floor,
          status: d.status
        })));
      }
    }

    // 获取总数（如果不需要status筛选，可以直接使用count；否则需要在后面重新计算）
    let total = 0;
    if (!needFullQuery) {
      const totalResult = await db.collection('dormitories')
        .where(dormitoryQueryCondition)
        .count();
      total = totalResult.total || 0;
    } else {
      // 如果需要全量查询（status筛选），total将在筛选后重新计算
      total = dormitories.length;
    }
    
    console.log(`从dormitories表查询到 ${dormitories.length} 个寝室，总数: ${total}`);

    // 获取寝室标签信息
    const dormitoryNumbers = dormitories.map(d => d.dormitoryNumber);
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

    // 动态计算每个寝室的状态字段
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
      const MAX_IN_QUERY_SIZE = 100;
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

    // 处理寝室数据，动态计算状态
    const processedDormitories = dormitories.map(dormitory => {
      const dormitoryInspections = inspections.filter(i => i.dormitoryNumber === dormitory.dormitoryNumber);
      const dormitoryRectifications = rectifications.filter(r => 
        dormitoryInspections.some(i => i._id === r.inspectionId)
      );

      let hasUnresolvedIssues = false;
      let hasWarningIssues = false;
      let violationTags = [];
      let rectificationStatus = 'none';

      // 按时间排序检查记录，只处理最新的一条
      const sortedInspections = dormitoryInspections.sort((a, b) => {
        const timeA = new Date(a.inspectionTime || a.createTime).getTime();
        const timeB = new Date(b.inspectionTime || b.createTime).getTime();
        return timeB - timeA;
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
              violationTags.push({
                name: issue.name || issue.description || '未知问题',
                severity: 'danger',
                type: 'violation'
              });
              
              console.log(`✅ [${dormitory.dormitoryNumber}] 添加违规标签 (danger)`);
              
              if (!rectification || rectification.status === 'pending' || rectification.status === 'rejected') {
                hasUnresolvedIssues = true;
                console.log(`⚠️ [${dormitory.dormitoryNumber}] 标记为未解决问题 (danger)`);
              } else {
                console.log(`✅ [${dormitory.dormitoryNumber}] 违规问题已整改 (status: ${rectification.status})`);
              }
            } else if (issue.severity === 'warning') {
              violationTags.push({
                name: issue.name || issue.description || '未知问题',
                severity: 'warning',
                type: 'warning'
              });
              
              console.log(`✅ [${dormitory.dormitoryNumber}] 添加警告标签 (warning)`);
              
              if (!rectification || rectification.status === 'pending' || rectification.status === 'rejected') {
                hasWarningIssues = true;
                console.log(`⚠️ [${dormitory.dormitoryNumber}] 标记为未解决问题 (warning)`);
              } else {
                console.log(`✅ [${dormitory.dormitoryNumber}] 警告问题已整改 (status: ${rectification.status})`);
              }
            } else {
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
        _id: dormitory._id,
        number: dormitory.dormitoryNumber,
        dormitoryNumber: dormitory.dormitoryNumber,
        building: dormitory.building || '',
        floor: dormitory.floor || '',
        capacity: dormitory.capacity || 4,
        currentCount: dormitory.currentCount || 0,
        students: dormitory.students || [],
        studentCount: dormitory.students ? dormitory.students.length : 0,
        status: dormitory.status || 'normal',
        tags: dormitory.tags || [],
        dormitoryTags: dormitoryTagsMap[dormitory.dormitoryNumber] || [],
        hasUnresolvedIssues,
        hasWarningIssues,
        violationTags: uniqueViolationTags,
        rectificationStatus,
        teachers: dormitory.teachers || [],
        createTime: dormitory.createTime,
        updateTime: dormitory.updateTime
      };
    });

    // 根据status参数筛选寝室
    let filteredDormitories = processedDormitories;
    let finalTotal = total; // 默认使用原始总数
    
    if (status && status !== 'all') {
      console.log('🔍 ========== 开始筛选寝室 ==========');
      console.log('🔍 筛选类型:', status);
      console.log('🔍 筛选前寝室数量:', processedDormitories.length);
      
      // 统计所有寝室的violationTags情况
      const violationStats = {
        total: processedDormitories.length,
        withDangerTags: 0,
        withWarningTags: 0,
        withBothTags: 0,
        noTags: 0
      };
      
      processedDormitories.forEach(dorm => {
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
      filteredDormitories = processedDormitories.filter(dormitory => {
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

    console.log('准备返回数据，success: true')
    console.log(`📦 最终返回: dormitories=${filteredDormitories.length}, total=${finalTotal}`)
    return {
      success: true,
      data: {
        dormitories: filteredDormitories,
        total: finalTotal
      }
    }
  } catch (error) {
    console.error('获取所有寝室列表失败', error)
    console.error('错误堆栈:', error.stack)
    return {
      success: false,
      message: error.message
    }
  }
}
exports.main = require('./_shared/guard').protect('getAllDormitories', cloud, exports.main);
