'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');
const { spawnSync } = require('node:child_process');
const test = require('node:test');

const ROOT = path.resolve(__dirname, '..');
const { prepareCloud } = require('../scripts/prepare-cloud');
const schoolConfig = require('../server/shared/school-config');
const { issueSession } = require('../server/shared/session');
const { createCloud } = require('../local/sdk');
const { bindCloud } = require('../local/sdk-binding');

prepareCloud({ root: ROOT });

const localSdk = path.join(ROOT, 'local', 'wx-server-sdk.js');
const originalResolve = Module._resolveFilename;
Module._resolveFilename = function resolveWxServerSdk(request, parent, isMain, options) {
  if (request === 'wx-server-sdk') return localSdk;
  return originalResolve.call(this, request, parent, isMain, options);
};

const holderDir = fs.mkdtempSync(path.join(os.tmpdir(), 'school-config-hold-'));
bindCloud(createCloud({ dataDir: holderDir }).cloud);
const getSchoolConfig = require('../cloudfunctions/getSchoolConfig/index.js');
const saveSchoolConfig = require('../cloudfunctions/saveSchoolConfig/index.js');

function sampleConfig() {
  return {
    schoolName: '青岚示范学校',
    colleges: ['青岚书院', '临溪书院'],
    buildings: [
      { campus: '', name: '01' },
      { campus: '', name: '01' },
      { campus: '东区', name: '01' }
    ],
    inspection: {
      scoringEnabled: false,
      issueTypes: [
        {
          id: 'floor_dust',
          name: '地面有灰',
          category: 'hygiene',
          severity: 'warning',
          deduction: 0,
          secret: 'drop-me'
        }
      ]
    },
    notifications: {
      taskTemplateId: '',
      problemTemplateId: ''
    },
    password: 'hidden-pass',
    role: 'admin',
    permissions: ['user:delete']
  };
}

function account(id, role, extra) {
  return {
    _id: id,
    role,
    status: '正常',
    authVersion: 0,
    mustChangePassword: false,
    name: '示例' + role,
    phone: '13900000000',
    ...extra
  };
}

function openCloud() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'school-config-'));
  const api = createCloud({ dataDir: dir });
  bindCloud(api.cloud);
  return {
    api,
    dir,
    db: api.cloud.database(),
    async close() {
      bindCloud(createCloud({ dataDir: holderDir }).cloud);
      fs.rmSync(dir, { recursive: true, force: true });
    }
  };
}

async function prepareDb(db, includeSchool) {
  await db.createCollection('users');
  await db.createCollection('auth_sessions');
  if (includeSchool) await db.createCollection('school_config');
}

async function addUser(db, record) {
  await db.collection('users').add({ data: record });
  return record;
}

function watchConsole() {
  const methods = ['log', 'info', 'debug', 'warn', 'error'];
  const original = {};
  const chunks = [];
  for (const method of methods) {
    original[method] = console[method];
    console[method] = (...args) => {
      chunks.push(args.map((item) => {
        if (typeof item === 'string') return item;
        try {
          return JSON.stringify(item);
        } catch (error) {
          return String(item);
        }
      }).join(' '));
    };
  }
  return {
    text() {
      return chunks.join('\n');
    },
    restore() {
      for (const method of methods) console[method] = original[method];
    }
  };
}

async function rawConfig(db) {
  try {
    const result = await db.collection('school_config').doc(schoolConfig.DOCUMENT_ID).get();
    return result.data;
  } catch (error) {
    if (schoolConfig.isMissingDocument(error)) return null;
    throw error;
  }
}

test.after(() => {
  fs.rmSync(holderDir, { recursive: true, force: true });
});

test('prepare-cloud 覆盖新增的两个云函数', () => {
  const result = spawnSync(process.execPath, ['scripts/prepare-cloud.js', '--check'], {
    cwd: ROOT,
    encoding: 'utf8'
  });
  assert.equal(result.status, 0, result.stderr || result.stdout);
  assert.match(result.stdout, /functions 111 \{"present":111\}/);
  for (const name of ['getSchoolConfig', 'saveSchoolConfig']) {
    const source = fs.readFileSync(path.join(ROOT, 'cloudfunctions', name, 'index.js'), 'utf8');
    assert.equal(source.includes('console.'), false, name);
    assert.equal(source.includes('event.actor'), false, name);
  }
  const shared = fs.readFileSync(path.join(ROOT, 'server/shared/school-config.js'), 'utf8');
  assert.equal(shared.includes('console.'), false);
});

test('readSchoolConfig 缺记录返回未配置，真实错误继续抛出', async () => {
  const opened = openCloud();
  try {
    await assert.rejects(
      () => schoolConfig.readSchoolConfig(opened.db),
      (error) => schoolConfig.isMissingCollection(error)
    );
    await opened.db.createCollection('school_config');
    assert.deepEqual(await schoolConfig.readSchoolConfig(opened.db), {
      configured: false,
      version: 0,
      config: null
    });
    const broken = {
      collection() {
        return {
          doc() {
            return {
              async get() {
                const error = new Error('连接中断');
                error.code = 'NETWORK';
                throw error;
              }
            };
          }
        };
      }
    };
    await assert.rejects(
      () => schoolConfig.readSchoolConfig(broken),
      (error) => error.code === 'NETWORK' && error.message === '连接中断'
    );
  } finally {
    await opened.close();
  }
});

test('校验拒绝非法配置，楼栋按校区和楼名去重并保留前导零', () => {
  const saved = schoolConfig.validateConfig(sampleConfig());
  assert.equal(saved.schoolName, '青岚示范学校');
  assert.equal(saved.password, undefined);
  assert.equal(saved.role, undefined);
  assert.equal(saved.permissions, undefined);
  assert.deepEqual(saved.buildings, [
    { campus: '', name: '01' },
    { campus: '东区', name: '01' }
  ]);
  assert.equal(saved.inspection.issueTypes[0].secret, undefined);
  assert.equal(saved.inspection.scoringEnabled, false);
  assert.equal(saved.notifications.taskTemplateId, '');

  const rejected = [];
  const longName = sampleConfig();
  longName.schoolName = '校'.repeat(61);
  rejected.push(longName);
  const blankName = sampleConfig();
  blankName.schoolName = '   ';
  rejected.push(blankName);
  const numericName = sampleConfig();
  numericName.buildings = [{ campus: '', name: 1 }];
  rejected.push(numericName);
  const noCollege = sampleConfig();
  noCollege.colleges = [];
  rejected.push(noCollege);
  const duplicateCollege = sampleConfig();
  duplicateCollege.colleges = ['青岚书院', '青岚书院'];
  rejected.push(duplicateCollege);
  const badId = sampleConfig();
  badId.inspection.issueTypes[0].id = '1dust';
  rejected.push(badId);
  const duplicateId = sampleConfig();
  duplicateId.inspection.issueTypes.push({ ...duplicateId.inspection.issueTypes[0] });
  rejected.push(duplicateId);
  const badCategory = sampleConfig();
  badCategory.inspection.issueTypes[0].category = 'food';
  rejected.push(badCategory);
  const fractional = sampleConfig();
  fractional.inspection.issueTypes[0].deduction = 1.5;
  rejected.push(fractional);
  const shortTemplate = sampleConfig();
  shortTemplate.notifications.taskTemplateId = 'short-id';
  rejected.push(shortTemplate);
  const scoring = sampleConfig();
  scoring.inspection.scoringEnabled = 'false';
  rejected.push(scoring);
  for (const config of rejected) assert.equal(schoolConfig.validateConfig(config), null);

  const wide = sampleConfig();
  wide.notifications.problemTemplateId = 'problem-01';
  wide.inspection.issueTypes[0].deduction = 100;
  wide.inspection.issueTypes[0].category = 'discipline';
  wide.inspection.issueTypes[0].severity = 'danger';
  const accepted = schoolConfig.validateConfig(wide);
  assert.equal(accepted.notifications.problemTemplateId, 'problem-01');
  assert.equal(accepted.inspection.issueTypes[0].deduction, 100);
});

test('未登录、未改密和非管理员不能写，三角色可以读', async () => {
  const opened = openCloud();
  const logs = watchConsole();
  try {
    const admin = account('admin-1', 'admin');
    const teacher = account('teacher-1', 'teacher');
    const student = account('student-1', 'student');
    const pending = account('admin-2', 'admin', {
      mustChangePassword: true,
      temporaryPasswordExpiresAt: Date.now() + 10 * 60 * 1000
    });
    await prepareDb(opened.db, false);
    await addUser(opened.db, admin);
    await addUser(opened.db, teacher);
    await addUser(opened.db, student);
    await addUser(opened.db, pending);

    const anonymousGet = await opened.api.runAs('', () => getSchoolConfig.main({
      actor: { _id: 'admin-1', role: 'admin' },
      collection: 'users'
    }, {}));
    const anonymousSave = await opened.api.runAs('', () => saveSchoolConfig.main({
      version: 0,
      config: sampleConfig(),
      role: 'admin'
    }, {}));
    assert.equal(anonymousGet.code, 'UNAUTHENTICATED');
    assert.equal(anonymousSave.code, 'UNAUTHENTICATED');
    await assert.rejects(
      () => opened.db.collection('school_config').limit(1).get(),
      (error) => schoolConfig.isMissingCollection(error)
    );

    await opened.db.createCollection('school_config');
    const pendingResult = await opened.api.runAs('openid-pending', async () => {
      await issueSession(opened.api.cloud, pending);
      return {
        read: await getSchoolConfig.main({}, {}),
        write: await saveSchoolConfig.main({ version: 0, config: sampleConfig() }, {})
      };
    });
    assert.equal(pendingResult.read.code, 'PASSWORD_CHANGE_REQUIRED');
    assert.equal(pendingResult.write.code, 'PASSWORD_CHANGE_REQUIRED');
    assert.equal(await rawConfig(opened.db), null);

    await opened.api.runAs('openid-admin', () => issueSession(opened.api.cloud, admin));
    await opened.api.runAs('openid-teacher', () => issueSession(opened.api.cloud, teacher));
    await opened.api.runAs('openid-student', () => issueSession(opened.api.cloud, student));

    const emptyRead = await opened.api.runAs('openid-teacher', () => getSchoolConfig.main({ note: 'ignore' }, {}));
    assert.deepEqual(emptyRead, { success: true, data: { configured: false, version: 0, config: null } });

    const blockedTeacher = await opened.api.runAs('openid-teacher', () => saveSchoolConfig.main({
      version: 0,
      config: sampleConfig(),
      role: 'admin',
      collection: 'users'
    }, {}));
    const blockedStudent = await opened.api.runAs('openid-student', () => saveSchoolConfig.main({
      version: 0,
      config: sampleConfig()
    }, {}));
    assert.equal(blockedTeacher.code, 'FORBIDDEN');
    assert.equal(blockedStudent.code, 'FORBIDDEN');
    assert.equal(await rawConfig(opened.db), null);

    const chosen = await opened.api.runAs('openid-admin', () => saveSchoolConfig.main({
      version: 0,
      config: sampleConfig(),
      collection: 'users',
      role: 'admin'
    }, {}));
    assert.equal(chosen.code, 'FORBIDDEN');
    assert.equal(await rawConfig(opened.db), null);

    const invalid = await opened.api.runAs('openid-admin', () => saveSchoolConfig.main({
      version: 0,
      config: { ...sampleConfig(), schoolName: '青岚无效校名标记'.repeat(8) }
    }, {}));
    assert.equal(invalid.success, false);
    assert.equal(invalid.code, 'INVALID_CONFIG');
    assert.equal(JSON.stringify(invalid).includes('青岚无效校名标记'), false);
    assert.equal(await rawConfig(opened.db), null);

    const saved = await opened.api.runAs('openid-admin', () => saveSchoolConfig.main({
      version: 0,
      config: sampleConfig()
    }, {}));
    assert.equal(saved.success, true);
    assert.equal(saved.data.configured, true);
    assert.equal(saved.data.version, 1);
    assert.equal(saved.data.config.schoolName, '青岚示范学校');
    assert.equal(saved.data.config.password, undefined);
    assert.deepEqual(saved.data.config.buildings, [
      { campus: '', name: '01' },
      { campus: '东区', name: '01' }
    ]);
    const stored = await rawConfig(opened.db);
    assert.equal(stored.version, 1);
    assert.equal(typeof stored.config.buildings[0].name, 'string');
    assert.equal(stored.config.buildings[0].name, '01');
    assert.equal(JSON.stringify(stored).includes('hidden-pass'), false);
    assert.equal(JSON.stringify(stored).includes('user:delete'), false);
    assert.deepEqual(Object.keys(stored.config).sort(), [
      'buildings', 'colleges', 'inspection', 'notifications', 'schoolName'
    ]);

    for (const openid of ['openid-admin', 'openid-teacher', 'openid-student']) {
      const read = await opened.api.runAs(openid, () => getSchoolConfig.main({}, {}));
      assert.equal(read.success, true, openid);
      assert.deepEqual(read.data, saved.data);
    }
    const output = logs.text();
    assert.equal(output.includes('青岚示范学校'), false);
    assert.equal(output.includes('青岚书院'), false);
    assert.equal(output.includes('hidden-pass'), false);
    assert.equal(output.includes('floor_dust'), false);
  } finally {
    logs.restore();
    await opened.close();
  }
});

test('版本冲突、并发首写和重复更新都不会覆盖', async () => {
  const opened = openCloud();
  try {
    const admin = account('admin-1', 'admin');
    await prepareDb(opened.db, true);
    await addUser(opened.db, admin);
    await opened.api.runAs('openid-admin', () => issueSession(opened.api.cloud, admin));

    const firstConfig = sampleConfig();
    const secondConfig = sampleConfig();
    secondConfig.schoolName = '临溪示范学校';
    const [createdA, createdB] = await opened.api.runAs('openid-admin', () => Promise.all([
      saveSchoolConfig.main({ version: 0, config: firstConfig }, {}),
      saveSchoolConfig.main({ version: 0, config: secondConfig }, {})
    ]));
    const created = [createdA, createdB];
    assert.equal(created.filter((item) => item.success).length, 1);
    assert.equal(created.filter((item) => item.code === 'VERSION_CONFLICT').length, 1);
    const winner = created.find((item) => item.success).data.config.schoolName;
    const afterCreate = await rawConfig(opened.db);
    assert.equal(afterCreate.version, 1);
    assert.equal(afterCreate.config.schoolName, winner);
    const rows = await opened.db.collection('school_config').get();
    assert.equal(rows.data.length, 1);

    const stale = await opened.api.runAs('openid-admin', () => saveSchoolConfig.main({
      version: 0,
      config: firstConfig
    }, {}));
    assert.equal(stale.code, 'VERSION_CONFLICT');
    assert.equal((await rawConfig(opened.db)).version, 1);

    const next = sampleConfig();
    next.schoolName = '南浦示范学校';
    const other = sampleConfig();
    other.schoolName = '北岸示范学校';
    const [updatedA, updatedB] = await opened.api.runAs('openid-admin', () => Promise.all([
      saveSchoolConfig.main({ version: 1, config: next }, {}),
      saveSchoolConfig.main({ version: 1, config: other }, {})
    ]));
    const updated = [updatedA, updatedB];
    assert.equal(updated.filter((item) => item.success && item.data.version === 2).length, 1);
    assert.equal(updated.filter((item) => item.code === 'VERSION_CONFLICT').length, 1);
    const stored = await rawConfig(opened.db);
    assert.equal(stored.version, 2);
    assert.equal(stored.config.schoolName, updated.find((item) => item.success).data.config.schoolName);
    assert.equal(rows.data.length, 1);

    const broken = sampleConfig();
    await opened.db.collection('school_config').doc('school').update({
      data: { config: { schoolName: '残缺配置' } }
    });
    const refused = await opened.api.runAs('openid-admin', () => saveSchoolConfig.main({
      version: 2,
      config: broken
    }, {}));
    assert.equal(refused.code, 'DATA_INTEGRITY');
    assert.equal(JSON.stringify(refused).includes('残缺配置'), false);
    const still = await rawConfig(opened.db);
    assert.equal(still.version, 2);
    assert.equal(still.config.schoolName, '残缺配置');
  } finally {
    await opened.close();
  }
});

test('缺集合的保存不会把写入报成成功，也不会自动建表', async () => {
  const opened = openCloud();
  try {
    const admin = account('admin-1', 'admin');
    await prepareDb(opened.db, false);
    await addUser(opened.db, admin);
    const result = await opened.api.runAs('openid-admin', async () => {
      await issueSession(opened.api.cloud, admin);
      return {
        read: await getSchoolConfig.main({}, {}),
        write: await saveSchoolConfig.main({ version: 0, config: sampleConfig() }, {})
      };
    });
    assert.equal(result.read.success, false);
    assert.equal(result.read.code, 'COLLECTION_MISSING');
    assert.equal(result.read.data, undefined);
    assert.equal(result.write.success, false);
    assert.equal(result.write.code, 'COLLECTION_MISSING');
    await assert.rejects(
      () => opened.db.collection('school_config').limit(1).get(),
      (error) => schoolConfig.isMissingCollection(error)
    );
    const direct = await schoolConfig.readSchoolConfig(opened.db).then(() => null, (error) => error);
    assert.equal(schoolConfig.isMissingCollection(direct), true);
  } finally {
    await opened.close();
  }
});

function wxMissingDocument() {
  const error = new Error(`document.get:fail document with _id ${schoolConfig.DOCUMENT_ID} does not exist`);
  error.errCode = -1;
  error.errMsg = error.message;
  return error;
}

function tracedDb(get) {
  const calls = [];
  return {
    calls,
    collection() {
      return {
        doc() {
          return {
            async get() {
              calls.push('get');
              return get(calls.filter((item) => item === 'get').length);
            }
          };
        },
        async add() {
          calls.push('add');
          return { _id: schoolConfig.DOCUMENT_ID };
        },
        where() {
          return {
            async update() {
              calls.push('update');
              return { stats: { updated: 1 } };
            }
          };
        }
      };
    }
  };
}

test('只有明确的文档缺失才算未配置', () => {
  const local = wxMissingDocument();
  local.code = 'DOCUMENT_NOT_EXIST';
  assert.equal(schoolConfig.isMissingDocument(local), true);
  assert.equal(schoolConfig.isMissingDocument(wxMissingDocument()), true);

  const rejected = [
    'document.get:fail',
    'document.get:fail 请求超时',
    'document.get:fail permission denied',
    'does not exist',
    'cannot find document',
    `document.update:fail document with _id ${schoolConfig.DOCUMENT_ID} does not exist`
  ];
  for (const message of rejected) {
    const error = new Error(message);
    error.errMsg = message;
    error.errCode = -1;
    assert.equal(schoolConfig.isMissingDocument(error), false, message);
  }

  const collection = new Error('document.get:fail Db or Table not exist');
  collection.errCode = -502005;
  collection.code = 'DOCUMENT_NOT_EXIST';
  assert.equal(schoolConfig.isMissingCollection(collection), true);
  assert.equal(schoolConfig.isMissingDocument(collection), false);
});

test('读库失败和无效结果不会当成未配置，也不会触发写入', async () => {
  const failures = [
    {
      label: '超时',
      error: Object.assign(new Error('document.get:fail 请求超时'), {
        errCode: -1,
        errMsg: 'document.get:fail 请求超时'
      })
    },
    {
      label: '权限不足',
      error: Object.assign(new Error('document.get:fail permission denied'), {
        errCode: -502003,
        errMsg: 'document.get:fail permission denied'
      })
    },
    {
      label: '数据库错误',
      error: Object.assign(new Error('数据库请求失败'), {
        code: 'QUERY_FAILED',
        errMsg: '数据库请求失败'
      })
    }
  ];
  for (const item of failures) {
    assert.equal(schoolConfig.isMissingDocument(item.error), false, item.label);
    const db = tracedDb(() => {
      throw item.error;
    });
    await assert.rejects(
      () => schoolConfig.readSchoolConfig(db),
      (error) => error === item.error
    );
    await assert.rejects(
      () => schoolConfig.writeSchoolConfig(db, 0, sampleConfig()),
      (error) => error === item.error
    );
    assert.deepEqual(db.calls, ['get', 'get']);
    const mapped = schoolConfig.failureResult(item.error);
    assert.equal(mapped.code, 'DATABASE_ERROR');
    assert.equal(mapped.message, '学校配置暂时无法完成');
  }

  const invalidResults = [null, undefined, {}, { data: null }, { errMsg: 'document.get:ok' }, { data: [] }];
  for (const result of invalidResults) {
    const db = tracedDb(() => result);
    await assert.rejects(
      () => schoolConfig.readSchoolConfig(db),
      (error) => error.code === 'DATABASE_ERROR' && error.message === '学校配置暂时无法完成'
    );
    await assert.rejects(
      () => schoolConfig.writeSchoolConfig(db, 0, sampleConfig()),
      (error) => error.code === 'DATABASE_ERROR'
    );
    assert.deepEqual(db.calls, ['get', 'get']);
  }

  const normalized = schoolConfig.validateConfig(sampleConfig());
  let reads = 0;
  const created = tracedDb(() => {
    reads += 1;
    if (reads === 1) throw wxMissingDocument();
    return { data: { _id: schoolConfig.DOCUMENT_ID, version: 1, config: normalized } };
  });
  const saved = await schoolConfig.writeSchoolConfig(created, 0, sampleConfig());
  assert.equal(saved.configured, true);
  assert.equal(saved.version, 1);
  assert.deepEqual(created.calls, ['get', 'add', 'get']);

  const ceiling = tracedDb(() => {
    throw wxMissingDocument();
  });
  await assert.rejects(
    () => schoolConfig.writeSchoolConfig(ceiling, schoolConfig.MAX_VERSION, sampleConfig()),
    (error) => error.code === 'VERSION_CONFLICT'
  );
  assert.deepEqual(ceiling.calls, ['get']);
});

test('版本上限仍可读取，继续保存不会写出不可读版本', async () => {
  const opened = openCloud();
  try {
    await opened.db.createCollection('school_config');
    const config = schoolConfig.validateConfig(sampleConfig());
    await opened.db.collection('school_config').add({
      data: {
        _id: schoolConfig.DOCUMENT_ID,
        version: schoolConfig.MAX_VERSION - 1,
        config,
        updatedAt: 1
      }
    });
    const before = await schoolConfig.readSchoolConfig(opened.db);
    assert.equal(before.configured, true);
    assert.equal(before.version, schoolConfig.MAX_VERSION - 1);

    const raised = await schoolConfig.writeSchoolConfig(
      opened.db,
      schoolConfig.MAX_VERSION - 1,
      sampleConfig()
    );
    assert.equal(raised.version, schoolConfig.MAX_VERSION);
    const readable = await schoolConfig.readSchoolConfig(opened.db);
    assert.equal(readable.configured, true);
    assert.equal(readable.version, schoolConfig.MAX_VERSION);

    await assert.rejects(
      () => schoolConfig.writeSchoolConfig(opened.db, schoolConfig.MAX_VERSION, sampleConfig()),
      (error) => error.code === 'INVALID_CONFIG' && error.message === '学校配置无效'
    );
    await assert.rejects(
      () => schoolConfig.writeSchoolConfig(opened.db, 0, sampleConfig()),
      (error) => error.code === 'VERSION_CONFLICT'
    );
    const stayed = await rawConfig(opened.db);
    assert.equal(stayed.version, schoolConfig.MAX_VERSION);
    assert.equal(stayed.config.schoolName, config.schoolName);

    await opened.db.collection('school_config').doc(schoolConfig.DOCUMENT_ID).update({
      data: { version: schoolConfig.MAX_VERSION + 1 }
    });
    await assert.rejects(
      () => schoolConfig.readSchoolConfig(opened.db),
      (error) => error.code === 'DATA_INTEGRITY' && error.message === '学校配置记录不完整'
    );
    await assert.rejects(
      () => schoolConfig.writeSchoolConfig(opened.db, 0, sampleConfig()),
      (error) => error.code === 'DATA_INTEGRITY'
    );
    const corrupt = await rawConfig(opened.db);
    assert.equal(corrupt.version, schoolConfig.MAX_VERSION + 1);
    assert.equal(corrupt.config.schoolName, config.schoolName);
  } finally {
    await opened.close();
  }
});
