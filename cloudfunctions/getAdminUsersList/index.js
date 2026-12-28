const cloud = require('wx-server-sdk')

cloud.init({
  env: cloud.DYNAMIC_CURRENT_ENV
})

const db = cloud.database()

exports.main = async (event, context) => {
  try {
    const { 
      roleFilter = '', 
      statusFilter = '', 
      searchKeyword = '', 
      activeTab = 'all',
      page = 1,
      pageSize = 20
    } = event

    // 构建查询条件
    let query = {}
    
    // 角色筛选
    if (roleFilter) {
      query.role = roleFilter
    }
    
    // 状态筛选
    if (statusFilter) {
      query.status = statusFilter
    }
    
    // 标签页筛选
    if (activeTab !== 'all') {
      const tabRoleMap = {
        'admin': ['admin', 'super_admin'],
        'teacher': ['teacher'],
        'student': ['student']
      }
      const targetRoles = tabRoleMap[activeTab]
      if (targetRoles) {
        query.role = db.command.in(targetRoles)
      }
    }

    // 搜索关键词筛选 - 使用索引优化查询
    if (searchKeyword) {
      console.log('搜索关键词:', searchKeyword);
      
      // 使用索引优化的搜索方式
      // 优先使用精确匹配，然后使用正则表达式
      const searchConditions = [];
      
      // 姓名搜索 - 支持模糊匹配
      if (searchKeyword.trim()) {
        searchConditions.push({ name: new RegExp(searchKeyword.trim(), 'i') });
      }
      
      // 学工号搜索 - 支持学生学号和教师工号
      if (searchKeyword.trim()) {
        searchConditions.push({ studentId: new RegExp(String(searchKeyword.trim()), 'i') });
        searchConditions.push({ teacherId: new RegExp(String(searchKeyword.trim()), 'i') });
      }
      
      // 手机号搜索 - 支持精确匹配和模糊匹配
      if (searchKeyword.trim()) {
        searchConditions.push({ phone: new RegExp(searchKeyword.trim(), 'i') });
      }
      
      // 如果有搜索条件，使用OR查询
      if (searchConditions.length > 0) {
        const searchQuery = db.command.or(searchConditions);
        
        // 如果有其他筛选条件，使用AND组合
        if (Object.keys(query).length > 0) {
          query = db.command.and([query, searchQuery]);
        } else {
          query = searchQuery;
        }
      }
    }

    console.log('查询条件:', JSON.stringify(query, null, 2));

    // 使用索引优化的分页查询
    const skip = (page - 1) * pageSize;
    
    let dbQuery = db.collection('users');
    
    // 应用查询条件
    if (Object.keys(query).length > 0) {
      dbQuery = dbQuery.where(query);
    }
    
    // 应用排序和分页
    dbQuery = dbQuery.orderBy('createTime', 'desc').skip(skip).limit(pageSize);
    
    const result = await dbQuery.get();
    
    console.log('查询结果数量:', result.data.length);

    // 确保每个用户对象都有role字段
    const userList = result.data.map(user => {
      // 如果用户没有role字段，设置默认值为'student'
      if (!user.role) {
        user.role = 'student'
      }
      return user
    })

    // 获取总数 - 使用索引优化
    let countQuery = db.collection('users');
    if (Object.keys(query).length > 0) {
      countQuery = countQuery.where(query);
    }
    const countResult = await countQuery.count();

    return {
      success: true,
      data: {
        userList: userList,
        total: countResult.total,
        hasMore: skip + userList.length < countResult.total
      }
    }
  } catch (error) {
    console.error('获取用户列表失败:', error)
    return {
      success: false,
      error: error.message
    }
  }
}
exports.main = require('./_shared/guard').protect('getAdminUsersList', cloud, exports.main);
