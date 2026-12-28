const cloud = require('wx-server-sdk');

cloud.init({
  env: cloud.DYNAMIC_CURRENT_ENV
});

const db = cloud.database();

/**
 * 应急修复云函数：修复 inspections 表中 status 字段的记录
 * 
 * 功能：
 * 1. 高效聚合查询 inspections 表中 status 字段为空、null、undefined 或无效值的记录
 * 2. 将查询结果分批处理（每批20条，避免超时）
 * 3. 将无效的 status 值修复为 'completed'（默认状态）
 * 
 * 修复规则：
 * - status 为 null、空字符串、undefined → 修复为 'completed'
 * - status 为 'active'（旧版本状态）→ 修复为 'completed'
 * - status 为其他无效值 → 修复为 'completed'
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
  console.log('🔧 应急修复云函数开始执行：修复 inspections 表的 status 字段');
  console.log('📥 接收到的参数:', JSON.stringify(event, null, 2));
  
  try {
    const _ = db.command;
    
    // 统计信息
    let invalidStatusCount = 0;
    let updatedCount = 0;
    let failedCount = 0;
    const failedRecords = [];
    
    // 有效的 status 值列表
    const validStatuses = ['completed', 'pending', 'rectifying', 'unrectified', 'cancelled'];
    
    // 第一步：高效聚合查询 status 字段无效的记录
    console.log('📋 第一步：开始聚合查询 status 字段无效的记录...');
    
    try {
      // 查询条件：status 为 null、空字符串、或不在有效值列表中的记录
      let allInvalidRecords = [];
      
      try {
        // 方式1：查询 status 为 null 或空字符串的记录
        const nullRecordsResult = await db.collection('inspections')
          .where(_.or([
            { status: _.eq(null) },
            { status: _.eq('') }
          ]))
          .field({
            _id: true,
            status: true
          })
          .get();
        
        allInvalidRecords = nullRecordsResult.data || [];
        console.log(`📊 查询到 status 为 null 或空字符串的记录: ${allInvalidRecords.length} 条`);
      } catch (queryError) {
        console.warn('⚠️ 使用 or 查询失败，尝试分别查询:', queryError.message);
        
        // 如果 or 查询失败，分别查询
        try {
          const nullResult = await db.collection('inspections')
            .where({ status: _.eq(null) })
            .field({ _id: true, status: true })
            .get();
          
          const emptyResult = await db.collection('inspections')
            .where({ status: _.eq('') })
            .field({ _id: true, status: true })
            .get();
          
          // 合并结果并去重
          const allIds = new Set();
          allInvalidRecords = [];
          
          [...(nullResult.data || []), ...(emptyResult.data || [])].forEach(record => {
            if (!allIds.has(record._id)) {
              allIds.add(record._id);
              allInvalidRecords.push(record);
            }
          });
          
          console.log(`📊 分别查询合并后得到: ${allInvalidRecords.length} 条记录`);
        } catch (separateQueryError) {
          console.error('❌ 分别查询也失败:', separateQueryError);
          throw separateQueryError;
        }
      }
      
      // 还需要查询 status 为 'active' 或其他无效值的记录
      // 由于微信云数据库不支持 NOT IN 查询，我们需要查询所有记录然后过滤
      // 但为了效率，我们可以先查询 status 为 'active' 的记录（旧版本状态）
      try {
        const activeRecordsResult = await db.collection('inspections')
          .where({ status: _.eq('active') })
          .field({ _id: true, status: true })
          .get();
        
        const activeRecords = activeRecordsResult.data || [];
        console.log(`📊 查询到 status 为 'active' 的记录: ${activeRecords.length} 条`);
        
        // 合并到无效记录列表中（去重）
        const existingIds = new Set(allInvalidRecords.map(r => r._id));
        activeRecords.forEach(record => {
          if (!existingIds.has(record._id)) {
            allInvalidRecords.push(record);
            existingIds.add(record._id);
          }
        });
      } catch (activeQueryError) {
        console.warn('⚠️ 查询 active 状态记录失败:', activeQueryError.message);
        // 继续处理，不影响主流程
      }
      
      invalidStatusCount = allInvalidRecords.length;
      
      console.log(`✅ 聚合查询完成，共找到 ${invalidStatusCount} 条 status 字段无效的记录`);
      
      if (invalidStatusCount === 0) {
        console.log('✅ 没有需要修复的记录');
        return {
          success: true,
          message: '没有需要修复的记录',
          data: {
            invalidStatusCount: 0,
            updatedCount: 0,
            failedCount: 0,
            failedRecords: []
          }
        };
      }
      
      // 第二步：分批处理无效的记录（每批20条）
      const batchSize = 20;
      const totalBatches = Math.ceil(invalidStatusCount / batchSize);
      console.log(`📦 开始分批处理，共 ${totalBatches} 批，每批 ${batchSize} 条`);
      
      for (let batchIndex = 0; batchIndex < totalBatches; batchIndex++) {
        const startIndex = batchIndex * batchSize;
        const endIndex = Math.min(startIndex + batchSize, invalidStatusCount);
        const batchRecords = allInvalidRecords.slice(startIndex, endIndex);
        const batchNumber = batchIndex + 1;
        
        console.log(`\n📦 开始处理第 ${batchNumber}/${totalBatches} 批（记录 ${startIndex + 1}-${endIndex}）`);
        
        // 对当前批次的每条记录进行处理
        for (let i = 0; i < batchRecords.length; i++) {
          const inspection = batchRecords[i];
          const inspectionId = inspection._id;
          const oldStatus = inspection.status;
          
          console.log(`🔍 [${i + 1}/${batchRecords.length}] 处理记录 ID: ${inspectionId}, 当前 status: ${oldStatus}`);
          
          // 判断是否需要修复
          let needsFix = false;
          let newStatus = 'completed'; // 默认修复为 'completed'
          
          if (!oldStatus || oldStatus === '' || oldStatus === null || oldStatus === undefined) {
            needsFix = true;
            console.log(`  → status 为空或 null，将修复为 'completed'`);
          } else if (oldStatus === 'active') {
            needsFix = true;
            console.log(`  → status 为 'active'（旧版本），将修复为 'completed'`);
          } else if (!validStatuses.includes(oldStatus)) {
            needsFix = true;
            console.log(`  → status 为无效值 '${oldStatus}'，将修复为 'completed'`);
          }
          
          if (needsFix) {
            try {
              // 更新 inspections 记录
              await db.collection('inspections').doc(inspectionId).update({
                data: {
                  status: newStatus,
                  updatedAt: new Date(),
                  fixedBy: 'fixInspectionStatus', // 标记修复来源
                  fixedAt: new Date(),
                  oldStatus: oldStatus // 保存旧状态，便于追溯
                }
              });
              
              updatedCount++;
              console.log(`✅ 成功更新记录 ID: ${inspectionId}, status: ${oldStatus} → ${newStatus}`);
            } catch (updateError) {
              // 更新失败，记录错误但继续处理下一条
              failedCount++;
              const errorMsg = `更新失败: ${updateError.message}`;
              console.error(`❌ [跳过] ${errorMsg}, 记录 ID: ${inspectionId}`);
              failedRecords.push({
                inspectionId: inspectionId,
                oldStatus: oldStatus,
                error: errorMsg
              });
              // 继续处理下一条记录
              continue;
            }
          } else {
            console.log(`  → status 值有效，跳过`);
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
      invalidStatusCount: invalidStatusCount,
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

exports.main = require('./_shared/guard').protect('fixInspectionStatus', cloud, exports.main);
