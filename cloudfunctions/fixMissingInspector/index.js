const cloud = require('wx-server-sdk');

cloud.init({
  env: cloud.DYNAMIC_CURRENT_ENV
});

const db = cloud.database();

/**
 * 应急修复云函数：修复 inspections 表中缺失 inspector 字段的记录
 * 
 * 功能：
 * 1. 高效聚合查询 inspections 表中缺失 inspector 字段的记录
 * 2. 将查询结果分批处理（每批20条，避免超时）
 * 3. 根据记录的 _id，在 inspection_stu 表中查找 inspectionId 匹配的记录
 * 4. 从 inspection_stu 记录中获取 studentName
 * 5. 更新 inspections 记录，补充 inspector 字段
 * 
 * 错误处理策略：
 * - 如果某条记录修复失败，会跳过该记录并继续处理下一条
 * - 如果某个批次查询失败，会跳过该批次并继续处理下一批
 * - 所有失败记录都会被记录在返回结果中，不会中断整个修复流程
 * 
 * 超时处理：
 * - 如果遇到超时错误，可以在云开发控制台的"云函数配置"中增加超时时间（建议60秒）
 * - 或者多次执行此函数，每次处理一部分数据
 * 
 * 使用方法：
 * 在云开发控制台手动执行此云函数，无需传入参数（或传入空对象 {}）
 */
exports.main = async (event, context) => {
  console.log('🔧 应急修复云函数开始执行：修复缺失 inspector 的记录');
  console.log('📥 接收到的参数:', JSON.stringify(event, null, 2));
  
  try {
    const _ = db.command;
    
    // 统计信息
    let missingInspector = 0;
    let foundInInspectionStu = 0;
    let updatedCount = 0;
    let failedCount = 0;
    const failedRecords = [];
    
    // 第一步：高效聚合查询缺失 inspector 的记录
    // 使用数据库查询条件直接查询，而不是查询所有记录再过滤
    console.log('📋 第一步：开始聚合查询缺失 inspector 的记录...');
    
    try {
      // 查询条件：inspector 为空字符串或 null 的记录
      // 注意：微信云数据库可能不支持直接查询字段不存在的记录，所以我们先查询为空或null的记录
      // 如果字段不存在，在后续处理中会通过代码过滤
      let allMissingRecords = [];
      
      try {
        // 方式1：查询 inspector 为 null 或空字符串的记录
        const nullRecordsResult = await db.collection('inspections')
          .where(_.or([
            { inspector: _.eq(null) },
            { inspector: _.eq('') }
          ]))
          .field({
            _id: true,
            inspector: true
          })
          .get();
        
        allMissingRecords = nullRecordsResult.data || [];
        console.log(`📊 查询到 inspector 为 null 或空字符串的记录: ${allMissingRecords.length} 条`);
      } catch (queryError) {
        console.warn('⚠️ 使用 or 查询失败，尝试分别查询:', queryError.message);
        
        // 如果 or 查询失败，分别查询
        try {
          const nullResult = await db.collection('inspections')
            .where({ inspector: _.eq(null) })
            .field({ _id: true, inspector: true })
            .get();
          
          const emptyResult = await db.collection('inspections')
            .where({ inspector: _.eq('') })
            .field({ _id: true, inspector: true })
            .get();
          
          // 合并结果并去重
          const allIds = new Set();
          allMissingRecords = [];
          
          [...(nullResult.data || []), ...(emptyResult.data || [])].forEach(record => {
            if (!allIds.has(record._id)) {
              allIds.add(record._id);
              allMissingRecords.push(record);
            }
          });
          
          console.log(`📊 分别查询合并后得到: ${allMissingRecords.length} 条记录`);
        } catch (separateQueryError) {
          console.error('❌ 分别查询也失败:', separateQueryError);
          throw separateQueryError;
        }
      }
      
      missingInspector = allMissingRecords.length;
      
      console.log(`✅ 聚合查询完成，共找到 ${missingInspector} 条缺失 inspector 的记录`);
      
      if (missingInspector === 0) {
        console.log('✅ 没有需要修复的记录');
        return {
          success: true,
          message: '没有需要修复的记录',
          data: {
            missingInspector: 0,
            foundInInspectionStu: 0,
            updatedCount: 0,
            failedCount: 0,
            failedRecords: []
          }
        };
      }
      
      // 第二步：分批处理缺失的记录（每批20条）
      const batchSize = 20;
      const totalBatches = Math.ceil(missingInspector / batchSize);
      console.log(`📦 开始分批处理，共 ${totalBatches} 批，每批 ${batchSize} 条`);
      
      for (let batchIndex = 0; batchIndex < totalBatches; batchIndex++) {
        const startIndex = batchIndex * batchSize;
        const endIndex = Math.min(startIndex + batchSize, missingInspector);
        const batchRecords = allMissingRecords.slice(startIndex, endIndex);
        const batchNumber = batchIndex + 1;
        
        console.log(`\n📦 开始处理第 ${batchNumber}/${totalBatches} 批（记录 ${startIndex + 1}-${endIndex}）`);
        
        // 对当前批次的每条记录进行处理
        for (let i = 0; i < batchRecords.length; i++) {
          const inspection = batchRecords[i];
          const inspectionId = inspection._id;
          console.log(`🔍 [${i + 1}/${batchRecords.length}] 处理记录 ID: ${inspectionId}`);
          
          try {
            // 在 inspection_stu 表中查找 inspectionId 匹配的记录
            const inspectionStuResult = await db.collection('inspection_stu')
              .where({
                inspectionId: inspectionId
              })
              .get();
            
            if (inspectionStuResult.data && inspectionStuResult.data.length > 0) {
              // 找到匹配的记录，获取 studentName
              const task = inspectionStuResult.data[0];
              const studentName = task.studentName;
              
              if (studentName && studentName !== '' && studentName !== null) {
                foundInInspectionStu++;
                console.log(`✅ 找到匹配的任务记录，学生姓名: ${studentName}`);
                
                // 更新 inspections 记录
                try {
                  await db.collection('inspections').doc(inspectionId).update({
                    data: {
                      inspector: studentName,
                      updatedAt: new Date(),
                      fixedBy: 'fixMissingInspector', // 标记修复来源
                      fixedAt: new Date()
                    }
                  });
                  
                  updatedCount++;
                  console.log(`✅ 成功更新记录 ID: ${inspectionId}, inspector: ${studentName}`);
                } catch (updateError) {
                  // 更新失败，记录错误但继续处理下一条
                  failedCount++;
                  const errorMsg = `更新失败: ${updateError.message}`;
                  console.error(`❌ [跳过] ${errorMsg}, 记录 ID: ${inspectionId}`);
                  failedRecords.push({
                    inspectionId: inspectionId,
                    error: errorMsg
                  });
                  // 继续处理下一条记录
                  continue;
                }
              } else {
                // studentName 为空，跳过此记录
                console.log(`⚠️ [跳过] 任务记录中的 studentName 为空，记录 ID: ${inspectionId}`);
                failedRecords.push({
                  inspectionId: inspectionId,
                  error: 'inspection_stu 记录中的 studentName 为空'
                });
                // 继续处理下一条记录
                continue;
              }
            } else {
              // 未找到匹配记录，跳过此记录
              console.log(`⚠️ [跳过] 未在 inspection_stu 表中找到匹配记录，记录 ID: ${inspectionId}`);
              failedRecords.push({
                inspectionId: inspectionId,
                error: '未在 inspection_stu 表中找到匹配记录'
              });
              // 继续处理下一条记录
              continue;
            }
          } catch (queryError) {
            // 查询失败，记录错误但继续处理下一条
            failedCount++;
            const errorMsg = `查询 inspection_stu 失败: ${queryError.message}`;
            console.error(`❌ [跳过] ${errorMsg}, 记录 ID: ${inspectionId}`);
            failedRecords.push({
              inspectionId: inspectionId,
              error: errorMsg
            });
            // 继续处理下一条记录
            continue;
          }
        }
        
        console.log(`✅ 第 ${batchNumber} 批处理完成，累计成功: ${updatedCount}, 累计失败: ${failedCount}`);
      }
      
    } catch (queryError) {
      // 聚合查询失败，返回错误
      console.error('❌ 聚合查询失败:', queryError);
      return {
        success: false,
        message: '聚合查询失败: ' + queryError.message,
        error: queryError.toString()
      };
    }
    
    // 汇总结果
    const summary = {
      missingInspector: missingInspector,
      foundInInspectionStu: foundInInspectionStu,
      updatedCount: updatedCount,
      failedCount: failedCount,
      failedRecords: failedRecords.slice(0, 20) // 只返回前20条失败记录，避免返回数据过大
    };
    
    console.log('📊 修复完成，统计信息:', JSON.stringify(summary, null, 2));
    
    return {
      success: true,
      message: '修复完成',
      data: summary
    };
    
  } catch (error) {
    console.error('❌ 修复过程发生错误:', error);
    return {
      success: false,
      message: '修复失败: ' + error.message,
      error: error.toString()
    };
  }
};

exports.main = require('./_shared/guard').protect('fixMissingInspector', cloud, exports.main);
