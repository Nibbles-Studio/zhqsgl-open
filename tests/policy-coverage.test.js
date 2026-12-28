'use strict';

const assert = require('node:assert/strict');
const path = require('node:path');
const test = require('node:test');

const roles = require('../server/shared/roles');
const audit = require('./support/repo-audit');

const ROOT = path.resolve(__dirname, '..');

const RETIRED = [
  'login',
  'userRegister',
  'resetStudentPassword',
  'generateVerificationCode',
  'verifyCode',
  'addDormitory',
  'addInspectionRecord',
  'addPhotoToInspection',
  'exportAnalysisReport',
  'fixInspectionStatus',
  'fixMissingDormitoryNumber',
  'fixMissingInspector',
  'getAdminAssignedTasks',
  'getAnalyticsData',
  'getDormitoryInspections',
  'getDormitoryStats',
  'getInspectionRecords',
  'getInspectionStats',
  'getRealtimeData',
  'getRectificationDetail',
  'getSystemStats',
  'getTeacherAssignedTasks',
  'getTeacherDashboardStats',
  'getTeacherManageStats',
  'getTeacherStats',
  'getTeacherTasks',
  'getUserPermissions',
  'getUserStats',
  'submitInspectionReport',
  'submitProblem',
  'syncDormitoriesForImport',
  'updateDormitoriesTeacher',
  'uploadPhotos'
];

const REMOVED = [
  'getRandomDormitory',
  'sendBatchRectificationReminder',
  'testAdminStats'
];

const BUSINESS = {
  admin: [
    'addUser', 'updateUser', 'resetUserPassword', 'batchAssociateDormitories',
    'batchAssociateStudents', 'batchDormitorySync', 'batchImportUsers', 'batchOperateUsers',
    'batchUpdateDormitories', 'batchUpdateStudentIdentities', 'changeStudentTeacher',
    'deleteDormitoryTags', 'deleteInspectionRecord', 'deleteUser', 'exportInspectionRecords',
    'generateExcelTemplate', 'generateStudentImportTemplate', 'getAdminStats',
    'getAdminTrendData', 'getAdminUserStats', 'getAdminUsersList', 'getAllDormitories',
    'getAllDormitoryTags', 'getDataOverview', 'getUserLoginHistory', 'parseExcelFile',
    'semesterDataReset', 'semesterPersonnelUpdate', 'saveSchoolConfig'
  ],
  teacher: [
    'addDormitoryTag', 'updateDormitoryTag', 'batchUpdateDormitoryTags', 'cleanEmptyDormitoryTags',
    'generateInspectionReport', 'getDormitoryDetail', 'getDormitoryFilterOptions', 'getDormitoryTags',
    'getDormitoryTagsPaginated', 'getInspectionStatistics', 'getProblemStatusStats', 'getStudentCadres',
    'getStudentsList', 'getTeacherInspections', 'getTeacherInspectionsPaginated', 'getTeacherStatistics',
    'submitRectificationReview', 'syncUserData', 'updateInspectionDetail',
    'updateUserSubscriptionStatus', 'getUserSubscriptionStatus'
  ],
  student: [
    'getDormitoryInfo', 'getRoommates', 'getStudentInspectionStats', 'getStudentInspectionTasks',
    'getStudentInspections', 'getUserSettings', 'revokeTasksByDormNumbers', 'updateUserSettings'
  ],
  adminTeacher: [
    'assignInspectionTasks', 'deleteDormitoryTag', 'exportDataOverview', 'getBatchList',
    'getBatchTasks', 'getDormitoryList', 'revokeInspectionTask', 'updateUserInfo'
  ],
  teacherStudent: [
    'bindWechatAccount', 'getInspectionDetail', 'saveInspectionResult', 'submitRectification'
  ],
  all: ['getUserInfo', 'getPageData', 'getSchoolConfig']
};

const ROLE_LISTS = {
  admin: ['admin'],
  teacher: ['teacher'],
  student: ['student'],
  adminTeacher: ['admin', 'teacher'],
  teacherStudent: ['teacher', 'student'],
  all: ['admin', 'teacher', 'student']
};

test('策略、目录和页面调用一致', () => {
  const directories = audit.listFunctions(ROOT);
  const report = audit.policyReport(ROOT, roles);
  const declared = Object.keys(roles.POLICIES).sort();

  assert.deepEqual(report.undeclared, []);
  assert.deepEqual(report.missingDir, []);
  assert.deepEqual(report.calledButDenied, []);
  assert.deepEqual(report.calledButMissing, []);
  assert.deepEqual(declared, directories);
  assert.equal(directories.length, 111);

  for (const name of report.calls) {
    const policy = roles.getPolicy(name);
    assert.ok(directories.includes(name), name);
    assert.ok(['public', 'session', 'business'].includes(policy.kind), name);
  }
  for (const name of REMOVED) {
    assert.equal(report.calls.includes(name), false, name);
    assert.equal(roles.getPolicy(name).kind, 'deny', name);
    assert.equal(Object.prototype.hasOwnProperty.call(roles.POLICIES, name), false, name);
  }
});

test('未启用旧入口显式停用，未知函数仍然拒绝', () => {
  const retired = Object.keys(roles.POLICIES)
    .filter((name) => roles.POLICIES[name].kind === 'retired')
    .sort();
  assert.deepEqual(retired, [...RETIRED].sort());
  for (const name of RETIRED) {
    assert.equal(roles.getPolicy(name).kind, 'retired', name);
    assert.equal(roles.POLICIES[name].roles, undefined, name);
  }
  assert.equal(roles.getPolicy('extraUnknownFunction').kind, 'deny');
  assert.equal(Object.prototype.hasOwnProperty.call(roles.POLICIES, 'extraUnknownFunction'), false);
  assert.equal(roles.getPolicy('userLogin').kind, 'public');
  assert.equal(roles.getPolicy('getSession').kind, 'session');
  assert.equal(roles.getPolicy('logout').kind, 'session');
  assert.equal(roles.getPolicy('changeUserPassword').kind, 'session');
  assert.equal(roles.getPolicy('sendSubscriptionMessage').kind, 'internal');
});

test('现有业务角色范围保持不变', () => {
  const expected = {};
  for (const [group, names] of Object.entries(BUSINESS)) {
    for (const name of names) expected[name] = ROLE_LISTS[group];
  }
  const actual = {};
  for (const [name, policy] of Object.entries(roles.POLICIES)) {
    if (policy.kind !== 'business') continue;
    actual[name] = [...policy.roles];
  }
  assert.deepEqual(actual, expected);
});
