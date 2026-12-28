'use strict';

const { describe, test, before, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');

const { copySharedSources } = require('../scripts/prepare-cloud.js');
const { createMemoryCloud } = require('./support/memory-cloud');
const session = require('../server/shared/session');
const scope = require('../server/shared/scope');

const ROOT = path.resolve(__dirname, '..');
const XLSX = require('xlsx');
const CLOUD_KEY = Symbol.for('sturgeon.importRoundtrip.cloud');
const SECRET = 'Fixture-Secret-8844';

copySharedSources(
  path.join(ROOT, 'server', 'shared'),
  path.join(ROOT, 'cloudfunctions', 'batchImportUsers', '_shared')
);
copySharedSources(
  path.join(ROOT, 'server', 'shared'),
  path.join(ROOT, 'cloudfunctions', 'generateStudentImportTemplate', '_shared')
);

const cloud = createMemoryCloud();
const uploads = [];
cloud.uploadFile = async ({ cloudPath, fileContent }) => {
  const body = Buffer.isBuffer(fileContent) ? Buffer.from(fileContent) : Buffer.from(fileContent);
  uploads.push({ cloudPath, fileContent: body });
  return { fileID: 'cloud://fixture/templates/student.xlsx' };
};
cloud.getTempFileURL = async () => ({
  fileList: [{
    fileID: 'cloud://fixture/templates/student.xlsx',
    tempFileURL: 'https://example.invalid/student-template.xlsx',
    status: 0
  }]
});
globalThis[CLOUD_KEY] = cloud;

const sdkDir = fs.mkdtempSync(path.join(os.tmpdir(), 'import-roundtrip-'));
const sdkFile = path.join(sdkDir, 'wx-server-sdk.js');
fs.writeFileSync(sdkFile, "'use strict';\nmodule.exports = globalThis[Symbol.for('sturgeon.importRoundtrip.cloud')];\n");

const originalResolve = Module._resolveFilename;
Module._resolveFilename = function resolve(request, parent, isMain, options) {
  if (request === 'wx-server-sdk') return sdkFile;
  return originalResolve.call(this, request, parent, isMain, options);
};

const batchImportUsers = require('../cloudfunctions/batchImportUsers/index.js');
const generateStudentImportTemplate = require('../cloudfunctions/generateStudentImportTemplate/index.js');

function adminUser(extra) {
  return {
    _id: 'admin-1',
    role: 'admin',
    status: '正常',
    mustChangePassword: false,
    authVersion: 0,
    name: '管理员',
    phone: '13900000000',
    ...extra
  };
}

function teacherUser() {
  return {
    _id: 'teacher-1',
    role: 'teacher',
    status: '正常',
    mustChangePassword: false,
    authVersion: 0,
    name: '辅教师',
    phone: '13900000001'
  };
}

async function clearCollections() {
  const picture = cloud.snapshot();
  for (const name of Object.keys(picture)) {
    for (const doc of picture[name]) {
      await cloud.database().collection(name).doc(doc._id).remove();
    }
  }
}

async function signIn(user, openid) {
  cloud.setOpenId(openid);
  await cloud.importDocs('users', [user]);
  await session.issueSession(cloud, user);
}

function people() {
  return (cloud.snapshot().users || []).filter((user) => user._id !== 'admin-1' && user._id !== 'teacher-1');
}

function person(name) {
  return people().find((user) => user.name === name);
}

function workbook(rows, sheetName) {
  const sheet = XLSX.utils.aoa_to_sheet(rows);
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, sheet, sheetName || '学生数据');
  return XLSX.write(book, { type: 'buffer', bookType: 'xlsx' });
}

function fileEvent(buffer, extra) {
  return { fileData: Buffer.from(buffer).toString('base64'), ...extra };
}

function rangedBook(ref, rows) {
  const sheet = XLSX.utils.aoa_to_sheet(rows);
  sheet['!ref'] = ref;
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, sheet, '学生数据');
  return XLSX.write(book, { type: 'buffer', bookType: 'xlsx' });
}

function sheetSize(buffer) {
  const book = XLSX.read(buffer, { type: 'buffer', cellDates: false });
  const range = XLSX.utils.decode_range(book.Sheets[book.SheetNames[0]]['!ref']);
  return {
    rows: range.e.r - range.s.r + 1,
    cols: range.e.c - range.s.c + 1
  };
}

function assertSameString(actual, expected) {
  assert.equal(typeof actual, 'string');
  assert.equal(actual.length, expected.length);
  if (actual !== expected) assert.fail(`string mismatch at length ${actual.length}`);
}

function callImport(buffer, extra) {
  return batchImportUsers.main(fileEvent(buffer, extra), {});
}

async function withLogs(fn) {
  const lines = [];
  const methods = ['log', 'info', 'warn', 'error', 'debug'];
  const saved = {};
  for (const method of methods) {
    saved[method] = console[method];
    console[method] = (...args) => {
      lines.push(args.map((item) => {
        if (typeof item === 'string') return item;
        try {
          return JSON.stringify(item);
        } catch (error) {
          return String(item);
        }
      }).join(' '));
    };
  }
  try {
    const result = await fn();
    return { result, lines };
  } finally {
    for (const method of methods) console[method] = saved[method];
  }
}

function assertNoSecret(value, needles) {
  const text = JSON.stringify(value);
  for (const needle of needles) {
    assert.equal(text.includes(needle), false, needle);
  }
  assert.equal(text.includes('passwordHash'), false);
  assert.equal(text.includes(SECRET), false);
}

function assertInactive(user) {
  assert.equal(user.status, '未激活');
  assert.equal(user.authVersion, 0);
  assert.equal(user.mustChangePassword, true);
  assert.equal(user.lastLogin, null);
  assert.equal(Object.hasOwn(user, 'password'), false);
  assert.equal(Object.hasOwn(user, 'passwordHash'), false);
}

describe('学生模板与批量导入的真实工作簿', { concurrency: false, timeout: 30000 }, () => {
  before(async () => {
    await clearCollections();
  });

  beforeEach(async () => {
    uploads.length = 0;
    await clearCollections();
    await signIn(adminUser(), 'openid-admin');
  });

  test('生成的模板是真实工作簿，示例不在导入表里', async () => {
    const created = await withLogs(() => generateStudentImportTemplate.main({ type: 'student' }, {}));
    assert.equal(created.result.success, true);
    assert.equal(created.result.data.fileName, '学生导入模板.xlsx');
    assert.equal(created.result.data.templateUrl, 'https://example.invalid/student-template.xlsx');
    assert.equal(uploads.length, 1);
    assert.equal(uploads[0].cloudPath, 'templates/学生导入模板.xlsx');
    assert.equal(uploads[0].fileContent.subarray(0, 2).toString('binary'), 'PK');
    assertNoSecret(created.result, ['13800001001', '0012022001', '示例甲']);
    assert.equal(created.lines.join('\n').includes('示例甲'), false);
    assert.equal(created.lines.join('\n').includes('13800001001'), false);

    const book = XLSX.read(uploads[0].fileContent, { type: 'buffer' });
    assert.deepEqual(book.SheetNames, ['学生数据', '示例']);
    const dataRows = XLSX.utils.sheet_to_json(book.Sheets['学生数据'], { header: 1, raw: true });
    const sampleRows = XLSX.utils.sheet_to_json(book.Sheets['示例'], { header: 1, raw: true });
    assert.deepEqual(dataRows, [[
      '姓名', '手机号', '学号', '学院', '班级', '入学年份', '性别', '角色', '身份', '邮箱', '寝室号', '是否党员', '是否学生干部', '是否寝室长'
    ]]);
    assert.equal(sampleRows.length, 4);
    assert.deepEqual(sampleRows[0], dataRows[0]);
    assert.deepEqual(sampleRows[1], [
      '示例甲', '13800001001', '0012022001', '计算机学院', '计算机一班', '2022', '男', '学生', '本科生', 'user@example.com', '1-101', '否', '否', '否'
    ]);
    assert.deepEqual(sampleRows[2], [
      '示例乙', '13800001002', '0012022002', '计算机学院', '计算机一班', '2022', '女', '学生', '研究生', 'user@example.com', '1-102', '是', '否', '否'
    ]);
    assert.deepEqual(sampleRows[3], [
      '示例丙', '13800001003', '0012022003', '计算机学院', '计算机一班', '2022', '男', '学生', '专升本', 'user@example.com', '1-103', '否', '是', '是'
    ]);
    const idCell = book.Sheets['示例'].C2;
    assert.equal(idCell.t, 's');
    assert.equal(idCell.v, '0012022001');

    const imported = await callImport(uploads[0].fileContent);
    assert.equal(imported.success, false);
    assert.equal(imported.message, '文件中没有数据');
    assert.equal(people().length, 0);

    const sampleBook = workbook(sampleRows, '学生数据');
    const sampleImport = await callImport(sampleBook);
    assert.equal(sampleImport.success, false);
    assert.equal(sampleImport.message, '文件中没有数据');
    assert.equal(people().length, 0);
    assert.equal(people().some((user) => String(user.name || '').startsWith('示例')), false);
  });

  test('不支持的模板类型不会上传文件', async () => {
    const rejected = await generateStudentImportTemplate.main({ type: 'teacher' }, {});
    assert.equal(rejected.success, false);
    assert.equal(rejected.message, '不支持的模板类型');
    assert.equal(uploads.length, 0);
  });

  test('按模板表头填写后导入，字段、前导零和未激活状态都保留', async () => {
    const headers = [
      '姓名', '手机号', '学号', '学院', '班级', '入学年份', '性别', '角色', '身份', '邮箱', '寝室号', '是否党员', '是否学生干部', '是否寝室长'
    ];
    const rows = [
      headers,
      ['周试', '13800002001', '00123456', '计算机学院', '计算机一班', '2022', '男', '学生', '本科生', 'zhou@example.com', '1-201', '否', '是', '是'],
      ['吴试', '13800002002', '00990002', '', '计算机二班', '2023', '女', '学生', '研究生', 'user@example.com', '1-202', '是', '否', '否'],
      ['郑试', '13800002003', '20210001', '电子工程学院', '电子一班', '2021', '男', '学生', '第二学位', 'zheng@example.com', '2-101', '否', '否', '否']
    ];
    const sheet = XLSX.utils.aoa_to_sheet(rows);
    sheet.C4 = { t: 'n', v: 20210001 };
    sheet.B2 = { t: 'n', v: 13800002001 };
    const book = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(book, sheet, '学生数据');
    const buffer = XLSX.write(book, { type: 'buffer', bookType: 'xlsx' });

    const preview = await callImport(buffer, { parseOnly: true });
    assert.equal(preview.success, true);
    assert.equal(preview.total, 3);
    assert.deepEqual(preview.data.map((item) => item.name), ['周试', '吴试', '郑试']);
    assert.deepEqual(preview.data.map((item) => item.role), ['学生', '学生', '学生']);
    assert.equal(people().length, 0);

    const dry = await callImport(buffer, { dryRun: true });
    assert.equal(dry.success, true);
    assert.equal(dry.total, 3);
    assert.equal(people().length, 0);

    const logged = await withLogs(() => callImport(buffer));
    const imported = logged.result;
    assert.equal(imported.success, true);
    assert.equal(imported.importedCount, 3);
    assert.equal(imported.errorCount, 0);
    assertNoSecret(imported, ['00123456', SECRET]);
    const logText = logged.lines.join('\n');
    assert.equal(logText.includes('13800002001'), false);
    assert.equal(logText.includes('00123456'), false);
    assert.equal(logText.includes('周试'), false);
    assert.equal(logText.includes('zhou@example.com'), false);

    const zhou = person('周试');
    assert.equal(zhou.phone, '13800002001');
    assert.equal(zhou.studentId, '00123456');
    assert.equal(zhou.role, 'student');
    assert.equal(zhou.department, '计算机学院');
    assert.equal(zhou.class, '计算机一班');
    assert.equal(zhou.enrollmentYear, '2022');
    assert.equal(zhou.grade, '2022');
    assert.equal(zhou.gender, '男');
    assert.equal(zhou.identity, '本科生');
    assert.equal(zhou.email, 'zhou@example.com');
    assert.equal(zhou.dormitoryNumber, '1-201');
    assert.equal(zhou.isPartyMember, false);
    assert.equal(zhou.isCadre, true);
    assert.equal(zhou.isLeader, true);
    assert.equal(zhou.isDormitoryLeader, true);
    assert.equal(Object.hasOwn(zhou, 'teacherId'), false);
    assertInactive(zhou);

    const wu = person('吴试');
    assert.equal(wu.studentId, '00990002');
    assert.equal(wu.department, '');
    assert.equal(wu.enrollmentYear, '2023');
    assert.equal(wu.grade, '2023');
    assert.equal(wu.identity, '研究生');
    assert.equal(wu.email, 'user@example.com');
    assert.equal(wu.isPartyMember, true);
    assert.equal(wu.isCadre, false);
    assert.equal(wu.isLeader, false);
    assert.equal(wu.isDormitoryLeader, false);
    assertInactive(wu);

    const zheng = person('郑试');
    assert.equal(zheng.studentId, '20210001');
    assert.equal(zheng.department, '电子工程学院');
    assert.equal(zheng.identity, '第二学位');
    assert.equal(zheng.dormitoryNumber, '2-101');
    assertInactive(zheng);
  });

  test('教师列和别名可以导入，学生模板不必包含这些别名', async () => {
    const teacherBook = workbook([
      ['用户名', '联系电话', '工号', '角色', '学院', '负责班级', '职称', '备注', '密码', '状态'],
      ['钱师', '13800003001', '000321', '教师', '计算机学院', '计算机一班,计算机二班', '讲师', '虚构备注', SECRET, '正常']
    ], '教师');
    const logged = await withLogs(() => callImport(teacherBook));
    assert.equal(logged.result.success, true);
    assert.equal(logged.result.importedCount, 1);
    assertNoSecret(logged.result, [SECRET, '000321']);
    assert.equal(logged.lines.join('\n').includes(SECRET), false);
    assert.equal(logged.lines.join('\n').includes('000321'), false);
    assert.equal(logged.lines.join('\n').includes('13800003001'), false);
    const teacher = person('钱师');
    assert.equal(teacher.role, 'teacher');
    assert.equal(teacher.phone, '13800003001');
    assert.equal(teacher.studentId, '000321');
    assert.equal(teacher.teacherId, '000321');
    assert.equal(teacher.department, '计算机学院');
    assert.equal(teacher.classes, '计算机一班,计算机二班');
    assert.equal(teacher.title, '讲师');
    assert.equal(teacher.remark, '虚构备注');
    assert.equal(Object.hasOwn(teacher, 'dormitoryNumber'), false);
    assert.equal(Object.hasOwn(teacher, 'isLeader'), false);
    assertInactive(teacher);

    const counselorBook = workbook([
      ['姓名', '手机', '工号', '身份', '学院'],
      ['何师', '13800003002', '000777', '辅导员', '计算机学院']
    ]);
    const counselor = await callImport(counselorBook);
    assert.equal(counselor.importedCount, 1);
    const he = person('何师');
    assert.equal(he.role, 'teacher');
    assert.equal(he.studentId, '000777');
    assert.equal(he.teacherId, '000777');
    assert.equal(Object.hasOwn(he, 'identity'), false);
    assertInactive(he);
  });

  test('年级、寝室别名和是非文本会写入实际字段', async () => {
    const gradeBook = workbook([
      ['姓名', '手机号', '学号', '年级', '寝室', '是否党员', '是否学生干部', '是否寝室长', '角色'],
      ['冯试', '13800004001', '00112233', '2022级', '39-101', 'true', 'false', '是', '学生']
    ]);
    const gradeResult = await callImport(gradeBook);
    assert.equal(gradeResult.importedCount, 1);
    const feng = person('冯试');
    assert.equal(feng.studentId, '00112233');
    assert.equal(feng.enrollmentYear, '2022');
    assert.equal(feng.grade, '2022级');
    assert.equal(feng.dormitoryNumber, '39-101');
    assert.equal(feng.isPartyMember, true);
    assert.equal(feng.isCadre, false);
    assert.equal(feng.isLeader, true);
    assert.equal(feng.isDormitoryLeader, true);
    assertInactive(feng);

    const bothBook = workbook([
      ['姓名', '手机号', '学号', '入学年份', '年级', '身份'],
      ['孙试', '13800004002', 'S2021', '2021', '大二', '本科生']
    ]);
    const both = await callImport(bothBook);
    assert.equal(both.importedCount, 1);
    const sun = person('孙试');
    assert.equal(sun.enrollmentYear, '2021');
    assert.equal(sun.grade, '大二');
    assert.equal(sun.identity, '本科生');
    assert.equal(sun.role, 'student');
    assertInactive(sun);
  });

  test('失败行不会入库，重复号码和学号会拒绝', async () => {
    const headers = ['姓名', '手机号', '学号', '角色', '密码', '状态'];
    const buffer = workbook([
      headers,
      ['缺电话', '', '00150001', '学生', SECRET, '正常'],
      ['', '13800005002', '00150002', '学生', SECRET, '正常'],
      ['陈试', '13800005003', '00150003', '学生', SECRET, '正常'],
      ['陈重', '13800005003', '00150004', '学生', SECRET, '正常'],
      ['号重', '13800005005', '00150003', '学生', SECRET, '正常']
    ]);
    const logged = await withLogs(() => callImport(buffer));
    assert.equal(logged.result.success, true);
    assert.equal(logged.result.importedCount, 1);
    assert.equal(logged.result.errorCount, 4);
    assert.equal(person('陈试').studentId, '00150003');
    assert.equal(person('陈试').phone, '13800005003');
    assertInactive(person('陈试'));
    assert.equal(people().length, 1);
    const messages = logged.result.errors.map((item) => item.error).sort();
    assert.deepEqual(messages, ['姓名和手机号为必填字段', '姓名和手机号为必填字段', '学号已存在', '该手机号已被使用']);
    assertNoSecret(logged.result, [SECRET]);
    assert.equal(logged.lines.join('\n').includes(SECRET), false);
    assert.equal(logged.lines.join('\n').includes('13800005003'), false);

    await cloud.importDocs('users', [{
      _id: 'existing-phone',
      role: 'student',
      status: '正常',
      name: '已有',
      phone: '13800005006',
      studentId: '00150006'
    }]);
    const duplicatePhone = await callImport(workbook([
      headers,
      ['新电话', '13800005006', '00150007', '学生', SECRET, '正常']
    ]));
    assert.equal(duplicatePhone.importedCount, 0);
    assert.equal(duplicatePhone.errors[0].error, '该手机号已被使用');
    assert.equal(people().some((user) => user.name === '新电话'), false);

    const duplicateId = await callImport(workbook([
      headers,
      ['新学号', '13800005008', '00150003', '学生', SECRET, '正常']
    ]));
    assert.equal(duplicateId.importedCount, 0);
    assert.equal(duplicateId.errors[0].error, '学号已存在');
  });

  test('分片偏移只导入指定行', async () => {
    const buffer = workbook([
      ['姓名', '手机号', '学号', '角色'],
      ['一分', '13800006001', '00160001', '学生'],
      ['二分', '13800006002', '00160002', '学生'],
      ['三分', '13800006003', '00160003', '学生']
    ]);
    const first = await callImport(buffer, { offset: 0, limit: 1 });
    assert.equal(first.importedCount, 1);
    assert.equal(first.slice.end, 1);
    assert.equal(person('一分').studentId, '00160001');
    const second = await callImport(buffer, { offset: 1, limit: 20 });
    assert.equal(second.importedCount, 2);
    assert.equal(people().length, 3);
    assert.equal(person('三分').studentId, '00160003');
  });

  test('空文件、坏文件和未登录不会写入用户', async () => {
    const missing = await batchImportUsers.main({}, {});
    assert.equal(missing.success, false);
    assert.equal(missing.message, '文件数据为空');
    const blank = await batchImportUsers.main({ fileData: '' }, {});
    assert.equal(blank.code, 'FORBIDDEN');
    const oversized = await batchImportUsers.main({ fileData: 'A'.repeat(8000001) }, {});
    assert.equal(oversized.code, 'FORBIDDEN');
    assert.equal(JSON.stringify(oversized).includes('AAAA'), false);

    const marker = 'SECRET-CELL-VALUE';
    const broken = await withLogs(() => batchImportUsers.main({
      fileData: Buffer.from(marker).toString('base64')
    }, {}));
    assert.equal(broken.result.success, false);
    assert.equal(people().length, 0);
    assert.equal(JSON.stringify(broken.result).includes(marker), false);
    assert.equal(broken.lines.join('\n').includes(marker), false);

    await clearCollections();
    cloud.setOpenId('');
    const denied = await batchImportUsers.main({
      fileData: Buffer.from('Zg==', 'base64').toString('base64'),
      actor: { _id: 'spoof-admin', role: 'admin', status: '正常', mustChangePassword: false }
    }, {});
    assert.equal(denied.code, 'UNAUTHENTICATED');
    assert.equal((cloud.snapshot().users || []).length, 0);

    await clearCollections();
    await signIn(teacherUser(), 'openid-teacher');
    const forbidden = await callImport(workbook([
      ['姓名', '手机号', '学号'],
      ['越权', '13800007001', '00170001']
    ]));
    assert.equal(forbidden.code, 'FORBIDDEN');
    assert.equal(people().length, 0);

    await clearCollections();
    await signIn(adminUser({ mustChangePassword: true }), 'openid-admin-temp');
    const locked = await callImport(workbook([
      ['姓名', '手机号', '学号'],
      ['改密前', '13800007002', '00170002']
    ]));
    assert.equal(locked.code, 'PASSWORD_CHANGE_REQUIRED');
    assert.equal(people().length, 0);
  });

  test('改过邮箱的示例姓名仍可导入', async () => {
    const buffer = workbook([
      ['姓名', '手机号', '学号', '邮箱', '角色'],
      ['示例甲', '13800008001', '00180001', 'other@example.com', '学生']
    ]);
    const imported = await callImport(buffer);
    assert.equal(imported.importedCount, 1);
    assert.equal(person('示例甲').studentId, '00180001');
    assert.equal(person('示例甲').email, 'other@example.com');
    assertInactive(person('示例甲'));
  });

  test('普通入口不接收超长文件，授权导入接口才放行', async () => {
    const marker = 'file-boundary-marker';
    const overFileCap = marker + 'Q'.repeat(8000001 - marker.length);
    const atFileCap = overFileCap.slice(0, 8000000);
    const overCloneCap = overFileCap.slice(0, 8001);
    const admin = adminUser();
    const teacher = teacherUser();

    const info = await scope.scopeEvent('getUserInfo', { fileData: overFileCap }, admin, cloud);
    assert.deepEqual(info, { userId: 'admin-1' });
    assert.equal(JSON.stringify(info).includes(marker), false);

    const template = await scope.scopeEvent('generateStudentImportTemplate', {
      type: 'student',
      fileData: overFileCap
    }, admin, cloud);
    assert.deepEqual(template, { type: 'student' });
    assert.equal(JSON.stringify(template).includes(marker), false);

    const sync = await scope.scopeEvent('batchDormitorySync', {
      fileData: overFileCap,
      offset: 0,
      limit: 5
    }, admin, cloud);
    assert.deepEqual(sync, { offset: 0, limit: 5 });
    assert.equal(JSON.stringify(sync).includes(marker), false);

    const imported = await scope.scopeEvent('batchImportUsers', {
      fileData: overCloneCap,
      type: 'student',
      dryRun: true,
      parseOnly: true,
      offset: 0,
      limit: 5
    }, admin, cloud);
    assertSameString(imported.fileData, overCloneCap);
    assert.equal(imported.type, 'student');
    assert.equal(imported.dryRun, true);
    assert.equal(imported.parseOnly, true);
    assert.equal(imported.offset, 0);
    assert.equal(imported.limit, 5);

    const parsed = await scope.scopeEvent('parseExcelFile', {
      fileData: overCloneCap,
      type: 'student'
    }, admin, cloud);
    assertSameString(parsed.fileData, overCloneCap);
    assert.equal(parsed.type, 'student');

    const atCap = await scope.scopeEvent('batchImportUsers', { fileData: atFileCap }, admin, cloud);
    assertSameString(atCap.fileData, atFileCap);
    const parsedAtCap = await scope.scopeEvent('parseExcelFile', { fileData: atFileCap }, admin, cloud);
    assertSameString(parsedAtCap.fileData, atFileCap);

    assert.equal(await scope.scopeEvent('batchImportUsers', { fileData: overFileCap }, admin, cloud), null);
    assert.equal(await scope.scopeEvent('parseExcelFile', { fileData: overFileCap }, admin, cloud), null);
    assert.equal(await scope.scopeEvent('batchImportUsers', { fileData: overCloneCap }, teacher, cloud), null);
    assert.equal(await scope.scopeEvent('parseExcelFile', { fileData: overCloneCap }, teacher, cloud), null);
    assert.equal(await scope.scopeEvent('batchImportUsers', { fileData: overCloneCap }, null, cloud), null);
    assert.equal(await scope.scopeEvent('parseExcelFile', {
      fileData: overCloneCap
    }, adminUser({ mustChangePassword: true }), cloud), null);

    const workbookBuffer = workbook([
      ['姓名', '手机号'],
      ['边界', '13800009041']
    ]);
    const fileData = Buffer.from(workbookBuffer).toString('base64');
    assert.ok(fileData.length > 8000);
    const realBound = await scope.scopeEvent('batchImportUsers', { fileData }, admin, cloud);
    assertSameString(realBound.fileData, fileData);
    const realParsed = await scope.scopeEvent('parseExcelFile', { fileData }, admin, cloud);
    assertSameString(realParsed.fileData, fileData);
    const ordinary = await scope.scopeEvent('getUserInfo', { fileData }, admin, cloud);
    assert.deepEqual(ordinary, { userId: 'admin-1' });
    assert.equal(JSON.stringify(ordinary).includes(fileData.slice(0, 32)), false);

    const guarded = await withLogs(() => generateStudentImportTemplate.main({
      type: 'student',
      fileData: overFileCap
    }, {}));
    assert.equal(guarded.result.success, true);
    assert.equal(JSON.stringify(guarded.result).includes(marker), false);
    assert.equal(guarded.lines.join('\n').includes(marker), false);
    assert.equal(uploads.length, 1);

    const denied = await batchImportUsers.main({ fileData: overFileCap }, {});
    assert.equal(denied.code, 'FORBIDDEN');
    assert.equal(JSON.stringify(denied).includes(marker), false);
    assert.equal(people().length, 0);
  });

  test('数字格式 00000000 的学工号保留工作簿显示的前导零', async () => {
    const sheet = XLSX.utils.aoa_to_sheet([
      ['姓名', '手机号', '学号', '角色'],
      ['零号', '13800009001', 1234567, '学生'],
      ['工号人', '13800009002', 321, '教师']
    ]);
    sheet.B2 = { t: 'n', v: 13800009001 };
    sheet.C2 = { t: 'n', v: 1234567, z: '00000000' };
    sheet.C3 = { t: 'n', v: 321, z: '00000000' };
    const book = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(book, sheet, '学生数据');
    const buffer = XLSX.write(book, { type: 'buffer', bookType: 'xlsx' });
    const readBack = XLSX.read(buffer, { type: 'buffer', cellDates: false });
    const cells = readBack.Sheets['学生数据'];
    assert.equal(cells.C2.t, 'n');
    assert.equal(cells.C2.v, 1234567);
    assert.equal(cells.C2.w, '01234567');
    assert.equal(cells.C3.t, 'n');
    assert.equal(cells.C3.v, 321);
    assert.equal(cells.C3.w, '00000321');
    assert.equal(cells.B2.t, 'n');
    assert.equal(cells.B2.v, 13800009001);

    const logged = await withLogs(() => callImport(buffer));
    assert.equal(logged.result.success, true);
    assert.equal(logged.result.importedCount, 2);
    assert.equal(logged.result.errorCount, 0);
    const logText = logged.lines.join('\n');
    assert.equal(logText.includes('01234567'), false);
    assert.equal(logText.includes('00000321'), false);
    assert.equal(logText.includes('13800009001'), false);
    assert.equal(logText.includes('13800009002'), false);
    assertNoSecret(logged.result, ['01234567', '00000321']);

    const student = person('零号');
    assert.equal(student.studentId, '01234567');
    assert.equal(student.phone, '13800009001');
    assert.equal(student.role, 'student');
    assertInactive(student);

    const staff = person('工号人');
    assert.equal(staff.studentId, '00000321');
    assert.equal(staff.teacherId, '00000321');
    assert.equal(staff.phone, '13800009002');
    assert.equal(staff.role, 'teacher');
    assertInactive(staff);
  });

  test('工作表行列超过上限时拒绝入库', async () => {
    const sample = [
      ['姓名', '手机号', '学号'],
      ['越界', '13800009011', '00190011']
    ];
    const cases = [
      ['A1:C20001', false],
      ['A1:A1048576', false],
      ['A1:XFD5', false],
      ['A1:BM3', false],
      ['A1:C20000', true],
      ['A1:BL2', true]
    ];
    for (const [ref, allowed] of cases) {
      await clearCollections();
      await signIn(adminUser(), 'openid-admin');
      const buffer = rangedBook(ref, sample);
      const size = sheetSize(buffer);
      const started = Date.now();
      const logged = await withLogs(() => callImport(buffer));
      const elapsed = Date.now() - started;
      assert.ok(elapsed < 2000, `${ref} took ${elapsed}ms`);
      assert.equal(logged.lines.join('\n').includes('13800009011'), false, ref);
      assert.equal(logged.lines.join('\n').includes('越界'), false, ref);
      assert.equal(JSON.stringify(logged.result).includes('13800009011'), false, ref);
      if (allowed) {
        assert.equal(logged.result.success, true, ref);
        assert.equal(logged.result.importedCount, 1, ref);
        assert.equal(person('越界').studentId, '00190011');
        assert.equal(person('越界').phone, '13800009011');
        assertInactive(person('越界'));
      } else {
        assert.equal(logged.result.success, false, ref);
        assert.equal(logged.result.message, `工作表范围过大（${size.rows} 行 × ${size.cols} 列），超过 20000 行或 64 列，已拒绝导入`, ref);
        assert.equal(people().length, 0, ref);
        const dry = await withLogs(() => callImport(buffer, { dryRun: true }));
        const preview = await withLogs(() => callImport(buffer, { parseOnly: true }));
        assert.equal(dry.result.success, false, ref);
        assert.equal(dry.result.message, logged.result.message, ref);
        assert.equal(preview.result.success, false, ref);
        assert.equal(preview.result.message, logged.result.message, ref);
        assert.equal(dry.lines.join('\n').includes('13800009011'), false, ref);
        assert.equal(preview.lines.join('\n').includes('越界'), false, ref);
        assert.equal(people().length, 0, ref);
      }
    }
  });
});
