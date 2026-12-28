'use strict';

// 归属判断只认数据库里的真实关联。客户端传来的角色、openid 和 id 列表不能单独授权。

const ID_FIELDS = ['studentId', 'teacherId', 'phone', 'id', 'userId', 'employeeId'];
const ROOM_FIELDS = ['dormitoryNumber', 'dormitoryId', 'roomNumber'];

function text(value) {
  if (typeof value === 'string') return value.trim();
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return '';
}

function isPlainObject(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function clonePlain(value, depth = 0) {
  if (depth > 6) return null;
  if (value == null) return value;
  if (typeof value === 'string') return value.length > 8000 ? null : value;
  if (typeof value === 'boolean') return value;
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (Array.isArray(value)) {
    if (value.length > 200) return null;
    return value.map((item) => clonePlain(item, depth + 1));
  }
  if (!isPlainObject(value)) return null;
  const output = {};
  for (const key of Object.keys(value)) {
    if (key === '__proto__' || key === 'constructor' || key === 'prototype') continue;
    output[key] = clonePlain(value[key], depth + 1);
  }
  return output;
}

function actorAliases(actor) {
  const values = [
    actor && actor._id,
    actor && actor.id,
    actor && actor.userId,
    actor && actor.studentId,
    actor && actor.teacherId,
    actor && actor.employeeId,
    actor && actor.phone
  ];
  return [...new Set(values.map(text).filter(Boolean))];
}

function referencesActor(value, actor) {
  if (Array.isArray(value)) return value.some((item) => referencesActor(item, actor));
  if (isPlainObject(value)) {
    return ['_id', 'id', 'userId', 'teacherId', 'studentId', 'employeeId']
      .some((key) => referencesActor(value[key], actor));
  }
  const raw = text(value);
  return Boolean(raw) && actorAliases(actor).includes(raw);
}

function sameDocument(left, right) {
  return Boolean(text(left && left._id)) && text(left._id) === text(right && right._id);
}

function databaseOf(cloud) {
  try {
    if (!cloud || typeof cloud.database !== 'function') return null;
    const db = cloud.database();
    if (!db || typeof db.collection !== 'function') return null;
    return db;
  } catch (error) {
    return null;
  }
}

async function getDoc(db, name, id) {
  const key = text(id);
  if (!db || !key || key.length > 128) return null;
  try {
    const result = await db.collection(name).doc(key).get();
    const data = result && result.data;
    if (!data || Array.isArray(data) || typeof data !== 'object') return null;
    if (!data._id) data._id = key;
    return data;
  } catch (error) {
    return null;
  }
}

async function whereEqual(db, name, query) {
  if (!db || !isPlainObject(query)) return [];
  try {
    const result = await db.collection(name).where(query).get();
    return result && Array.isArray(result.data) ? result.data : [];
  } catch (error) {
    return [];
  }
}

function ownsIdentifier(user, field, id) {
  if (!user || text(user[field]) !== id) return false;
  // 学生文档的 teacherId 是辅导员外键，工号相同不能把学生当成那位教师。
  if (field === 'teacherId') return user.role === 'teacher';
  if (field === 'studentId') return user.role === 'student';
  if (field === 'employeeId') return user.role === 'teacher' || user.role === 'admin';
  return true;
}

async function loadUser(db, raw) {
  const id = text(raw);
  if (!id || id.length > 128) return null;
  const byDoc = await getDoc(db, 'users', id);
  if (byDoc) return byDoc;
  let found = null;
  for (const field of ID_FIELDS) {
    const rows = await whereEqual(db, 'users', { [field]: id });
    const matched = rows.filter((row) => ownsIdentifier(row, field, id));
    if (matched.length > 1) return null;
    if (matched.length === 1) {
      if (found && !sameDocument(found, matched[0])) return null;
      found = matched[0];
    }
  }
  return found;
}

async function loadDorms(db, raw) {
  const id = text(raw);
  if (!db || !id || id.length > 64) return [];
  const rows = [];
  const seen = new Set();
  function add(row) {
    if (!row || !row._id || seen.has(row._id)) return;
    seen.add(row._id);
    rows.push(row);
  }
  add(await getDoc(db, 'dormitories', id));
  for (const field of ROOM_FIELDS) {
    const matched = await whereEqual(db, 'dormitories', { [field]: id });
    matched.forEach(add);
  }
  if (id.startsWith('dorm_')) {
    const matched = await whereEqual(db, 'dormitories', { dormitoryNumber: id.slice(5) });
    matched.forEach(add);
  }
  return rows;
}

function teacherOwnsDorm(actor, dorm) {
  if (!actor || actor.role !== 'teacher' || !dorm) return false;
  if (referencesActor(dorm.teacherId, actor) || referencesActor(dorm.counselorId, actor)) return true;
  return Array.isArray(dorm.teachers) && dorm.teachers.some((item) => referencesActor(item, actor));
}

function teacherOwnsStudent(actor, student) {
  if (!actor || actor.role !== 'teacher' || !student || student.role !== 'student') return false;
  return referencesActor(student.teacherId, actor) || referencesActor(student.counselorId, actor);
}

function studentBuilding(actor) {
  return text(actor && (actor.building || actor.buildingName || actor.buildingNumber));
}

function buildingsConflict(actor, building) {
  const own = studentBuilding(actor);
  const other = text(building);
  return Boolean(own && other && own !== other);
}

function studentOwnsDorm(actor, dorm) {
  if (!actor || actor.role !== 'student' || !dorm) return false;
  if (buildingsConflict(actor, dorm.building || dorm.buildingName || dorm.buildingNumber)) return false;
  const rooms = [actor.dormitoryNumber, actor.dormitory, actor.roomNumber].map(text).filter(Boolean);
  const ids = [actor.dormitoryId].map(text).filter(Boolean);
  const dormRooms = [dorm.dormitoryNumber, dorm.dormitoryId, dorm.roomNumber].map(text).filter(Boolean);
  const dormIds = [dorm._id, dorm.dormitoryId].map(text).filter(Boolean);
  return rooms.some((room) => dormRooms.includes(room)) || ids.some((id) => dormIds.includes(id));
}

function studentRoom(actor) {
  return text(actor && (actor.dormitoryNumber || actor.dormitory || actor.roomNumber));
}

async function teacherCanSeeRoom(db, actor, roomKey) {
  if (!actor || actor.role !== 'teacher') return false;
  const dorms = await loadDorms(db, roomKey);
  if (dorms.length && dorms.every((dorm) => teacherOwnsDorm(actor, dorm))) return true;
  if (dorms.some((dorm) => teacherOwnsDorm(actor, dorm)) && dorms.some((dorm) => !teacherOwnsDorm(actor, dorm))) {
    return false;
  }
  const numbers = new Set(dorms.map((dorm) => text(dorm.dormitoryNumber)).filter(Boolean));
  const key = text(roomKey);
  if (key && !key.startsWith('dorm_')) numbers.add(key);
  for (const number of numbers) {
    const students = await whereEqual(db, 'users', { dormitoryNumber: number, role: 'student' });
    if (students.length && students.every((student) => teacherOwnsStudent(actor, student))) return true;
  }
  return false;
}

async function teacherCanSeeStudent(db, actor, student) {
  if (teacherOwnsStudent(actor, student)) return true;
  const room = text(student && (student.dormitoryNumber || student.dormitoryId));
  if (!room) return false;
  return teacherCanSeeRoom(db, actor, room);
}

async function studentCanSeeRoom(db, actor, roomKey) {
  if (!actor || actor.role !== 'student') return false;
  const assigned = studentRoom(actor);
  if (!assigned) return false;
  const key = text(roomKey);
  if (!key) return false;
  if ((key === assigned || key === text(actor.dormitoryId)) && !buildingsConflict(actor, '')) return true;
  const dorms = await loadDorms(db, key);
  return dorms.length > 0 && dorms.every((dorm) => studentOwnsDorm(actor, dorm));
}

async function tasksForStudent(db, actor) {
  const keys = [...new Set([text(actor && actor._id), text(actor && actor.studentId)].filter(Boolean))];
  const groups = await Promise.all(keys.map((key) => whereEqual(db, 'inspection_stu', { studentId: key })));
  const seen = new Set();
  const tasks = [];
  for (const row of groups.flat()) {
    if (!row || !row._id || seen.has(row._id)) continue;
    seen.add(row._id);
    tasks.push(row);
  }
  return tasks;
}

function taskMatchesRoom(task, room) {
  return text(task && task.dormitoryNumber) === text(room);
}

async function studentHasTask(db, actor, room, statuses) {
  const tasks = await tasksForStudent(db, actor);
  return tasks.some((task) => {
    if (!taskMatchesRoom(task, room)) return false;
    if (!statuses) return task.status !== 'revoked';
    return statuses.includes(task.status);
  });
}

function inspectionRoom(doc) {
  if (!doc) return '';
  return text(doc.dormitoryNumber) || text(doc.roomNumber) || text(doc.dormitoryId) || text(doc.dormitory);
}

async function canReadInspection(db, actor, doc) {
  if (!doc || !actor) return false;
  if (actor.role === 'admin') return true;
  const room = inspectionRoom(doc);
  if (!room) return false;
  if (actor.role === 'teacher') return teacherCanSeeRoom(db, actor, room);
  if (actor.role === 'student') {
    if (await studentCanSeeRoom(db, actor, room)) return true;
    return studentHasTask(db, actor, room);
  }
  return false;
}

async function loadInspection(db, id) {
  const inspection = await getDoc(db, 'inspections', id);
  if (inspection) return inspection;
  return getDoc(db, 'inspection_reports', id);
}

function usableActor(actor) {
  if (!actor || typeof actor !== 'object') return false;
  if (!text(actor._id) || text(actor._id).length > 128) return false;
  if (!['admin', 'teacher', 'student'].includes(actor.role)) return false;
  if (actor.mustChangePassword === true) return false;
  const status = text(actor.status);
  return status === 'active' || status.toLowerCase() === 'active' || status === '正常';
}

function foreignIdentity(event, actor, keys) {
  if (!event) return false;
  return keys.some((key) => {
    const value = text(event[key]);
    return Boolean(value) && !referencesActor(value, actor);
  });
}

function boundedPage(event, sizeKey, fallback, max) {
  const page = Number(event && event.page);
  const size = Number(event && event[sizeKey]);
  return {
    page: Number.isInteger(page) && page >= 1 && page <= 10000 ? page : 1,
    [sizeKey]: Number.isInteger(size) && size >= 1 ? Math.min(size, max) : fallback
  };
}

function keyword(value, max = 40) {
  const raw = text(value);
  if (!raw) return '';
  if (raw.length > max) return null;
  if (!/^[\w\u4e00-\u9fa5 .#-]+$/.test(raw)) return null;
  return raw;
}

module.exports = {
  text,
  isPlainObject,
  clonePlain,
  actorAliases,
  referencesActor,
  databaseOf,
  getDoc,
  whereEqual,
  loadUser,
  loadDorms,
  teacherOwnsDorm,
  teacherOwnsStudent,
  teacherCanSeeRoom,
  teacherCanSeeStudent,
  studentCanSeeRoom,
  studentOwnsDorm,
  studentRoom,
  studentBuilding,
  buildingsConflict,
  tasksForStudent,
  studentHasTask,
  inspectionRoom,
  canReadInspection,
  loadInspection,
  usableActor,
  foreignIdentity,
  boundedPage,
  keyword
};
