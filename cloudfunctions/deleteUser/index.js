// 删除用户云函数
const cloud = require('wx-server-sdk');
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();

exports.main = async (event, context) => {
  console.log('🔍 deleteUser 云函数被调用，event:', event);
  const { userId, operatorId } = event;
  console.log('🔍 解析参数:', { userId, operatorId });

  if (!userId) {
    console.error('❌ 缺少用户ID');
    return { success: false, message: '缺少用户ID' };
  }
  if (!operatorId) {
    console.error('❌ 缺少操作者ID');
    return { success: false, message: '缺少操作者ID' };
  }

  let operator = null;
  try {
    // 先用 doc 查询
    const docResult = await db.collection('users').doc(operatorId).get();
    if (docResult && docResult.data) {
      operator = docResult.data;
      console.log('🔍 通过 doc 查询到操作者:', operator);
    }
  } catch (e) {
    console.log('🔍 doc 查询操作者失败，尝试 where 查询:', e);
  }

  if (!operator) {
    // 再用 where 查询一次
    const whereResult = await db.collection('users').where({ _id: operatorId }).get();
    if (whereResult.data && whereResult.data.length > 0) {
      operator = whereResult.data[0];
      console.log('🔍 通过 where 查询到操作者:', operator);
    }
  }

  if (!operator) {
    console.error('❌ 操作者不存在');
    return { success: false, message: '操作者不存在' };
  }

  // 简化权限检查：只允许 admin 或 super_admin 角色删除用户
  console.log('🔍 检查操作者角色:', operator.role);
  if (operator.role !== 'admin' && operator.role !== 'super_admin') {
    console.error('❌ 操作者没有删除用户权限，当前角色:', operator.role);
    return { success: false, message: '没有删除用户的权限' };
  }
  console.log('🔍 操作者权限验证通过');

  // 删除用户
  console.log('🔍 开始删除用户，userId:', userId);
  await db.collection('users').doc(userId).remove();
  console.log('🔍 用户删除成功');


  console.log('🔍 删除用户操作完成，返回成功');
  return { success: true, message: '用户删除成功' };
}
exports.main = require('./_shared/guard').protect('deleteUser', cloud, exports.main);
