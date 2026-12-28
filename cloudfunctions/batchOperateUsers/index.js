// 批量操作用户云函数
const cloud = require('wx-server-sdk');

cloud.init({
  env: cloud.DYNAMIC_CURRENT_ENV
});

const db = cloud.database();
const _ = db.command;

exports.main = async (event, context) => {
  const { operation, userIds, operatorId, data } = event;
  
  if (!operation || !userIds || !Array.isArray(userIds) || userIds.length === 0) {
    return {
      success: false,
      message: '参数错误'
    };
  }
  
  if (!operatorId) {
    return {
      success: false,
      message: '缺少操作者ID'
    };
  }
  
  try {
    // 检查操作者权限
    const operatorResult = await db.collection('users')
      .where({
        _id: operatorId
      })
      .get();
    
    if (operatorResult.data.length === 0) {
      return {
        success: false,
        message: '操作者不存在'
      };
    }
    
    const operator = operatorResult.data[0];
    
    // 检查操作者是否有管理员权限
    const roleResult = await db.collection('roles')
      .where({
        _id: operator.roleId
      })
      .get();
    
    if (roleResult.data.length === 0) {
      return {
        success: false,
        message: '角色不存在'
      };
    }
    
    const role = roleResult.data[0];
    
    // 根据操作类型执行不同的批量操作
    switch (operation) {
      case 'delete':
        // 检查权限
        if (!role.permissions.includes('user:delete')) {
          return {
            success: false,
            message: '没有删除用户的权限'
          };
        }
        
        // 批量删除用户
        for (const userId of userIds) {
          await db.collection('users').doc(userId).remove();
          
          // 记录操作日志
          await db.collection('operation_logs').add({
            data: {
              operationType: 'deleteUser',
              operatorId: operatorId,
              targetId: userId,
              operationTime: new Date(),
              details: '批量删除用户'
            }
          });
        }
        
        return {
          success: true,
          message: `成功删除 ${userIds.length} 个用户`
        };
        
      case 'updateRole':
        // 检查权限
        if (!role.permissions.includes('user:update')) {
          return {
            success: false,
            message: '没有更新用户的权限'
          };
        }
        
        if (!data || !data.roleId) {
          return {
            success: false,
            message: '缺少角色ID'
          };
        }
        
        // 批量更新用户角色
        for (const userId of userIds) {
          await db.collection('users').doc(userId).update({
            data: {
              roleId: data.roleId,
              updateTime: new Date()
            }
          });
          
          // 记录操作日志
          await db.collection('operation_logs').add({
            data: {
              operationType: 'updateUserRole',
              operatorId: operatorId,
              targetId: userId,
              operationTime: new Date(),
              details: `批量更新用户角色${data.roleId}`
            }
          });
        }
        
        return {
          success: true,
          message: `成功更新 ${userIds.length} 个用户的角色`
        };
        
      default:
        return {
          success: false,
          message: '不支持的操作类型'
        };
    }
  } catch (error) {
    console.error('批量操作用户失败', error);
    return {
      success: false,
      message: '批量操作用户失败',
      error: error.message
    };
  }
};
exports.main = require('./_shared/guard').protect('batchOperateUsers', cloud, exports.main);
