// 获取用户权限云函数
const cloud = require('wx-server-sdk');

cloud.init({
  env: cloud.DYNAMIC_CURRENT_ENV
});

const db = cloud.database();
const _ = db.command;

exports.main = async (event, context) => {
  const { userId } = event;
  
  if (!userId) {
    return {
      success: false,
      message: '缺少用户ID'
    };
  }
  
  try {
    // 查询用户信息，包括角色
    const userResult = await db.collection('users')
      .where({
        _id: userId
      })
      .get();
    
    if (userResult.data.length === 0) {
      return {
        success: false,
        message: '用户不存在'
      };
    }
    
    const user = userResult.data[0];
    const roleId = user.roleId;
    
    // 查询角色对应的权限
    const roleResult = await db.collection('roles')
      .where({
        _id: roleId
      })
      .get();
    
    if (roleResult.data.length === 0) {
      return {
        success: false,
        message: '角色不存在'
      };
    }
    
    const role = roleResult.data[0];
    const permissions = role.permissions || [];
    
    return {
      success: true,
      data: {
        userId: userId,
        role: user.role,
        roleName: role.name,
        permissions: permissions
      }
    };
    
  } catch (error) {
    console.error('获取用户权限失败:', error);
    return {
      success: false,
      message: '获取用户权限失败: ' + error.message
    };
  }
};
exports.main = require('./_shared/guard').protect('getUserPermissions', cloud, exports.main);
