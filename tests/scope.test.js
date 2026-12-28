'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');

const roles = require('../server/shared/roles');
const scope = require('../server/shared/scope');

function createCloud(seed) {
  const tables = {
    users: [],
    dormitories: [],
    inspections: [],
    inspection_reports: [],
    inspection_stu: [],
    rectifications: [],
    dormitory_tag_records: [],
    roles: [],
    ...seed
  };

  function rows(name) {
    if (!tables[name]) tables[name] = [];
    return tables[name];
  }

  function collection(name) {
    return {
      doc(id) {
        return {
          async get() {
            const found = rows(name).find((row) => row._id === id);
            if (!found) throw new Error('document not found');
            return { data: { ...found } };
          }
        };
      },
      where(query) {
        return {
          async get() {
            const data = rows(name).filter((row) => {
              return Object.keys(query || {}).every((key) => row[key] === query[key]);
            }).map((row) => ({ ...row }));
            return { data };
          }
        };
      }
    };
  }

  return {
    tables,
    getWXContext() {
      return { OPENID: 'openid-teacher-1', SOURCE: 'wx_client' };
    },
    database() {
      return { collection };
    }
  };
}

function person(overrides) {
  return {
    status: 'active',
    mustChangePassword: false,
    ...overrides
  };
}

const teacher = person({
  _id: 'teacher-1',
  role: 'teacher',
  teacherId: 'T001',
  employeeId: 'T001',
  name: '王老师',
  phone: '13900000001',
  openid: 'openid-teacher-1'
});
const otherTeacher = person({
  _id: 'teacher-2',
  role: 'teacher',
  teacherId: 'T002',
  name: '李老师',
  phone: '13900000002'
});
const student = person({
  _id: 'student-1',
  role: 'student',
  studentId: 'S1001',
  teacherId: 'teacher-1',
  name: '张三',
  phone: '13800000001',
  dormitoryNumber: '3-201',
  building: '3'
});
const workNumberStudent = person({
  _id: 'student-3',
  role: 'student',
  studentId: 'S1003',
  teacherId: 'T001',
  name: '赵六',
  phone: '13800000003',
  dormitoryNumber: '6-101',
  building: '6'
});
const otherStudent = person({
  _id: 'student-2',
  role: 'student',
  studentId: 'S1002',
  teacherId: 'teacher-2',
  name: '李四',
  phone: '13800000002',
  dormitoryNumber: '4-101',
  building: '4'
});
const admin = person({
  _id: 'admin-1',
  role: 'admin',
  name: '管理员',
  phone: '13700000000'
});

function cloud() {
  return createCloud({
    users: [teacher, otherTeacher, student, workNumberStudent, otherStudent, admin],
    dormitories: [
      { _id: 'dorm-1', dormitoryNumber: '3-201', building: '3', teacherId: 'teacher-1', teachers: [{ teacherId: 'teacher-1' }] },
      { _id: 'dorm-2', dormitoryNumber: '4-101', building: '4', teacherId: 'teacher-2', teachers: [{ teacherId: 'teacher-2' }] },
      { _id: 'dorm-6', dormitoryNumber: '6-101', building: '6', teacherId: 'T001', teachers: [{ teacherId: 'T001' }] }
    ],
    inspections: [
      { _id: 'insp-1', dormitoryNumber: '3-201', building: '3', teacherId: ['teacher-1'], inspectorId: 'teacher-1' },
      { _id: 'insp-2', dormitoryNumber: '4-101', building: '4', teacherId: ['teacher-2'], inspectorId: 'teacher-2' }
    ],
    inspection_stu: [
      {
        _id: 'task-1',
        studentId: 'student-1',
        teacherId: 'teacher-1',
        dormitoryNumber: '4-101',
        status: 'assigned',
        batchId: 'batch-1',
        assignedBy: 'teacher'
      },
      {
        _id: 'task-2',
        studentId: 'student-2',
        teacherId: 'teacher-2',
        dormitoryNumber: '4-101',
        status: 'assigned',
        batchId: 'batch-2',
        assignedBy: 'teacher'
      }
    ],
    rectifications: [
      { _id: 'rect-1', dormitoryNumber: '3-201', inspectionId: 'insp-1', status: 'completed' },
      { _id: 'rect-2', dormitoryNumber: '4-101', inspectionId: 'insp-2', status: 'completed' }
    ],
    dormitory_tag_records: [
      { _id: 'tag-1', dormitoryNumber: '3-201', teacherId: 'teacher-1', tagType: '党员寝室' },
      { _id: 'tag-2', dormitoryNumber: '4-101', teacherId: 'teacher-2', tagType: '干部寝室' },
      { _id: 'tag-6', dormitoryNumber: '6-101', teacherId: 'T001', tagType: '党员寝室' }
    ],
    roles: [
      { _id: 'role-admin', code: 'admin', permissions: ['user:delete', 'user:update'] }
    ]
  });
}

test('默认拒绝未知入口、停用入口和未登录操作者', async () => {
  const db = cloud();
  assert.equal(await scope.scopeEvent('missingFunction', {}, admin, db), null);
  assert.equal(await scope.scopeEvent('notARealFunction', {}, admin, db), null);
  assert.equal(await scope.scopeEvent('userLogin', { phone: '13800000001', password: 'secret' }, admin, db), null);
  assert.equal(await scope.scopeEvent('getSession', {}, admin, db), null);
  assert.equal(await scope.scopeEvent('sendSubscriptionMessage', {}, admin, db), null);
  assert.equal(await scope.scopeEvent('getSystemStats', {}, admin, db), null);
  assert.equal(await scope.scopeEvent('fixInspectionStatus', {}, teacher, db), null);
  assert.equal(await scope.scopeEvent('getRandomDormitory', {}, teacher, db), null);
  assert.equal(await scope.scopeEvent('sendBatchRectificationReminder', {}, teacher, db), null);
  assert.equal(await scope.scopeEvent('testAdminStats', {}, admin, db), null);
  assert.equal(await scope.scopeEvent('cleanEmptyDormitoryTags', { teacherId: 'teacher-2' }, teacher, db), null);
  assert.equal(await scope.scopeEvent('getUserInfo', {}, null, db), null);
  assert.equal(await scope.scopeEvent('getUserInfo', {}, { ...student, status: 'disabled' }, db), null);
  assert.equal(await scope.scopeEvent('getUserInfo', {}, { ...student, mustChangePassword: true }, db), null);
  assert.equal(await scope.scopeEvent('getAdminStats', { adminOpenid: 'openid-other' }, student, db), null);
});

test('业务函数名都有范围结果，且不会抛出异常', async () => {
  const db = cloud();
  for (const [name, policy] of Object.entries(roles.POLICIES)) {
    if (policy.kind !== 'business') continue;
    const actor = policy.roles.includes('admin') ? admin : (policy.roles.includes('teacher') ? teacher : student);
    const result = await scope.scopeEvent(name, {}, actor, db);
    assert.ok(result === null || (result && typeof result === 'object' && !Array.isArray(result)), name);
  }
});

test('学生只能读取本人和本人寝室，不能改用客户端身份', async () => {
  const db = cloud();
  const ownInfo = await scope.scopeEvent('getUserInfo', { userId: 'S1001', role: 'admin' }, student, db);
  assert.equal(ownInfo.userId, 'student-1');
  assert.equal(ownInfo.role, undefined);

  assert.equal(await scope.scopeEvent('getUserInfo', { userId: 'student-2' }, student, db), null);
  assert.equal(await scope.scopeEvent('getUserInfo', { userId: '13800000002' }, student, db), null);

  const room = await scope.scopeEvent('getRoommates', {
    openid: 'openid-other',
    buildingName: '4',
    roomNumber: '4-101'
  }, student, db);
  assert.equal(room, null);

  const ownRoom = await scope.scopeEvent('getRoommates', { openid: 'client-openid' }, student, db);
  assert.deepEqual(ownRoom, { buildingName: '3', roomNumber: '3-201' });
  assert.equal(ownRoom.openid, undefined);

  const inspections = await scope.scopeEvent('getStudentInspections', {
    studentId: 'student-2',
    dormitoryNumber: '3-201'
  }, student, db);
  assert.equal(inspections, null);

  const ownInspections = await scope.scopeEvent('getStudentInspections', {}, student, db);
  assert.deepEqual(ownInspections, { studentId: 'student-1', dormitoryNumber: '3-201' });

  const ownDetail = await scope.scopeEvent('getInspectionDetail', { id: 'insp-1' }, student, db);
  assert.deepEqual(ownDetail, { id: 'insp-1' });
  const assignedDetail = await scope.scopeEvent('getInspectionDetail', { id: 'insp-2' }, student, db);
  assert.deepEqual(assignedDetail, { id: 'insp-2' });

  const tasks = await scope.scopeEvent('getStudentInspectionTasks', { studentId: 'S1002' }, student, db);
  assert.equal(tasks, null);
  const ownTasks = await scope.scopeEvent('getStudentInspectionTasks', {}, student, db);
  assert.equal(ownTasks.studentId, 'student-1');
});

test('学生撤回和提交只覆盖分配给自己的任务与本人寝室', async () => {
  const db = cloud();
  assert.equal(await scope.scopeEvent('revokeTasksByDormNumbers', {
    studentId: 'student-2',
    dormitoryNumbers: ['4-101']
  }, student, db), null);
  assert.equal(await scope.scopeEvent('revokeTasksByDormNumbers', {
    studentId: 'student-1',
    dormitoryNumbers: ['4-101', '3-201']
  }, student, db), null);

  const revoked = await scope.scopeEvent('revokeTasksByDormNumbers', {
    dormitoryNumbers: ['4-101']
  }, student, db);
  assert.deepEqual(revoked, { studentId: 'student-1', dormitoryNumbers: ['4-101'] });

  assert.equal(await scope.scopeEvent('saveInspectionResult', {
    teacherId: 'teacher-2',
    isStudentInspector: false,
    inspectionData: { dormitoryNumber: '3-201', totalScore: 90 }
  }, student, db), null);

  const saved = await scope.scopeEvent('saveInspectionResult', {
    teacherId: 'teacher-2',
    inspectorId: 'teacher-2',
    inspectionData: { dormitoryNumber: '4-101', totalScore: 80, photos: ['cloud://a'] }
  }, student, db);
  assert.equal(saved.teacherId, 'student-1');
  assert.equal(saved.isStudentInspector, true);
  assert.equal(saved.inspectionData.dormitoryNumber, '4-101');
  assert.equal(saved.inspectionData.studentInspectorId, 'student-1');

  assert.equal(await scope.scopeEvent('submitRectification', {
    inspectionId: 'insp-2',
    content: '已整理',
    photos: ['cloud://a'],
    userInfo: { studentId: 'student-2', phone: '13800000002' }
  }, student, db), null);

  const submitted = await scope.scopeEvent('submitRectification', {
    inspectionId: 'insp-1',
    content: '已整理',
    photos: ['cloud://a'],
    userInfo: { studentId: 'student-2', role: 'admin' }
  }, student, db);
  assert.equal(submitted.userInfo.studentId, 'student-1');
  assert.equal(submitted.userInfo.role, undefined);
  assert.equal(saved.inspectionData.ruleVersion, undefined);
  assert.equal(await scope.scopeEvent('submitRectification', {
    inspectionId: 'insp-1',
    content: '已整理',
    photos: ['cloud://a']
  }, teacher, db), null);
});

test('查寝规则版本只接受非负安全整数，不改变寝室权限', async () => {
  const db = cloud();
  const base = {
    dormitoryNumber: '3-201',
    totalScore: 80,
    photos: ['cloud://a'],
    checkItems: [{ id: 'bed', name: '床铺' }, { id: '__rule_version__', version: 9 }],
    issues: []
  };
  const saved = await scope.scopeEvent('saveInspectionResult', {
    teacherId: 'teacher-2',
    inspectionData: { ...base, ruleVersion: 2 }
  }, teacher, db);
  assert.equal(saved.teacherId, 'teacher-1');
  assert.equal(saved.inspectionData.ruleVersion, 2);
  assert.deepEqual(saved.inspectionData.checkItems, [{ id: 'bed', name: '床铺' }]);

  const biggest = await scope.scopeEvent('saveInspectionResult', {
    inspectionData: { ...base, ruleVersion: Number.MAX_SAFE_INTEGER }
  }, teacher, db);
  assert.equal(biggest.inspectionData.ruleVersion, Number.MAX_SAFE_INTEGER);

  const omitted = await scope.scopeEvent('saveInspectionResult', {
    inspectionData: { ...base }
  }, teacher, db);
  assert.equal(Object.hasOwn(omitted.inspectionData, 'ruleVersion'), false);

  for (const ruleVersion of [-1, 1.5, '2', Number.MAX_SAFE_INTEGER + 1, true]) {
    assert.equal(await scope.scopeEvent('saveInspectionResult', {
      inspectionData: { ...base, ruleVersion }
    }, teacher, db), null, String(ruleVersion));
  }

  assert.equal(await scope.scopeEvent('saveInspectionResult', {
    inspectionData: { ...base, dormitoryNumber: '4-101', ruleVersion: 2 }
  }, teacher, db), null);
  assert.equal(await scope.scopeEvent('saveInspectionResult', {
    inspectionData: { ...base, ruleVersion: 2 }
  }, student, db), null);
});

test('教师不能跨分管范围，工号和文档编号都能对应到本人', async () => {
  const db = cloud();
  assert.equal(await scope.scopeEvent('getStudentsList', { teacherId: 'teacher-2' }, teacher, db), null);
  assert.equal(await scope.scopeEvent('getDormitoryList', {
    teacherId: 'teacher-1',
    onlyResponsible: false
  }, teacher, db), null);
  assert.equal(await scope.scopeEvent('getDormitoryList', {
    selectedDormitories: ['3-201', '4-101']
  }, teacher, db), null);

  const list = await scope.scopeEvent('getStudentsList', { teacherId: 'T001', filterCondition: { role: 'admin', class: '一班' } }, teacher, db);
  assert.equal(list.teacherId, 'teacher-1');
  assert.deepEqual(list.filterCondition, { class: '一班' });

  const dorms = await scope.scopeEvent('getDormitoryList', { teacherId: 'T001' }, teacher, db);
  assert.equal(dorms.teacherId, 'teacher-1');
  assert.equal(dorms.onlyResponsible, true);

  assert.deepEqual(await scope.scopeEvent('getDormitoryDetail', { dormitoryId: '4-101' }, teacher, db), null);
  assert.deepEqual(await scope.scopeEvent('getDormitoryDetail', { dormitoryId: 'dorm-1' }, teacher, db), { dormitoryId: 'dorm-1' });
  assert.deepEqual(await scope.scopeEvent('getDormitoryDetail', { dormitoryId: '6-101' }, teacher, db), { dormitoryId: 'dorm-6' });

  const ownStudent = await scope.scopeEvent('getUserInfo', { userId: '13800000001' }, teacher, db);
  assert.equal(ownStudent.userId, 'student-1');
  const byWorkNumber = await scope.scopeEvent('getUserInfo', { userId: 'student-3' }, teacher, db);
  assert.equal(byWorkNumber.userId, 'student-3');
  assert.equal(await scope.scopeEvent('getUserInfo', { userId: 'student-2' }, teacher, db), null);
  assert.equal(await scope.scopeEvent('getInspectionDetail', { id: 'insp-2' }, teacher, db), null);
  assert.deepEqual(await scope.scopeEvent('getInspectionDetail', { id: 'insp-1' }, teacher, db), { id: 'insp-1' });

  assert.equal(await scope.scopeEvent('getDormitoryTags', { dormitoryNumbers: ['3-201', '4-101'] }, teacher, db), null);
  const tags = await scope.scopeEvent('getDormitoryTags', { dormitoryNumbers: ['3-201'], teacherId: 'teacher-2' }, teacher, db);
  assert.equal(tags, null);
  const ownTags = await scope.scopeEvent('getDormitoryTags', { dormitoryNumbers: ['6-101'] }, teacher, db);
  assert.deepEqual(ownTags.dormitoryNumbers, ['6-101']);
  assert.equal(ownTags.teacherId, 'teacher-1');
});

test('查寝分配、撤回和整改审核在产生结果前校验全部对象', async () => {
  const db = cloud();
  assert.equal(await scope.scopeEvent('assignInspectionTasks', {
    teacherId: 'teacher-2',
    assignedBy: 'admin',
    assignments: [
      { studentId: 'student-1', dormitoryNumber: '3-201', studentName: '假名' },
      { studentId: 'student-2', dormitoryNumber: '4-101' }
    ]
  }, teacher, db), null);

  const assigned = await scope.scopeEvent('assignInspectionTasks', {
    teacherId: 'T001',
    assignments: [
      { studentId: 'S1001', dormitoryNumber: '3-201', studentName: '假名', description: '晚间检查' },
      { studentId: 'student-3', dormitoryNumber: '6-101' }
    ]
  }, teacher, db);
  assert.equal(assigned.teacherId, 'teacher-1');
  assert.equal(assigned.assignedBy, 'teacher');
  assert.deepEqual(assigned.assignments.map((item) => item.studentId), ['student-1', 'student-3']);
  assert.equal(assigned.assignments[0].studentName, '张三');

  assert.equal(await scope.scopeEvent('revokeInspectionTask', { taskId: 'task-2' }, teacher, db), null);
  assert.deepEqual(await scope.scopeEvent('revokeInspectionTask', {
    taskId: 'task-1',
    assignedBy: 'teacher-2'
  }, teacher, db), { taskId: 'task-1' });
  assert.equal(await scope.scopeEvent('revokeInspectionTask', { studentEmployeeId: 'S1002' }, teacher, db), null);
  assert.equal((await scope.scopeEvent('revokeInspectionTask', { studentEmployeeId: 'S1001' }, teacher, db)).studentEmployeeId, 'S1001');

  assert.equal(await scope.scopeEvent('getBatchTasks', { batchId: 'batch-2' }, teacher, db), null);
  assert.deepEqual(await scope.scopeEvent('getBatchTasks', { batchId: 'batch-1' }, teacher, db), { batchId: 'batch-1' });

  const review = await scope.scopeEvent('submitRectificationReview', {
    rectificationId: 'rect-1',
    status: 'approved',
    notes: '通过',
    reviewerId: 'teacher-2',
    reviewerName: '李老师'
  }, teacher, db);
  assert.equal(review.reviewerId, 'teacher-1');
  assert.equal(review.reviewerName, '王老师');
  assert.equal(await scope.scopeEvent('submitRectificationReview', {
    rectificationId: 'rect-2',
    status: 'rejected'
  }, teacher, db), null);

  const removed = await scope.scopeEvent('deleteDormitoryTag', { tagId: 'tag-6', teacherId: 'teacher-2' }, teacher, db);
  assert.deepEqual(removed, { tagId: 'tag-6', teacherId: 'T001' });
  assert.equal(await scope.scopeEvent('deleteDormitoryTag', { tagId: 'tag-2' }, teacher, db), null);
});

test('自助资料和设置只保留本人的个人字段', async () => {
  const db = cloud();
  assert.equal(await scope.scopeEvent('updateUserInfo', {
    userId: 'student-1',
    field: 'role',
    value: 'admin'
  }, teacher, db), null);
  assert.equal(await scope.scopeEvent('updateUserInfo', {
    userId: 'teacher-1',
    field: 'employeeId',
    value: 'T999'
  }, teacher, db), null);
  assert.equal(await scope.scopeEvent('updateUserInfo', {
    userId: 'teacher-2',
    field: 'name',
    value: '冒充'
  }, teacher, db), null);

  const profile = await scope.scopeEvent('updateUserInfo', {
    userId: 'T001',
    field: 'name',
    value: '王老师'
  }, teacher, db);
  assert.deepEqual(profile, { userId: 'teacher-1', field: 'name', value: '王老师' });

  const adminProfile = await scope.scopeEvent('updateUserInfo', {
    userInfo: { name: '管理员', phone: '13700000000', role: 'student', department: '篡改学院' }
  }, admin, db);
  assert.deepEqual(adminProfile.userInfo, { name: '管理员', phone: '13700000000' });
  assert.equal(adminProfile.userId, 'admin-1');

  assert.equal(await scope.scopeEvent('updateUserSettings', {
    userId: 'student-2',
    openid: 'openid-other',
    settings: { notificationEnabled: false, role: 'admin' }
  }, student, db), null);
  const settings = await scope.scopeEvent('updateUserSettings', {
    settings: { notificationEnabled: false }
  }, student, db);
  assert.deepEqual(settings, { userId: 'student-1', settings: { notificationEnabled: false } });

  assert.equal(await scope.scopeEvent('updateUserSubscriptionStatus', {
    userId: 'teacher-2',
    subscriptionStatus: { taskNotification: true, problemNotification: false }
  }, teacher, db), null);
  const subscription = await scope.scopeEvent('updateUserSubscriptionStatus', {
    subscriptionStatus: { taskNotification: true, problemNotification: false, updateTime: '2026-01-01' }
  }, teacher, db);
  assert.deepEqual(subscription.subscriptionStatus, { taskNotification: true, problemNotification: false });
  assert.equal(subscription.userId, 'teacher-1');

  assert.equal(await scope.scopeEvent('bindWechatAccount', { studentId: 'student-1' }, teacher, db), null);
  assert.deepEqual(await scope.scopeEvent('bindWechatAccount', { teacherId: 'T001' }, teacher, db), { userId: 'teacher-1' });
  const synced = await scope.scopeEvent('syncUserData', { openid: 'openid-other' }, teacher, db);
  assert.equal(synced, null);
  assert.deepEqual(await scope.scopeEvent('syncUserData', {}, teacher, db), { openid: 'openid-teacher-1' });
});

test('管理员操作绑定真实操作者，批量目标缺一则整批拒绝', async () => {
  const db = cloud();
  const created = await scope.scopeEvent('addUser', {
    role: 'student',
    name: '新同学',
    phone: '13800000009',
    password: 'shared-password',
    systemPermissions: { all: true },
    operatorId: 'teacher-1'
  }, admin, db);
  assert.equal(created.password, undefined);
  assert.equal(created.systemPermissions, undefined);
  assert.equal(created.operatorId, undefined);
  assert.equal(created.role, 'student');

  assert.equal(await scope.scopeEvent('updateUser', {
    _id: 'student-1',
    role: 'super_admin',
    password: 'plaintext'
  }, admin, db), null);
  const updated = await scope.scopeEvent('updateUser', {
    _id: 'S1001',
    role: 'student',
    name: '张三',
    password: 'plaintext',
    operatorId: 'teacher-2',
    openid: 'stolen'
  }, admin, db);
  assert.equal(updated._id, 'student-1');
  assert.equal(updated.operatorId, 'admin-1');
  assert.equal(updated.password, undefined);
  assert.equal(updated.openid, undefined);

  assert.deepEqual(await scope.scopeEvent('resetUserPassword', {
    userId: 'student-1',
    password: 'choose-one'
  }, admin, db), { userId: 'student-1' });
  assert.deepEqual(await scope.scopeEvent('deleteUser', {
    userId: 'student-2',
    operatorId: 'teacher-1'
  }, admin, db), { userId: 'student-2', operatorId: 'admin-1' });

  assert.equal(await scope.scopeEvent('batchOperateUsers', {
    operation: 'delete',
    userIds: ['student-1', 'missing-user'],
    operatorId: 'teacher-1'
  }, admin, db), null);
  const batch = await scope.scopeEvent('batchOperateUsers', {
    operation: 'updateRole',
    userIds: ['student-1', 'student-2'],
    operatorId: 'teacher-2',
    data: { roleId: 'role-admin', password: 'nope' }
  }, admin, db);
  assert.deepEqual(batch, {
    operation: 'updateRole',
    userIds: ['student-1', 'student-2'],
    operatorId: 'admin-1',
    data: { roleId: 'role-admin' }
  });

  assert.equal(await scope.scopeEvent('batchUpdateStudentIdentities', {
    studentIds: ['S1001', 'S4040'],
    identities: ['cadre']
  }, admin, db), null);
  const identities = await scope.scopeEvent('batchUpdateStudentIdentities', {
    studentIds: ['student-1', 'S1003'],
    identities: ['cadre', 'party']
  }, admin, db);
  assert.deepEqual(identities.studentIds, ['S1001', 'S1003']);
  assert.equal(identities.operatorId, 'admin-1');

  const moved = await scope.scopeEvent('changeStudentTeacher', {
    studentId: 'S1002',
    teacherId: 'T001',
    teacherName: '假老师'
  }, admin, db);
  assert.deepEqual(moved, {
    studentId: 'student-2',
    teacherId: 'teacher-1',
    teacherName: '王老师',
    operatorId: 'admin-1'
  });
  assert.equal(await scope.scopeEvent('batchUpdateDormitories', {
    students: [
      { phone: '13800000001', newDormitory: '3-202' },
      { phone: '13800000999', newDormitory: '3-203' }
    ]
  }, admin, db), null);

  assert.equal(await scope.scopeEvent('semesterDataReset', {
    action: 'execute',
    startDate: '2026-01-01',
    endDate: '2026-06-30',
    collection: 'inspections',
    confirmation: '确认删除'
  }, admin, db), null);
  const reset = await scope.scopeEvent('semesterDataReset', {
    action: 'execute',
    startDate: '2026-01-01',
    endDate: '2026-06-30',
    collection: 'inspections',
    confirmation: '删除学期数据'
  }, admin, db);
  assert.equal(reset.confirmation, '删除学期数据');
  assert.equal(await scope.scopeEvent('semesterPersonnelUpdate', {
    action: 'deleteBatch',
    enrollmentYear: '2024',
    confirmation: '删除2024级学生'
  }, teacher, db), null);
  const year = await scope.scopeEvent('semesterPersonnelUpdate', {
    action: 'deleteBatch',
    enrollmentYear: '2024',
    confirmation: '删除2024级学生'
  }, admin, db);
  assert.equal(year.enrollmentYear, '2024');

  const stats = await scope.scopeEvent('getAdminTrendData', { adminOpenid: 'openid-other', period: 'month' }, admin, db);
  assert.deepEqual(stats, { period: 'month' });
  assert.deepEqual(await scope.scopeEvent('getAdminStats', { adminOpenid: 'openid-other' }, admin, db), {});
});

test('订阅状态只查本人，空标签清理不能跨教师', async () => {
  const db = cloud();
  assert.equal(await scope.scopeEvent('getUserSubscriptionStatus', { userId: 'teacher-2' }, teacher, db), null);
  assert.equal(await scope.scopeEvent('getUserSubscriptionStatus', { userId: 'student-1' }, student, db), null);
  assert.equal(await scope.scopeEvent('getUserSubscriptionStatus', {}, admin, db), null);
  assert.deepEqual(await scope.scopeEvent('getUserSubscriptionStatus', { userId: 'T001' }, teacher, db), {
    userId: 'teacher-1'
  });
  assert.deepEqual(await scope.scopeEvent('getUserSubscriptionStatus', {}, teacher, db), {
    userId: 'teacher-1'
  });

  assert.equal(await scope.scopeEvent('cleanEmptyDormitoryTags', { teacherId: 'teacher-2' }, teacher, db), null);
  assert.equal(await scope.scopeEvent('cleanEmptyDormitoryTags', { teacherId: 'T002', phone: '13900000002' }, teacher, db), null);
  assert.equal(await scope.scopeEvent('cleanEmptyDormitoryTags', {}, student, db), null);
  assert.equal(await scope.scopeEvent('cleanEmptyDormitoryTags', {}, admin, db), null);
  assert.deepEqual(await scope.scopeEvent('cleanEmptyDormitoryTags', { teacherId: 'T001' }, teacher, db), {
    teacherId: 'teacher-1'
  });
  assert.deepEqual(await scope.scopeEvent('cleanEmptyDormitoryTags', {}, teacher, db), {
    teacherId: 'teacher-1'
  });
});

test('页面聚合入口只去掉客户端身份，不替函数授权', async () => {
  const db = cloud();
  const page = await scope.scopeEvent('getPageData', {
    page: 'teacher-home',
    userId: 'student-2',
    role: 'admin',
    openid: 'openid-other',
    filters: { building: '3' }
  }, student, db);
  assert.deepEqual(page, { page: 'teacher-home', filters: { building: '3' } });
});

test('学校配置只接受白名单，客户端不能选集合或角色', async () => {
  const db = cloud();
  const config = {
    schoolName: '青岚示范学校',
    colleges: ['青岚书院'],
    buildings: [{ campus: '', name: '01', code: 'drop-me' }],
    inspection: {
      scoringEnabled: false,
      issueTypes: [
        { id: 'floor_dust', name: '地面有灰', category: 'hygiene', severity: 'warning', deduction: 0 }
      ]
    },
    notifications: { taskTemplateId: '', problemTemplateId: '' },
    password: 'hidden-pass',
    role: 'admin'
  };

  for (const actor of [admin, teacher, student]) {
    assert.deepEqual(await scope.scopeEvent('getSchoolConfig', {}, actor, db), {});
    assert.equal(await scope.scopeEvent('getSchoolConfig', { collection: 'users', role: 'admin' }, actor, db), null);
  }
  assert.equal(await scope.scopeEvent('saveSchoolConfig', { version: 0, config }, teacher, db), null);
  assert.equal(await scope.scopeEvent('saveSchoolConfig', { version: 0, config }, student, db), null);
  assert.equal(await scope.scopeEvent('saveSchoolConfig', {
    version: 0,
    config,
    collection: 'users',
    role: 'admin'
  }, admin, db), null);
  assert.deepEqual(await scope.scopeEvent('saveSchoolConfig', { version: '0', config }, admin, db), { invalid: true });

  const saved = await scope.scopeEvent('saveSchoolConfig', { version: 0, config }, admin, db);
  assert.equal(saved.version, 0);
  assert.equal(saved.config.password, undefined);
  assert.equal(saved.config.role, undefined);
  assert.deepEqual(saved.config.buildings, [{ campus: '', name: '01' }]);
  assert.equal(saved.collection, undefined);
});
