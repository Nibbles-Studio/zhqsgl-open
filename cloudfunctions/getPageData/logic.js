'use strict';

// 页面聚合入口只接受下面列出的业务动作。
// 不接受集合名、where 或任意查询，避免变成通用数据库代理。

const LIMITS = Object.freeze({
  dormitoryNumbers: 50,
  inspectionIds: 20,
  studentIds: 50,
  taskDormitories: 50,
  tagCheckPage: 20,
  tagCheckScan: 100,
  tagCheckBatch: 20,
  inspectionRecords: 50,
  members: 20,
  inChunk: 10,
  queryLimit: 50,
  maxSkip: 1000,
  idLength: 64,
  dormitoryLength: 40,
  studentIdLength: 40
});

const ACTIONS = Object.create(null);

function ok(data) {
  return { success: true, data: data };
}

function deny(code, message) {
  return { success: false, code: code, message: message };
}

function forbidden(message) {
  return deny('FORBIDDEN', message || '没有权限执行此操作');
}

function rowsOf(result) {
  return result && Array.isArray(result.data) ? result.data : [];
}

function chunk(list, size) {
  const output = [];
  for (let index = 0; index < list.length; index += size) {
    output.push(list.slice(index, index + size));
  }
  return output;
}

function uniqueStrings(value, maxCount, maxLength) {
  if (!Array.isArray(value)) return { ok: false };
  if (value.length > maxCount) return { ok: false, tooBig: true };
  const seen = new Set();
  const values = [];
  for (const item of value) {
    if (typeof item !== 'string' && typeof item !== 'number') return { ok: false };
    const text = String(item).trim();
    if (!text || text.length > maxLength) return { ok: false };
    if (seen.has(text)) continue;
    seen.add(text);
    values.push(text);
  }
  return { ok: true, values: values };
}

function textOf(value) {
  return typeof value === 'string' ? value : '';
}

function asTime(value) {
  if (value == null || value === '') return null;
  if (value instanceof Date) return value.toISOString();
  if (typeof value === 'string') return value;
  if (typeof value === 'number' && Number.isFinite(value)) return new Date(value).toISOString();
  if (value && typeof value === 'object') {
    if (value.$date != null) return asTime(value.$date);
    if (typeof value.toDate === 'function') {
      try {
        return asTime(value.toDate());
      } catch (error) {
        return null;
      }
    }
  }
  return null;
}

function flag(value) {
  return value === true || value === 'true' || value === 1 || value === '1';
}

function namesOf(value) {
  if (!Array.isArray(value)) return [];
  const names = [];
  for (const item of value) {
    if (typeof item === 'string' && item.trim()) names.push(item.trim());
    else if (item && typeof item === 'object') {
      const name = textOf(item.name) || textOf(item.realName);
      if (name) names.push(name);
    }
  }
  return names;
}

function cleanIssues(value) {
  if (!Array.isArray(value)) return [];
  const issues = [];
  for (const issue of value) {
    if (!issue || typeof issue !== 'object') continue;
    issues.push({
      name: textOf(issue.name),
      description: textOf(issue.description),
      severity: textOf(issue.severity)
    });
  }
  return issues;
}

function cleanPhotos(value) {
  if (!Array.isArray(value)) return [];
  const photos = [];
  for (const photo of value) {
    if (typeof photo === 'string' && photo) {
      photos.push(photo);
      continue;
    }
    if (!photo || typeof photo !== 'object') continue;
    const output = {};
    if (typeof photo.url === 'string' && photo.url) output.url = photo.url;
    if (typeof photo.fileID === 'string' && photo.fileID) output.fileID = photo.fileID;
    if (typeof photo.tempFilePath === 'string' && photo.tempFilePath) output.tempFilePath = photo.tempFilePath;
    if (Object.keys(output).length) photos.push(output);
  }
  return photos;
}

function plainScore(value) {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.length <= 16) return value;
  return null;
}

function actorId(actor) {
  return actor && actor._id ? String(actor._id) : '';
}

function sameRole(actor, role) {
  return !!actor && actor.role === role && !!actorId(actor);
}

function studentDormitory(actor) {
  const dormitory = textOf(actor && actor.dormitoryNumber) || textOf(actor && actor.dormitory);
  return dormitory.trim();
}

function identityIds(actor) {
  const ids = [];
  const seen = new Set();
  for (const key of ['_id', 'id', 'userId', 'studentId']) {
    const value = actor && actor[key] != null ? String(actor[key]).trim() : '';
    if (!value || value.length > LIMITS.idLength || seen.has(value)) continue;
    seen.add(value);
    ids.push(value);
  }
  return ids;
}

function managesDormitory(dormitory, teacherId) {
  if (!dormitory || !teacherId) return false;
  if (String(dormitory.teacherId || '') === teacherId) return true;
  const teachers = Array.isArray(dormitory.teachers) ? dormitory.teachers : [];
  return teachers.some((item) => {
    if (typeof item === 'string') return item === teacherId;
    return !!item && String(item.teacherId || '') === teacherId;
  });
}

function teacherQuery(db, teacherId) {
  return db.command.or([
    { 'teachers.teacherId': teacherId },
    { teacherId: teacherId }
  ]);
}

async function findManagedDormitory(db, teacherId, dormitoryNumber) {
  const result = await db.collection('dormitories').where({
    dormitoryNumber: dormitoryNumber
  }).limit(LIMITS.inChunk).get();
  return rowsOf(result).find((row) => managesDormitory(row, teacherId)) || null;
}

function memberOf(member) {
  if (!member || typeof member !== 'object') return null;
  const name = textOf(member.name) || textOf(member.realName) || '未知姓名';
  return {
    id: textOf(member.id) || textOf(member._id),
    name: name,
    studentId: textOf(member.studentId) || textOf(member.student_id),
    className: textOf(member.className) || textOf(member.class) || textOf(member.class_name),
    isLeader: flag(member.isLeader) || flag(member.is_leader),
    isPartyMember: flag(member.isPartyMember) || flag(member.is_party_member),
    isCadre: flag(member.isCadre) || flag(member.is_cadre)
  };
}

function rectificationOf(row) {
  const issues = cleanIssues(row.issues);
  return {
    _id: row._id,
    inspectionId: row.inspectionId,
    dormitoryNumber: textOf(row.dormitoryNumber),
    buildingName: textOf(row.buildingName),
    studentNames: namesOf(row.studentNames),
    inspectionTime: asTime(row.inspectionTime),
    inspector: textOf(row.inspector),
    status: textOf(row.status),
    totalScore: plainScore(row.totalScore),
    scoreLevel: textOf(row.scoreLevel),
    scoreLevelText: textOf(row.scoreLevelText),
    issues: issues,
    issueCount: typeof row.issueCount === 'number' ? row.issueCount : issues.length,
    photos: cleanPhotos(row.photos),
    overallNotes: textOf(row.overallNotes),
    deadline: asTime(row.deadline),
    description: textOf(row.description),
    rectificationPhotos: cleanPhotos(row.rectificationPhotos),
    submittedAt: asTime(row.submittedAt),
    reviewStatus: textOf(row.reviewStatus),
    reviewNotes: textOf(row.reviewNotes) || textOf(row.notes),
    reviewedAt: asTime(row.reviewedAt),
    reviewerName: textOf(row.reviewerName),
    createdAt: asTime(row.createdAt),
    rectificationTime: asTime(row.rectificationTime),
    rectificationContent: textOf(row.rectificationContent) || textOf(row.content),
    content: textOf(row.content),
    notes: textOf(row.notes)
  };
}

function timeValue(value) {
  const text = asTime(value);
  if (!text) return 0;
  const parsed = Date.parse(text);
  return Number.isFinite(parsed) ? parsed : 0;
}

function inspectionRecordOf(row) {
  return {
    _id: row._id,
    inspectionTime: asTime(row.inspectionTime),
    inspector: textOf(row.inspector),
    inspectorName: textOf(row.inspectorName),
    issues: cleanIssues(row.issues),
    studentNames: namesOf(row.studentNames),
    status: textOf(row.status),
    type: textOf(row.type),
    rectificationStatus: row.rectificationStatus === true
  };
}

function readSkip(event) {
  const source = event || {};
  if (source.skip != null && source.skip !== '') {
    const skip = Number(source.skip);
    if (!Number.isInteger(skip) || skip < 0 || skip > LIMITS.maxSkip) return { error: true };
    return { skip: skip };
  }
  if (source.page != null && source.page !== '') {
    const page = Number(source.page);
    if (!Number.isInteger(page) || page < 1 || (page - 1) * LIMITS.tagCheckPage > LIMITS.maxSkip) {
      return { error: true };
    }
    return { skip: (page - 1) * LIMITS.tagCheckPage };
  }
  return { skip: 0 };
}

function singleDormitory(event) {
  const value = event ? event.dormitoryNumber : '';
  if (typeof value !== 'string' && typeof value !== 'number') return '';
  const text = String(value).trim();
  if (!text || text.length > LIMITS.dormitoryLength) return '';
  return text;
}

async function studentTaskStatus(db, event, actor) {
  if (!sameRole(actor, 'student')) return forbidden();
  const parsed = uniqueStrings(event.dormitoryNumbers, LIMITS.taskDormitories, LIMITS.dormitoryLength);
  if (!parsed.ok) return forbidden(parsed.tooBig ? '查询范围不正确' : '查询范围不正确');
  const wanted = new Set(parsed.values);
  const tasks = [];
  const seen = new Set();
  for (const studentId of identityIds(actor)) {
    for (const part of chunk(parsed.values, LIMITS.inChunk)) {
      const result = await db.collection('inspection_stu').where({
        studentId: studentId,
        dormitoryNumber: db.command.in(part)
      }).limit(LIMITS.queryLimit).get();
      for (const row of rowsOf(result)) {
        const dormitoryNumber = String(row.dormitoryNumber || '');
        if (!wanted.has(dormitoryNumber)) continue;
        if (String(row.studentId || '') !== studentId) continue;
        const key = String(row._id || '') + ':' + dormitoryNumber + ':' + textOf(row.status);
        if (seen.has(key)) continue;
        seen.add(key);
        tasks.push({
          dormitoryNumber: dormitoryNumber,
          status: textOf(row.status)
        });
      }
    }
  }
  return ok({ tasks: tasks });
}

async function teacherDormitoryTags(db, event, actor) {
  if (!sameRole(actor, 'teacher')) return forbidden();
  const teacherId = actorId(actor);
  const parsed = uniqueStrings(event.dormitoryNumbers, LIMITS.dormitoryNumbers, LIMITS.dormitoryLength);
  if (!parsed.ok) return forbidden('查询范围不正确');
  const records = [];
  for (const part of chunk(parsed.values, LIMITS.inChunk)) {
    const result = await db.collection('dormitory_tag_records').where({
      teacherId: teacherId,
      dormitoryNumber: db.command.in(part)
    }).limit(LIMITS.queryLimit).get();
    for (const row of rowsOf(result)) {
      if (String(row.teacherId || '') !== teacherId) continue;
      if (!parsed.values.includes(String(row.dormitoryNumber || ''))) continue;
      const tags = Array.isArray(row.tags) ? row.tags : [];
      records.push({
        dormitoryNumber: String(row.dormitoryNumber),
        tags: tags.filter((tag) => tag && typeof tag === 'object').map((tag) => ({
          name: textOf(tag.name),
          type: textOf(tag.type),
          description: textOf(tag.description)
        })).filter((tag) => tag.name)
      });
    }
  }
  return ok({ records: records });
}

async function teacherOwnsInspection(db, inspection, teacherId, dormCache) {
  if (!inspection) return false;
  if (String(inspection.inspectorId || '') === teacherId) return true;
  if (String(inspection.teacherId || '') === teacherId) return true;
  const dormitoryNumber = String(inspection.dormitoryNumber || '');
  if (!dormitoryNumber) return false;
  if (!dormCache.has(dormitoryNumber)) {
    dormCache.set(dormitoryNumber, await findManagedDormitory(db, teacherId, dormitoryNumber));
  }
  return !!dormCache.get(dormitoryNumber);
}

async function teacherInspectionRectifications(db, event, actor) {
  if (!sameRole(actor, 'teacher')) return forbidden();
  const teacherId = actorId(actor);
  const parsed = uniqueStrings(event.inspectionIds, LIMITS.inspectionIds, LIMITS.idLength);
  if (!parsed.ok) return forbidden('查询范围不正确');
  const inspections = [];
  for (const part of chunk(parsed.values, LIMITS.inChunk)) {
    const result = await db.collection('inspections').where({
      _id: db.command.in(part)
    }).limit(LIMITS.inChunk).get();
    inspections.push(...rowsOf(result));
  }
  const dormCache = new Map();
  const allowed = [];
  for (const inspection of inspections) {
    if (!parsed.values.includes(String(inspection._id || ''))) continue;
    if (await teacherOwnsInspection(db, inspection, teacherId, dormCache)) {
      allowed.push(String(inspection._id));
    }
  }
  const rectifications = [];
  for (const part of chunk(allowed, LIMITS.inChunk)) {
    if (!part.length) continue;
    const result = await db.collection('rectifications').where({
      inspectionId: db.command.in(part)
    }).limit(LIMITS.queryLimit).get();
    for (const row of rowsOf(result)) {
      if (!allowed.includes(String(row.inspectionId || ''))) continue;
      rectifications.push(rectificationOf(row));
    }
  }
  rectifications.sort((left, right) => timeValue(right.createdAt) - timeValue(left.createdAt));
  return ok({ rectifications: rectifications.slice(0, LIMITS.queryLimit) });
}

function tagNamesOf(records) {
  const names = new Set();
  for (const record of records || []) {
    const tags = Array.isArray(record.tags) ? record.tags : [];
    for (const tag of tags) {
      if (tag && tag.name) names.add(String(tag.name));
    }
  }
  return names;
}

async function tagRecordsFor(db, teacherId, dormitoryNumbers) {
  const grouped = new Map();
  for (const part of chunk(dormitoryNumbers, LIMITS.inChunk)) {
    const result = await db.collection('dormitory_tag_records').where({
      teacherId: teacherId,
      dormitoryNumber: db.command.in(part)
    }).limit(LIMITS.queryLimit).get();
    for (const row of rowsOf(result)) {
      if (String(row.teacherId || '') !== teacherId) continue;
      const key = String(row.dormitoryNumber || '');
      const list = grouped.get(key) || [];
      list.push(row);
      grouped.set(key, list);
    }
  }
  return grouped;
}

async function teacherTagCheck(db, event, actor) {
  if (!sameRole(actor, 'teacher')) return forbidden();
  const teacherId = actorId(actor);
  const window = readSkip(event);
  if (window.error) return forbidden('查询范围不正确');
  let cursor = window.skip;
  let read = 0;
  let exhausted = false;
  const qualified = [];
  while (qualified.length < LIMITS.tagCheckPage && read < LIMITS.tagCheckScan && cursor <= LIMITS.maxSkip) {
    const batch = Math.min(LIMITS.tagCheckBatch, LIMITS.tagCheckScan - read, LIMITS.maxSkip - cursor + 1);
    if (batch <= 0) {
      exhausted = true;
      break;
    }
    const result = await db.collection('dormitories').where(teacherQuery(db, teacherId)).skip(cursor).limit(batch).get();
    const raw = rowsOf(result);
    if (!raw.length) {
      exhausted = true;
      break;
    }
    const flaggedNumbers = [];
    for (const dormitory of raw) {
      if (!managesDormitory(dormitory, teacherId) || !dormitory.dormitoryNumber) continue;
      const students = Array.isArray(dormitory.students) ? dormitory.students : [];
      const hasPartyMember = students.some((student) => flag(student && student.isPartyMember));
      const hasCadre = students.some((student) => flag(student && student.isCadre));
      if (hasPartyMember || hasCadre) flaggedNumbers.push(String(dormitory.dormitoryNumber));
    }
    const tagMap = await tagRecordsFor(db, teacherId, flaggedNumbers);
    let consumedAll = true;
    for (const dormitory of raw) {
      if (qualified.length >= LIMITS.tagCheckPage || read >= LIMITS.tagCheckScan) {
        consumedAll = false;
        break;
      }
      read += 1;
      cursor += 1;
      if (!managesDormitory(dormitory, teacherId) || !dormitory.dormitoryNumber) continue;
      const students = Array.isArray(dormitory.students) ? dormitory.students : [];
      const hasPartyMember = students.some((student) => flag(student && student.isPartyMember));
      const hasCadre = students.some((student) => flag(student && student.isCadre));
      if (!hasPartyMember && !hasCadre) continue;
      const dormitoryNumber = String(dormitory.dormitoryNumber);
      const names = tagNamesOf(tagMap.get(dormitoryNumber));
      const needsPartyTag = hasPartyMember && !names.has('党员寝室');
      const needsCadreTag = hasCadre && !names.has('学生干部寝室');
      if (!needsPartyTag && !needsCadreTag) continue;
      qualified.push({
        dormitoryNumber: dormitoryNumber,
        hasPartyMember: needsPartyTag,
        hasCadre: needsCadreTag,
        selected: false
      });
    }
    if (consumedAll && raw.length < batch) exhausted = true;
    if (exhausted) break;
  }
  if (cursor > LIMITS.maxSkip) exhausted = true;
  return ok({
    dormitories: qualified,
    nextSkip: cursor,
    hasMore: !exhausted
  });
}

async function teacherDormitoryMembers(db, event, actor) {
  if (!sameRole(actor, 'teacher')) return forbidden();
  const dormitoryNumber = singleDormitory(event);
  if (!dormitoryNumber) return forbidden('查询范围不正确');
  const dormitory = await findManagedDormitory(db, actorId(actor), dormitoryNumber);
  if (!dormitory) return forbidden();
  let members = [];
  for (const key of ['students', 'members', 'studentsDetail', 'memberList']) {
    if (Array.isArray(dormitory[key]) && dormitory[key].length) {
      members = dormitory[key];
      break;
    }
  }
  if (!members.length) {
    const result = await db.collection('users').where({
      dormitoryNumber: dormitoryNumber,
      role: 'student'
    }).limit(LIMITS.members).get();
    members = rowsOf(result).filter((row) => {
      return row.role === 'student' && String(row.dormitoryNumber || '') === dormitoryNumber;
    });
  }
  return ok({
    members: members.slice(0, LIMITS.members).map(memberOf).filter(Boolean)
  });
}

async function teacherDormitoryInspections(db, event, actor) {
  if (!sameRole(actor, 'teacher')) return forbidden();
  const dormitoryNumber = singleDormitory(event);
  if (!dormitoryNumber) return forbidden('查询范围不正确');
  const dormitory = await findManagedDormitory(db, actorId(actor), dormitoryNumber);
  if (!dormitory) return forbidden();
  const studentNames = namesOf(dormitory.students);
  const result = await db.collection('inspections').where({
    dormitoryNumber: dormitoryNumber
  }).orderBy('inspectionTime', 'desc').limit(LIMITS.inspectionRecords).get();
  const nameSet = new Set(studentNames);
  const records = [];
  for (const row of rowsOf(result)) {
    if (String(row.dormitoryNumber || '') !== dormitoryNumber) continue;
    const recordNames = namesOf(row.studentNames);
    if (!recordNames.length || !recordNames.some((name) => nameSet.has(name))) continue;
    records.push(inspectionRecordOf(row));
  }
  return ok({
    studentNames: studentNames,
    records: records
  });
}

async function loadInspection(db, inspectionId) {
  const result = await db.collection('inspections').where({
    _id: inspectionId
  }).limit(1).get();
  const rows = rowsOf(result).filter((row) => String(row._id || '') === inspectionId);
  return rows[0] || null;
}

async function studentInspectionRectification(db, event, actor) {
  if (!sameRole(actor, 'student')) return forbidden();
  const dormitoryNumber = studentDormitory(actor);
  const inspectionId = event && (typeof event.inspectionId === 'string' || typeof event.inspectionId === 'number')
    ? String(event.inspectionId).trim()
    : '';
  if (!dormitoryNumber || !inspectionId || inspectionId.length > LIMITS.idLength) return forbidden();
  const inspection = await loadInspection(db, inspectionId);
  if (!inspection || String(inspection.dormitoryNumber || '') !== dormitoryNumber) return forbidden();
  const result = await db.collection('rectifications').where({
    inspectionId: inspectionId
  }).limit(LIMITS.inChunk).get();
  const matches = rowsOf(result).filter((row) => String(row.inspectionId || '') === inspectionId);
  matches.sort((left, right) => timeValue(right.createdAt) - timeValue(left.createdAt));
  return ok({
    rectification: matches.length ? rectificationOf(matches[0]) : null
  });
}

async function adminResolveStudents(db, event, actor) {
  if (!sameRole(actor, 'admin')) return forbidden();
  const parsed = uniqueStrings(event.studentIds, LIMITS.studentIds, LIMITS.studentIdLength);
  if (!parsed.ok) return forbidden('查询范围不正确');
  const students = [];
  const seen = new Set();
  for (const part of chunk(parsed.values, LIMITS.inChunk)) {
    const result = await db.collection('users').where({
      role: 'student',
      studentId: db.command.in(part)
    }).limit(LIMITS.inChunk).get();
    for (const row of rowsOf(result)) {
      const studentId = String(row.studentId || '');
      if (row.role !== 'student' || !parsed.values.includes(studentId) || !row._id) continue;
      if (seen.has(String(row._id))) continue;
      seen.add(String(row._id));
      students.push({
        _id: String(row._id),
        studentId: studentId,
        name: textOf(row.name),
        realName: textOf(row.realName)
      });
    }
  }
  return ok({ students: students });
}

ACTIONS.studentTaskStatus = studentTaskStatus;
ACTIONS.teacherDormitoryTags = teacherDormitoryTags;
ACTIONS.teacherInspectionRectifications = teacherInspectionRectifications;
ACTIONS.teacherTagCheck = teacherTagCheck;
ACTIONS.teacherDormitoryMembers = teacherDormitoryMembers;
ACTIONS.teacherDormitoryInspections = teacherDormitoryInspections;
ACTIONS.studentInspectionRectification = studentInspectionRectification;
ACTIONS.adminResolveStudents = adminResolveStudents;

const PROXY_KEYS = ['collection', 'where', 'query', 'doc', 'aggregate', 'command'];

function hasProxyKey(event) {
  if (!event || typeof event !== 'object') return false;
  return PROXY_KEYS.some((key) => Object.prototype.hasOwnProperty.call(event, key));
}

async function handlePageData(db, event, actor) {
  if (!actor || !actor._id) return deny('UNAUTHENTICATED', '请先登录');
  if (actor.mustChangePassword === true) return deny('PASSWORD_CHANGE_REQUIRED', '请先修改密码');
  if (!db || typeof db.collection !== 'function' || !db.command) {
    return { success: false, message: '操作失败' };
  }
  const source = event && typeof event === 'object' ? event : {};
  if (hasProxyKey(source)) return forbidden();
  const action = typeof source.action === 'string' ? source.action : '';
  const handler = Object.prototype.hasOwnProperty.call(ACTIONS, action) ? ACTIONS[action] : null;
  if (!handler) return forbidden();
  try {
    return await handler(db, source, actor);
  } catch (error) {
    return { success: false, message: '操作失败' };
  }
}

module.exports = {
  LIMITS,
  ACTIONS,
  handlePageData
};
