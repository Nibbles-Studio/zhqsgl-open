'use strict';

const { describe, test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { createCloud, LOCAL_SDK_SUPPORT } = require('../local/sdk');
const { issueSession, resolveActor, endSession, publicUser } = require('../server/shared/session');
const { hashPassword } = require('../server/shared/password');

function tempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'sturgeon-local-sdk-'));
}

async function withCloud(fn) {
  const dir = tempDir();
  try {
    const api = createCloud({ dataDir: dir });
    await fn(api, dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

function dbOf(api) {
  return api.cloud.database();
}

describe('本地 SDK', () => {
  test('要求独立数据目录', () => {
    assert.throws(() => createCloud(), /dataDir/);
    assert.throws(() => createCloud({ dataDir: '/' }), /根目录/);
    assert.throws(() => createCloud({ dataDir: os.tmpdir() }), /临时目录/);
    assert.ok(LOCAL_SDK_SUPPORT.supported.length >= 8);
    assert.ok(LOCAL_SDK_SUPPORT.unsupported.some((item) => item.includes('订阅消息')));
  });

  test('增删改查、日期、重启和目录隔离', async () => {
    const dir = tempDir();
    const other = tempDir();
    try {
      const first = createCloud({ dataDir: dir });
      const db = dbOf(first);
      const before = Date.now();
      const created = await db.collection('users').add({
        data: {
          _id: 'user-1',
          name: '测试学生',
          passwordHash: 'hash-demo',
          password: 'must-delete',
          at: db.serverDate({ offset: 1000 })
        }
      });
      assert.equal(created._id, 'user-1');
      await db.collection('users').doc('user-1').update({
        data: {
          password: db.command.remove(),
          passwordHash: 'hash-next',
          'profile.city': '测试市'
        }
      });
      const stored = await db.collection('users').doc('user-1').get();
      assert.equal(stored.data.password, undefined);
      assert.equal(stored.data.passwordHash, 'hash-next');
      assert.equal(stored.data.profile.city, '测试市');
      assert.ok(stored.data.at instanceof Date);
      assert.ok(stored.data.at.getTime() >= before + 900);
      stored.data.name = '被改掉';
      const again = await db.collection('users').doc('user-1').get();
      assert.equal(again.data.name, '测试学生');

      const replaced = await db.collection('users').doc('user-1').set({
        data: { name: '覆盖后', keep: true }
      });
      assert.equal(replaced.stats.created, 0);
      assert.equal(replaced.stats.updated, 1);
      const afterSet = await db.collection('users').doc('user-1').get();
      assert.equal(afterSet.data.keep, true);
      assert.equal(afterSet.data.passwordHash, undefined);

      const second = createCloud({ dataDir: dir });
      const revived = await dbOf(second).collection('users').doc('user-1').get();
      assert.equal(revived.data.name, '覆盖后');
      assert.equal(revived.data.at, undefined);

      await db.collection('notes').add({ data: { _id: 'n1', at: db.serverDate() } });
      const revivedNote = await dbOf(second).collection('notes').count().catch((error) => error);
      assert.equal(revivedNote.errCode, -502005);

      const third = createCloud({ dataDir: dir });
      const note = await dbOf(third).collection('notes').doc('n1').get();
      assert.ok(note.data.at instanceof Date);

      const isolated = createCloud({ dataDir: other });
      const missing = await dbOf(isolated).collection('users').get().catch((error) => error);
      assert.equal(missing.errCode, -502005);
      assert.match(missing.message, /collection not exist/i);
      assert.equal(fs.readdirSync(dir).some((name) => name.includes('.tmp')), false);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
      fs.rmSync(other, { recursive: true, force: true });
    }
  });

  test('损坏文件和符号链接不会被覆盖或跟随', async () => {
    const dir = tempDir();
    try {
      fs.writeFileSync(path.join(dir, 'db.json'), '{', { mode: 0o600 });
      assert.throws(() => createCloud({ dataDir: dir }), /损坏/);
      assert.equal(fs.readFileSync(path.join(dir, 'db.json'), 'utf8'), '{');
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }

    const linked = tempDir();
    try {
      fs.symlinkSync(path.join(linked, 'outside.json'), path.join(linked, 'db.json'));
      assert.throws(() => createCloud({ dataDir: linked }), /符号链接|普通文件/);
      assert.equal(fs.lstatSync(path.join(linked, 'db.json')).isSymbolicLink(), true);
      assert.equal(fs.existsSync(path.join(linked, 'outside.json')), false);
    } finally {
      fs.rmSync(linked, { recursive: true, force: true });
    }
  });

  test('查询条件、分页、投影和拒绝放宽', async () => {
    await withCloud(async (api) => {
      const db = dbOf(api);
      const _ = db.command;
      const start = _.gte(new Date('2024-01-01T00:00:00.000Z'));
      const end = _.lte(new Date('2024-12-31T00:00:00.000Z'));
      await db.collection('inspections').add({
        data: [
          {
            _id: 'in-range',
            teacherId: ['teacher-1', 'teacher-2'],
            dormitoryNumber: '3-201',
            inspectionTime: new Date('2024-06-01T00:00:00.000Z'),
            issues: [{ title: '地面' }],
            problems: [{ status: 'pending' }, { status: 'done' }]
          },
          {
            _id: 'out-range',
            teacherId: ['teacher-1'],
            dormitoryNumber: '9-101',
            inspectionTime: new Date('2099-01-01T00:00:00.000Z'),
            issues: []
          },
          {
            _id: 'other-teacher',
            teacherId: 'teacher-9',
            dormitoryNumber: '3-202',
            inspectionTime: new Date('2024-06-02T00:00:00.000Z')
          }
        ]
      });

      const ranged = await db.collection('inspections').where({
        teacherId: _.in(['teacher-1']),
        inspectionTime: start.and(end)
      }).get();
      assert.deepEqual(ranged.data.map((row) => row._id), ['in-range']);

      const stillOpen = await db.collection('inspections').where({ inspectionTime: start }).get();
      assert.ok(stillOpen.data.some((row) => row._id === 'out-range'));

      const pending = await db.collection('inspections').where({
        'problems.status': _.in(['pending', 'processing'])
      }).get();
      assert.deepEqual(pending.data.map((row) => row._id), ['in-range']);

      const withIssues = await db.collection('inspections').where({
        'issues.0': _.exists(true)
      }).get();
      assert.deepEqual(withIssues.data.map((row) => row._id), ['in-range']);

      const searched = await db.collection('inspections').where({
        dormitoryNumber: new db.RegExp({ regexp: '3-20', options: 'i' })
      }).orderBy('dormitoryNumber', 'asc').get();
      assert.deepEqual(searched.data.map((row) => row._id), ['in-range', 'other-teacher']);

      const native = await db.collection('inspections').where({
        dormitoryNumber: /3-201/
      }).field({ dormitoryNumber: true }).get();
      assert.deepEqual(native.data, [{ _id: 'in-range', dormitoryNumber: '3-201' }]);

      const hidden = await db.collection('inspections').where({ _id: 'in-range' }).field({
        teacherId: false
      }).get();
      assert.equal(hidden.data[0].teacherId, undefined);
      assert.equal(hidden.data[0].dormitoryNumber, '3-201');

      await assert.rejects(
        db.collection('inspections').where({ teacherId: { $gt: 'teacher-1' } }).get(),
        /\$gt/
      );
      assert.throws(() => db.command.mod(2, 0), /未实现/);
      assert.throws(() => db.command.elemMatch({}), /未实现/);
      assert.throws(() => db.Geo, /地理位置/);
      assert.throws(() => db.collection('inspections').limit(1001), /1000/);
      assert.throws(() => db.collection('inspections').remove(), /where/);
      assert.throws(() => db.collection('inspections').orderBy('inspectionTime', 'up'), /asc/);

      const page = await db.collection('inspections')
        .orderBy('dormitoryNumber', 'desc')
        .skip(1)
        .limit(1)
        .get();
      assert.equal(page.data.length, 1);
      assert.equal(page.data[0].dormitoryNumber, '3-202');
      const total = await db.collection('inspections').count();
      assert.equal(total.total, 3);
    });
  });

  test('寝室、查寝、整改和学生筛选', async () => {
    await withCloud(async (api) => {
      const db = dbOf(api);
      const _ = db.command;
      await db.collection('users').add({
        data: [
          { _id: 'teacher-1', name: '测试辅导员', phone: '13800000002', teacherId: 'T2024001', role: 'teacher', status: 'active' },
          { _id: 'student-1', name: '测试学生', role: 'student', status: 'active', dormitoryNumber: '3-201', class: '测试2101', enrollmentYear: '2024' },
          { _id: 'student-2', name: '另一学生', role: 'student', status: 'active', dormitoryNumber: '9-101', class: '其他班', enrollmentYear: '' }
        ]
      });
      await db.collection('dormitories').add({
        data: [
          {
            _id: 'dorm-1',
            building: '3',
            floor: '2',
            dormitoryNumber: '3-201',
            teachers: [{ teacherId: 'teacher-1', name: '测试辅导员' }],
            students: [{ class: '测试2101', name: '测试学生' }]
          },
          {
            _id: 'dorm-2',
            building: '9',
            floor: '1',
            dormitoryNumber: '9-101',
            teachers: [{ teacherId: 'teacher-9' }],
            students: [{ class: '其他班' }]
          },
          { _id: 'dorm-3', building: '', floor: null, dormitoryNumber: '0-000', teachers: [{ teacherId: 'teacher-1' }] }
        ]
      });
      await db.collection('rectifications').add({
        data: [
          { _id: 'rect-1', inspectionId: 'in-1', dormitoryNumber: '3-201', status: 'pending' },
          { _id: 'rect-2', inspectionId: 'in-1', dormitoryNumber: '3-201', status: 'approved' }
        ]
      });

      const teacher = await db.collection('users').where(_.and([
        _.or([{ _id: 'teacher-1' }, { phone: 'teacher-1' }, { teacherId: 'teacher-1' }]),
        { role: 'teacher' }
      ])).get();
      assert.equal(teacher.data[0]._id, 'teacher-1');

      const byPhone = await db.collection('users').where({
        $or: [{ _id: '13800000002' }, { phone: '13800000002' }, { teacherId: '13800000002' }],
        role: 'teacher'
      }).get();
      assert.equal(byPhone.data.length, 1);

      const dorms = await db.collection('dormitories').where(_.and([
        { 'teachers.teacherId': 'teacher-1' },
        { 'students.class': '测试2101' }
      ])).get();
      assert.deepEqual(dorms.data.map((row) => row._id), ['dorm-1']);

      const keyword = await db.collection('dormitories').where({
        dormitoryNumber: new RegExp('3-20', 'i')
      }).get();
      assert.deepEqual(keyword.data.map((row) => row._id), ['dorm-1']);

      const openRects = await db.collection('rectifications').where({
        dormitoryNumber: '3-201',
        status: _.in(['pending', 'submitted'])
      }).get();
      assert.deepEqual(openRects.data.map((row) => row._id), ['rect-1']);

      const buildings = await db.collection('dormitories').aggregate()
        .match({ 'teachers.teacherId': 'teacher-1' })
        .group({ _id: '$building' })
        .match({ _id: _.neq(null).and(_.neq('')) })
        .sort({ _id: 1 })
        .end();
      assert.deepEqual(buildings.list.map((row) => row._id), ['3']);

      const years = await db.collection('users').aggregate()
        .match({
          role: 'student',
          enrollmentYear: _.exists(true).and(_.neq(''))
        })
        .group({ _id: '$enrollmentYear' })
        .end();
      assert.deepEqual(years.list.map((row) => row._id), ['2024']);

      const removed = await db.collection('rectifications').where({
        _id: _.in(['rect-2'])
      }).remove();
      assert.equal(removed.stats.removed, 1);
      const updated = await db.collection('rectifications').where({ _id: 'rect-1' }).update({
        data: { status: 'submitted', note: db.command.set('已提交') }
      });
      assert.equal(updated.stats.updated, 1);
      const after = await db.collection('rectifications').doc('rect-1').get();
      assert.equal(after.data.status, 'submitted');
      assert.equal(after.data.note, '已提交');
    });
  });

  test('聚合批次统计', async () => {
    await withCloud(async (api) => {
      const db = dbOf(api);
      const $ = db.command.aggregate;
      await db.collection('inspection_stu').add({
        data: [
          { _id: 't1', batchId: 'b1', batchName: '三月', batchCreateTime: new Date('2024-03-02T00:00:00.000Z'), teacherId: 'teacher-1', status: 'completed', assignedBy: 'teacher' },
          { _id: 't2', batchId: 'b1', batchName: '三月', batchCreateTime: new Date('2024-03-02T00:00:00.000Z'), teacherId: 'teacher-1', status: 'assigned', assignedBy: 'teacher' },
          { _id: 't3', batchId: 'b2', batchName: '二月', batchCreateTime: new Date('2024-02-01T00:00:00.000Z'), teacherId: 'teacher-1', status: 'overdue', assignedBy: 'teacher' },
          { _id: 't4', batchId: null, batchName: '旧数据', batchCreateTime: new Date('2024-01-01T00:00:00.000Z'), teacherId: 'teacher-1', status: 'assigned', assignedBy: 'teacher' }
        ]
      });
      const match = { batchId: $.neq(null), assignedBy: 'teacher', teacherId: 'teacher-1' };
      const listed = await db.collection('inspection_stu').aggregate()
        .match(match)
        .group({
          _id: '$batchId',
          batchName: $.first('$batchName'),
          batchCreateTime: $.first('$batchCreateTime'),
          totalCount: $.sum(1),
          completedCount: $.sum($.cond({ if: $.eq(['$status', 'completed']), then: 1, else: 0 })),
          assignedCount: $.sum($.cond({ if: $.eq(['$status', 'assigned']), then: 1, else: 0 })),
          overdueCount: $.sum($.cond({ if: $.eq(['$status', 'overdue']), then: 1, else: 0 }))
        })
        .sort({ batchCreateTime: -1 })
        .skip(0)
        .limit(20)
        .end();
      assert.equal(listed.list.length, 2);
      assert.equal(listed.list[0]._id, 'b1');
      assert.equal(listed.list[0].totalCount, 2);
      assert.equal(listed.list[0].completedCount, 1);
      assert.equal(listed.list[0].assignedCount, 1);
      assert.ok(listed.list[0].batchCreateTime instanceof Date);
      assert.equal(listed.list[1].overdueCount, 1);
      const counted = await db.collection('inspection_stu').aggregate()
        .match(match)
        .group({ _id: '$batchId' })
        .count('totalBatches')
        .end();
      assert.equal(counted.list[0].totalBatches, 2);
      assert.throws(() => db.collection('inspection_stu').aggregate().lookup, /未实现/);
      assert.throws(() => $.mergeObjects, /未实现/);
    });
  });

  test('默认 100 条、拒绝超限和重复主键', async () => {
    await withCloud(async (api) => {
      const db = dbOf(api);
      const rows = Array.from({ length: 100 }, (_item, index) => ({
        _id: `row-${String(index).padStart(3, '0')}`,
        n: index
      }));
      await db.collection('bulk').add({ data: rows });
      await db.collection('bulk').add({ data: { _id: 'row-100', n: 100 } });
      const page = await db.collection('bulk').get();
      assert.equal(page.data.length, 100);
      assert.equal(page.data[0].n, 0);
      assert.equal(page.data.some((row) => row.n === 100), false);
      assert.equal((await db.collection('bulk').count()).total, 101);
      const last = await db.collection('bulk').orderBy('n', 'desc').limit(1).get();
      assert.equal(last.data[0].n, 100);

      await db.collection('bulk').add({
        data: Array.from({ length: 900 }, (_item, index) => ({ _id: `extra-${index}`, n: 1000 + index }))
      });
      assert.equal((await db.collection('bulk').count()).total, 1001);
      await assert.rejects(
        db.collection('bulk').where({}).update({ data: { touched: true } }),
        /不会只改一部分/
      );
      const unchanged = await db.collection('bulk').doc('row-000').get();
      assert.equal(unchanged.data.touched, undefined);
      await assert.rejects(
        db.collection('bulk').add({ data: [{ _id: 'fresh', n: 1 }, { _id: 'row-000', n: 2 }] }),
        /已存在/
      );
      await assert.rejects(db.collection('bulk').doc('missing').get(), /does not exist/);
      const removed = await db.collection('bulk').doc('missing').remove();
      assert.equal(removed.stats.removed, 0);
      await db.createCollection('empty_box');
      await assert.rejects(db.createCollection('empty_box'), /already exists/);
      assert.equal((await db.collection('empty_box').count()).total, 0);
    });
  });

  test('数组更新指令', async () => {
    await withCloud(async (api) => {
      const db = dbOf(api);
      await db.collection('counters').add({ data: { _id: 'c1', total: 1, tags: ['甲'] } });
      await db.collection('counters').doc('c1').update({
        data: {
          total: db.command.inc(2),
          factor: db.command.mul(3),
          tags: db.command.push({ name: '乙' }),
          extra: db.command.addToSet('甲')
        }
      });
      await db.collection('counters').doc('c1').update({
        data: {
          tags: db.command.pull({ name: '乙' }),
          extra: db.command.addToSet('甲')
        }
      });
      const doc = await db.collection('counters').doc('c1').get();
      assert.equal(doc.data.total, 3);
      assert.equal(doc.data.factor, 0);
      assert.deepEqual(doc.data.tags, ['甲']);
      assert.deepEqual(doc.data.extra, ['甲']);
    });
  });

  test('身份只来自 runAs，云函数调用和开放接口不出网', async () => {
    await withCloud(async (api) => {
      const { cloud, runAs, setInvoker } = api;
      assert.equal(cloud.DYNAMIC_CURRENT_ENV, 'local');
      cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
      assert.equal(cloud.getWXContext().OPENID, '');
      assert.equal(cloud.getWXContext().ENV, 'local');
      const context = cloud.getWXContext();
      context.OPENID = 'forged';
      assert.equal(cloud.getWXContext().OPENID, '');
      await assert.rejects(cloud.callFunction({ name: 'logout', data: {} }), /不会访问微信云/);

      await runAs('openid-student', async () => {
        assert.equal(cloud.getWXContext().OPENID, 'openid-student');
        assert.equal(cloud.getWXContext().SOURCE, 'wx_client');
        await new Promise((resolve) => setTimeout(resolve, 10));
        assert.equal(cloud.getWXContext().OPENID, 'openid-student');
        await runAs('openid-teacher', async () => {
          assert.equal(cloud.getWXContext().OPENID, 'openid-teacher');
        });
        assert.equal(cloud.getWXContext().OPENID, 'openid-student');

        let seen = null;
        setInvoker(async (name, data) => {
          seen = { name, data, context: cloud.getWXContext() };
          return { success: true, echo: data.note };
        });
        const called = await cloud.callFunction({
          name: 'getDormitoryInfo',
          data: { openid: 'forged-openid', role: 'admin', note: '寝室' }
        });
        assert.equal(called.result.success, true);
        assert.equal(called.result.echo, '寝室');
        assert.equal(seen.context.OPENID, 'openid-student');
        assert.match(seen.context.SOURCE, /(^|,)scf(,|$)/);
        assert.equal(seen.data.role, 'admin');
        assert.equal(cloud.getWXContext().SOURCE, 'wx_client');

        const added = await cloud.database().collection('marks').add({ data: { name: '标记' } });
        const mark = await cloud.database().collection('marks').doc(added._id).get();
        assert.equal(mark.data._openid, 'openid-student');
      });

      await assert.rejects(
        async () => cloud.openapi.subscribeMessage.send({ touser: 'openid-student' }),
        /不会向外发送/
      );
      assert.throws(() => cloud.downloadUnknown, /未实现/);
    });
  });

  test('文件只留在数据目录，票据过期后不可读', async () => {
    await withCloud(async (api, dir) => {
      const uploaded = await api.cloud.uploadFile({
        cloudPath: 'reports/测试.txt',
        fileContent: '虚构导出'
      });
      assert.match(uploaded.fileID, /^cloud:\/\/local\/[a-f0-9]{32}$/);
      assert.equal(fs.existsSync(path.join(dir, 'reports')), false);
      const relative = await api.fileUrl(uploaded.fileID);
      assert.match(relative, /^\/files\/[A-Za-z0-9_-]+$/);
      const ticket = relative.slice('/files/'.length);
      const body = await api.readDownload(ticket);
      assert.equal(body.toString('utf8'), '虚构导出');
      const listed = await api.cloud.getTempFileURL({
        fileList: [uploaded.fileID, '../../etc/passwd', 'cloud://local/not-a-real-file-id']
      });
      assert.equal(listed.fileList[0].status, 0);
      assert.match(listed.fileList[0].tempFileURL, /^\/files\//);
      assert.equal(listed.fileList[1].status, -1);
      assert.equal(listed.fileList[2].status, -1);
      const downloaded = await api.cloud.downloadFile({ fileID: uploaded.fileID });
      assert.equal(downloaded.fileContent.toString('utf8'), '虚构导出');
      assert.equal(await api.readDownload('../db.json'), null);
      assert.equal(await api.readDownload(path.join(dir, 'db.json')), null);

      const originalNow = Date.now;
      try {
        Date.now = () => originalNow() + 3 * 60 * 60 * 1000;
        assert.equal(await api.readDownload(ticket), null);
      } finally {
        Date.now = originalNow;
      }

      const removed = await api.cloud.deleteFile({ fileList: [uploaded.fileID] });
      assert.equal(removed.fileList[0].status, 0);
      await assert.rejects(api.cloud.downloadFile({ fileID: uploaded.fileID }), /不存在/);
      await assert.rejects(
        api.cloud.uploadFile({ cloudPath: '../secrets.txt', fileContent: 'nope' }),
        /cloudPath/
      );
      const blobFiles = fs.readdirSync(path.join(dir, 'blobs'));
      assert.equal(blobFiles.length, 0);
    });
  });

  test('可配合会话模块区分管理员身份', { timeout: 60000 }, async () => {
    await withCloud(async (api) => {
      const passwordHash = await hashPassword('local-admin-pass');
      const user = {
        _id: 'user-admin',
        name: '测试管理员',
        phone: '13800000001',
        role: 'admin',
        status: 'active',
        authVersion: 0,
        mustChangePassword: false,
        passwordHash
      };
      await api.runAs('openid-admin', async () => {
        const db = api.cloud.database();
        await db.createCollection('auth_sessions');
        await db.collection('users').add({ data: user });
        await issueSession(api.cloud, user);
        const actor = await resolveActor(api.cloud);
        assert.equal(actor.role, 'admin');
        assert.equal(actor.passwordHash, undefined);
        assert.equal(actor.password, undefined);
        const pub = publicUser(actor);
        assert.equal(pub._id, 'user-admin');
        assert.equal(pub.id, 'user-admin');
        assert.equal(pub.userId, 'user-admin');
        assert.equal(await endSession(api.cloud), true);
        assert.equal(await resolveActor(api.cloud), null);
      });
      await api.runAs('openid-other', async () => {
        assert.equal(await resolveActor(api.cloud), null);
      });
    });
  });
});
