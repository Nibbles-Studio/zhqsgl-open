'use strict';

// 白名单按当前小程序页面里的云函数引用整理。未列出的函数默认拒绝。

const ALLOWED_ROLES = Object.freeze(['admin', 'teacher', 'student']);

const ADMIN = Object.freeze(['admin']);
const TEACHER = Object.freeze(['teacher']);
const STUDENT = Object.freeze(['student']);
const ADMIN_TEACHER = Object.freeze(['admin', 'teacher']);
const TEACHER_STUDENT = Object.freeze(['teacher', 'student']);
const ALL = Object.freeze(['admin', 'teacher', 'student']);

function business(roles) {
  return Object.freeze({ kind: 'business', roles });
}

function retired() {
  return Object.freeze({ kind: 'retired' });
}

const POLICIES = Object.freeze({
  userLogin: Object.freeze({ kind: 'public' }),
  getSession: Object.freeze({ kind: 'session' }),
  logout: Object.freeze({ kind: 'session' }),
  changeUserPassword: Object.freeze({ kind: 'session' }),
  sendSubscriptionMessage: Object.freeze({ kind: 'internal' }),

  login: retired(),
  userRegister: retired(),
  resetStudentPassword: retired(),
  generateVerificationCode: retired(),
  verifyCode: retired(),

  // 目录还在，但页面、getPageData 和其他云函数都没有调用。显式停用，已登录也不执行。
  addDormitory: retired(),
  addInspectionRecord: retired(),
  addPhotoToInspection: retired(),
  exportAnalysisReport: retired(),
  fixInspectionStatus: retired(),
  fixMissingDormitoryNumber: retired(),
  fixMissingInspector: retired(),
  getAdminAssignedTasks: retired(),
  getAnalyticsData: retired(),
  getDormitoryInspections: retired(),
  getDormitoryStats: retired(),
  getInspectionRecords: retired(),
  getInspectionStats: retired(),
  getRealtimeData: retired(),
  getRectificationDetail: retired(),
  getSystemStats: retired(),
  getTeacherAssignedTasks: retired(),
  getTeacherDashboardStats: retired(),
  getTeacherManageStats: retired(),
  getTeacherStats: retired(),
  getTeacherTasks: retired(),
  getUserPermissions: retired(),
  getUserStats: retired(),
  submitInspectionReport: retired(),
  submitProblem: retired(),
  syncDormitoriesForImport: retired(),
  updateDormitoriesTeacher: retired(),
  uploadPhotos: retired(),

  // 管理员页面，或任务明确限定为管理员。
  addUser: business(ADMIN),
  updateUser: business(ADMIN),
  resetUserPassword: business(ADMIN),
  batchAssociateDormitories: business(ADMIN),
  batchAssociateStudents: business(ADMIN),
  batchDormitorySync: business(ADMIN),
  batchImportUsers: business(ADMIN),
  batchOperateUsers: business(ADMIN),
  batchUpdateDormitories: business(ADMIN),
  batchUpdateStudentIdentities: business(ADMIN),
  changeStudentTeacher: business(ADMIN),
  deleteDormitoryTags: business(ADMIN),
  deleteInspectionRecord: business(ADMIN),
  deleteUser: business(ADMIN),
  exportInspectionRecords: business(ADMIN),
  generateExcelTemplate: business(ADMIN),
  generateStudentImportTemplate: business(ADMIN),
  getAdminStats: business(ADMIN),
  getAdminTrendData: business(ADMIN),
  getAdminUserStats: business(ADMIN),
  getAdminUsersList: business(ADMIN),
  getAllDormitories: business(ADMIN),
  getAllDormitoryTags: business(ADMIN),
  getDataOverview: business(ADMIN),
  getUserLoginHistory: business(ADMIN),
  parseExcelFile: business(ADMIN),
  semesterDataReset: business(ADMIN),
  semesterPersonnelUpdate: business(ADMIN),
  saveSchoolConfig: business(ADMIN),

  // 教师页面。
  addDormitoryTag: business(TEACHER),
  updateDormitoryTag: business(TEACHER),
  batchUpdateDormitoryTags: business(TEACHER),
  cleanEmptyDormitoryTags: business(TEACHER),
  generateInspectionReport: business(TEACHER),
  getDormitoryDetail: business(TEACHER),
  getDormitoryFilterOptions: business(TEACHER),
  getDormitoryTags: business(TEACHER),
  getDormitoryTagsPaginated: business(TEACHER),
  getInspectionStatistics: business(TEACHER),
  getProblemStatusStats: business(TEACHER),
  getStudentCadres: business(TEACHER),
  getStudentsList: business(TEACHER),
  getTeacherInspections: business(TEACHER),
  getTeacherInspectionsPaginated: business(TEACHER),
  getTeacherStatistics: business(TEACHER),
  submitRectificationReview: business(TEACHER),
  syncUserData: business(TEACHER),
  updateInspectionDetail: business(TEACHER),
  updateUserSubscriptionStatus: business(TEACHER),
  getUserSubscriptionStatus: business(TEACHER),

  // 学生页面。
  getDormitoryInfo: business(STUDENT),
  getRoommates: business(STUDENT),
  getStudentInspectionStats: business(STUDENT),
  getStudentInspectionTasks: business(STUDENT),
  getStudentInspections: business(STUDENT),
  getUserSettings: business(STUDENT),
  revokeTasksByDormNumbers: business(STUDENT),
  updateUserSettings: business(STUDENT),

  // 多个角色的页面都会调用。对象范围由 scope.js 再校验。
  assignInspectionTasks: business(ADMIN_TEACHER),
  deleteDormitoryTag: business(ADMIN_TEACHER),
  exportDataOverview: business(ADMIN_TEACHER),
  getBatchList: business(ADMIN_TEACHER),
  getBatchTasks: business(ADMIN_TEACHER),
  getDormitoryList: business(ADMIN_TEACHER),
  revokeInspectionTask: business(ADMIN_TEACHER),
  updateUserInfo: business(ADMIN_TEACHER),
  bindWechatAccount: business(TEACHER_STUDENT),
  getInspectionDetail: business(TEACHER_STUDENT),
  saveInspectionResult: business(TEACHER_STUDENT),
  submitRectification: business(TEACHER_STUDENT),
  getUserInfo: business(ALL),

  // 后续页面聚合入口。真实对象权限由函数内部再次校验。
  getPageData: business(ALL),
  getSchoolConfig: business(ALL)
});

function getPolicy(name) {
  if (typeof name !== 'string' || !Object.prototype.hasOwnProperty.call(POLICIES, name)) {
    return Object.freeze({ kind: 'deny' });
  }
  return POLICIES[name];
}

function isAllowedRole(role) {
  return ALLOWED_ROLES.includes(role);
}

module.exports = {
  ALLOWED_ROLES,
  POLICIES,
  getPolicy,
  isAllowedRole
};
