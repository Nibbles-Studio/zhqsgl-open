// 获取寝室成员信息 - 高性能优化版本
const cloud = require('wx-server-sdk');
cloud.init({
  env: cloud.DYNAMIC_CURRENT_ENV
});

const db = cloud.database();

// 从dormitories表查询寝室成员（优先方案）
async function queryRoommatesFromDormitories(roomNumber, currentUserId = null) {
  try {
    // 直接从dormitories表查询，这是最高效的方式
    const dormitoryResult = await db.collection('dormitories')
      .where({
        dormitoryNumber: roomNumber
      })
      .field({
        _id: true,
        dormitoryNumber: true,
        building: true,
        students: true
      })
      .get();
    
    if (dormitoryResult.data.length === 0) {
      console.log('dormitories表中未找到寝室:', roomNumber);
      return [];
    }
    
    const dormitory = dormitoryResult.data[0];
    const students = dormitory.students || [];
    
    console.log(`从dormitories表获取到 ${students.length} 个学生`);
    
    // 格式化成员信息
    const members = students.map(student => ({
      id: student._id || student.id,
      name: student.name || student.realName || student.username,
      studentId: student.studentId,
      isLeader: student.isDormitoryLeader || student.isLeader || false,
      isPartyMember: student.isPartyMember || false,
      isCadre: student.isCadre || false,
      isCurrentUser: currentUserId ? (student._id === currentUserId || student.id === currentUserId) : false
    }));
    
    return members;
  } catch (error) {
    console.error('从dormitories表查询失败:', error);
    return [];
  }
}

// 从users表查询寝室成员（备用方案）
async function queryRoommatesFromUsers(buildingName, roomNumber, currentUserId = null) {
  try {
    // 使用复合查询条件，一次性查询所有可能的字段组合
    const queryConditions = [
      // 主要查询条件：building + dormitoryNumber + role
      {
        building: buildingName,
        dormitoryNumber: roomNumber,
        role: 'student'
      },
      // 备用查询条件：buildingName + dormitoryNumber + role
      {
        buildingName: buildingName,
        dormitoryNumber: roomNumber,
        role: 'student'
      }
    ];
    
    // 尝试主要查询条件
    let membersResult = await db.collection('users')
      .where(queryConditions[0])
      .field({
        _id: true,
        name: true,
        realName: true,
        username: true,
        studentId: true,
        isDormitoryLeader: true,
        isLeader: true,
        isPartyMember: true,
        isCadre: true
      })
      .get();
    
    // 如果主要查询没有结果，尝试备用查询条件
    if (membersResult.data.length === 0) {
      membersResult = await db.collection('users')
        .where(queryConditions[1])
        .field({
          _id: true,
          name: true,
          realName: true,
          username: true,
          studentId: true,
          isDormitoryLeader: true,
          isLeader: true,
          isPartyMember: true,
          isCadre: true
        })
        .get();
    }
    
    // 如果还是没有结果，尝试只使用dormitoryNumber查询（作为最后的备选方案）
    if (membersResult.data.length === 0) {
      membersResult = await db.collection('users')
        .where({
          dormitoryNumber: roomNumber,
          role: 'student'
        })
        .field({
          _id: true,
          name: true,
          realName: true,
          username: true,
          studentId: true,
          isDormitoryLeader: true,
          isLeader: true,
          isPartyMember: true,
          isCadre: true
        })
        .get();
    }
    
    console.log(`从users表获取到 ${membersResult.data.length} 个学生`);
    
    // 格式化成员信息
    const members = membersResult.data.map(member => ({
      id: member._id,
      name: member.name || member.realName || member.username,
      studentId: member.studentId,
      isLeader: member.isDormitoryLeader || member.isLeader || false,
      isPartyMember: member.isPartyMember || false,
      isCadre: member.isCadre || false,
      isCurrentUser: currentUserId ? member._id === currentUserId : false
    }));
    
    return members;
  } catch (error) {
    console.error('从users表查询失败:', error);
    return [];
  }
}

// 智能查询寝室成员函数
async function queryRoommates(buildingName, roomNumber, currentUserId = null) {
  // 优先从dormitories表查询（最高效）
  let members = await queryRoommatesFromDormitories(roomNumber, currentUserId);
  
  // 如果dormitories表没有数据，则从users表查询（备用方案）
  if (members.length === 0) {
    console.log('dormitories表无数据，尝试从users表查询');
    members = await queryRoommatesFromUsers(buildingName, roomNumber, currentUserId);
  }
  
  return members;
}

exports.main = async (event, context) => {
  const { openid, buildingName, roomNumber } = event;
  
  console.log('getRoommates接收到的参数:', {
    hasOpenId: Boolean(openid),
    hasBuilding: Boolean(buildingName),
    hasRoom: Boolean(roomNumber)
  });
  
  try {
    let targetBuilding = buildingName;
    let targetRoom = roomNumber;
    let currentUserId = null;
    
    // 如果提供了建筑名和房间号，直接使用
    if (buildingName && roomNumber) {
      // 直接查询该寝室的成员
      const members = await queryRoommates(buildingName, roomNumber);
      
      return {
        success: true,
        data: {
          buildingName,
          roomNumber,
          members,
          totalCount: members.length
        }
      };
    }
    
    // 如果没有提供建筑名和房间号，通过openid查询用户信息
    if (!openid) {
      return {
        success: false,
        message: '缺少必要参数：openid或建筑名和房间号'
      };
    }
    
    // 通过openid查询用户信息，只获取必要字段
    const userResult = await db.collection('users')
      .where({
        openid: openid,
        role: 'student'
      })
      .field({
        _id: true,
        building: true,
        buildingName: true,
        dormitoryNumber: true
      })
      .get();
    
    if (userResult.data.length === 0) {
      return {
        success: false,
        message: '用户信息不存在'
      };
    }
    
    const user = userResult.data[0];
    currentUserId = user._id;
    targetBuilding = user.building || user.buildingName;
    targetRoom = user.dormitoryNumber;
    
    if (!targetBuilding || !targetRoom) {
      return {
        success: false,
        message: '用户未分配寝室'
      };
    }
    
    // 查询同寝室成员
    const members = await queryRoommates(targetBuilding, targetRoom, currentUserId);
    
    return {
      success: true,
      data: {
        buildingName: targetBuilding,
        roomNumber: targetRoom,
        members,
        totalCount: members.length
      }
    };
    
  } catch (error) {
    console.error('获取寝室成员信息失败:', error);
    return {
      success: false,
      message: '获取寝室成员信息失败: ' + error.message
    };
  }
};
exports.main = require('./_shared/guard').protect('getRoommates', cloud, exports.main);
