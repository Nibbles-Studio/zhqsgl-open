'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const { readRestricted, redact, removeOwnDirectory, writeRestricted } = require('./restricted-file');

const DEMO_SEED = 'sturgeon-demo';
const SAMPLE_KEY = 'local-demo-samples';
const DEMO_TASK_DESCRIPTION = '虚构查寝任务：检查地面卫生';
const DEMO_BATCH_ID = 'demo-batch-sturgeon-0001';
const DEMO_BATCH_NAME = '示范查寝';
const ORIGINAL_TASK_KEYS = new Set([
  '_id',
  '_openid',
  'studentId',
  'studentNumber',
  'status',
  'assignedBy',
  'teacherId',
  'dormitoryNumber',
  'description',
  'assignedTime',
  'deadline',
  'createTime',
  'seed'
]);

function loadInit() {
  let imported;
  try {
    imported = require('../database/init-lib');
  } catch (error) {
    throw new Error('数据库初始化模块尚未就绪，本地演示库还不能写入。');
  }
  if (!imported || typeof imported.initLocalDemo !== 'function' || typeof imported.demoDirectory !== 'function') {
    throw new Error('database/init-lib.js 未导出 initLocalDemo 或 demoDirectory。');
  }
  return imported;
}

function missingCollection(error) {
  return Boolean(error && (error.errCode === -502005 || error.code === 'COLLECTION_NOT_EXIST'));
}

function createSdkStore(cloud) {
  if (!cloud || typeof cloud.database !== 'function') {
    throw new Error('本地数据库尚未就绪');
  }
  const db = cloud.database();
  const indexes = new Set();

  async function read(collectionName, query) {
    try {
      let queryRef = db.collection(collectionName);
      if (query) queryRef = queryRef.where(query);
      const result = await queryRef.limit(1000).get();
      return result && Array.isArray(result.data) ? result.data : [];
    } catch (error) {
      if (missingCollection(error)) return [];
      throw error;
    }
  }

  return {
    async ensureCollection(name) {
      try {
        await db.createCollection(name);
        return { action: 'created' };
      } catch (error) {
        if (error && (error.code === 'COLLECTION_EXISTS' || error.errCode === -501001)) {
          return { action: 'exists' };
        }
        throw error;
      }
    },
    async findUsersByRole(role) {
      return read('users', { role });
    },
    async findUserByPhone(phone) {
      const rows = await read('users', { phone });
      return rows[0] || null;
    },
    async findRoles() {
      return read('roles');
    },
    async findByField(collectionName, field, value) {
      return read(collectionName, { [field]: value });
    },
    async insert(collectionName, doc) {
      const created = await db.collection(collectionName).add({ data: doc });
      return { _id: created._id };
    },
    async ensureIndex(collectionName, indexSpec) {
      const key = `${collectionName}:${indexSpec && indexSpec.name}`;
      if (indexes.has(key)) return { action: 'exists' };
      indexes.add(key);
      return { action: 'created' };
    },
    async setAdminOnly() {
      return { action: 'set', acl: 'ADMINONLY' };
    }
  };
}

function acceptablePassword(password, directory) {
  if (password.length < 10 || password.length > 128) return false;
  if (!/[A-Za-z]/.test(password) || !/\d/.test(password)) return false;
  const lowered = password.toLowerCase();
  const banned = ['password', 'admin123456', 'qwerty1234', 'changeme123', '1234567890', '12345678901'];
  if (banned.some((item) => lowered.includes(item))) return false;
  for (const account of directory.accounts) {
    if (account.phone && password.includes(account.phone)) return false;
    if (account.name && password.includes(account.name)) return false;
    if (account.studentId && password.includes(account.studentId)) return false;
    if (account.teacherId && password.includes(account.teacherId)) return false;
  }
  return true;
}

function generatePassword(directory) {
  for (let attempt = 0; attempt < 20; attempt += 1) {
    const password = crypto.randomBytes(18).toString('base64url');
    if (acceptablePassword(password, directory)) return password;
  }
  throw new Error('无法生成演示口令');
}

function generatePasswordSet(directory) {
  const students = directory.accounts.filter((account) => account.role === 'student');
  if (!directory.accounts.some((account) => account.role === 'admin')) {
    throw new Error('演示目录缺少管理员');
  }
  if (!directory.accounts.some((account) => account.role === 'teacher')) {
    throw new Error('演示目录缺少辅导员');
  }
  if (students.some((account) => !account.studentId)) {
    throw new Error('演示学生缺少学号');
  }
  const seen = new Set();
  const next = () => {
    let password = '';
    do {
      password = generatePassword(directory);
    } while (seen.has(password));
    seen.add(password);
    return password;
  };
  const studentPasswords = {};
  for (const student of students) studentPasswords[student.studentId] = next();
  return {
    admin: next(),
    teacher: next(),
    students: studentPasswords
  };
}

function passwordList(passwords) {
  if (!passwords) return [];
  return [passwords.admin, passwords.teacher, ...Object.values(passwords.students || {})];
}

function readPasswordSet(file, directory) {
  if (!file || !fs.existsSync(file)) return null;
  let parsed;
  try {
    parsed = JSON.parse(readRestricted(file).toString('utf8'));
  } catch (error) {
    return null;
  }
  if (!parsed || !Array.isArray(parsed.accounts)) return null;
  const found = { admin: '', teacher: '', students: {} };
  for (const account of parsed.accounts) {
    if (!account || typeof account.password !== 'string' || account.password.length < 10) continue;
    if (account.role === 'admin') found.admin = account.password;
    else if (account.role === 'teacher') found.teacher = account.password;
    else if (account.role === 'student' && account.studentId) found.students[account.studentId] = account.password;
  }
  const students = directory.accounts.filter((account) => account.role === 'student');
  if (!found.admin || !found.teacher) return null;
  if (students.some((account) => !found.students[account.studentId])) return null;
  return found;
}

function writeAccounts(file, directory, passwords) {
  const accounts = directory.accounts.map((account) => {
    let password = '';
    if (account.role === 'admin') password = passwords.admin;
    else if (account.role === 'teacher') password = passwords.teacher;
    else password = passwords.students[account.studentId];
    return {
      role: account.role,
      name: account.name,
      phone: account.phone,
      studentId: account.studentId || '',
      teacherId: account.teacherId || '',
      password
    };
  });
  writeRestricted(file, `${JSON.stringify({
    version: 1,
    createdAt: new Date().toISOString(),
    notice: '虚构演示口令，仅供本机。不要提交、不要转发、不要写入正式环境。在小程序里改密后，以新口令为准，此文件不会自动更新。',
    accounts
  }, null, 2)}\n`);
}

function publicDirectory(directory) {
  return directory.accounts.map((account) => ({
    role: account.role,
    name: account.name,
    phone: account.phone,
    workId: account.studentId || account.teacherId || ''
  }));
}

async function anyUser(cloud) {
  const db = cloud.database();
  try {
    const result = await db.collection('users').limit(1).get();
    return Boolean(result && Array.isArray(result.data) && result.data.length > 0);
  } catch (error) {
    if (missingCollection(error)) return false;
    throw error;
  }
}

async function runInit(cloud, directory, passwords) {
  const { initLocalDemo } = loadInit();
  const admin = directory.accounts.find((account) => account.role === 'admin');
  const options = {
    store: createSdkStore(cloud),
    target: 'local',
    env: {},
    now: Date.now
  };
  if (passwords) {
    options.admin = {
      name: admin.name,
      phone: admin.phone,
      password: passwords.admin
    };
    options.passwords = {
      admin: passwords.admin,
      teacher: passwords.teacher,
      students: passwords.students
    };
  }
  try {
    await initLocalDemo(options);
  } catch (error) {
    const next = new Error(redact(error && error.message ? error.message : '本地演示库初始化失败', passwordList(passwords)));
    next.code = error && error.code;
    throw next;
  }
}

async function findOne(db, collectionName, query) {
  const result = await db.collection(collectionName).where(query).limit(5).get();
  const rows = result && Array.isArray(result.data) ? result.data : [];
  return rows[0] || null;
}

function demoStudent(students, studentId) {
  return students.find((student) => student && student._id === studentId) || null;
}

function validTime(value, fallback) {
  const date = value instanceof Date ? new Date(value.getTime()) : new Date(value);
  if (Number.isNaN(date.getTime())) return fallback;
  return date;
}

function untouchedOriginalTask(task, teacher, dorm, students) {
  if (!task || task.seed !== DEMO_SEED) return false;
  if (task.description !== DEMO_TASK_DESCRIPTION) return false;
  if (task.status !== 'assigned') return false;
  if (!teacher || task.assignedBy !== teacher._id || task.teacherId !== teacher._id) return false;
  if (!dorm || task.dormitoryNumber !== dorm.dormitoryNumber) return false;
  if (task.batchId != null && task.batchId !== '') return false;
  if (task.batchName || task.batchCreateTime) return false;
  if (!demoStudent(students, task.studentId)) return false;
  return Object.keys(task).every((key) => ORIGINAL_TASK_KEYS.has(key));
}

async function listDemoTasks(db) {
  try {
    const result = await db.collection('inspection_stu').where({ seed: DEMO_SEED }).limit(100).get();
    return result && Array.isArray(result.data) ? result.data : [];
  } catch (error) {
    if (missingCollection(error)) return [];
    throw error;
  }
}

async function repairOriginalTask(db, task, student, teacher, header) {
  const when = validTime(task.createTime, new Date());
  await db.collection('inspection_stu').doc(task._id).update({
    data: {
      assignedBy: 'teacher',
      teacherId: teacher._id,
      studentName: student.name || student.realName || '',
      batchId: DEMO_BATCH_ID,
      batchName: DEMO_BATCH_NAME,
      batchCreateTime: when,
      isBatchHeader: header,
      updateTime: new Date()
    }
  });
}

function demoTaskData(student, teacher, dorm, when) {
  return {
    studentId: student._id,
    studentName: student.name || student.realName || '',
    studentNumber: student.studentId || '',
    status: 'assigned',
    assignedBy: 'teacher',
    teacherId: teacher._id,
    dormitoryNumber: dorm.dormitoryNumber,
    description: DEMO_TASK_DESCRIPTION,
    assignedTime: when,
    deadline: new Date(when.getTime() + 7 * 24 * 60 * 60 * 1000),
    createTime: when,
    updateTime: when,
    batchId: DEMO_BATCH_ID,
    batchName: DEMO_BATCH_NAME,
    batchCreateTime: when,
    isBatchHeader: true,
    seed: DEMO_SEED
  };
}

async function ensureSamples(cloud) {
  const db = cloud.database();
  const summary = { inspection: 'skipped', rectification: 'skipped', task: 'skipped' };
  const teacher = await findOne(db, 'users', { role: 'teacher', seed: DEMO_SEED });
  const dorm = await findOne(db, 'dormitories', { seed: DEMO_SEED });
  const studentsResult = await db.collection('users').where({ role: 'student', seed: DEMO_SEED }).limit(10).get();
  const students = studentsResult && Array.isArray(studentsResult.data) ? studentsResult.data.slice() : [];
  students.sort((left, right) => String(left.studentId || '').localeCompare(String(right.studentId || '')));
  if (!teacher || !dorm || students.length === 0) {
    summary.warning = '没有完整的虚构师生或寝室，跳过查寝和整改样例';
    return summary;
  }
  if (!dorm.roomNumber) {
    await db.collection('dormitories').doc(dorm._id).update({
      data: {
        roomNumber: dorm.dormitoryNumber,
        buildingName: dorm.building || ''
      }
    });
  }

  const now = Date.now();
  const sampleIssue = () => ({
    type: '卫生',
    description: '地面有纸屑（虚构样例）',
    status: 'pending'
  });
  let inspection = await findOne(db, 'inspections', { seed: DEMO_SEED });
  if (inspection) {
    summary.inspection = 'exists';
  } else {
    const created = await db.collection('inspections').add({
      data: {
        dormitoryNumber: dorm.dormitoryNumber,
        dormitoryId: dorm._id,
        building: dorm.building || '',
        inspectionTime: now,
        inspectionDate: now,
        inspectorId: teacher._id,
        inspector: teacher.name,
        inspectorName: teacher.name,
        teacherId: teacher._id,
        status: 'completed',
        score: 86,
        totalScore: 86,
        issues: [sampleIssue()],
        problems: [sampleIssue()],
        studentNames: students.flatMap((student) => [student.name, student.realName, student.studentId]).filter(Boolean),
        seed: DEMO_SEED,
        createdAt: now
      }
    });
    inspection = { _id: created._id };
    summary.inspection = 'created';
  }

  const rectification = await findOne(db, 'rectifications', { seed: DEMO_SEED });
  if (rectification) {
    summary.rectification = 'exists';
  } else {
    await db.collection('rectifications').add({
      data: {
        inspectionId: inspection._id,
        dormitoryNumber: dorm.dormitoryNumber,
        dormitoryId: dorm._id,
        status: 'pending',
        description: '请清理地面纸屑（虚构样例）',
        inspector: teacher.name,
        inspectorId: teacher._id,
        studentId: students[0]._id,
        issues: [sampleIssue()],
        submitTime: now,
        createdAt: now,
        deadline: now + 7 * 24 * 60 * 60 * 1000,
        seed: DEMO_SEED
      }
    });
    summary.rectification = 'created';
  }

  const demoTasks = await listDemoTasks(db);
  const originals = demoTasks.filter((task) => untouchedOriginalTask(task, teacher, dorm, students));
  if (originals.length > 0) {
    for (let index = 0; index < originals.length; index += 1) {
      const task = originals[index];
      await repairOriginalTask(db, task, demoStudent(students, task.studentId), teacher, index === 0);
    }
    summary.task = 'patched';
  } else if (demoTasks.length > 0) {
    summary.task = 'exists';
  } else {
    await db.collection('inspection_stu').add({
      data: demoTaskData(students[0], teacher, dorm, new Date(now))
    });
    summary.task = 'created';
  }

  const marker = await findOne(db, 'init_meta', { key: SAMPLE_KEY });
  if (!marker) {
    await db.collection('init_meta').add({
      data: {
        key: SAMPLE_KEY,
        seed: DEMO_SEED,
        createdAt: now
      }
    });
  }
  return summary;
}

async function bootstrapLocalDemo(options) {
  const settings = options || {};
  if (!settings.cloud) throw new Error('本地数据库尚未就绪');
  if (!settings.accountsFile) throw new Error('缺少演示口令文件路径');
  const { demoDirectory } = loadInit();
  const directory = demoDirectory();
  const exists = await anyUser(settings.cloud);
  const saved = readPasswordSet(settings.accountsFile, directory);
  let wroteAccounts = false;
  if (!exists) {
    const passwords = generatePasswordSet(directory);
    await runInit(settings.cloud, directory, passwords);
    writeAccounts(settings.accountsFile, directory, passwords);
    wroteAccounts = true;
  } else if (saved) {
    await runInit(settings.cloud, directory, saved);
  } else {
    try {
      await runInit(settings.cloud, directory, null);
    } catch (error) {
      if (error && (error.code === 'MISSING_PARAMETERS' || error.code === 'WEAK_PASSWORD' || error.code === 'INVALID_PHONE')) {
        throw new Error('本地已有数据，但演示口令文件缺失或不完整。没有覆盖已有用户。请停止服务后执行 reset 重建演示数据。');
      }
      throw error;
    }
  }
  const samples = await ensureSamples(settings.cloud);
  return {
    wroteAccounts,
    accountsFile: settings.accountsFile,
    directory: publicDirectory(directory),
    samples
  };
}

function resetDemoData(localRoot) {
  const root = path.resolve(localRoot);
  removeOwnDirectory(path.join(root, 'data'));
  const accounts = path.join(root, 'demo-accounts.json');
  if (!fs.existsSync(accounts)) return;
  const stat = fs.lstatSync(accounts);
  if (stat.isSymbolicLink() || !stat.isFile()) {
    throw new Error('拒绝删除非普通的口令文件');
  }
  fs.unlinkSync(accounts);
}

module.exports = {
  bootstrapLocalDemo,
  createSdkStore,
  resetDemoData
};
