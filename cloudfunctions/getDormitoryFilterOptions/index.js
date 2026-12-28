// 获取寝室筛选选项（楼号和楼层）
const cloud = require('wx-server-sdk');
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();
const $ = db.command.aggregate;

// 显示名沿用数据库原楼栋。纯数字才补「号楼」，并保留前导零。
// 不按楼号推断校区。已有校区、字母或其他文字保持原样。
// 补「号楼」若会与另一个原值重名，则保留该原值，避免合并；
// 每个显示名都回指唯一原始值。
function isPureBuildingNumber(text) {
  return /^\d+$/.test(text);
}

function claimBuildingDisplay(buildingMap, preferred, raw) {
  let display = preferred;
  if (buildingMap.has(display)) {
    const text = String(raw);
    display = text;
    if (buildingMap.has(display)) {
      let n = 2;
      while (buildingMap.has(text + '（' + n + '）')) n += 1;
      display = text + '（' + n + '）';
    }
  }
  buildingMap.set(display, raw);
}

function buildBuildingMap(list) {
  const raws = [];
  for (const item of list || []) {
    if (!item) continue;
    const hasId = item._id !== undefined && item._id !== null && item._id !== '';
    const raw = hasId ? item._id : item.building;
    if (raw === undefined || raw === null || raw === '') continue;
    raws.push(raw);
  }

  const buildingMap = new Map();
  const nonPure = [];
  const pure = [];
  for (const raw of raws) {
    if (isPureBuildingNumber(String(raw))) pure.push(raw);
    else nonPure.push(raw);
  }

  // 已带校区、字母或后缀的原名先占住显示名，避免被纯数字补写后覆盖。
  for (const raw of nonPure) {
    claimBuildingDisplay(buildingMap, String(raw), raw);
  }
  for (const raw of pure) {
    const text = String(raw);
    claimBuildingDisplay(buildingMap, text + '号楼', raw);
  }
  return buildingMap;
}

exports.main = async (event, context) => {
  try {
    const { teacherId } = event;
    console.log('🔍 获取寝室筛选选项，教师ID:', teacherId);
    
    let teacherInfo = null;
    let matchCondition = {}; // 聚合查询的匹配条件
    
    // 如果提供了教师ID，则只查询该教师管理的寝室
    if (teacherId) {
      console.log('🔍 开始查询教师信息，教师ID:', teacherId);
      
      // 首先查询教师信息，获取真实的_id
      const teacherQuery = await db.collection('users').where(
        db.command.and([
          db.command.or([
            { _id: teacherId },
            { phone: teacherId },
            { teacherId: teacherId }
          ]),
          { role: 'teacher' }
        ])
      ).get().catch(err => {
        console.error('❌ 查询教师信息失败', err);
        return { data: [] };
      });
      
      console.log('🔍 教师查询结果:', teacherQuery.data.length, '条记录');
      
      if (teacherQuery.data.length === 0) {
        console.log('❌ 教师信息不存在，查找条件:', teacherId);
        return {
          success: false,
          message: '教师信息不存在，请检查登录状态'
        };
      }
      
      teacherInfo = teacherQuery.data[0];
      console.log('✅ 已找到教师');
      
      // 设置聚合查询的匹配条件
      matchCondition = {
        'teachers.teacherId': teacherInfo._id
      };
      console.log('🔍 筛选教师管理的寝室，查询条件:', matchCondition);
    } else {
      console.log('🔍 管理员模式：获取所有寝室的楼栋和楼层');
    }
    
    // 🔥 使用聚合查询获取不重复的楼栋列表（更高效，不受1000条限制）
    console.log('🔍 开始聚合查询楼栋列表...');
    
    // 构建聚合管道
    let buildingAggregate = db.collection('dormitories').aggregate();
    
    // 如果有匹配条件，先过滤
    if (Object.keys(matchCondition).length > 0) {
      buildingAggregate = buildingAggregate.match(matchCondition);
    }
    
    // 按building分组
    buildingAggregate = buildingAggregate.group({
      _id: '$building'
    });
    
    // 过滤掉null值
    buildingAggregate = buildingAggregate.match({
      _id: db.command.neq(null).and(db.command.neq(''))
    });
    
    // 排序
    buildingAggregate = buildingAggregate.sort({
      _id: 1
    });
    
    const buildingsResult = await buildingAggregate.end();
    
    console.log('✅ 聚合查询到的楼栋数量:', buildingsResult.list.length);
    console.log('✅ 楼栋原始列表:', buildingsResult.list);
    
    // 🔥 使用聚合查询获取不重复的楼层列表
    console.log('🔍 开始聚合查询楼层列表...');
    
    // 构建聚合管道
    let floorAggregate = db.collection('dormitories').aggregate();
    
    // 如果有匹配条件，先过滤
    if (Object.keys(matchCondition).length > 0) {
      floorAggregate = floorAggregate.match(matchCondition);
    }
    
    // 按floor分组
    floorAggregate = floorAggregate.group({
      _id: '$floor'
    });
    
    // 过滤掉null值
    floorAggregate = floorAggregate.match({
      _id: db.command.neq(null).and(db.command.neq(''))
    });
    
    // 排序
    floorAggregate = floorAggregate.sort({
      _id: 1
    });
    
    const floorsResult = await floorAggregate.end();
    
    console.log('✅ 聚合查询到的楼层数量:', floorsResult.list.length);
    console.log('✅ 楼层原始列表:', floorsResult.list);
    
    // 楼栋显示沿用数据库原名；纯数字补「号楼」。不按楼号推断校区。
    const buildingMap = buildBuildingMap(buildingsResult.list); // 显示名称 -> 原始值
    const floorSet = new Set();

    buildingMap.forEach((originalName, displayName) => {
      console.log('🔍 楼栋处理:', originalName, '->', displayName);
    });
    
    // 从聚合结果中提取楼层并添加"层"后缀
    floorsResult.list.forEach(item => {
      // 聚合查询的结果中，_id 就是 floor 的值
      const floor = item._id || item.floor;
      if (!floor) return;
      
      const floorDisplay = floor + '层';
      console.log('🔍 楼层处理:', floor, '->', floorDisplay);
      floorSet.add(floorDisplay);
    });
    
    // 🔥 获取班级选项
    const classSet = new Set();
    
    // 班级筛选选项获取逻辑
    if (teacherId && teacherInfo && teacherInfo.classes) {
      // 教师模式：使用当前教师的classes字段
      console.log('🔍 教师模式：使用教师classes字段，教师ID:', teacherInfo._id);
      console.log('🔍 教师classes字段内容:', teacherInfo.classes);
      
      // 以英文逗号为分隔符分割班级
      const classesArray = teacherInfo.classes.split(',').map(cls => cls.trim()).filter(cls => cls);
      console.log('🔍 分割后的班级数组:', classesArray);
      
      // 添加到班级集合中
      classesArray.forEach(className => {
        classSet.add(className);
      });
      
      console.log(`✅ 教师 ${teacherInfo._id} 的班级列表:`, Array.from(classSet));
    } else if (!teacherId) {
      // 管理员模式：读取所有教师的classes字段
      console.log('🔍 管理员模式：读取所有教师的classes字段');
      
      try {
        const teachersResult = await db.collection('users')
          .where({
            role: 'teacher'
          })
          .field({
            _id: true,
            name: true,
            classes: true
          })
          .get();
        
        console.log('🔍 查询到教师数量:', teachersResult.data.length);
        
        // 遍历所有教师，提取classes字段
        teachersResult.data.forEach(teacher => {
          if (teacher.classes) {
            // 以英文逗号为分隔符分割班级
            const classesArray = teacher.classes.split(',').map(cls => cls.trim()).filter(cls => cls);
            
            // 添加到班级集合中
            classesArray.forEach(className => {
              classSet.add(className);
            });
          }
        });
        
        console.log('✅ 管理员模式提取的所有班级列表:', Array.from(classSet));
      } catch (error) {
        console.error('❌ 管理员模式查询教师classes字段失败:', error);
      }
    }
    
    // 转换为排序数组
    const buildings = Array.from(buildingMap.keys()).sort();
    const floors = Array.from(floorSet).sort((a, b) => {
      // 按数字排序楼层
      const numA = parseInt(a.replace('层', ''));
      const numB = parseInt(b.replace('层', ''));
      return numA - numB;
    });
    const classes = Array.from(classSet).sort();
    
    // 创建楼栋映射对象
    const buildingMapping = {};
    buildingMap.forEach((originalName, displayName) => {
      buildingMapping[displayName] = originalName;
    });
    
    console.log('✅ 最终楼栋选项:', buildings);
    console.log('✅ 最终楼层选项:', floors);
    console.log('✅ 最终班级选项:', classes);
    console.log('✅ 楼栋映射关系:', buildingMapping);
    
    return {
      success: true,
      data: {
        buildings: buildings,
        floors: floors,
        classes: classes,
        buildingMapping: buildingMapping
      }
    };
    
  } catch (error) {
    console.error('获取寝室筛选选项失败:', error);
    return {
      success: false,
      message: '获取寝室筛选选项失败: ' + error.message
    };
  }
};
exports.main = require('./_shared/guard').protect('getDormitoryFilterOptions', cloud, exports.main);
