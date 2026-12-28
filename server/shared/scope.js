'use strict';

const roles = require('./roles');
const access = require('./scope-access');
const schoolConfig = require('./school-config');

const PROFILE_FIELDS = [
  'name', 'realName', 'username', 'nickname', 'phone', 'email',
  'gender', 'avatar', 'avatarUrl', 'bio', 'position'
];
const SETTING_FIELDS = ['notificationEnabled', 'soundAlert', 'vibrationAlert'];
const IDENTITY_STATUSES = new Set(['party', 'cadre', 'leader', 'zlx']);
const USER_ROLES = new Set(['admin', 'teacher', 'student']);
const USER_STATUSES = new Set([
  'active', '正常', 'inactive', 'disabled', '未激活', 'pending',
  '禁用', 'locked', '锁定', 'deleted', '删除', '停用'
]);
const ADMIN_USER_FIELDS = [
  'name', 'phone', 'email', 'department', 'college', 'major', 'grade', 'class',
  'className', 'dormitoryNumber', 'building', 'role', 'status', 'gender',
  'enrollmentYear', 'identity', 'isPartyMember', 'isCadre', 'isLeader', 'isZlx',
  'tags', 'studentId', 'teacherId', 'classes'
];
const ADD_USER_FIELDS = [
  'name', 'phone', 'role', 'studentId', 'teacherId', 'teacherName', 'department',
  'college', 'gender', 'dormitoryNumber', 'dormitory', 'className', 'class',
  'enrollmentYear', 'identity', 'isPartyMember', 'isCadre', 'isZlx', 'isLeader',
  'title', 'classes', 'buildings', 'workTime', 'remark'
];
const SEMESTER_COLLECTIONS = new Set(['inspection_stu', 'inspections', 'rectifications', 'problems']);
const MAX_BATCH = 100;

function deny() {
  return null;
}

function actorId(actor) {
  return access.text(actor && actor._id);
}

function eventOf(event) {
  return access.clonePlain(access.isPlainObject(event) ? event : null);
}

// clonePlain 会丢掉超过 8000 字的字符串。只有权限校验之后、并且真正用 fileArgs 读取文件内容的导入，才把表格 base64 放回去。
const FILE_CONTENT_IMPORTS = new Set(['batchImportUsers', 'parseExcelFile']);

function eventForScope(name, event) {
  const source = eventOf(event);
  if (!FILE_CONTENT_IMPORTS.has(name)) return source;
  if (!access.isPlainObject(event) || typeof event.fileData !== 'string' || event.fileData.length <= 8000) {
    return source;
  }
  if (!source || event.fileData.length > 8000000) return null;
  source.fileData = event.fileData;
  return source;
}

function shortText(value, max) {
  if (value == null || value === '') return '';
  if (typeof value !== 'string' && typeof value !== 'number') return null;
  const raw = access.text(value);
  if (!raw || raw.length > max) return null;
  return raw;
}

function ruleVersionOf(value) {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) return null;
  return value;
}

function optionalKeyword(value) {
  if (value == null || value === '') return '';
  return access.keyword(value);
}

function profileValue(field, value) {
  if (field === 'phone') {
    const phone = access.text(value);
    return /^1[3-9]\d{9}$/.test(phone) ? phone : null;
  }
  if (field === 'email') {
    const email = access.text(value);
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) && email.length <= 80 ? email : null;
  }
  if (field === 'gender') {
    const gender = access.text(value);
    return gender === '男' || gender === '女' ? gender : null;
  }
  const max = field === 'bio' ? 200 : 40;
  return shortText(value, max);
}

function pickProfile(event) {
  const output = {};
  if (event.field) {
    if (!PROFILE_FIELDS.includes(event.field)) return null;
    const value = profileValue(event.field, event.value);
    if (value == null) return null;
    output.field = event.field;
    output.value = value;
    return output;
  }
  if (!access.isPlainObject(event.userInfo)) return null;
  const userInfo = {};
  for (const field of PROFILE_FIELDS) {
    if (event.userInfo[field] == null || event.userInfo[field] === '') continue;
    const value = profileValue(field, event.userInfo[field]);
    if (value == null) return null;
    userInfo[field] = value;
  }
  if (!Object.keys(userInfo).length) return null;
  output.userInfo = userInfo;
  return output;
}

function settingsOf(value) {
  if (!access.isPlainObject(value)) return null;
  const settings = {};
  for (const key of Object.keys(value)) {
    if (!SETTING_FIELDS.includes(key) || typeof value[key] !== 'boolean') return null;
    settings[key] = value[key];
  }
  if (!Object.keys(settings).length) return null;
  return settings;
}

async function usersByIds(db, ids) {
  const unique = [...new Set(ids.map(access.text).filter(Boolean))];
  if (!unique.length || unique.length > MAX_BATCH) return null;
  const users = [];
  for (const id of unique) {
    const user = await access.loadUser(db, id);
    if (!user) return null;
    users.push(user);
  }
  return users;
}

async function requireStudents(db, ids) {
  const users = await usersByIds(db, ids);
  if (!users || users.some((user) => user.role !== 'student')) return null;
  return users;
}

async function requireTeacher(db, id) {
  const user = await access.loadUser(db, id);
  if (!user || user.role !== 'teacher') return null;
  return user;
}

function canonicalUserId(user) {
  return access.text(user && user._id);
}

async function scopeSelfProfile(event, actor) {
  if (access.foreignIdentity(event, actor, ['userId', 'studentId', 'teacherId', 'openid'])) return deny();
  const profile = pickProfile(event);
  if (!profile) return deny();
  return { userId: actorId(actor), ...profile };
}

async function scopeUserInfo(event, actor, cloud) {
  const db = access.databaseOf(cloud);
  if (!db) return deny();
  const requested = access.text(event.userId || event.studentId || event.id);
  let user;
  if (!requested || access.referencesActor(requested, actor)) {
    user = await access.getDoc(db, 'users', actorId(actor)) || actor;
  } else if (actor.role === 'student') {
    return deny();
  } else {
    user = await access.loadUser(db, requested);
  }
  if (!user || !canonicalUserId(user)) return deny();
  if (actor.role === 'teacher' && canonicalUserId(user) !== actorId(actor)) {
    const allowed = await access.teacherCanSeeStudent(db, actor, user);
    if (!allowed) return deny();
  }
  if (actor.role === 'student' && canonicalUserId(user) !== actorId(actor)) return deny();
  const output = { userId: canonicalUserId(user) };
  if (event.requiredRole) {
    if (!USER_ROLES.has(event.requiredRole)) return deny();
    output.requiredRole = event.requiredRole;
  }
  return output;
}

async function scopeRoommates(event, actor, cloud) {
  const db = access.databaseOf(cloud);
  if (!db) return deny();
  // 小程序会附带 openid，身份只认会话里的本人寝室，不把客户端 openid 当查询条件。
  if (access.foreignIdentity(event, actor, ['userId', 'studentId'])) return deny();
  const room = access.studentRoom(actor);
  if (!room) return deny();
  const requestedRoom = access.text(event.roomNumber || event.dormitoryNumber);
  const requestedBuilding = access.text(event.buildingName || event.building);
  if (requestedRoom && requestedRoom !== room) return deny();
  if (requestedBuilding && access.buildingsConflict(actor, requestedBuilding)) return deny();
  if (!(await access.studentCanSeeRoom(db, actor, room))) return deny();
  const building = requestedBuilding || access.studentBuilding(actor);
  if (!building) {
    const dorms = await access.loadDorms(db, room);
    const buildings = [...new Set(dorms.map((dorm) => access.text(dorm.building || dorm.buildingName)).filter(Boolean))];
    if (buildings.length !== 1) return deny();
    return { buildingName: buildings[0], roomNumber: room };
  }
  return { buildingName: building, roomNumber: room };
}

async function scopeOwnStudentRead(event, actor, cloud, fields) {
  const db = access.databaseOf(cloud);
  if (!db) return deny();
  if (access.foreignIdentity(event, actor, ['studentId', 'userId', 'openid', 'teacherId'])) return deny();
  const room = access.studentRoom(actor);
  if (fields.includes('dormitoryNumber')) {
    const requested = access.text(event.dormitoryNumber);
    if (requested && requested !== room) return deny();
    if (!room || !(await access.studentCanSeeRoom(db, actor, room))) return deny();
  }
  const output = { studentId: actorId(actor) };
  if (fields.includes('dormitoryNumber')) output.dormitoryNumber = room;
  if (fields.includes('includeMembers')) output.includeMembers = event.includeMembers === true;
  return output;
}

async function scopeStudentTasks(event, actor, cloud) {
  const db = access.databaseOf(cloud);
  if (!db) return deny();
  if (access.foreignIdentity(event, actor, ['studentId', 'userId', 'openid'])) return deny();
  const tasks = await access.tasksForStudent(db, actor);
  const output = { studentId: tasks.length ? access.text(tasks[0].studentId) : actorId(actor) };
  return output;
}

async function scopeRevokeOwnTasks(event, actor, cloud) {
  const db = access.databaseOf(cloud);
  if (!db) return deny();
  if (access.foreignIdentity(event, actor, ['studentId', 'userId', 'openid'])) return deny();
  const rooms = Array.isArray(event.dormitoryNumbers) ? event.dormitoryNumbers.map(access.text) : [];
  if (!rooms.length || rooms.length > MAX_BATCH || rooms.some((room) => !room)) return deny();
  const tasks = await access.tasksForStudent(db, actor);
  const batchId = access.text(event.batchId);
  for (const room of rooms) {
    const matched = tasks.filter((task) => {
      if (access.text(task.dormitoryNumber) !== room) return false;
      if (task.status === 'revoked' || task.status === 'completed') return false;
      if (batchId && access.text(task.batchId) !== batchId) return false;
      return true;
    });
    if (!matched.length) return deny();
  }
  const studentId = access.text(tasks[0] && tasks[0].studentId) || actorId(actor);
  const output = { studentId, dormitoryNumbers: rooms };
  if (batchId) output.batchId = batchId;
  return output;
}

async function scopeTeacherRead(event, actor, extras) {
  if (access.foreignIdentity(event, actor, ['teacherId', 'counselorId', 'teacherOpenid', 'employeeId', 'phone', 'openid'])) {
    return deny();
  }
  const output = { teacherId: actorId(actor) };
  if (extras) {
    const extra = extras(event);
    if (!extra) return deny();
    Object.assign(output, extra);
  }
  return output;
}

function listExtras(event) {
  const keywordValue = optionalKeyword(event.keyword || event.searchKeyword);
  if (keywordValue == null) return null;
  const page = access.boundedPage(event, 'pageSize', 20, 50);
  const output = { ...page };
  if (keywordValue) output.keyword = keywordValue;
  if (event.searchKeyword != null) output.searchKeyword = keywordValue;
  const filter = access.text(event.filter);
  if (filter) {
    if (!['all', 'party', 'cadre', 'warning', 'pending', 'completed'].includes(filter)) return null;
    output.filter = filter;
  }
  const timeRange = access.text(event.timeRange);
  if (timeRange) {
    if (!/^[a-z]{3,12}$/.test(timeRange)) return null;
    output.timeRange = timeRange;
  }
  if (event.countsOnly === true) output.countsOnly = true;
  for (const key of ['startDate', 'endDate']) {
    if (event[key] == null || event[key] === '') continue;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(access.text(event[key]))) return null;
    output[key] = access.text(event[key]);
  }
  return output;
}

async function scopeStudentsList(event, actor) {
  const bound = await scopeTeacherRead(event, actor, (source) => {
    const page = access.boundedPage(source, 'pageSize', 50, 50);
    const searchKeyword = optionalKeyword(source.searchKeyword);
    if (searchKeyword == null) return null;
    const output = { ...page };
    if (searchKeyword) output.searchKeyword = searchKeyword;
    if (source.filterCondition == null) return output;
    if (!access.isPlainObject(source.filterCondition)) return null;
    const allowed = {};
    for (const key of ['class', 'className', 'gender', 'enrollmentYear', 'identity']) {
      if (source.filterCondition[key] == null || source.filterCondition[key] === '') continue;
      const value = shortText(source.filterCondition[key], 40);
      if (value == null) return null;
      allowed[key] = value;
    }
    for (const key of ['isCadre', 'isPartyMember', 'isLeader']) {
      if (source.filterCondition[key] == null) continue;
      if (typeof source.filterCondition[key] !== 'boolean') return null;
      allowed[key] = source.filterCondition[key];
    }
    if (Object.keys(allowed).length) output.filterCondition = allowed;
    return output;
  });
  return bound;
}

async function scopeDormitoryList(event, actor, cloud) {
  const db = access.databaseOf(cloud);
  if (!db) return deny();
  if (actor.role === 'teacher') {
    if (event.onlyResponsible === false) return deny();
    if (access.foreignIdentity(event, actor, ['teacherId', 'counselorId', 'studentId', 'openid'])) return deny();
    const rooms = []
      .concat(event.dormitoryNumber ? [event.dormitoryNumber] : [])
      .concat(Array.isArray(event.selectedDormitories) ? event.selectedDormitories : []);
    for (const room of rooms) {
      if (!(await access.teacherCanSeeRoom(db, actor, room))) return deny();
    }
    const output = {
      teacherId: actorId(actor),
      onlyResponsible: true,
      ...access.boundedPage(event, 'pageSize', 20, 50)
    };
    if (event.dormitoryNumber) output.dormitoryNumber = access.text(event.dormitoryNumber);
    if (Array.isArray(event.selectedDormitories)) {
      output.selectedDormitories = rooms.filter((room) => room !== access.text(event.dormitoryNumber)).map(access.text);
    }
    for (const key of ['building', 'floor', 'className', 'searchKeyword', 'status', 'tag', 'tagType']) {
      if (event[key] == null || event[key] === '') continue;
      const value = shortText(event[key], 40);
      if (value == null) return deny();
      output[key] = value;
    }
    return output;
  }
  const output = {
    onlyResponsible: false,
    ...access.boundedPage(event, 'pageSize', 20, 50)
  };
  if (event.teacherId) {
    const teacher = await requireTeacher(db, event.teacherId);
    if (!teacher) return deny();
    output.teacherId = canonicalUserId(teacher);
  }
  return output;
}

async function scopeDormitoryDetail(event, actor, cloud) {
  const db = access.databaseOf(cloud);
  if (!db) return deny();
  const dorms = await access.loadDorms(db, event.dormitoryId);
  if (!dorms.length) return deny();
  for (const dorm of dorms) {
    if (!(await access.teacherCanSeeRoom(db, actor, dorm._id))) return deny();
  }
  return { dormitoryId: dorms[0]._id };
}

async function scopeDormNumbers(event, actor, cloud, key) {
  const db = access.databaseOf(cloud);
  if (!db) return deny();
  if (access.foreignIdentity(event, actor, ['teacherId'])) return deny();
  const rooms = Array.isArray(event[key]) ? event[key].map(access.text) : [];
  if (!rooms.length || rooms.length > MAX_BATCH || rooms.some((room) => !room)) return deny();
  for (const room of rooms) {
    if (!(await access.teacherCanSeeRoom(db, actor, room))) return deny();
  }
  return { [key]: rooms, teacherId: actorId(actor) };
}

async function scopeInspectionRead(event, actor, cloud) {
  const db = access.databaseOf(cloud);
  if (!db) return deny();
  const inspection = await access.loadInspection(db, event.id || event.inspectionId);
  if (!inspection || !(await access.canReadInspection(db, actor, inspection))) return deny();
  if (event.id) return { id: inspection._id };
  return { inspectionId: inspection._id };
}

async function scopeSaveInspection(event, actor, cloud) {
  const db = access.databaseOf(cloud);
  if (!db || !access.isPlainObject(event.inspectionData)) return deny();
  const room = access.text(event.inspectionData.dormitoryNumber);
  if (!room) return deny();
  const score = Number(event.inspectionData.totalScore);
  if (!Number.isFinite(score) || score < 0 || score > 100) return deny();
  if (actor.role === 'student') {
    if (!(await access.studentHasTask(db, actor, room, ['assigned', 'overdue']))) return deny();
  } else if (actor.role === 'teacher') {
    if (!(await access.teacherCanSeeRoom(db, actor, room))) return deny();
  } else {
    return deny();
  }
  const photos = event.inspectionData.photos == null ? [] : event.inspectionData.photos;
  if (!Array.isArray(photos) || photos.length > 9 || photos.some((item) => typeof item !== 'string' || item.length > 500)) {
    return deny();
  }
  const notes = event.inspectionData.overallNotes == null ? '' : shortText(event.inspectionData.overallNotes, 2000);
  if (notes == null) return deny();
  const tasks = actor.role === 'student' ? await access.tasksForStudent(db, actor) : [];
  const task = tasks.find((item) => access.text(item.dormitoryNumber) === room && ['assigned', 'overdue'].includes(item.status));
  const rawItems = Array.isArray(event.inspectionData.checkItems) ? event.inspectionData.checkItems : [];
  const inspectionData = {
    dormitoryNumber: room,
    totalScore: score,
    photos,
    overallNotes: notes,
    checkItems: access.clonePlain(rawItems.filter((item) => !item || item.id !== '__rule_version__')),
    issues: Array.isArray(event.inspectionData.issues) ? access.clonePlain(event.inspectionData.issues) : [],
    status: access.text(event.inspectionData.status) === 'pending' ? 'pending' : 'completed'
  };
  if (!inspectionData.checkItems || !inspectionData.issues) return deny();
  if (event.inspectionData.ruleVersion != null && event.inspectionData.ruleVersion !== '') {
    const ruleVersion = ruleVersionOf(event.inspectionData.ruleVersion);
    if (ruleVersion == null) return deny();
    inspectionData.ruleVersion = ruleVersion;
  }
  const building = shortText(event.inspectionData.buildingName || event.inspectionData.building || '', 40);
  if (building) inspectionData.buildingName = building;
  if (actor.role === 'student') {
    inspectionData.isStudentInspector = true;
    inspectionData.studentInspectorId = access.text(task && task.studentId) || actorId(actor);
    return {
      teacherId: actorId(actor),
      inspectorId: actorId(actor),
      employeeId: access.text(actor.studentId) || actorId(actor),
      isStudentInspector: true,
      inspectionData
    };
  }
  inspectionData.isStudentInspector = false;
  inspectionData.studentInspectorId = '';
  return {
    teacherId: actorId(actor),
    inspectorId: actorId(actor),
    employeeId: access.text(actor.teacherId || actor.employeeId) || actorId(actor),
    isStudentInspector: false,
    inspectionData
  };
}

async function scopeSubmitRectification(event, actor, cloud) {
  if (actor.role !== 'student') return deny();
  const db = access.databaseOf(cloud);
  if (!db) return deny();
  const inspection = await access.getDoc(db, 'inspections', event.inspectionId);
  if (!inspection) return deny();
  const room = access.inspectionRoom(inspection);
  if (!room || room !== access.studentRoom(actor)) return deny();
  if (!(await access.studentCanSeeRoom(db, actor, room))) return deny();
  const content = shortText(event.content, 2000);
  if (!content) return deny();
  if (!Array.isArray(event.photos) || !event.photos.length || event.photos.length > 9) return deny();
  if (event.photos.some((item) => typeof item !== 'string' || item.length > 500)) return deny();
  return {
    inspectionId: inspection._id,
    content,
    photos: event.photos.slice(),
    time: shortText(event.time, 40) || '',
    userInfo: {
      studentId: actorId(actor),
      phone: access.text(actor.phone)
    }
  };
}

async function scopeReview(event, actor, cloud) {
  const db = access.databaseOf(cloud);
  if (!db) return deny();
  if (!['approved', 'rejected'].includes(event.status)) return deny();
  const rectification = await access.getDoc(db, 'rectifications', event.rectificationId);
  if (!rectification) return deny();
  const room = access.text(rectification.dormitoryNumber);
  let allowed = room ? await access.teacherCanSeeRoom(db, actor, room) : false;
  if (!allowed && rectification.inspectionId) {
    const inspection = await access.getDoc(db, 'inspections', rectification.inspectionId);
    allowed = inspection ? await access.canReadInspection(db, actor, inspection) : false;
  }
  if (!allowed) return deny();
  const notes = event.notes == null || event.notes === '' ? '' : shortText(event.notes, 2000);
  if (notes == null) return deny();
  return {
    rectificationId: rectification._id,
    status: event.status,
    notes,
    reviewerId: actorId(actor),
    reviewerName: access.text(actor.name || actor.realName)
  };
}

async function scopeTagWrite(event, actor, cloud) {
  const db = access.databaseOf(cloud);
  if (!db) return deny();
  if (access.foreignIdentity(event, actor, ['teacherId'])) return deny();
  const room = access.text(event.dormitoryNumber);
  if (!room || !(await access.teacherCanSeeRoom(db, actor, room))) return deny();
  const selectedTags = Array.isArray(event.selectedTags) ? event.selectedTags : [];
  if (selectedTags.length > 20 || selectedTags.some((tag) => shortText(tag, 40) == null)) return deny();
  const description = event.description == null || event.description === '' ? '' : shortText(event.description, 200);
  if (description == null) return deny();
  const output = {
    dormitoryNumber: room,
    teacherId: actorId(actor),
    selectedTags: selectedTags.map((tag) => access.text(tag)),
    description
  };
  if (event.tagId) {
    const tag = await access.getDoc(db, 'dormitory_tag_records', event.tagId);
    if (!tag || access.text(tag.dormitoryNumber) !== room) return deny();
    if (!access.referencesActor(tag.teacherId, actor) && !(await access.teacherCanSeeRoom(db, actor, room))) return deny();
    output.tagId = tag._id;
  }
  return output;
}

async function scopeDeleteTag(event, actor, cloud) {
  const db = access.databaseOf(cloud);
  if (!db) return deny();
  const tag = await access.getDoc(db, 'dormitory_tag_records', event.tagId);
  if (!tag) return deny();
  if (actor.role === 'admin') return { tagId: tag._id };
  // 客户端 teacherId 不参与授权。处理函数在带了 teacherId 时做相等校验，因此回传库里的原值。
  const room = access.text(tag.dormitoryNumber);
  if (!access.referencesActor(tag.teacherId, actor)) return deny();
  if (room && !(await access.teacherCanSeeRoom(db, actor, room))) return deny();
  return { tagId: tag._id, teacherId: access.text(tag.teacherId) };
}

async function scopeBatchTags(event, actor, cloud) {
  const db = access.databaseOf(cloud);
  if (!db) return deny();
  if (access.foreignIdentity(event, actor, ['teacherId'])) return deny();
  const tagIds = Array.isArray(event.tagIds) ? event.tagIds.map(access.text) : [];
  if (!tagIds.length || tagIds.length > MAX_BATCH) return deny();
  for (const tagId of tagIds) {
    const tag = await access.getDoc(db, 'dormitory_tag_records', tagId);
    if (!tag || !access.referencesActor(tag.teacherId, actor)) return deny();
    if (tag.dormitoryNumber && !(await access.teacherCanSeeRoom(db, actor, tag.dormitoryNumber))) return deny();
  }
  if (!access.isPlainObject(event.batchEditForm)) return deny();
  const form = event.batchEditForm;
  const type = access.text(form.type);
  if (!['nochange', 'replace', 'add', 'remove'].includes(type)) return deny();
  const selectedTags = Array.isArray(form.selectedTags) ? form.selectedTags : [];
  if (selectedTags.some((tag) => shortText(tag, 40) == null)) return deny();
  const description = form.description == null || form.description === '' ? '' : shortText(form.description, 200);
  if (description == null) return deny();
  const options = access.isPlainObject(form.options) ? access.clonePlain(form.options) : {};
  if (!options) return deny();
  return {
    tagIds,
    teacherId: actorId(actor),
    batchEditForm: {
      type,
      selectedTags: selectedTags.map((tag) => access.text(tag)),
      description,
      options
    }
  };
}

async function scopeDeleteTags(event, actor, cloud) {
  const db = access.databaseOf(cloud);
  if (!db) return deny();
  const tags = Array.isArray(event.tags) ? event.tags : [];
  if (!tags.length || tags.length > MAX_BATCH) return deny();
  const output = [];
  for (const tag of tags) {
    if (!access.isPlainObject(tag)) return deny();
    const record = await access.getDoc(db, 'dormitory_tag_records', tag.recordId || tag._id || tag.tagId);
    if (!record) return deny();
    output.push({
      recordId: record._id,
      dormitoryNumber: access.text(record.dormitoryNumber),
      tagType: access.text(record.tagType || tag.tagType)
    });
  }
  return { tags: output };
}

async function scopeAssign(event, actor, cloud) {
  const db = access.databaseOf(cloud);
  if (!db || !Array.isArray(event.assignments) || !event.assignments.length || event.assignments.length > MAX_BATCH) {
    return deny();
  }
  let teacher = actor;
  if (actor.role === 'admin') {
    if (event.teacherId) {
      teacher = await requireTeacher(db, event.teacherId);
      if (!teacher) return deny();
    }
  } else if (access.foreignIdentity(event, actor, ['teacherId', 'employeeId'])) {
    return deny();
  }
  const assignments = [];
  for (const item of event.assignments) {
    if (!access.isPlainObject(item)) return deny();
    const student = await access.loadUser(db, item.studentId);
    if (!student || student.role !== 'student') return deny();
    const room = access.text(item.dormitoryNumber);
    if (!room) return deny();
    if (actor.role === 'teacher') {
      if (!(await access.teacherCanSeeStudent(db, actor, student))) return deny();
      if (!(await access.teacherCanSeeRoom(db, actor, room))) return deny();
    } else {
      const dorms = await access.loadDorms(db, room);
      const occupant = access.text(student.dormitoryNumber) === room;
      if (!dorms.length && !occupant) return deny();
    }
    const description = item.description == null || item.description === '' ? '' : shortText(item.description, 200);
    if (description == null) return deny();
    assignments.push({
      studentId: canonicalUserId(student),
      studentName: access.text(student.name || student.realName),
      dormitoryNumber: room,
      description,
      deadline: shortText(item.deadline, 40) || '',
      assignedTime: shortText(item.assignedTime, 40) || ''
    });
  }
  const batchId = access.text(event.batchId || event.providedBatchId);
  if (batchId) {
    const existing = await access.whereEqual(db, 'inspection_stu', { batchId });
    if (existing.length >= 100) return deny();
    if (actor.role === 'teacher') {
      const outside = existing.some((task) => !access.referencesActor(task.teacherId, actor));
      if (outside) return deny();
    }
  }
  return {
    teacherId: canonicalUserId(teacher),
    assignedBy: actor.role === 'admin' ? 'admin' : 'teacher',
    assignments,
    isPartialBatch: event.isPartialBatch === true,
    batchId
  };
}

async function scopeRevokeTask(event, actor, cloud) {
  const db = access.databaseOf(cloud);
  if (!db) return deny();
  if (event.studentEmployeeId) {
    const student = await access.loadUser(db, event.studentEmployeeId);
    if (!student || student.role !== 'student') return deny();
    if (actor.role === 'teacher' && !(await access.teacherCanSeeStudent(db, actor, student))) return deny();
    const output = { studentEmployeeId: access.text(student.studentId) || canonicalUserId(student) };
    if (event.batchId) {
      const batchId = access.text(event.batchId);
      const tasks = await access.whereEqual(db, 'inspection_stu', { batchId });
      if (!tasks.length || tasks.length >= 100) return deny();
      if (actor.role === 'teacher' && tasks.some((task) => !access.referencesActor(task.teacherId, actor))) return deny();
      output.batchId = batchId;
    }
    return output;
  }
  const task = await access.getDoc(db, 'inspection_stu', event.taskId);
  if (!task || task.status === 'completed') return deny();
  if (actor.role === 'teacher' && !access.referencesActor(task.teacherId, actor)) {
    const student = await access.loadUser(db, task.studentId);
    if (!(student && await access.teacherCanSeeStudent(db, actor, student))) return deny();
  }
  return { taskId: task._id };
}

async function scopeBatchList(event, actor) {
  if (actor.role === 'teacher') {
    if (access.foreignIdentity(event, actor, ['teacherId'])) return deny();
    if (event.assignedBy && event.assignedBy !== 'teacher') return deny();
    const page = access.boundedPage(event, 'pageSize', 20, 50);
    const statusFilter = access.text(event.statusFilter || 'all');
    if (!['all', 'assigned', 'completed', 'revoked', 'overdue'].includes(statusFilter)) return deny();
    return { teacherId: actorId(actor), assignedBy: 'teacher', statusFilter, ...page };
  }
  const assignedBy = access.text(event.assignedBy || 'admin');
  if (!['admin', 'teacher'].includes(assignedBy)) return deny();
  const output = { assignedBy, ...access.boundedPage(event, 'pageSize', 20, 50) };
  if (event.teacherId) output.teacherId = access.text(event.teacherId);
  const statusFilter = access.text(event.statusFilter || 'all');
  if (!['all', 'assigned', 'completed', 'revoked', 'overdue'].includes(statusFilter)) return deny();
  output.statusFilter = statusFilter;
  return output;
}

async function scopeBatchTasks(event, actor, cloud) {
  const db = access.databaseOf(cloud);
  if (!db) return deny();
  const batchId = access.text(event.batchId);
  if (!batchId) return deny();
  const tasks = await access.whereEqual(db, 'inspection_stu', { batchId });
  if (!tasks.length || tasks.length >= 100) return deny();
  if (actor.role === 'teacher' && tasks.some((task) => !access.referencesActor(task.teacherId, actor))) return deny();
  const statusFilter = access.text(event.statusFilter || '');
  const output = { batchId };
  if (statusFilter && statusFilter !== 'all') {
    if (!['assigned', 'completed', 'revoked', 'overdue'].includes(statusFilter)) return deny();
    output.statusFilter = statusFilter;
  }
  return output;
}

async function scopeUpdateInspection(event, actor, cloud) {
  const db = access.databaseOf(cloud);
  if (!db) return deny();
  const inspection = await access.getDoc(db, 'inspections', event.inspectionId);
  if (!inspection || !(await access.canReadInspection(db, actor, inspection))) return deny();
  const notes = event.overallNotes == null || event.overallNotes === '' ? '' : shortText(event.overallNotes, 2000);
  if (notes == null) return deny();
  const photos = event.photos == null ? [] : event.photos;
  if (!Array.isArray(photos) || photos.length > 9 || photos.some((item) => typeof item !== 'string' || item.length > 500)) {
    return deny();
  }
  return { inspectionId: inspection._id, photos: photos.slice(), overallNotes: notes };
}

async function scopeBindWechat(event, actor) {
  const claimed = [event.userId, event.studentId, event.teacherId].map(access.text).filter(Boolean);
  if (claimed.some((id) => !access.referencesActor(id, actor))) return deny();
  return { userId: actorId(actor) };
}

async function scopeSettings(event, actor, withSettings) {
  if (access.foreignIdentity(event, actor, ['userId', 'openid', 'studentId'])) return deny();
  const output = { userId: actorId(actor) };
  if (withSettings) {
    const settings = settingsOf(event.settings);
    if (!settings) return deny();
    output.settings = settings;
  }
  return output;
}

async function scopeSubscriptionRead(event, actor) {
  if (access.foreignIdentity(event, actor, ['userId', 'openid', 'studentId', 'teacherId'])) return deny();
  return { userId: actorId(actor) };
}

async function scopeCleanEmptyTags(event, actor) {
  if (actor.role !== 'teacher') return deny();
  if (access.foreignIdentity(event, actor, ['teacherId', 'employeeId', 'phone', 'openid', 'userId'])) {
    return deny();
  }
  return { teacherId: actorId(actor) };
}

async function scopeSubscription(event, actor) {
  if (access.foreignIdentity(event, actor, ['userId', 'openid'])) return deny();
  if (!access.isPlainObject(event.subscriptionStatus)) return deny();
  const taskNotification = event.subscriptionStatus.taskNotification;
  const problemNotification = event.subscriptionStatus.problemNotification;
  if (typeof taskNotification !== 'boolean' || typeof problemNotification !== 'boolean') return deny();
  return {
    userId: actorId(actor),
    subscriptionStatus: { taskNotification, problemNotification }
  };
}

function scopeAdminRead(event, pick) {
  const output = pick(event);
  return output || deny();
}

async function scopeExistingUser(event, actor, cloud, field) {
  const db = access.databaseOf(cloud);
  if (!db) return deny();
  const user = await access.loadUser(db, event[field] || event.userId || event._id);
  if (!user) return deny();
  return { [field]: canonicalUserId(user), operatorId: actorId(actor) };
}

async function scopeUpdateUser(event, actor, cloud) {
  const db = access.databaseOf(cloud);
  if (!db) return deny();
  const user = await access.loadUser(db, event._id || event.userId);
  if (!user) return deny();
  const output = { _id: canonicalUserId(user), operatorId: actorId(actor) };
  for (const field of ADMIN_USER_FIELDS) {
    if (event[field] === undefined) continue;
    if (field === 'role' && !USER_ROLES.has(event[field])) return deny();
    if (field === 'status' && !USER_STATUSES.has(access.text(event[field]))) return deny();
    if (typeof event[field] === 'string' && event[field].length > 80) return deny();
    output[field] = event[field];
  }
  return output;
}

async function scopeAddUser(event) {
  if (!USER_ROLES.has(event.role)) return deny();
  const output = { role: event.role };
  for (const field of ADD_USER_FIELDS) {
    if (event[field] === undefined) continue;
    output[field] = event[field];
  }
  return output;
}

async function scopeBatchUsers(event, actor, cloud) {
  const db = access.databaseOf(cloud);
  if (!db) return deny();
  if (!['delete', 'updateRole'].includes(event.operation)) return deny();
  const ids = Array.isArray(event.userIds) ? event.userIds : [];
  const users = await usersByIds(db, ids);
  if (!users || users.length !== [...new Set(ids.map(access.text))].length) return deny();
  const output = {
    operation: event.operation,
    userIds: users.map(canonicalUserId),
    operatorId: actorId(actor)
  };
  if (event.operation === 'updateRole') {
    const roleId = access.text(event.data && event.data.roleId);
    const role = await access.getDoc(db, 'roles', roleId);
    if (!role) return deny();
    output.data = { roleId: role._id };
  }
  return output;
}

async function scopePhones(event, actor, cloud, teacherRequired) {
  const db = access.databaseOf(cloud);
  if (!db) return deny();
  const phones = Array.isArray(event.studentPhoneNumbers) ? event.studentPhoneNumbers.map(access.text) : [];
  if (!phones.length || phones.length > MAX_BATCH) return deny();
  for (const phone of phones) {
    const rows = await access.whereEqual(db, 'users', { phone, role: 'student' });
    if (rows.length !== 1) return deny();
  }
  const output = { studentPhoneNumbers: phones };
  if (teacherRequired) {
    const teacher = await requireTeacher(db, event.teacherId);
    if (!teacher) return deny();
    output.teacherId = canonicalUserId(teacher);
    output.teacherName = access.text(teacher.name || teacher.realName);
  }
  if (event.batchIndex != null) {
    const batchIndex = Number(event.batchIndex);
    if (!Number.isInteger(batchIndex) || batchIndex < 0 || batchIndex > 10000) return deny();
    output.batchIndex = batchIndex;
  }
  return output;
}

async function scopeMoveDorms(event, actor, cloud) {
  const db = access.databaseOf(cloud);
  if (!db || !Array.isArray(event.students) || !event.students.length || event.students.length > MAX_BATCH) return deny();
  const students = [];
  const seen = new Set();
  for (const item of event.students) {
    if (!access.isPlainObject(item)) return deny();
    const phone = access.text(item.phone);
    const nextRoom = shortText(item.newDormitory, 40);
    if (!phone || !nextRoom || seen.has(phone)) return deny();
    const rows = await access.whereEqual(db, 'users', { phone, role: 'student' });
    if (rows.length !== 1) return deny();
    seen.add(phone);
    students.push({
      phone,
      name: access.text(rows[0].name || rows[0].realName),
      newDormitory: nextRoom
    });
  }
  return { students, operatorId: actorId(actor) };
}

async function scopeIdentities(event, actor, cloud) {
  const db = access.databaseOf(cloud);
  if (!db) return deny();
  const identities = Array.isArray(event.identities) ? event.identities : [];
  if (!identities.length || identities.some((item) => !IDENTITY_STATUSES.has(item))) return deny();
  const ids = Array.isArray(event.studentIds) ? event.studentIds.map(access.text) : [];
  const students = await requireStudents(db, ids);
  if (!students) return deny();
  if (students.some((student) => !access.text(student.studentId))) return deny();
  return {
    studentIds: students.map((student) => access.text(student.studentId)),
    identities: [...new Set(identities)],
    operatorId: actorId(actor)
  };
}

async function scopeChangeTeacher(event, actor, cloud) {
  const db = access.databaseOf(cloud);
  if (!db) return deny();
  const student = await access.loadUser(db, event.studentId);
  const teacher = await requireTeacher(db, event.teacherId);
  if (!student || student.role !== 'student' || !teacher) return deny();
  return {
    studentId: canonicalUserId(student),
    teacherId: canonicalUserId(teacher),
    teacherName: access.text(teacher.name || teacher.realName),
    operatorId: actorId(actor)
  };
}

function scopeSemesterReset(event) {
  const startDate = access.text(event.startDate);
  const endDate = access.text(event.endDate);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(startDate) || !/^\d{4}-\d{2}-\d{2}$/.test(endDate) || startDate > endDate) {
    return deny();
  }
  const collection = access.text(event.collection);
  if (!SEMESTER_COLLECTIONS.has(collection)) return deny();
  if (event.action === 'preview') return { action: 'preview', startDate, endDate, collection };
  if (event.action !== 'execute' || event.confirmation !== '删除学期数据') return deny();
  return { action: 'execute', confirmation: event.confirmation, startDate, endDate, collection };
}

function scopeSemesterPeople(event) {
  if (event.action === 'listYears') return { action: 'listYears' };
  const year = access.text(event.enrollmentYear);
  if (!/^\d{4}$/.test(year)) return deny();
  if (event.action === 'preview') return { action: 'preview', enrollmentYear: year };
  if (event.action !== 'deleteBatch' || event.confirmation !== `删除${year}级学生`) return deny();
  return { action: 'deleteBatch', enrollmentYear: year, confirmation: event.confirmation };
}

function fileArgs(event) {
  const output = {};
  if (event.fileData != null) {
    if (typeof event.fileData !== 'string' || !event.fileData || event.fileData.length > 8000000) return null;
    output.fileData = event.fileData;
  }
  if (event.type != null) {
    const type = access.text(event.type);
    if (!/^[a-z0-9_]{1,40}$/.test(type)) return null;
    output.type = type;
  }
  if (event.dryRun === true) output.dryRun = true;
  if (event.parseOnly === true) output.parseOnly = true;
  if (event.offset != null || event.limit != null) {
    const offset = event.offset == null ? 0 : Number(event.offset);
    const limit = event.limit == null ? 20 : Number(event.limit);
    if (!Number.isInteger(offset) || offset < 0 || offset > 100000) return null;
    if (!Number.isFinite(limit) || limit < 1) return null;
    output.offset = offset;
    output.limit = Math.min(Math.floor(limit), 20);
  }
  return output;
}

function dateQuery(event) {
  const page = access.boundedPage(event, 'pageSize', 20, 50);
  const output = { ...page };
  if (event.dateRange != null) {
    const range = access.clonePlain(event.dateRange);
    if (!range) return null;
    output.dateRange = range;
  }
  for (const key of ['dataType', 'dimension', 'searchKeyword', 'reportType']) {
    if (event[key] == null || event[key] === '') continue;
    const value = shortText(event[key], 40);
    if (value == null) return null;
    output[key] = value;
  }
  return output;
}

async function scopeSync(event, actor, cloud) {
  if (access.foreignIdentity(event, actor, ['openid', 'userId', 'teacherId'])) return deny();
  let context = {};
  try {
    context = cloud && typeof cloud.getWXContext === 'function' ? cloud.getWXContext() || {} : {};
  } catch (error) {
    context = {};
  }
  const openid = access.text(context.OPENID);
  const own = access.text(actor.openid);
  if (!openid || !own || openid !== own) return deny();
  if (event.openid && access.text(event.openid) !== own) return deny();
  return { openid: own };
}

function scopeGetSchoolConfig(event) {
  if (schoolConfig.hasForbiddenSelector(event)) return deny();
  return {};
}

function scopeSaveSchoolConfig(event) {
  if (schoolConfig.hasForbiddenSelector(event)) return deny();
  const config = schoolConfig.validateConfig(event && event.config);
  const version = event && event.version;
  if (!config || !schoolConfig.isVersion(version)) return { invalid: true };
  return { version, config };
}

function scopePage(event) {
  const copy = access.clonePlain(event) || {};
  for (const key of [
    'actor', 'operator', 'operatorId', 'operatorRole', 'currentUser', 'currentRole',
    'caller', 'callerId', 'callerRole', 'userRole', 'role', 'openid', 'openId',
    '_openid', 'OPENID', 'unionid', 'password', 'passwordHash', 'userId', 'studentId', 'teacherId'
  ]) {
    delete copy[key];
  }
  return copy;
}

const HANDLERS = {
  getUserInfo: scopeUserInfo,
  updateUserInfo: async (event, actor) => scopeSelfProfile(event, actor),
  getUserSettings: async (event, actor) => scopeSettings(event, actor, false),
  updateUserSettings: async (event, actor) => scopeSettings(event, actor, true),
  updateUserSubscriptionStatus: async (event, actor) => scopeSubscription(event, actor),
  getUserSubscriptionStatus: async (event, actor) => scopeSubscriptionRead(event, actor),
  bindWechatAccount: async (event, actor) => scopeBindWechat(event, actor),
  getDormitoryInfo: async (event, actor, cloud) => scopeOwnStudentRead(event, actor, cloud, ['includeMembers']),
  getRoommates: scopeRoommates,
  getStudentInspectionStats: async (event, actor, cloud) => scopeOwnStudentRead(event, actor, cloud, ['dormitoryNumber']),
  getStudentInspections: async (event, actor, cloud) => scopeOwnStudentRead(event, actor, cloud, ['dormitoryNumber']),
  getStudentInspectionTasks: scopeStudentTasks,
  revokeTasksByDormNumbers: scopeRevokeOwnTasks,
  getDormitoryFilterOptions: async (event, actor) => scopeTeacherRead(event, actor),
  getDormitoryTagsPaginated: async (event, actor) => scopeTeacherRead(event, actor, listExtras),
  getInspectionStatistics: async (event, actor) => scopeTeacherRead(event, actor, listExtras),
  getProblemStatusStats: async (event, actor) => scopeTeacherRead(event, actor, listExtras),
  getStudentCadres: async (event, actor) => scopeTeacherRead(event, actor),
  getStudentsList: async (event, actor) => scopeStudentsList(event, actor),
  getTeacherInspections: async (event, actor) => scopeTeacherRead(event, actor),
  getTeacherInspectionsPaginated: async (event, actor) => scopeTeacherRead(event, actor, listExtras),
  getTeacherStatistics: async (event, actor) => scopeTeacherRead(event, actor, listExtras),
  syncUserData: scopeSync,
  getDormitoryDetail: scopeDormitoryDetail,
  getDormitoryTags: async (event, actor, cloud) => scopeDormNumbers(event, actor, cloud, 'dormitoryNumbers'),
  addDormitoryTag: scopeTagWrite,
  updateDormitoryTag: scopeTagWrite,
  deleteDormitoryTag: scopeDeleteTag,
  batchUpdateDormitoryTags: scopeBatchTags,
  deleteDormitoryTags: scopeDeleteTags,
  generateInspectionReport: scopeInspectionRead,
  getInspectionDetail: scopeInspectionRead,
  updateInspectionDetail: scopeUpdateInspection,
  saveInspectionResult: scopeSaveInspection,
  submitRectification: scopeSubmitRectification,
  submitRectificationReview: scopeReview,
  assignInspectionTasks: scopeAssign,
  revokeInspectionTask: scopeRevokeTask,
  getBatchList: async (event, actor) => scopeBatchList(event, actor),
  getBatchTasks: scopeBatchTasks,
  getDormitoryList: scopeDormitoryList,
  getPageData: async (event) => scopePage(event),
  getAdminStats: async () => ({}),
  getAdminUserStats: async () => ({}),
  getAdminTrendData: async (event) => {
    const period = access.text(event.period || 'week');
    if (!['week', 'month', 'quarter'].includes(period)) return deny();
    return { period };
  },
  getAdminUsersList: async (event) => {
    const output = access.boundedPage(event, 'pageSize', 20, 50);
    const roleFilter = access.text(event.roleFilter || '');
    if (roleFilter && !USER_ROLES.has(roleFilter)) return deny();
    output.roleFilter = roleFilter;
    output.statusFilter = access.text(event.statusFilter || '');
    output.activeTab = ['all', 'admin', 'teacher', 'student'].includes(event.activeTab) ? event.activeTab : 'all';
    const searchKeyword = optionalKeyword(event.searchKeyword);
    if (searchKeyword == null) return deny();
    output.searchKeyword = searchKeyword;
    return output;
  },
  getAllDormitories: async (event) => {
    const output = access.boundedPage(event, 'pageSize', 50, 100);
    for (const key of ['searchKeyword', 'building', 'floor', 'status', 'tagType', 'className']) {
      if (event[key] == null || event[key] === '') continue;
      const value = shortText(event[key], 40);
      if (value == null) return deny();
      output[key] = value;
    }
    return output;
  },
  getAllDormitoryTags: async (event) => listExtras(event),
  getDataOverview: async (event) => dateQuery(event),
  exportDataOverview: async (event) => dateQuery(event),
  exportInspectionRecords: async (event) => {
    if (event.dateRange == null) return {};
    const range = access.clonePlain(event.dateRange);
    return range ? { dateRange: range } : deny();
  },
  generateExcelTemplate: async (event) => {
    const type = access.text(event.type);
    return /^[a-z0-9_]{1,40}$/.test(type) ? { type } : deny();
  },
  generateStudentImportTemplate: async (event) => {
    const type = access.text(event.type || 'student');
    return /^[a-z0-9_]{1,40}$/.test(type) ? { type } : deny();
  },
  parseExcelFile: async (event) => fileArgs(event),
  batchImportUsers: async (event) => fileArgs(event),
  batchDormitorySync: async (event) => fileArgs({ offset: event.offset, limit: event.limit }),
  getUserLoginHistory: async (event, actor, cloud) => {
    const bound = await scopeExistingUser(event, actor, cloud, 'userId');
    if (!bound) return deny();
    return { userId: bound.userId, ...access.boundedPage(event, 'pageSize', 20, 50) };
  },
  addUser: async (event) => scopeAddUser(event),
  updateUser: scopeUpdateUser,
  deleteUser: async (event, actor, cloud) => scopeExistingUser(event, actor, cloud, 'userId'),
  resetUserPassword: async (event, actor, cloud) => {
    const bound = await scopeExistingUser(event, actor, cloud, 'userId');
    if (!bound) return deny();
    return { userId: bound.userId };
  },
  batchOperateUsers: scopeBatchUsers,
  batchAssociateStudents: async (event, actor, cloud) => scopePhones(event, actor, cloud, true),
  batchAssociateDormitories: async (event, actor, cloud) => scopePhones(event, actor, cloud, true),
  batchUpdateDormitories: scopeMoveDorms,
  batchUpdateStudentIdentities: scopeIdentities,
  changeStudentTeacher: scopeChangeTeacher,
  deleteInspectionRecord: async (event, actor, cloud) => {
    const db = access.databaseOf(cloud);
    if (!db) return deny();
    const inspection = await access.getDoc(db, 'inspections', event.inspectionId);
    if (!inspection) return deny();
    return { inspectionId: inspection._id, operatorId: actorId(actor) };
  },
  semesterDataReset: async (event) => scopeSemesterReset(event),
  semesterPersonnelUpdate: async (event) => scopeSemesterPeople(event),
  getSchoolConfig: async (event) => scopeGetSchoolConfig(event),
  saveSchoolConfig: async (event) => scopeSaveSchoolConfig(event)
};

HANDLERS.cleanEmptyDormitoryTags = scopeCleanEmptyTags;

async function scopeEvent(name, event, actor, cloud) {
  if (!access.usableActor(actor)) return deny();
  let policy;
  try {
    policy = roles.getPolicy(name);
  } catch (error) {
    return deny();
  }
  if (!policy || policy.kind !== 'business' || !Array.isArray(policy.roles) || !policy.roles.includes(actor.role)) {
    return deny();
  }
  const source = eventForScope(name, event);
  if (!source) return deny();
  const handler = HANDLERS[name];
  if (typeof handler !== 'function') return deny();
  const bound = await handler(source, actor, cloud);
  if (!access.isPlainObject(bound)) return deny();
  return bound;
}

module.exports = {
  scopeEvent
};
