'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');
const { test } = require('node:test');

const { prepareCloud } = require('../scripts/prepare-cloud');
const { issueSession } = require('../server/shared/session');

const ROOT = path.resolve(__dirname, '..');
const CLOUD_KEY = Symbol.for('sturgeon.cloudLogging.cloud');
const MARK = {
  password: 'fixture-password-q7m2',
  hash: 'fixture-hash-q7m2',
  token: 'fixture-token-q7m2',
  phone: 'fixture-phone-q7m2',
  profile: 'fixture-profile-q7m2'
};
const LABELS = [
  ['password', MARK.password],
  ['hash', MARK.hash],
  ['token', MARK.token],
  ['phone', MARK.phone],
  ['profile', MARK.profile]
];
const HANDLERS = [
  'getDormitoryInfo',
  'getInspectionStatistics',
  'getStudentCadres',
  'getStudentsList',
  'assignInspectionTasks',
  'submitRectification',
  'getDormitoryFilterOptions',
  'getDormitoryList',
  'getAdminUsersList',
  'sendSubscriptionMessage',
  'updateUser',
  'getDormitoryDetail',
  'batchUpdateDormitories',
  'getRoommates'
];

function comparable(value) {
  if (value instanceof Date) return value.getTime();
  return value;
}

function matchValue(actual, expected) {
  if (expected instanceof RegExp) return expected.test(actual == null ? '' : String(actual));
  if (expected && typeof expected === 'object' && expected.__op) {
    if (expected.__op === 'in') {
      const list = expected.list || [];
      if (Array.isArray(actual)) return actual.some((item) => list.includes(item));
      return list.includes(actual);
    }
    if (expected.__op === 'eq') return actual === expected.value;
    if (expected.__op === 'neq') return actual !== expected.value;
    if (expected.__op === 'gt') return comparable(actual) > comparable(expected.value);
    if (expected.__op === 'gte') return comparable(actual) >= comparable(expected.value);
    if (expected.__op === 'lt') return comparable(actual) < comparable(expected.value);
    if (expected.__op === 'lte') return comparable(actual) <= comparable(expected.value);
    if (expected.__op === 'and') return expected.parts.every((part) => matchValue(actual, part));
    if (expected.__op === 'exists') {
      const present = actual !== undefined && actual !== null;
      return expected.flag ? present : !present;
    }
    return false;
  }
  return actual === expected;
}

function collect(value, parts) {
  if (!parts.length) return [value];
  if (Array.isArray(value)) return value.flatMap((item) => collect(item, parts));
  if (value == null || typeof value !== 'object') return [];
  const [head, ...rest] = parts;
  if (!Object.prototype.hasOwnProperty.call(value, head)) return [];
  return collect(value[head], rest);
}

function matches(doc, query) {
  if (query == null) return true;
  if (query.__op === 'or') return query.list.some((item) => matches(doc, item));
  if (query.__op === 'and') return query.parts.every((item) => matches(doc, item));
  if (typeof query !== 'object' || Array.isArray(query)) return false;
  return Object.keys(query).every((key) => {
    return collect(doc, String(key).split('.')).some((value) => matchValue(value, query[key]));
  });
}

function comparison(op, value) {
  const node = { __op: op, value };
  node.and = (other) => ({ __op: 'and', parts: [node, other] });
  return node;
}

function project(doc, spec) {
  const copy = structuredClone(doc);
  if (!spec) return copy;
  const output = {};
  if (Object.prototype.hasOwnProperty.call(copy, '_id')) output._id = copy._id;
  for (const [key, enabled] of Object.entries(spec)) {
    if (enabled) output[key] = copy[key];
  }
  return output;
}

function createCloud() {
  const tables = new Map();
  let sequence = 1;
  const state = { openid: '', source: 'wx_client' };
  const subscriptionSends = [];

  function tableOf(name) {
    if (!tables.has(name)) tables.set(name, new Map());
    return tables.get(name);
  }

  const command = {
    eq(value) { return comparison('eq', value); },
    neq(value) { return comparison('neq', value); },
    gt(value) { return comparison('gt', value); },
    gte(value) { return comparison('gte', value); },
    lt(value) { return comparison('lt', value); },
    lte(value) { return comparison('lte', value); },
    in(list) { return { __op: 'in', list: Array.isArray(list) ? list.slice() : [] }; },
    or(list) { return { __op: 'or', list: Array.isArray(list) ? list.slice() : [] }; },
    and(parts) { return { __op: 'and', parts: Array.isArray(parts) ? parts.slice() : [] }; },
    exists(flag) { return { __op: 'exists', flag: flag !== false }; }
  };

  function queryApi(name, query) {
    const table = tableOf(name);
    let limit = Infinity;
    let skip = 0;
    let spec = null;
    let sortField = '';
    let sortDirection = 'asc';
    const api = {
      limit(count) {
        limit = count;
        return api;
      },
      skip(count) {
        skip = count;
        return api;
      },
      field(next) {
        spec = next;
        return api;
      },
      orderBy(field, direction) {
        sortField = field;
        sortDirection = direction === 'desc' ? 'desc' : 'asc';
        return api;
      },
      async get() {
        const rows = [];
        for (const doc of table.values()) {
          if (matches(doc, query)) rows.push(structuredClone(doc));
        }
        if (sortField) {
          rows.sort((left, right) => {
            const delta = comparable(left[sortField]) > comparable(right[sortField]) ? 1 : -1;
            return sortDirection === 'desc' ? -delta : delta;
          });
        }
        return { data: rows.slice(skip, skip + limit).map((row) => project(row, spec)) };
      },
      async count() {
        let total = 0;
        for (const doc of table.values()) {
          if (matches(doc, query)) total += 1;
        }
        return { total };
      },
      async update({ data } = {}) {
        let updated = 0;
        for (const doc of table.values()) {
          if (!matches(doc, query)) continue;
          Object.assign(doc, structuredClone(data || {}));
          updated += 1;
        }
        return { stats: { updated } };
      },
      async remove() {
        const ids = [];
        for (const doc of table.values()) {
          if (matches(doc, query)) ids.push(doc._id);
        }
        for (const id of ids) table.delete(id);
        return { stats: { removed: ids.length } };
      }
    };
    return api;
  }

  function collection(name) {
    const table = tableOf(name);
    const api = queryApi(name, null);
    api.where = (query) => queryApi(name, query);
    api.doc = (id) => {
      let spec = null;
      const docApi = {
        field(next) {
          spec = next;
          return docApi;
        },
        async get() {
          const doc = table.get(id);
          if (!doc) {
            // 学校配置的缺文档必须走真实契约，读库才能区分未配置和读取失败。
            if (name === 'school_config') {
              const error = new Error(`document.get:fail document with _id ${id} does not exist`);
              error.name = 'LocalDatabaseError';
              error.errCode = -1;
              error.errMsg = error.message;
              error.code = 'DOCUMENT_NOT_EXIST';
              throw error;
            }
            const error = new Error('document not found');
            error.errCode = -1;
            throw error;
          }
          return { data: project(structuredClone(doc), spec) };
        },
        async update({ data } = {}) {
          const doc = table.get(id);
          if (!doc) throw new Error('document not found');
          Object.assign(doc, structuredClone(data || {}));
          return { stats: { updated: 1 } };
        },
        async remove() {
          table.delete(id);
          return { stats: { removed: 1 } };
        }
      };
      return docApi;
    };
    api.add = async ({ data } = {}) => {
      if (Array.isArray(data)) {
        const ids = data.map((item) => {
          const id = 'doc_' + sequence;
          sequence += 1;
          const doc = structuredClone(item || {});
          doc._id = id;
          table.set(id, doc);
          return id;
        });
        return { _ids: ids };
      }
      const provided = data && typeof data._id === 'string' && data._id;
      const id = provided || ('doc_' + sequence);
      if (!provided) sequence += 1;
      const doc = structuredClone(data || {});
      doc._id = id;
      table.set(id, doc);
      return { _id: id };
    };
    api.aggregate = () => {
      const chain = {
        match() { return chain; },
        group() { return chain; },
        sort() { return chain; },
        end() { return Promise.resolve({ list: [] }); }
      };
      return chain;
    };
    return api;
  }

  return {
    DYNAMIC_CURRENT_ENV: 'cloud-logging-fixture',
    init() {},
    database() {
      return { command, collection };
    },
    getWXContext() {
      return { OPENID: state.openid, SOURCE: state.source };
    },
    async callFunction() {
      return { result: { success: true, hasMore: false, nextOffset: 0, notice: MARK.token } };
    },
    openapi: {
      subscribeMessage: {
        async send(message) {
          subscriptionSends.push(structuredClone(message));
          return { errCode: 0 };
        }
      }
    },
    subscriptionSends,
    now() {
      return Date.now();
    },
    setOpenId(value) {
      state.openid = value;
    },
    setSource(value) {
      state.source = value;
    },
    async importDocs(name, docs) {
      for (const doc of docs) await collection(name).add({ data: doc });
    }
  };
}

function rendered(value) {
  if (typeof value === 'string') return value;
  if (value instanceof Error) return [value.name, value.message, value.stack].filter(Boolean).join('\n');
  try {
    return JSON.stringify(value);
  } catch (error) {
    return Object.prototype.toString.call(value);
  }
}

async function capture(fn) {
  const chunks = [];
  const methods = ['log', 'info', 'debug', 'warn', 'error'];
  const original = {};
  for (const method of methods) {
    original[method] = console[method];
    console[method] = (...args) => {
      chunks.push(args.map(rendered).join(' '));
    };
  }
  try {
    const result = await fn();
    return { result, output: chunks.join('\n') };
  } finally {
    for (const method of methods) console[method] = original[method];
  }
}

function assertQuiet(output, label) {
  for (const [kind, marker] of LABELS) {
    assert.equal(output.includes(marker), false, label + ' stdout contained a ' + kind);
  }
}

function outcome(result) {
  if (!result || typeof result !== 'object') return 'empty';
  if (result.success === true) return 'ok';
  return typeof result.code === 'string' && result.code ? result.code : 'handler-failed';
}

function loadHandlers(cloud) {
  const iso = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'cloud-logging-')));
  const sdkFile = path.join(iso, 'wx-server-sdk.js');
  fs.writeFileSync(sdkFile, "'use strict';\nmodule.exports = globalThis[Symbol.for('sturgeon.cloudLogging.cloud')];\n");
  for (const name of HANDLERS) {
    const source = path.join(ROOT, 'cloudfunctions', name);
    const dir = path.join(iso, name);
    fs.mkdirSync(path.join(dir, '_shared'), { recursive: true });
    fs.copyFileSync(path.join(source, 'index.js'), path.join(dir, 'index.js'));
    for (const fileName of fs.readdirSync(path.join(source, '_shared'))) {
      if (!fileName.endsWith('.js')) continue;
      const published = fs.readFileSync(path.join(source, '_shared', fileName));
      const canonical = fs.readFileSync(path.join(ROOT, 'server', 'shared', fileName));
      if (published.length === 0 || !published.equals(canonical)) {
        throw new Error(name + ' 的 _shared/' + fileName + ' 不是完整的共享模块');
      }
      fs.writeFileSync(path.join(dir, '_shared', fileName), published);
    }
  }
  globalThis[CLOUD_KEY] = cloud;
  const original = Module._resolveFilename;
  Module._resolveFilename = function resolve(request, parent, isMain, options) {
    if (
      request === 'wx-server-sdk'
      && parent
      && typeof parent.filename === 'string'
      && parent.filename.startsWith(iso + path.sep)
    ) {
      return sdkFile;
    }
    return original.call(this, request, parent, isMain, options);
  };
  try {
    const loaded = {};
    for (const name of HANDLERS) loaded[name] = require(path.join(iso, name, 'index.js'));
    return loaded;
  } finally {
    Module._resolveFilename = original;
  }
}

function schoolConfig(taskTemplateId, problemTemplateId) {
  return {
    _id: 'school',
    version: 1,
    updatedAt: 1735689600000,
    config: {
      schoolName: '虚构学校',
      colleges: ['虚构学院'],
      buildings: [{ campus: '虚构校区', name: '虚构楼' }],
      inspection: {
        scoringEnabled: false,
        issueTypes: [{
          id: 'hygiene_poor',
          name: '地面不洁',
          category: 'hygiene',
          severity: 'warning',
          deduction: 10
        }]
      },
      notifications: {
        taskTemplateId,
        problemTemplateId
      }
    }
  };
}

function secretUser(extra) {
  return {
    password: MARK.password,
    passwordHash: MARK.hash,
    sessionToken: MARK.token,
    phone: MARK.phone,
    name: MARK.profile,
    realName: MARK.profile,
    openid: MARK.token,
    _openid: MARK.token,
    status: 'active',
    authVersion: 1,
    mustChangePassword: false,
    ...extra
  };
}

test('云函数标准输出不打印口令、哈希、令牌或个人资料', async () => {
  prepareCloud({ root: ROOT });
  const cloud = createCloud();
  await cloud.importDocs('users', [
    secretUser({ _id: 'admin-1', role: 'admin' }),
    secretUser({ _id: 'teacher-1', id: 'teacher-1', role: 'teacher', classes: 'Class-A' }),
    secretUser({
      _id: 'student-1',
      role: 'student',
      teacherId: 'teacher-1',
      studentId: MARK.profile,
      dormitoryNumber: '101',
      dormitoryId: 'dorm-1',
      building: '1',
      gender: '男',
      isCadre: true,
      class: 'Class-A'
    })
  ]);
  await cloud.importDocs('dormitories', [
    {
      _id: 'dorm-1',
      dormitoryNumber: '101',
      roomNumber: '101',
      building: '1',
      floor: '1',
      teachers: [{ teacherId: 'teacher-1' }],
      students: [{
        _id: 'student-1',
        name: MARK.profile,
        phone: MARK.phone,
        studentId: MARK.profile,
        password: MARK.password,
        passwordHash: MARK.hash,
        sessionToken: MARK.token
      }]
    },
    {
      _id: 'dorm-2',
      dormitoryNumber: '102',
      roomNumber: '102',
      building: '1',
      floor: '1',
      teachers: [],
      students: []
    }
  ]);
  await cloud.importDocs('inspections', [
    {
      _id: 'inspection-1',
      dormitoryNumber: '101',
      totalScore: 80,
      inspectionTime: new Date(),
      teacherId: 'teacher-1',
      issues: [],
      status: 'completed'
    }
  ]);

  cloud.setOpenId('session-admin');
  await issueSession(cloud, { _id: 'admin-1', role: 'admin', status: 'active', authVersion: 1 });
  cloud.setOpenId('session-teacher');
  await issueSession(cloud, { _id: 'teacher-1', role: 'teacher', status: 'active', authVersion: 1 });
  cloud.setOpenId(MARK.token);
  await issueSession(cloud, { _id: 'student-1', role: 'student', status: 'active', authVersion: 1 });

  const loaded = loadHandlers(cloud);

  async function call(name, event, openid, source) {
    cloud.setOpenId(openid);
    cloud.setSource(source || 'wx_client');
    const seen = await capture(() => loaded[name].main(event, {}));
    assertQuiet(seen.output, name);
    return seen.result;
  }

  cloud.setOpenId('');
  const blocked = await capture(() => loaded.getDormitoryInfo.main({ studentId: 'student-1' }, {}));
  assertQuiet(blocked.output, 'guard');
  assert.equal(blocked.output.includes('查询到的用户数量'), false, 'guard');
  assert.equal(outcome(blocked.result), 'UNAUTHENTICATED', 'guard');

  const room = await call('getDormitoryInfo', { includeMembers: true }, MARK.token);
  assert.equal(outcome(room), 'ok', 'getDormitoryInfo');
  assert.equal(room.data.members.length, 1, 'getDormitoryInfo');

  const stats = await call('getInspectionStatistics', { timeRange: 'month' }, 'session-teacher');
  assert.equal(outcome(stats), 'ok', 'getInspectionStatistics');

  const cadres = await call('getStudentCadres', {}, 'session-teacher');
  assert.equal(outcome(cadres), 'ok', 'getStudentCadres');
  assert.equal(cadres.data.totalCount, 1, 'getStudentCadres');

  const students = await call('getStudentsList', {}, 'session-teacher');
  assert.equal(outcome(students), 'ok', 'getStudentsList');
  assert.equal(students.data.totalCount, 1, 'getStudentsList');

  const assigned = await call('assignInspectionTasks', {
    assignments: [{ studentId: 'student-1', dormitoryNumber: '101' }]
  }, 'session-teacher');
  assert.equal(outcome(assigned), 'ok', 'assignInspectionTasks');
  assert.equal(assigned.data.taskCount, 1, 'assignInspectionTasks');

  const rectification = await call('submitRectification', {
    inspectionId: 'inspection-1',
    content: '已完成整改',
    photos: ['cloud://fixture/photo'],
    time: '2026-01-02'
  }, MARK.token);
  assert.equal(outcome(rectification), 'ok', 'submitRectification');

  const filters = await call('getDormitoryFilterOptions', {}, 'session-teacher');
  assert.equal(outcome(filters), 'ok', 'getDormitoryFilterOptions');

  const dorms = await call('getDormitoryList', {}, 'session-teacher');
  assert.equal(outcome(dorms), 'ok', 'getDormitoryList');
  assert.equal(dorms.data.dormitories.length, 1, 'getDormitoryList');

  const adminUsers = await call('getAdminUsersList', {}, 'session-admin');
  assert.equal(outcome(adminUsers), 'ok', 'getAdminUsersList');
  assert.equal(adminUsers.data.total >= 3, true, 'getAdminUsersList');

  const taskTemplateId = 'fixture-task-notice';
  const noticeEvent = {
    studentIds: ['student-1'],
    taskName: '查寝任务',
    taskContent: '待查寝室',
    assignTime: '2026-01-02 08:00',
    assignerName: '系统'
  };
  const rejected = await call('sendSubscriptionMessage', {
    templateId: 'fixture-template',
    ...noticeEvent
  }, '', 'scf');
  assert.equal(outcome(rejected), 'TEMPLATE_REJECTED', 'sendSubscriptionMessage');
  assert.equal(rejected.success, false, 'sendSubscriptionMessage');
  assert.equal(cloud.subscriptionSends.length, 0, 'sendSubscriptionMessage');

  const unconfigured = await call('sendSubscriptionMessage', {
    notice: 'task',
    ...noticeEvent
  }, '', 'scf');
  assert.equal(outcome(unconfigured), 'NOT_CONFIGURED', 'sendSubscriptionMessage unconfigured');
  assert.equal(cloud.subscriptionSends.length, 0, 'sendSubscriptionMessage unconfigured');

  await cloud.importDocs('school_config', [schoolConfig(taskTemplateId, '')]);
  const storedConfig = await cloud.database().collection('school_config').doc('school').get();
  assert.equal(storedConfig.data._id, 'school', 'school_config');
  assert.equal(storedConfig.data.version, 1, 'school_config');
  assert.equal(storedConfig.data.config.notifications.taskTemplateId, taskTemplateId, 'school_config');

  const wrongTemplate = await call('sendSubscriptionMessage', {
    notice: 'task',
    templateId: 'fixture-template',
    ...noticeEvent
  }, '', 'scf');
  assert.equal(outcome(wrongTemplate), 'TEMPLATE_REJECTED', 'sendSubscriptionMessage wrong template');
  assert.equal(cloud.subscriptionSends.length, 0, 'sendSubscriptionMessage wrong template');

  const problemUnconfigured = await call('sendSubscriptionMessage', {
    notice: 'problem',
    ...noticeEvent
  }, '', 'scf');
  assert.equal(outcome(problemUnconfigured), 'TEMPLATE_DISABLED', 'sendSubscriptionMessage problem');
  assert.equal(cloud.subscriptionSends.length, 0, 'sendSubscriptionMessage problem');

  const sent = await call('sendSubscriptionMessage', {
    notice: 'task',
    ...noticeEvent
  }, '', 'scf');
  assert.equal(outcome(sent), 'ok', 'sendSubscriptionMessage');
  assert.equal(sent.success, true, 'sendSubscriptionMessage');
  assert.equal(sent.data.success, 1, 'sendSubscriptionMessage');
  assert.equal(cloud.subscriptionSends.length, 1, 'sendSubscriptionMessage');
  assert.equal(
    cloud.subscriptionSends[0].template_id,
    storedConfig.data.config.notifications.taskTemplateId,
    'sendSubscriptionMessage'
  );
  assert.equal(cloud.subscriptionSends[0].template_id === 'fixture-template', false, 'sendSubscriptionMessage');

  const updated = await call('updateUser', {
    _id: 'student-1',
    role: 'student',
    name: MARK.profile,
    phone: MARK.phone
  }, 'session-admin');
  assert.equal(outcome(updated), 'ok', 'updateUser');

  const detail = await call('getDormitoryDetail', { dormitoryId: 'dorm-1' }, 'session-teacher');
  assert.equal(outcome(detail), 'ok', 'getDormitoryDetail');

  const mates = await call('getRoommates', { buildingName: '1', roomNumber: '101' }, MARK.token);
  assert.equal(outcome(mates), 'ok', 'getRoommates');

  const moved = await call('batchUpdateDormitories', {
    students: [{ phone: MARK.phone, newDormitory: '102' }]
  }, 'session-admin');
  assert.equal(outcome(moved), 'ok', 'batchUpdateDormitories');
  assert.equal(moved.data.successCount, 1, 'batchUpdateDormitories');
  assert.equal(cloud.subscriptionSends.length, 1, 'sendSubscriptionMessage');
});
