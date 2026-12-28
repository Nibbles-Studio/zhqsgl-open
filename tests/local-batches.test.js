'use strict';

const { describe, test, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');

const { bootstrapLocalDemo } = require('../local/bootstrap');
const { createLocalServer } = require('../local/server');

const repo = path.resolve(__dirname, '..');
const DEMO_BATCH_ID = 'demo-batch-sturgeon-0001';
const DEMO_DESCRIPTION = '虚构查寝任务：检查地面卫生';
const state = { servers: [], dirs: [] };

function request(options) {
  return new Promise((resolve, reject) => {
    const payload = Buffer.from(JSON.stringify({ name: options.name, data: options.data || {} }));
    const req = http.request({
      hostname: '127.0.0.1',
      port: options.port,
      method: 'POST',
      path: '/call',
      headers: {
        'content-type': 'application/json',
        'content-length': payload.length,
        'x-local-key': options.key
      }
    }, (res) => {
      const chunks = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('end', () => {
        const raw = Buffer.concat(chunks).toString('utf8');
        let json = null;
        try {
          json = JSON.parse(raw);
        } catch (error) {
          json = null;
        }
        resolve({ status: res.statusCode, json, raw });
      });
    });
    req.on('error', reject);
    req.end(payload);
  });
}

function accountsOf(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8')).accounts;
}

function accountBy(accounts, role, studentId) {
  return accounts.find((item) => item.role === role && (!studentId || item.studentId === studentId));
}

function assertHidden(text, secrets) {
  const raw = String(text || '');
  for (const secret of secrets) {
    if (!secret) continue;
    assert.equal(raw.includes(secret), false);
  }
  assert.equal(raw.includes('scrypt$'), false);
}

async function startServer() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sturgeon-batches-'));
  const accountsFile = path.join(dir, 'demo-accounts.json');
  const service = await createLocalServer({
    dataDir: path.join(dir, 'data'),
    accountsFile,
    port: 0,
    key: crypto.randomBytes(32).toString('base64url'),
    openid: `odev_${crypto.randomBytes(18).toString('hex')}`,
    functionsRoot: path.join(repo, 'cloudfunctions'),
    bootstrap: true
  });
  state.servers.push(service);
  state.dirs.push(dir);
  return { dir, accountsFile, service };
}

async function callAs(session, name, data) {
  const response = await request({
    port: session.service.port,
    key: session.service.key,
    name,
    data
  });
  assert.equal(response.status, 200);
  return response;
}

async function invoke(session, openid, name, data) {
  const response = await session.service.cloudApi.runAs(openid, () => (
    session.service.cloudApi.cloud.callFunction({ name, data })
  ));
  return response.result;
}

describe('教师批次联调', () => {
  after(async () => {
    for (const service of state.servers) {
      if (service) await service.stop().catch(() => {});
    }
    for (const dir of state.dirs) fs.rmSync(dir, { recursive: true, force: true });
  });

  test('查询条件不再使用聚合 neq，也不写参数日志', () => {
    const list = fs.readFileSync(path.join(repo, 'cloudfunctions/getBatchList/index.js'), 'utf8');
    const tasks = fs.readFileSync(path.join(repo, 'cloudfunctions/getBatchTasks/index.js'), 'utf8');
    const bootstrap = fs.readFileSync(path.join(repo, 'local/bootstrap.js'), 'utf8');
    assert.equal(list.includes('$.neq'), false);
    assert.equal(list.includes('console.'), false);
    assert.match(list, /command\.exists\(true\)\.and\(command\.neq\(null\)\)\.and\(command\.neq\(''\)\)/);
    assert.equal(tasks.includes('console.'), false);
    assert.match(tasks, /protect\('getBatchTasks'/);
    assert.match(list, /protect\('getBatchList'/);
    assert.match(bootstrap, /assignedBy: 'teacher'/);
    assert.match(bootstrap, /batchId: DEMO_BATCH_ID/);
    assert.doesNotMatch(bootstrap, /assignedBy: teacher\._id/);
  });

  test('新库有教师可见批次，他人批次不可见，非本人被拒', { timeout: 180000 }, async () => {
    const session = await startServer();
    assert.equal(session.service.bootstrapResult.samples.task, 'created');
    assert.notEqual(session.service.port, 37891);
    assert.equal(session.service.host, '127.0.0.1');
    const accounts = accountsOf(session.accountsFile);
    const secrets = accounts.map((item) => item.password).concat(session.service.key);
    const teacherAccount = accountBy(accounts, 'teacher');
    const studentAccount = accountBy(accounts, 'student', 'S-DEMO-0001');
    const db = session.service.cloudApi.cloud.database();
    const stored = (await db.collection('inspection_stu').where({ seed: 'sturgeon-demo' }).get()).data;
    assert.equal(stored.length, 1);
    assert.equal(stored[0].assignedBy, 'teacher');
    assert.equal(stored[0].batchId, DEMO_BATCH_ID);
    assert.equal(stored[0].batchName, '示范查寝');
    assert.equal(stored[0].description, DEMO_DESCRIPTION);
    assert.equal(stored[0].dormitoryNumber, 'DEMO-1-101');
    assert.equal(stored[0].studentName, '陈示例');
    assert.ok(stored[0].batchCreateTime instanceof Date);
    const teacher = (await db.collection('users').doc(stored[0].teacherId).get()).data;
    assert.equal(teacher.role, 'teacher');
    assert.equal(teacher.teacherId, 'T-DEMO-0001');

    const login = await callAs(session, 'userLogin', {
      studentId: teacherAccount.teacherId,
      password: teacherAccount.password
    });
    assert.equal(login.json.result.success, true);
    assert.equal(login.json.result.data.role, 'teacher');
    assert.equal(login.json.result.data._id, teacher._id);
    assertHidden(login.raw, secrets);

    const logs = [];
    const original = console.log;
    console.log = (...args) => logs.push(args.map((item) => String(item)).join(' '));
    let listed;
    let detail;
    try {
      listed = await callAs(session, 'getBatchList', {
        assignedBy: 'teacher',
        teacherId: teacher._id,
        page: 1,
        pageSize: 20,
        statusFilter: 'all'
      });
      detail = await callAs(session, 'getBatchTasks', {
        batchId: DEMO_BATCH_ID,
        statusFilter: 'assigned'
      });
    } finally {
      console.log = original;
    }
    assert.equal(logs.join('\n').includes(teacher._id), false);
    assertHidden(listed.raw + detail.raw + logs.join('\n'), secrets);
    const list = listed.json.result;
    assert.equal(list.success, true, list.message);
    assert.equal(list.data.page, 1);
    assert.equal(list.data.pageSize, 20);
    assert.equal(list.data.batches.length, 1);
    assert.equal(list.data.batches[0].batchId, DEMO_BATCH_ID);
    assert.equal(list.data.batches[0].batchName, '示范查寝');
    assert.equal(list.data.batches[0].teacherId, teacher._id);
    assert.equal(list.data.batches[0].totalCount, 1);
    assert.equal(list.data.batches[0].assignedCount, 1);
    assert.equal(list.data.batches[0].batchStatus, 'assigned');
    assert.equal(list.data.statistics.total, 1);
    assert.equal(list.data.statistics.assigned, 1);
    const tasks = detail.json.result;
    assert.equal(tasks.success, true, tasks.message);
    assert.equal(tasks.data.tasks.length, 1);
    assert.equal(tasks.data.tasks[0]._id, stored[0]._id);
    assert.equal(tasks.data.tasks[0].assignedBy, 'teacher');
    assert.equal(tasks.data.tasks[0].teacherId, teacher._id);
    assert.equal(tasks.data.tasks[0].studentName, '陈示例');
    assert.equal(tasks.data.tasks[0].dormitoryNumber, 'DEMO-1-101');
    assert.equal(tasks.data.statistics.assigned, 1);

    const other = await db.collection('users').add({
      data: {
        name: '江示例',
        realName: '江示例',
        phone: '19900001002',
        teacherId: 'T-DEMO-0002',
        role: 'teacher',
        status: '正常',
        passwordHash: teacher.passwordHash,
        authVersion: 0,
        mustChangePassword: false
      }
    });
    await db.collection('inspection_stu').add({
      data: [
        {
          _id: 'other-task',
          studentId: 'student-other',
          studentName: '外人示例',
          teacherId: other._id,
          dormitoryNumber: 'DEMO-9-909',
          description: '他人批次任务',
          status: 'assigned',
          assignedBy: 'teacher',
          batchId: 'other-batch-0001',
          batchName: '他人批次',
          batchCreateTime: new Date('2024-05-01T00:00:00.000Z'),
          createTime: new Date('2024-05-01T00:00:00.000Z')
        },
        {
          _id: 'blank-batch',
          studentName: '空批次',
          teacherId: teacher._id,
          dormitoryNumber: 'DEMO-1-101',
          status: 'assigned',
          assignedBy: 'teacher',
          batchId: '',
          batchName: '空批次',
          batchCreateTime: new Date('2024-06-01T00:00:00.000Z')
        },
        {
          _id: 'null-batch',
          studentName: '无批次',
          teacherId: teacher._id,
          dormitoryNumber: 'DEMO-1-101',
          status: 'assigned',
          assignedBy: 'teacher',
          batchId: null,
          batchName: '无批次'
        }
      ]
    });

    const again = await callAs(session, 'getBatchList', {
      assignedBy: 'admin',
      teacherId: other._id,
      page: 1,
      pageSize: 20,
      statusFilter: 'all'
    });
    assert.equal(again.json.result.code, 'FORBIDDEN');
    const own = await callAs(session, 'getBatchList', { page: 2, pageSize: 20, statusFilter: 'assigned' });
    assert.equal(own.json.result.success, true);
    assert.equal(own.json.result.data.page, 2);
    assert.deepEqual(own.json.result.data.batches, []);
    const first = await callAs(session, 'getBatchList', { page: 1, pageSize: 20, statusFilter: 'completed' });
    assert.equal(first.json.result.success, true);
    assert.equal(first.json.result.data.batches.length, 0);
    assert.equal(first.json.result.data.statistics.assigned, 1);
    const visible = await callAs(session, 'getBatchList', { page: 1, pageSize: 20, statusFilter: 'all' });
    const ids = visible.json.result.data.batches.map((item) => item.batchId);
    assert.deepEqual(ids, [DEMO_BATCH_ID]);
    const deniedDetail = await callAs(session, 'getBatchTasks', { batchId: 'other-batch-0001' });
    assert.equal(deniedDetail.json.result.code, 'FORBIDDEN');
    const missing = await callAs(session, 'getBatchTasks', {});
    assert.equal(missing.json.result.code, 'FORBIDDEN');

    const otherOpenid = `odev_${crypto.randomBytes(18).toString('hex')}`;
    const otherLogin = await invoke(session, otherOpenid, 'userLogin', {
      phone: '19900001002',
      password: teacherAccount.password
    });
    assert.equal(otherLogin.success, true);
    assert.equal(otherLogin.data._id, other._id);
    const otherList = await invoke(session, otherOpenid, 'getBatchList', {
      assignedBy: 'teacher',
      teacherId: teacher._id,
      page: 1,
      pageSize: 20
    });
    assert.equal(otherList.code, 'FORBIDDEN');
    const otherOwn = await invoke(session, otherOpenid, 'getBatchList', { page: 1, pageSize: 20 });
    assert.equal(otherOwn.success, true);
    assert.deepEqual(otherOwn.data.batches.map((item) => item.batchId), ['other-batch-0001']);
    const otherDetail = await invoke(session, otherOpenid, 'getBatchTasks', { batchId: DEMO_BATCH_ID });
    assert.equal(otherDetail.code, 'FORBIDDEN');

    const studentOpenid = `odev_${crypto.randomBytes(18).toString('hex')}`;
    const studentLogin = await invoke(session, studentOpenid, 'userLogin', {
      phone: studentAccount.phone,
      password: studentAccount.password
    });
    assert.equal(studentLogin.success, true);
    assert.equal(studentLogin.data.role, 'student');
    const studentList = await invoke(session, studentOpenid, 'getBatchList', {});
    const studentTasks = await invoke(session, studentOpenid, 'getBatchTasks', { batchId: DEMO_BATCH_ID });
    assert.equal(studentList.code, 'FORBIDDEN');
    assert.equal(studentTasks.code, 'FORBIDDEN');
    const anonymous = await invoke(session, `odev_${crypto.randomBytes(18).toString('hex')}`, 'getBatchList', {});
    assert.equal(anonymous.code, 'UNAUTHENTICATED');
    const still = await callAs(session, 'getBatchList', { page: 1, pageSize: 20, statusFilter: 'all' });
    assert.deepEqual(still.json.result.data.batches.map((item) => item.batchId), [DEMO_BATCH_ID]);
    assertHidden(JSON.stringify(still.json), secrets);
  });

  test('重复初始化不覆盖用户数据，旧的未改动演示任务会被补齐', { timeout: 180000 }, async () => {
    const session = await startServer();
    const db = session.service.cloudApi.cloud.database();
    const _ = db.command;
    const demo = (await db.collection('inspection_stu').where({ seed: 'sturgeon-demo' }).get()).data[0];
    const teacher = (await db.collection('users').doc(demo.teacherId).get()).data;
    await db.collection('users').doc(teacher._id).update({ data: { localNote: 'kept-user' } });
    await db.collection('inspection_stu').doc(demo._id).update({ data: { localNote: 'kept-task' } });
    await db.collection('inspection_stu').add({
      data: {
        _id: 'user-task',
        studentId: demo.studentId,
        studentName: '陈示例',
        teacherId: teacher._id,
        dormitoryNumber: 'DEMO-1-101',
        description: '用户自己的任务',
        status: 'completed',
        assignedBy: 'teacher',
        batchId: 'user-batch-0001',
        batchName: '用户批次',
        batchCreateTime: new Date('2024-07-01T00:00:00.000Z'),
        createTime: new Date('2024-07-01T00:00:00.000Z'),
        keeper: 'user-row'
      }
    });
    const repeat = await bootstrapLocalDemo({
      cloud: session.service.cloudApi.cloud,
      accountsFile: session.accountsFile
    });
    assert.equal(repeat.wroteAccounts, false);
    assert.equal(repeat.samples.task, 'exists');
    const keptUser = await db.collection('users').doc(teacher._id).get();
    assert.equal(keptUser.data.localNote, 'kept-user');
    assert.equal(keptUser.data.passwordHash, teacher.passwordHash);
    const keptTask = await db.collection('inspection_stu').doc(demo._id).get();
    assert.equal(keptTask.data.localNote, 'kept-task');
    assert.equal(keptTask.data.batchId, DEMO_BATCH_ID);
    assert.equal(keptTask.data.description, DEMO_DESCRIPTION);
    const userTask = await db.collection('inspection_stu').doc('user-task').get();
    assert.equal(userTask.data.keeper, 'user-row');
    assert.equal(userTask.data.batchName, '用户批次');
    assert.equal((await db.collection('inspection_stu').where({ seed: 'sturgeon-demo' }).get()).data.length, 1);

    await db.collection('inspection_stu').doc(demo._id).update({
      data: {
        assignedBy: teacher._id,
        description: '用户改过的查寝说明',
        note: '不要重置',
        studentName: _.remove(),
        batchId: _.remove(),
        batchName: _.remove(),
        batchCreateTime: _.remove(),
        isBatchHeader: _.remove(),
        updateTime: _.remove(),
        localNote: _.remove()
      }
    });
    const changed = await bootstrapLocalDemo({
      cloud: session.service.cloudApi.cloud,
      accountsFile: session.accountsFile
    });
    assert.equal(changed.samples.task, 'exists');
    assert.equal((await db.collection('users').doc(teacher._id).get()).data.localNote, 'kept-user');
    const changedTask = await db.collection('inspection_stu').doc(demo._id).get();
    assert.equal(changedTask.data.description, '用户改过的查寝说明');
    assert.equal(changedTask.data.note, '不要重置');
    assert.equal(changedTask.data.assignedBy, teacher._id);
    assert.equal(changedTask.data.batchId, undefined);
    assert.equal((await db.collection('inspection_stu').where({ seed: 'sturgeon-demo' }).get()).data.length, 1);
    assert.equal((await db.collection('inspection_stu').doc('user-task').get()).data.keeper, 'user-row');

    const legacy = await startServer();
    const legacyAccountsBefore = fs.readFileSync(legacy.accountsFile);
    const legacyDb = legacy.service.cloudApi.cloud.database();
    const legacyCommand = legacyDb.command;
    const legacyTask = (await legacyDb.collection('inspection_stu').where({ seed: 'sturgeon-demo' }).get()).data[0];
    const legacyTeacher = (await legacyDb.collection('users').doc(legacyTask.teacherId).get()).data;
    await legacyDb.collection('users').doc(legacyTeacher._id).update({ data: { localNote: 'still-there' } });
    await legacyDb.collection('inspection_stu').add({
      data: {
        _id: 'foreign-row',
        teacherId: 'other-teacher',
        assignedBy: 'teacher',
        batchId: 'foreign-batch',
        batchName: '不要动',
        status: 'assigned',
        description: '无关记录',
        keeper: 'foreign'
      }
    });
    await legacyDb.collection('inspection_stu').doc(legacyTask._id).update({
      data: {
        assignedBy: legacyTeacher._id,
        studentName: legacyCommand.remove(),
        batchId: legacyCommand.remove(),
        batchName: legacyCommand.remove(),
        batchCreateTime: legacyCommand.remove(),
        isBatchHeader: legacyCommand.remove(),
        updateTime: legacyCommand.remove()
      }
    });
    const before = await legacyDb.collection('inspection_stu').doc(legacyTask._id).get();
    assert.equal(before.data.batchId, undefined);
    assert.equal(before.data.assignedBy, legacyTeacher._id);
    const repaired = await bootstrapLocalDemo({
      cloud: legacy.service.cloudApi.cloud,
      accountsFile: legacy.accountsFile
    });
    assert.equal(repaired.samples.task, 'patched');
    const afterTask = await legacyDb.collection('inspection_stu').doc(legacyTask._id).get();
    assert.equal(afterTask.data._id, legacyTask._id);
    assert.equal(afterTask.data.assignedBy, 'teacher');
    assert.equal(afterTask.data.teacherId, legacyTeacher._id);
    assert.equal(afterTask.data.batchId, DEMO_BATCH_ID);
    assert.equal(afterTask.data.batchName, '示范查寝');
    assert.ok(afterTask.data.batchCreateTime instanceof Date);
    assert.equal(afterTask.data.description, DEMO_DESCRIPTION);
    assert.equal(afterTask.data.status, 'assigned');
    assert.equal(afterTask.data.studentId, legacyTask.studentId);
    assert.equal(afterTask.data.studentName, '陈示例');
    assert.equal((await legacyDb.collection('users').doc(legacyTeacher._id).get()).data.localNote, 'still-there');
    const foreign = await legacyDb.collection('inspection_stu').doc('foreign-row').get();
    assert.equal(foreign.data.keeper, 'foreign');
    assert.equal(foreign.data.batchName, '不要动');
    assert.equal((await legacyDb.collection('inspection_stu').where({ seed: 'sturgeon-demo' }).get()).data.length, 1);
    assert.equal(fs.readFileSync(legacy.accountsFile).equals(legacyAccountsBefore), true);
  });
});
