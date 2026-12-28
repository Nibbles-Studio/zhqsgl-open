// 清理当前教师名下已经没有本人学生的寝室标记。客户端传入的教师编号不参与授权。
const cloud = require('wx-server-sdk');

cloud.init({
  env: cloud.DYNAMIC_CURRENT_ENV
});

const db = cloud.database();

function text(value) {
  if (typeof value === 'string') return value.trim();
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return '';
}

function aliasesOf(actor) {
  return [...new Set([
    actor && actor._id,
    actor && actor.id,
    actor && actor.userId,
    actor && actor.teacherId,
    actor && actor.employeeId,
    actor && actor.phone
  ].map(text).filter(Boolean))];
}

function same(value, aliases) {
  if (Array.isArray(value)) return value.some((item) => same(item, aliases));
  if (value && typeof value === 'object') {
    return ['teacherId', '_id', 'id', 'userId', 'employeeId', 'counselorId']
      .some((key) => same(value[key], aliases));
  }
  const raw = text(value);
  return Boolean(raw) && aliases.includes(raw);
}

function buildings(row) {
  return [row && row.building, row && row.buildingName, row && row.buildingNumber]
    .map(text)
    .filter(Boolean);
}

function ownsDorm(actor, dorm, aliases) {
  if (!actor || actor.role !== 'teacher' || !dorm) return false;
  if (same(dorm.teacherId, aliases) || same(dorm.counselorId, aliases)) return true;
  return Array.isArray(dorm.teachers) && dorm.teachers.some((item) => same(item, aliases));
}

function roomInScope(tag, dorms, actor, aliases) {
  const room = text(tag && tag.dormitoryNumber);
  const matched = (dorms || []).filter((dorm) => text(dorm && dorm.dormitoryNumber) === room);
  if (!matched.length) return true;
  const owned = matched.filter((dorm) => ownsDorm(actor, dorm, aliases));
  if (!owned.length) return false;
  const tagBuildings = buildings(tag);
  if (owned.length !== matched.length) {
    if (!tagBuildings.length) return false;
    return owned.some((dorm) => buildings(dorm).some((item) => tagBuildings.includes(item)));
  }
  if (!tagBuildings.length) return true;
  return owned.some((dorm) => {
    const values = buildings(dorm);
    return !values.length || values.some((item) => tagBuildings.includes(item));
  });
}

async function collect(name, query) {
  if (!query || typeof query !== 'object' || !Object.keys(query).length) {
    return { rows: [], complete: false };
  }
  const rows = [];
  for (let page = 0; page < 20; page += 1) {
    const result = await db.collection(name).where(query).skip(page * 100).limit(100).get();
    const data = result && Array.isArray(result.data) ? result.data : [];
    rows.push(...data);
    if (data.length < 100) return { rows, complete: true };
  }
  return { rows, complete: false };
}

exports.main = async (event, context, actor) => {
  if (!actor || actor.role !== 'teacher' || !text(actor._id)) {
    return { success: false, message: '没有权限执行此操作' };
  }
  const aliases = aliasesOf(actor);
  if (!aliases.length) {
    return { success: false, message: '没有权限执行此操作' };
  }

  try {
    const command = db.command;
    if (!command || typeof command.in !== 'function') {
      return { success: false, message: '清理空寝室标记失败' };
    }
    const tags = await collect('dormitory_tag_records', { teacherId: command.in(aliases) });
    const ownTags = tags.rows.filter((tag) => tag && tag._id && same(tag.teacherId, aliases));
    if (!ownTags.length) {
      return { success: true, message: '没有找到寝室标记', deletedCount: 0 };
    }

    const rooms = [...new Set(ownTags.map((tag) => text(tag.dormitoryNumber)).filter(Boolean))];
    const roomState = new Map();
    for (const room of rooms) {
      const dorms = await collect('dormitories', { dormitoryNumber: room });
      const students = await collect('users', {
        dormitoryNumber: room,
        role: 'student',
        teacherId: command.in(aliases)
      });
      const counselors = await collect('users', {
        dormitoryNumber: room,
        role: 'student',
        counselorId: command.in(aliases)
      });
      roomState.set(room, { dorms, students, counselors });
    }

    let deletedCount = 0;
    for (const tag of ownTags) {
      const room = text(tag.dormitoryNumber);
      const state = roomState.get(room);
      if (!state || !state.dorms.complete || !state.students.complete || !state.counselors.complete) continue;
      if (state.students.rows.length || state.counselors.rows.length) continue;
      if (!roomInScope(tag, state.dorms.rows, actor, aliases)) continue;
      try {
        await db.collection('dormitory_tag_records').doc(tag._id).remove();
        deletedCount += 1;
      } catch (removeError) {
        // 单条删除失败时保留其余标记，不改为无过滤删除。
      }
    }

    return {
      success: true,
      message: deletedCount ? `清理完成，删除了 ${deletedCount} 个空寝室标记` : '没有发现空寝室标记',
      deletedCount
    };
  } catch (error) {
    return { success: false, message: '清理空寝室标记失败' };
  }
};
exports.main = require('./_shared/guard').protect('cleanEmptyDormitoryTags', cloud, exports.main);
