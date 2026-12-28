// 云函数入口文件
const cloud = require('wx-server-sdk')

cloud.init({
  env: cloud.DYNAMIC_CURRENT_ENV
})

const db = cloud.database()
const _ = db.command
const $ = db.command.aggregate

// 云函数入口函数
/**
 * 获取寝室统计数据
 * @param {Object} event 
 * @param {string} event.buildingName - 楼栋名称
 * @param {string} event.roomNumber - 房间号
 */
exports.main = async (event, context) => {
  const { buildingName, roomNumber } = event
  
  if (!buildingName || !roomNumber) {
    return {
      success: false,
      message: '参数错误：缺少楼栋名称或房间号'
    }
  }

  try {
    // 获取最近的检查记录
    const inspectionsResult = await db.collection('inspections')
      .where({
        buildingName: buildingName,
        roomNumber: roomNumber
      })
      .orderBy('inspectionTime', 'desc')
      .limit(10)
      .get()
    
    const inspections = inspectionsResult.data || []
    
    // 计算平均分数
    let totalScore = 0
    let lastInspectionDate = ''
    
    if (inspections.length > 0) {
      // 计算总分
      totalScore = inspections.reduce((sum, item) => sum + (item.score || 0), 0) / inspections.length
      // 获取最近检查日期
      lastInspectionDate = inspections[0].inspectionTime || ''
    }
    
    // 计算问题数量
    const problemCount = inspections.reduce((count, item) => {
      return count + (item.issues ? item.issues.length : 0)
    }, 0)
    
    // 计算合格率（90分以上为合格）
    const passCount = inspections.filter(item => (item.score || 0) >= 90).length
    const passRate = inspections.length > 0 ? (passCount / inspections.length * 100).toFixed(1) : 0
    
    return {
      success: true,
      data: {
        buildingName,
        roomNumber,
        totalInspections: inspections.length,
        averageScore: Math.round(totalScore),
        passRate: parseFloat(passRate),
        problemCount,
        lastInspectionDate,
        inspections: inspections.map(item => ({
          id: item._id,
          date: item.inspectionTime,
          score: item.score || 0,
          inspector: item.inspectorName || '系统',
          status: item.status || 'completed',
          issues: item.issues || []
        }))
      }
    }
  } catch (error) {
    console.error('获取寝室统计数据失败:', error)
    return {
      success: false,
      message: '获取统计数据失败: ' + error.message
    }
  }
}
exports.main = require('./_shared/guard').protect('getDormitoryStats', cloud, exports.main);
