// 获取批次列表云函数
const cloud = require('wx-server-sdk');

cloud.init({
  env: cloud.DYNAMIC_CURRENT_ENV
});

const db = cloud.database();
const $ = db.command.aggregate;
const command = db.command;

exports.main = async (event, context) => {
  const { assignedBy, teacherId, page = 1, pageSize = 20, statusFilter = 'all' } = event;

  try {
    // 聚合 match 只用查询指令。空值、空串和缺失的批次号都排除。
    const matchCondition = {
      batchId: command.exists(true).and(command.neq(null)).and(command.neq('')),
      assignedBy: assignedBy
    };
    
    // 如果提供了teacherId，添加到匹配条件
    if (teacherId) {
      matchCondition.teacherId = teacherId;
    }
    
    // 聚合查询
    const aggregateResult = await db.collection('inspection_stu')
      .aggregate()
      .match(matchCondition)
      .group({
        _id: '$batchId',
        batchName: $.first('$batchName'),
        batchCreateTime: $.first('$batchCreateTime'),
        teacherId: $.first('$teacherId'),
        totalCount: $.sum(1),
        completedCount: $.sum(
          $.cond({
            if: $.eq(['$status', 'completed']),
            then: 1,
            else: 0
          })
        ),
        assignedCount: $.sum(
          $.cond({
            if: $.eq(['$status', 'assigned']),
            then: 1,
            else: 0
          })
        ),
        revokedCount: $.sum(
          $.cond({
            if: $.eq(['$status', 'revoked']),
            then: 1,
            else: 0
          })
        ),
        overdueCount: $.sum(
          $.cond({
            if: $.eq(['$status', 'overdue']),
            then: 1,
            else: 0
          })
        )
      })
      .sort({ batchCreateTime: -1 })
      .skip((page - 1) * pageSize)
      .limit(pageSize)
      .end();
    
    if (!aggregateResult || !aggregateResult.list) {
      return {
        success: false,
        message: '聚合查询失败'
      };
    }
    
    // 计算总批次数（用于分页）
    const countAggregateResult = await db.collection('inspection_stu')
      .aggregate()
      .match(matchCondition)
      .group({
        _id: '$batchId'
      })
      .count('totalBatches')
      .end();
    
    const totalBatches = countAggregateResult.list[0]?.totalBatches || 0;
    
    // 处理批次数据，添加完成率和状态
    const batches = aggregateResult.list.map(batch => {
      // 已处理数量 = 已完成 + 已撤回
      const processedCount = batch.completedCount + batch.revokedCount;
      const completionRate = batch.totalCount > 0 
        ? Math.round((processedCount / batch.totalCount) * 100) 
        : 0;
      
      // 判断批次状态：如果所有任务都已完成或已撤回，则批次状态为"completed"
      // 否则为"assigned"（进行中）
      const batchStatus = (batch.assignedCount === 0 && batch.overdueCount === 0) 
        ? 'completed' 
        : 'assigned';
      
      return {
        batchId: batch._id,
        batchName: batch.batchName,
        batchCreateTime: batch.batchCreateTime,
        teacherId: batch.teacherId,
        totalCount: batch.totalCount,
        completedCount: batch.completedCount,
        assignedCount: batch.assignedCount,
        revokedCount: batch.revokedCount,
        overdueCount: batch.overdueCount,
        completionRate: completionRate,
        progressText: `${processedCount}/${batch.totalCount}`, // 显示已处理数量
        batchStatus: batchStatus // 批次状态
      };
    });
    
    // 统计所有批次的状态（需要单独查询所有批次）
    const allBatchesAggregateResult = await db.collection('inspection_stu')
      .aggregate()
      .match(matchCondition)
      .group({
        _id: '$batchId',
        assignedCount: $.sum(
          $.cond({
            if: $.eq(['$status', 'assigned']),
            then: 1,
            else: 0
          })
        ),
        overdueCount: $.sum(
          $.cond({
            if: $.eq(['$status', 'overdue']),
            then: 1,
            else: 0
          })
        )
      })
      .end();
    
    // 计算所有批次的状态
    let assignedBatchesCount = 0;
    let completedBatchesCount = 0;
    
    if (allBatchesAggregateResult && allBatchesAggregateResult.list) {
      allBatchesAggregateResult.list.forEach(batch => {
        // 如果 assignedCount 和 overdueCount 都为 0，则批次已完成
        if (batch.assignedCount === 0 && batch.overdueCount === 0) {
          completedBatchesCount++;
        } else {
          assignedBatchesCount++;
        }
      });
    }
    
    // 根据 statusFilter 过滤批次
    let filteredBatches = batches;
    if (statusFilter === 'assigned') {
      // 进行中：批次状态为"assigned"的批次
      filteredBatches = batches.filter(b => b.batchStatus === 'assigned');
    } else if (statusFilter === 'completed') {
      // 已完成：批次状态为"completed"的批次
      filteredBatches = batches.filter(b => b.batchStatus === 'completed');
    }
    // statusFilter === 'all' 时不过滤
    
    // 统计信息：基于所有批次
    const statistics = {
      total: totalBatches,
      assigned: assignedBatchesCount, // 进行中的批次数
      completed: completedBatchesCount // 已完成的批次数
    };
    
    // 重新计算过滤后的总页数
    const filteredTotal = filteredBatches.length;
    const filteredTotalPages = Math.ceil(filteredTotal / pageSize);
    
    return {
      success: true,
      data: {
        batches: filteredBatches,
        total: filteredTotal,
        page: page,
        pageSize: pageSize,
        totalPages: filteredTotalPages,
        statistics: statistics
      }
    };
    
  } catch (_error) {
    return {
      success: false,
      message: '获取批次列表失败'
    };
  }
};

exports.main = require('./_shared/guard').protect('getBatchList', cloud, exports.main);
