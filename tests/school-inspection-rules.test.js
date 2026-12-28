'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');
const test = require('node:test');

const { prepareCloud } = require('../scripts/prepare-cloud');
const { issueSession } = require('../server/shared/session');

const ROOT = path.resolve(__dirname, '..');
const SERVER_SYMBOL = Symbol.for('inspection.schoolConfig');
const CLIENT_SYMBOL = Symbol.for('inspection.clientSchoolConfig');
const CLOUD_SYMBOL = Symbol.for('inspection.memoryCloud');
const SERVER_CONFIG = path.join(os.tmpdir(), 'inspection-school-config.cjs');
const CLIENT_CONFIG = path.join(os.tmpdir(), 'inspection-client-school-config.cjs');
const SDK_FILE = path.join(os.tmpdir(), 'inspection-wx-server-sdk.cjs');
const CLOUD_FUNCTIONS = new Set([
  'assignInspectionTasks',
  'revokeInspectionTask',
  'saveInspectionResult',
  'sendSubscriptionMessage'
]);
const OLD_TASK_TEMPLATE = '1e3udFGswrG7AP8AGc30wBuPNc9_7NZCQpsJjExcjEU';
const OLD_PROBLEM_TEMPLATE = 'p_xOo06lP-pBNly5Ds_Xh8gAt-py0Qit2AHI6TtWiXg';

fs.writeFileSync(SERVER_CONFIG, `'use strict';
module.exports = {
  async readSchoolConfig() {
    const provider = globalThis[Symbol.for('inspection.schoolConfig')];
    if (typeof provider !== 'function') {
      const error = new Error('学校配置读取失败');
      error.code = 'CONFIG_READ_FAILED';
      throw error;
    }
    return provider();
  }
};
`);
fs.writeFileSync(CLIENT_CONFIG, `'use strict';
module.exports = {
  defaultConfig() {
    return {
      schoolName: '',
      colleges: ['计算机学院'],
      buildings: [],
      inspection: {
        scoringEnabled: false,
        issueTypes: [
          { id: 'hygiene_poor', name: '寝室内卫生较差', category: 'hygiene', severity: 'warning', deduction: 0 },
          { id: 'smoking', name: '寝室有烟头', category: 'safety', severity: 'danger', deduction: 0 },
          { id: 'balcony_clutter', name: '阳台有杂物堆积', category: 'hygiene', severity: 'warning', deduction: 0 },
          { id: 'electrical_hazard', name: '私拉电线', category: 'safety', severity: 'warning', deduction: 0 },
          { id: 'fire_hazard', name: '有违规电器', category: 'safety', severity: 'danger', deduction: 0 },
          { id: 'weapon', name: '有违规藏匿管制刀具', category: 'safety', severity: 'danger', deduction: 0 },
          { id: 'pet', name: '擅自饲养宠物', category: 'discipline', severity: 'danger', deduction: 0 }
        ]
      },
      notifications: { taskTemplateId: '', problemTemplateId: '' }
    };
  },
  async loadSchoolConfig() {
    const provider = globalThis[Symbol.for('inspection.clientSchoolConfig')];
    if (typeof provider !== 'function') {
      const error = new Error('学校配置读取失败');
      error.code = 'CONFIG_READ_FAILED';
      throw error;
    }
    return provider();
  },
  async saveSchoolConfig() {
    const error = new Error('测试不保存配置');
    error.code = 'FORBIDDEN';
    throw error;
  }
};
`);
fs.writeFileSync(SDK_FILE, "'use strict';\nmodule.exports = globalThis[Symbol.for('inspection.memoryCloud')];\n");

const originalResolve = Module._resolveFilename;
Module._resolveFilename = function resolve(request, parent, isMain, options) {
  const parentFile = parent && parent.filename ? parent.filename : '';
  if ((request === './school-config' || request === './school-config.js') && parentFile.endsWith(path.sep + 'inspection-rules.js')) {
    return SERVER_CONFIG;
  }
  if (
    (request === '../../../utils/school-config' || request === '../../../utils/school-config.js')
    && (parentFile.endsWith(path.sep + 'inspection-execute.js') || parentFile.endsWith(path.sep + 'statistics.js'))
  ) {
    return CLIENT_CONFIG;
  }
  if (request === 'wx-server-sdk') {
    const marker = path.sep + 'cloudfunctions' + path.sep;
    const index = parentFile.lastIndexOf(marker);
    if (index >= 0) {
      const name = parentFile.slice(index + marker.length).split(path.sep)[0];
      if (CLOUD_FUNCTIONS.has(name)) return SDK_FILE;
    }
  }
  return originalResolve.call(this, request, parent, isMain, options);
};

const rules = require('../server/shared/inspection-rules');

function useServerConfig(value) {
  globalThis[SERVER_SYMBOL] = typeof value === 'function' ? value : async () => value;
  const cloud = globalThis[CLOUD_SYMBOL];
  if (cloud && typeof cloud.installSchoolConfig === 'function') cloud.installSchoolConfig(value);
}

function issueType(id, name, category, severity, deduction) {
  return { id, name, category, severity, deduction };
}

function scoringConfig(issueTypes, version = 2, notifications) {
  return {
    configured: true,
    version,
    config: {
      schoolName: '测试学校',
      colleges: ['计算机学院'],
      buildings: [{ campus: '', name: '1号楼' }],
      inspection: { scoringEnabled: true, issueTypes },
      notifications: notifications || { taskTemplateId: 'TaskNotice01', problemTemplateId: 'ProblemNote1' }
    }
  };
}

const BASIC_TYPES = [
  issueType('hygiene_poor', '地面不洁', 'hygiene', 'warning', 10),
  issueType('smoking', '发现烟头', 'safety', 'danger', 30)
];

test('按项扣分只认已保存规则，同一标签一次，最低零分', () => {
  const once = rules.scoreInspectionIssues(BASIC_TYPES, [
    { id: 'smoking', deduction: 99 },
    { id: 'smoking', deduction: 99 },
    { id: 'hygiene_poor', deduction: 1 }
  ]);
  assert.equal(once.ok, true);
  assert.equal(once.totalScore, 60);
  assert.equal(once.deduction, 40);
  assert.deepEqual(once.issues.map((item) => item.deduction), [30, 10]);
  assert.deepEqual(once.issues.map((item) => item.name), ['发现烟头', '地面不洁']);

  const floor = rules.scoreInspectionIssues([
    ...BASIC_TYPES,
    issueType('fire_hazard', '违规电器', 'safety', 'danger', 90)
  ], [
    { id: 'smoking' },
    { id: 'hygiene_poor' },
    { id: 'fire_hazard' }
  ]);
  assert.equal(floor.totalScore, 0);

  const unknown = rules.scoreInspectionIssues(BASIC_TYPES, [{ id: 'alien_tag', deduction: 5 }]);
  assert.equal(unknown.ok, false);
  assert.equal(unknown.code, 'UNKNOWN_ISSUE');
  assert.equal(unknown.totalScore, undefined);

  const broken = rules.scoreInspectionIssues([
    issueType('hygiene_poor', '地面不洁', 'hygiene', 'warning', 1.5)
  ], []);
  assert.equal(broken.code, 'RULE_INVALID');
});

test('没配置、关闭计分、读库失败和过期规则不会静默算出另一个分数', async () => {
  useServerConfig({ configured: false, version: 0, config: null });
  const absent = await rules.decideInspectionScore({}, {
    dormitoryNumber: '3-201',
    totalScore: 40,
    issues: [{ id: 'smoking', name: '客户端标签', deduction: 30 }]
  });
  assert.equal(absent.ok, true);
  assert.equal(absent.mode, 'unconfigured');
  assert.equal(absent.inspectionData.totalScore, 40);
  assert.equal(absent.inspectionData.scoreRule.configured, false);
  assert.equal(absent.inspectionData.scoreRule.scoringEnabled, false);
  assert.equal(absent.inspectionData.scoreRule.authoritative, false);

  useServerConfig(scoringConfig(BASIC_TYPES, 4, { taskTemplateId: '', problemTemplateId: '' }));
  const turnedOff = structuredClone(scoringConfig(BASIC_TYPES, 4));
  turnedOff.config.inspection.scoringEnabled = false;
  useServerConfig(turnedOff);
  const disabled = await rules.decideInspectionScore({}, {
    totalScore: 40,
    ruleVersion: 1,
    issues: [{ id: 'smoking', deduction: 99, ruleVersion: 4 }],
    checkItems: [{ id: 'bed', name: '床铺' }, { id: '__rule_version__', version: 4 }]
  });
  assert.equal(disabled.mode, 'disabled');
  assert.equal(disabled.inspectionData.totalScore, 40);
  assert.deepEqual(disabled.inspectionData.checkItems, [{ id: 'bed', name: '床铺' }]);
  assert.equal(disabled.inspectionData.scoreRule.authoritative, false);
  const disabledMissing = await rules.decideInspectionScore({}, {
    totalScore: 40,
    issues: [{ id: 'smoking', deduction: 99 }]
  });
  assert.equal(disabledMissing.ok, true);
  assert.equal(disabledMissing.inspectionData.totalScore, 40);
  assert.equal(disabledMissing.inspectionData.scoreRule.scoringEnabled, false);
  const disabledEmpty = await rules.decideInspectionScore({}, {
    totalScore: 40,
    ruleVersion: '',
    issues: []
  });
  assert.equal(disabledEmpty.ok, true);
  assert.equal(disabledEmpty.inspectionData.totalScore, 40);
  const disabledInvalid = await rules.decideInspectionScore({}, {
    totalScore: 40,
    ruleVersion: 1.5,
    issues: []
  });
  assert.equal(disabledInvalid.ok, true);
  assert.equal(disabledInvalid.inspectionData.totalScore, 40);

  useServerConfig(async () => { throw new Error('database down'); });
  const failed = await rules.decideInspectionScore({}, { totalScore: 40, issues: [] });
  assert.equal(failed.ok, false);
  assert.equal(failed.code, 'CONFIG_READ_FAILED');
  assert.notEqual(failed.code, 'NOT_CONFIGURED');

  useServerConfig({ configured: false, version: 2, config: { inspection: {} } });
  const malformed = await rules.decideInspectionScore({}, { totalScore: 40 });
  assert.equal(malformed.code, 'CONFIG_READ_FAILED');

  useServerConfig(scoringConfig(BASIC_TYPES, 2));
  const expired = await rules.decideInspectionScore({}, {
    totalScore: 100,
    ruleVersion: 1,
    issues: [],
    checkItems: [{ id: '__rule_version__', version: 2 }]
  });
  assert.equal(expired.code, 'RULE_EXPIRED');
  assert.equal(expired.message, '查寝规则已更新，请重新确认后再提交');
  assert.equal(expired.inspectionData, undefined);
  const expiredIssues = await rules.decideInspectionScore({}, {
    totalScore: 100,
    ruleVersion: 1,
    issues: [{ id: 'smoking', ruleVersion: 2, deduction: 1 }]
  });
  assert.equal(expiredIssues.code, 'RULE_EXPIRED');
  assert.equal(expiredIssues.message, '查寝规则已更新，请重新确认后再提交');
  const missingVersion = await rules.decideInspectionScore({}, {
    totalScore: 100,
    issues: []
  });
  assert.equal(missingVersion.code, 'RULE_EXPIRED');
  assert.equal(missingVersion.message, '缺少查寝规则版本，请重新确认后再提交');
  assert.equal(missingVersion.inspectionData, undefined);
  const emptyVersion = await rules.decideInspectionScore({}, {
    totalScore: 1,
    ruleVersion: '',
    issues: [{ id: 'smoking', deduction: 30 }]
  });
  assert.equal(emptyVersion.code, 'RULE_EXPIRED');
  assert.equal(emptyVersion.message, '缺少查寝规则版本，请重新确认后再提交');
  assert.equal(emptyVersion.inspectionData, undefined);
  const nullVersion = await rules.decideInspectionScore({}, {
    totalScore: 100,
    ruleVersion: null,
    issues: []
  });
  assert.equal(nullVersion.message, '缺少查寝规则版本，请重新确认后再提交');
  assert.equal(nullVersion.inspectionData, undefined);
  const invalidVersion = await rules.decideInspectionScore({}, {
    totalScore: 100,
    ruleVersion: 1.5,
    issues: []
  });
  assert.equal(invalidVersion.code, 'RULE_EXPIRED');
  assert.equal(invalidVersion.message, '查寝规则版本无效，请重新确认后再提交');
  assert.equal(invalidVersion.inspectionData, undefined);

  const clean = await rules.decideInspectionScore({}, {
    totalScore: 1,
    ruleVersion: 2,
    issues: [],
    checkItems: [{ id: 'bed', name: '床铺' }, { id: '__rule_version__', version: 9 }]
  });
  assert.equal(clean.ok, true);
  assert.equal(clean.inspectionData.totalScore, 100);
  assert.deepEqual(clean.inspectionData.issues, []);
  assert.deepEqual(clean.inspectionData.checkItems, [{ id: 'bed', name: '床铺' }]);

  const scored = await rules.decideInspectionScore({}, {
    totalScore: 1,
    ruleVersion: 2,
    issues: [
      { id: 'smoking', deduction: 99, ruleVersion: 2 },
      { id: 'smoking', deduction: 99, ruleVersion: 2 },
      { id: 'hygiene_poor', deduction: 1, ruleVersion: 2 }
    ]
  });
  assert.equal(scored.inspectionData.totalScore, 60);
  assert.equal(scored.inspectionData.scoreRule.authoritative, true);
  assert.equal(scored.inspectionData.scoreRule.version, 2);
  assert.deepEqual(scored.inspectionData.issues.map((item) => item.deduction), [30, 10]);
});

test('模板只按 task 或 problem 从配置读取', async () => {
  useServerConfig(scoringConfig(BASIC_TYPES, 2, {
    taskTemplateId: 'TaskNotice01',
    problemTemplateId: ''
  }));
  const task = await rules.selectNoticeTemplate({}, 'task', '');
  assert.equal(task.templateId, 'TaskNotice01');
  const problem = await rules.selectNoticeTemplate({}, 'problem', '');
  assert.equal(problem.code, 'TEMPLATE_DISABLED');
  const spoofed = await rules.selectNoticeTemplate({}, 'task', 'HackerTemplate');
  assert.equal(spoofed.code, 'TEMPLATE_REJECTED');
  const named = await rules.selectNoticeTemplate({}, 'other', '');
  assert.equal(named.code, 'TEMPLATE_REJECTED');

  useServerConfig({ configured: false, version: 0, config: null });
  const missing = await rules.selectNoticeTemplate({}, 'task', OLD_TASK_TEMPLATE);
  assert.equal(missing.code, 'NOT_CONFIGURED');

  useServerConfig(async () => { throw new Error('database down'); });
  const broken = await rules.selectNoticeTemplate({}, 'task', '');
  assert.equal(broken.code, 'CONFIG_READ_FAILED');
  assert.notEqual(broken.code, missing.code);
});

function createCloud() {
  const tables = new Map();
  let sequence = 1;
  const state = { openid: '', source: 'wx_client', sends: [], calls: [], configRead: 'doc' };

  function table(name) {
    if (!tables.has(name)) tables.set(name, new Map());
    return tables.get(name);
  }

  function matchValue(actual, expected) {
    if (expected && typeof expected === 'object' && expected.__op) {
      if (expected.__op === 'in') return expected.list.map(String).includes(String(actual));
      if (expected.__op === 'gte') return actual >= expected.value;
      if (expected.__op === 'lte') return actual <= expected.value;
      if (expected.__op === 'eq') return actual === expected.value;
      if (expected.__op === 'and') return expected.parts.every((part) => matchValue(actual, part));
      if (expected.__op === 'or') return expected.parts.some((part) => matchValue(actual, part));
      return false;
    }
    return actual === expected;
  }

  function matches(row, query) {
    if (query && query.__op === 'or') return query.parts.some((part) => matches(row, part));
    if (!query || typeof query !== 'object') return false;
    return Object.keys(query).every((key) => matchValue(row[key], query[key]));
  }

  function selected(name, query) {
    return [...table(name).values()].filter((row) => matches(row, query));
  }

  function project(row, spec) {
    const copy = structuredClone(row);
    if (!spec) return copy;
    const output = {};
    if (Object.prototype.hasOwnProperty.call(copy, '_id')) output._id = copy._id;
    for (const [key, enabled] of Object.entries(spec)) {
      if (enabled) output[key] = copy[key];
    }
    return output;
  }

  function put(name, data) {
    const doc = structuredClone(data || {});
    if (!doc._id) doc._id = 'id-' + sequence;
    sequence += 1;
    table(name).set(doc._id, doc);
    return doc._id;
  }

  function comparison(op, value) {
    const node = { __op: op, value };
    node.and = (other) => ({ __op: 'and', parts: [node, other] });
    return node;
  }

  const command = {
    in(list) { return { __op: 'in', list: list.slice() }; },
    or(parts) { return { __op: 'or', parts: parts.slice() }; },
    gte(value) { return comparison('gte', value); },
    lte(value) { return comparison('lte', value); },
    eq(value) { return { __op: 'eq', value }; }
  };

  function collection(name) {
    return {
      async add({ data }) {
        if (Array.isArray(data)) return { _ids: data.map((item) => put(name, item)) };
        return { _id: put(name, data) };
      },
      doc(id) {
        return {
          async get() {
            if (name === 'school_config' && id === 'school' && state.configRead === 'throw') {
              const error = new Error('database down');
              error.code = 'DATABASE_ERROR';
              throw error;
            }
            const row = table(name).get(id);
            if (!row) {
              if (name === 'school_config' && id === 'school') {
                const error = new Error('document.get:fail document with _id school does not exist');
                error.code = 'DOCUMENT_NOT_EXIST';
                throw error;
              }
              throw new Error('document not found');
            }
            return { data: structuredClone(row) };
          },
          async update({ data }) {
            const row = table(name).get(id);
            if (!row) throw new Error('document not found');
            Object.assign(row, structuredClone(data));
            return { stats: { updated: 1 } };
          },
          async remove() {
            table(name).delete(id);
            return { stats: { removed: 1 } };
          }
        };
      },
      where(query) {
        const stateQuery = { query, field: null, limit: null };
        const api = {
          field(spec) { stateQuery.field = spec; return api; },
          limit(count) { stateQuery.limit = count; return api; },
          orderBy() { return api; },
          async get() {
            let rows = selected(name, stateQuery.query);
            if (stateQuery.limit != null) rows = rows.slice(0, stateQuery.limit);
            return { data: rows.map((row) => project(row, stateQuery.field)) };
          },
          async count() {
            return { total: selected(name, stateQuery.query).length };
          },
          async update({ data }) {
            const rows = selected(name, stateQuery.query);
            for (const row of rows) Object.assign(row, structuredClone(data));
            return { stats: { updated: rows.length } };
          }
        };
        return api;
      }
    };
  }

  return {
    state,
    tables,
    DYNAMIC_CURRENT_ENV: 'inspection-rules-fixture',
    init() {},
    now() { return Date.now(); },
    database() { return { command, collection }; },
    getWXContext() { return { OPENID: state.openid, SOURCE: state.source }; },
    setOpenId(value) { state.openid = value; },
    setSource(value) { state.source = value; },
    async callFunction(input) {
      state.calls.push(input);
      return { result: { success: false, code: 'NOTIFY_FAILED', message: '通知发送失败' } };
    },
    openapi: {
      subscribeMessage: {
        async send(message) {
          state.sends.push(structuredClone(message));
          return { errCode: 0 };
        }
      }
    },
    rows(name) { return [...table(name).values()].map((row) => structuredClone(row)); },
    installSchoolConfig(value) {
      const rows = table('school_config');
      rows.delete('school');
      if (typeof value === 'function') {
        state.configRead = 'throw';
        return;
      }
      state.configRead = 'doc';
      if (value && value.configured === true && value.config) {
        rows.set('school', {
          _id: 'school',
          version: value.version,
          config: structuredClone(value.config)
        });
      }
    }
  };
}

function person(extra) {
  return {
    status: 'active',
    authVersion: 1,
    mustChangePassword: false,
    ...extra
  };
}

function seedSchool(cloud) {
  const db = cloud.database();
  return Promise.all([
    db.collection('users').add({ data: person({
      _id: 'teacher-1',
      role: 'teacher',
      teacherId: 'T001',
      name: '测试教师'
    }) }),
    db.collection('users').add({ data: person({
      _id: 'student-1',
      role: 'student',
      studentId: 'S1001',
      teacherId: 'teacher-1',
      dormitoryNumber: '3-201',
      name: '测试同学',
      openid: 'openid-student',
      _openid: 'openid-student'
    }) }),
    db.collection('dormitories').add({ data: {
      _id: 'dorm-1',
      dormitoryNumber: '3-201',
      building: '3',
      teachers: [{ teacherId: 'teacher-1' }],
      students: [{ name: '测试同学' }]
    } })
  ]);
}

async function signIn(cloud, userId, openid) {
  cloud.setOpenId(openid);
  cloud.setSource('wx_client');
  const user = cloud.rows('users').find((item) => item._id === userId);
  await issueSession(cloud, user);
}

function inspectionEvent(extra) {
  return {
    inspectionData: {
      dormitoryNumber: '3-201',
      totalScore: 1,
      photos: ['cloud://fixture/photo'],
      overallNotes: '虚构备注',
      ruleVersion: 2,
      issues: [
        { id: 'smoking', name: '客户端烟头', deduction: 99, ruleVersion: 2 },
        { id: 'smoking', deduction: 99, ruleVersion: 2 },
        { id: 'hygiene_poor', name: '客户端卫生', deduction: 1, ruleVersion: 2 }
      ],
      ...extra
    }
  };
}

test('云端计分不采信客户端分数，权限失败和通知失败都不改已有结果', async () => {
  prepareCloud({ root: ROOT });
  const cloud = createCloud();
  globalThis[CLOUD_SYMBOL] = cloud;
  const save = require('../cloudfunctions/saveInspectionResult/index.js');
  const assign = require('../cloudfunctions/assignInspectionTasks/index.js');
  const revoke = require('../cloudfunctions/revokeInspectionTask/index.js');
  const send = require('../cloudfunctions/sendSubscriptionMessage/index.js');
  await seedSchool(cloud);
  await signIn(cloud, 'teacher-1', 'openid-teacher');

  cloud.setSource('wx_client');
  const clientSend = await send.main({
    notice: 'task',
    templateId: 'HackerTemplate',
    studentIds: ['student-1']
  }, {});
  assert.equal(clientSend.code, 'FORBIDDEN');
  assert.equal(cloud.state.sends.length, 0);

  const locked = person({
    _id: 'teacher-locked',
    role: 'teacher',
    teacherId: 'T009',
    mustChangePassword: true
  });
  await cloud.database().collection('users').add({ data: locked });
  cloud.setOpenId('openid-locked');
  await issueSession(cloud, locked);
  const passwordBlocked = await save.main(inspectionEvent(), {});
  assert.equal(passwordBlocked.code, 'PASSWORD_CHANGE_REQUIRED');
  assert.equal(cloud.rows('inspections').length, 0);

  await signIn(cloud, 'teacher-1', 'openid-teacher');
  const foreign = await save.main(inspectionEvent({ dormitoryNumber: '9-999' }), {});
  assert.equal(foreign.code, 'FORBIDDEN');
  assert.equal(cloud.rows('inspections').length, 0);

  cloud.setOpenId('openid-student');
  await issueSession(cloud, cloud.rows('users').find((item) => item._id === 'student-1'));
  const studentBlocked = await save.main(inspectionEvent(), {});
  assert.equal(studentBlocked.code, 'FORBIDDEN');
  assert.equal(cloud.rows('inspections').length, 0);

  await signIn(cloud, 'teacher-1', 'openid-teacher');
  useServerConfig(scoringConfig(BASIC_TYPES, 2));
  const saved = await save.main(inspectionEvent(), {});
  assert.equal(saved.success, true, saved.message);
  assert.equal(saved.data.totalScore, 60);
  const stored = cloud.rows('inspections')[0];
  assert.equal(stored.totalScore, 60);
  assert.equal(stored.scoreRule.authoritative, true);
  assert.deepEqual(stored.issues.map((item) => item.deduction), [30, 10]);
  assert.equal(stored.issues.some((item) => item.deduction === 99), false);

  const beforeUnknown = cloud.rows('inspections').length;
  const unknown = await save.main(inspectionEvent({
    issues: [{ id: 'alien_tag', deduction: 5, ruleVersion: 2 }]
  }), {});
  assert.equal(unknown.code, 'UNKNOWN_ISSUE');
  assert.equal(cloud.rows('inspections').length, beforeUnknown);

  const expired = await save.main(inspectionEvent({
    issues: [],
    ruleVersion: 1
  }), {});
  assert.equal(expired.code, 'RULE_EXPIRED');
  assert.equal(cloud.rows('inspections').length, beforeUnknown);
  const expiredIssues = await save.main(inspectionEvent({
    issues: [{ id: 'smoking', deduction: 1, ruleVersion: 2 }],
    ruleVersion: 1
  }), {});
  assert.equal(expiredIssues.code, 'RULE_EXPIRED');
  assert.equal(cloud.rows('inspections').length, beforeUnknown);
  for (const ruleVersion of [-1, 1.5, '2', Number.MAX_SAFE_INTEGER + 1]) {
    const rejected = await save.main(inspectionEvent({ ruleVersion }), {});
    assert.equal(rejected.code, 'FORBIDDEN', String(ruleVersion));
    assert.equal(cloud.rows('inspections').length, beforeUnknown);
  }
  const omitted = inspectionEvent({ issues: [] });
  delete omitted.inspectionData.ruleVersion;
  const missingVersion = await save.main(omitted, {});
  assert.equal(missingVersion.success, false);
  assert.equal(missingVersion.code, 'RULE_EXPIRED');
  assert.equal(missingVersion.message, '缺少查寝规则版本，请重新确认后再提交');
  assert.equal(cloud.rows('inspections').length, beforeUnknown);
  for (const ruleVersion of ['', null]) {
    const blank = await save.main(inspectionEvent({ issues: [], ruleVersion }), {});
    assert.equal(blank.success, false);
    assert.equal(blank.code, 'RULE_EXPIRED');
    assert.equal(blank.message, '缺少查寝规则版本，请重新确认后再提交');
    assert.equal(cloud.rows('inspections').length, beforeUnknown);
  }
  const omittedIssues = inspectionEvent();
  delete omittedIssues.inspectionData.ruleVersion;
  const missingWithIssues = await save.main(omittedIssues, {});
  assert.equal(missingWithIssues.code, 'RULE_EXPIRED');
  assert.equal(missingWithIssues.message, '缺少查寝规则版本，请重新确认后再提交');
  assert.equal(cloud.rows('inspections').length, beforeUnknown);

  const clean = await save.main(inspectionEvent({
    issues: [],
    totalScore: 1,
    ruleVersion: 2,
    checkItems: [{ id: 'bed', name: '床铺' }, { id: '__rule_version__', version: 9 }]
  }), {});
  assert.equal(clean.success, true, clean.message);
  assert.equal(clean.data.totalScore, 100);
  const cleanRow = cloud.rows('inspections').at(-1);
  assert.equal(cleanRow.totalScore, 100);
  assert.deepEqual(cleanRow.issues, []);
  assert.deepEqual(cleanRow.checkItems, [{ id: 'bed', name: '床铺' }]);
  assert.equal(cloud.rows('inspections').length, beforeUnknown + 1);

  useServerConfig({ configured: false, version: 0, config: null });
  const plain = await save.main({
    inspectionData: {
      dormitoryNumber: '3-201',
      totalScore: 40,
      photos: ['cloud://fixture/photo'],
      issues: [],
      ruleVersion: 3,
      checkItems: [{ id: 'bed', name: '床铺' }, { id: '__rule_version__', version: 3 }]
    }
  }, {});
  assert.equal(plain.success, true, plain.message);
  assert.equal(cloud.rows('inspections').at(-1).totalScore, 40);
  assert.equal(cloud.rows('inspections').at(-1).scoreRule.configured, false);
  assert.deepEqual(cloud.rows('inspections').at(-1).checkItems, [{ id: 'bed', name: '床铺' }]);
  const plainMissing = await save.main({
    inspectionData: {
      dormitoryNumber: '3-201',
      totalScore: 40,
      photos: ['cloud://fixture/photo'],
      issues: [],
      checkItems: [{ id: 'bed', name: '床铺' }]
    }
  }, {});
  assert.equal(plainMissing.success, true, plainMissing.message);
  assert.equal(cloud.rows('inspections').at(-1).totalScore, 40);
  assert.equal(cloud.rows('inspections').at(-1).scoreRule.authoritative, false);
  assert.equal(Object.hasOwn(cloud.rows('inspections').at(-1), 'ruleVersion'), false);

  const turnedOff = scoringConfig(BASIC_TYPES, 4);
  turnedOff.config.inspection.scoringEnabled = false;
  useServerConfig(turnedOff);
  const disabledSave = await save.main(inspectionEvent({
    issues: [],
    totalScore: 55,
    ruleVersion: ''
  }), {});
  assert.equal(disabledSave.success, true, disabledSave.message);
  assert.equal(cloud.rows('inspections').at(-1).totalScore, 55);
  assert.equal(cloud.rows('inspections').at(-1).scoreRule.scoringEnabled, false);
  assert.equal(cloud.rows('inspections').at(-1).scoreRule.authoritative, false);

  useServerConfig(async () => { throw new Error('database down'); });
  const unreadable = await save.main(inspectionEvent(), {});
  assert.equal(unreadable.code, 'CONFIG_READ_FAILED');
  assert.notEqual(unreadable.code, 'NOT_CONFIGURED');
  assert.equal(cloud.rows('inspections').length, beforeUnknown + 4);

  useServerConfig(scoringConfig(BASIC_TYPES, 2, { taskTemplateId: '', problemTemplateId: '' }));
  cloud.state.calls.length = 0;
  cloud.state.sends.length = 0;
  cloud.callFunction = async (input) => {
    cloud.state.calls.push(input);
    return { result: { success: false, code: 'NOTIFY_FAILED', message: '通知发送失败' } };
  };
  const quiet = await save.main(inspectionEvent(), {});
  assert.equal(quiet.success, true, quiet.message);
  assert.equal(quiet.data.notificationSent, false);
  assert.equal(cloud.state.calls.length, 0);
  assert.equal(cloud.state.sends.length, 0);
  assert.equal(cloud.rows('inspections').length, beforeUnknown + 5);
  assert.equal(cloud.rows('rectifications').length >= 1, true);

  useServerConfig(scoringConfig(BASIC_TYPES, 2));
  cloud.callFunction = async (input) => {
    cloud.state.calls.push(structuredClone(input));
    const previous = cloud.state.source;
    cloud.setSource('wx_client,scf');
    try {
      return { result: await send.main(input.data, {}) };
    } finally {
      cloud.setSource(previous);
    }
  };
  cloud.openapi.subscribeMessage.send = async () => {
    throw Object.assign(new Error('subscription failed'), { errCode: 43101 });
  };
  const notifyFailed = await save.main(inspectionEvent(), {});
  assert.equal(notifyFailed.success, true, notifyFailed.message);
  assert.equal(notifyFailed.data.notificationSent, false);
  assert.equal(cloud.state.calls.at(-1).data.notice, 'problem');
  assert.equal(cloud.state.calls.at(-1).data.templateId, undefined);
  assert.equal(JSON.stringify(cloud.state.calls.at(-1)).includes(OLD_PROBLEM_TEMPLATE), false);

  cloud.openapi.subscribeMessage.send = async (message) => {
    cloud.state.sends.push(structuredClone(message));
    return { errCode: 0 };
  };
  cloud.setSource('wx_client,scf');
  cloud.setOpenId('');
  const rejected = await send.main({
    templateId: 'fixture-template',
    studentIds: ['student-1'],
    taskName: '查寝任务'
  }, {});
  assert.equal(rejected.success, false);
  assert.equal(rejected.code, 'TEMPLATE_REJECTED');
  const disabled = await send.main({ notice: 'problem', studentIds: ['student-1'] }, {});
  useServerConfig(scoringConfig(BASIC_TYPES, 2, { taskTemplateId: 'TaskNotice01', problemTemplateId: '' }));
  const problemOff = await send.main({ notice: 'problem', studentIds: ['student-1'] }, {});
  assert.equal(problemOff.code, 'TEMPLATE_DISABLED');
  useServerConfig(scoringConfig(BASIC_TYPES, 2));
  const sent = await send.main({
    notice: 'task',
    templateId: 'HackerTemplate',
    studentIds: ['student-1'],
    taskName: '查寝任务',
    taskContent: '待查寝室',
    assignerName: '测试教师'
  }, {});
  assert.equal(sent.code, 'TEMPLATE_REJECTED');
  const accepted = await send.main({
    notice: 'task',
    studentIds: ['student-1'],
    taskName: '查寝任务',
    taskContent: '待查寝室',
    assignerName: '测试教师'
  }, {});
  assert.equal(accepted.success, true, accepted.message);
  assert.equal(accepted.data.success, 1);
  assert.equal(cloud.state.sends.at(-1).template_id, 'TaskNotice01');
  assert.equal(cloud.state.sends.at(-1).template_id === OLD_TASK_TEMPLATE, false);
  assert.equal(Object.prototype.hasOwnProperty.call(accepted.data.results[0], 'studentName'), false);

  await signIn(cloud, 'teacher-1', 'openid-teacher');
  useServerConfig(scoringConfig(BASIC_TYPES, 2, { taskTemplateId: '', problemTemplateId: 'ProblemNote1' }));
  const assigned = await assign.main({
    assignments: [{ studentId: 'student-1', dormitoryNumber: '3-201' }]
  }, {});
  assert.equal(assigned.success, true, assigned.message);
  assert.equal(assigned.data.taskCount, 1);
  assert.equal(assigned.data.notificationSent, false);
  const tasks = cloud.rows('inspection_stu');
  assert.equal(tasks.length, 1);
  assert.equal(tasks[0].status, 'assigned');

  const revoked = await revoke.main({ taskId: tasks[0]._id }, {});
  assert.equal(revoked.success, true, revoked.message);
  assert.equal(revoked.data.notificationSent, false);
  assert.equal(cloud.rows('inspection_stu')[0].status, 'revoked');
});

test('执行页区分未配置和读取失败，预览不使用客户端扣分', async () => {
  global.getApp = () => ({ globalData: { userInfo: { _id: 'teacher-1', name: '测试教师' } } });
  let page;
  global.Page = (definition) => { page = definition; };
  global.wx = {
    getStorageSync() { return []; },
    setStorageSync() {},
    showToast() {},
    showLoading() {},
    hideLoading() {}
  };
  const execute = require('../pages/teacher/inspection-execute/inspection-execute.js');
  page.setData = function setData(update) {
    for (const [key, value] of Object.entries(update)) {
      const parts = key.split('.');
      let cursor = this.data;
      for (let index = 0; index < parts.length - 1; index += 1) cursor = cursor[parts[index]];
      cursor[parts[parts.length - 1]] = value;
    }
  };

  const rule = execute.interpretSchoolConfig(scoringConfig(BASIC_TYPES, 2), null, null);
  const preview = execute.previewInspectionScore(rule, [
    { id: 'smoking', deduction: 99, ruleVersion: 2 },
    { id: 'smoking', deduction: 99, ruleVersion: 2 }
  ]);
  assert.equal(preview.blocked, false);
  assert.equal(preview.totalScore, 70);
  const expired = execute.previewInspectionScore(rule, [{ id: 'smoking', ruleVersion: 1 }]);
  assert.equal(expired.blocked, true);
  assert.equal(expired.totalScore, null);
  assert.equal(expired.code, 'RULE_EXPIRED');
  const unknown = execute.previewInspectionScore(rule, [{ id: 'alien_tag', ruleVersion: 2 }]);
  assert.equal(unknown.totalScore, null);
  assert.equal(unknown.code, 'UNKNOWN_ISSUE');

  const unconfigured = execute.interpretSchoolConfig({ configured: false, version: 0, config: null }, null, execute.builtinIssueTypes() && {
    inspection: { issueTypes: execute.builtinIssueTypes() }
  });
  const failed = execute.interpretSchoolConfig(null, Object.assign(new Error('down'), { code: 'CONFIG_READ_FAILED' }), null);
  assert.equal(unconfigured.status, 'unconfigured');
  assert.equal(failed.status, 'error');
  assert.notEqual(unconfigured.text, failed.text);
  assert.equal(unconfigured.text.includes('尚未配置'), true);
  assert.equal(failed.text.includes('读取失败'), true);
  assert.equal(unconfigured.scoringEnabled, false);
  assert.equal(failed.scoringEnabled, false);
  assert.equal(execute.previewInspectionScore(unconfigured, [{ id: 'smoking', deduction: 90 }]).totalScore, null);

  globalThis[CLIENT_SYMBOL] = async () => { throw Object.assign(new Error('down'), { code: 'CONFIG_READ_FAILED' }); };
  await page.loadIssueRules();
  assert.equal(page.data.issueRule.status, 'error');
  const errorText = page.data.issueRule.text;
  globalThis[CLIENT_SYMBOL] = async () => ({ configured: false, version: 0, config: null });
  await page.loadIssueRules();
  assert.equal(page.data.issueRule.status, 'unconfigured');
  assert.notEqual(page.data.issueRule.text, errorText);
  assert.equal(page.data.scoringEnabled, false);
  assert.equal(page.data.issueTypes.length, 7);

  globalThis[CLIENT_SYMBOL] = async () => scoringConfig(BASIC_TYPES, 2);
  await page.loadIssueRules();
  page.setData({
    currentDormitory: {
      dormitoryNumber: '3-201',
      studentNames: ['测试同学'],
      dormitoryTags: []
    },
    inspectionInfo: { isStudentInspector: false, type: 'routine', scope: 'building' }
  });
  page.addIssue({ currentTarget: { dataset: { issue: page.data.issueTypes[1] } } });
  page.addIssue({ currentTarget: { dataset: { issue: page.data.issueTypes[1] } } });
  assert.equal(page.data.inspectionForm.issues.length, 1);
  assert.equal(page.data.scorePreview.totalScore, 70);
  assert.equal(page.data.inspectionForm.issues[0].deduction, undefined);
  const saved = await page.saveCurrentInspection();
  assert.equal(saved, true);
  assert.equal(page.data.cachedInspections[0].totalScore, 70);
  assert.equal(page.data.cachedInspections[0].ruleVersion, 2);
  assert.equal(page.data.cachedInspections[0].checkItems.some((item) => item && item.id === '__rule_version__'), false);
  assert.equal(page.data.cachedInspections[0].issues[0].ruleVersion, undefined);

  page.data.cachedInspections[0].photos = ['cloud://fixture/photo'];
  page.data.cachedInspections.push({
    dormitoryNumber: '3-202',
    photos: ['cloud://fixture/photo'],
    issues: [],
    checkItems: [{ id: 'bed', name: '床铺' }, { id: '__rule_version__', version: 9 }],
    totalScore: 100,
    ruleVersion: 1
  });
  const submitted = [];
  let submitPromise = Promise.resolve();
  global.wx.cloud = {
    callFunction: async (input) => {
      submitted.push(input);
      return { result: { success: true, data: { inspectionId: 'fixture-inspection' } } };
    }
  };
  global.wx.showModal = (options) => {
    submitPromise = Promise.resolve(options.success({ confirm: true }));
  };
  global.wx.removeStorageSync = () => {};
  global.wx.reLaunch = () => {};
  global.wx.navigateTo = () => {};
  global.wx.navigateBack = () => {};
  const originalSetTimeout = global.setTimeout;
  global.setTimeout = () => 0;
  try {
    await page.completeInspection(true);
    await submitPromise;
    assert.equal(submitted.length, 2);
    assert.equal(submitted[0].data.inspectionData.ruleVersion, 2);
    assert.equal(submitted[0].data.inspectionData.issues[0].ruleVersion, undefined);
    assert.equal(submitted[1].data.inspectionData.ruleVersion, 1);
    assert.equal(submitted[1].data.inspectionData.checkItems.some((item) => item && item.id === '__rule_version__'), true);
    submitted.length = 0;
    page.data.inspectionInfo.scope = 'single';
    await page.completeSingleInspection();
    assert.equal(submitted.length, 1);
    assert.equal(submitted[0].data.inspectionData.ruleVersion, 2);
    assert.equal(submitted[0].name, 'saveInspectionResult');
  } finally {
    global.setTimeout = originalSetTimeout;
  }
});

test('统计保留学校标签名称和历史标签', async () => {
  global.getApp = () => ({ globalData: {} });
  let stats;
  global.Page = (definition) => { stats = definition; };
  global.wx = { showToast() {} };
  const statistics = require('../pages/teacher/statistics/statistics.js');
  stats.setData = function setData(update) { Object.assign(this.data, update); };
  const raw = [
    { type: 'hygiene_poor', count: 2, severity: 'warning' },
    { type: 'legacy_item', count: 1, severity: 'danger', name: '旧标签可见' },
    { type: 'unknown_item', count: 4, severity: 'warning' },
    { type: 'smoking', count: 0, severity: 'danger' }
  ];
  const custom = statistics.summarizeProblemTypes(raw, [
    issueType('hygiene_poor', '地面不洁', 'hygiene', 'warning', 10)
  ]);
  assert.equal(custom[0].name, '地面不洁');
  assert.equal(custom[0].count, 2);
  assert.equal(custom.find((item) => item.id === 'legacy_item').name, '旧标签可见');
  assert.equal(custom.find((item) => item.id === 'unknown_item').name, '历史标签 unknown_item');
  assert.equal(custom.some((item) => item.id === 'smoking'), false);

  const builtin = statistics.summarizeProblemTypes(raw, null);
  assert.equal(builtin.find((item) => item.id === 'hygiene_poor').name, '寝室内卫生较差');
  assert.equal(builtin.some((item) => item.historical), true);

  globalThis[CLIENT_SYMBOL] = async () => { throw new Error('down'); };
  await stats.loadIssueCatalog();
  const errorText = stats.data.configStatusText;
  assert.equal(stats.data.configStatus, 'error');
  globalThis[CLIENT_SYMBOL] = async () => ({ configured: false, version: 0, config: null });
  await stats.loadIssueCatalog();
  assert.equal(stats.data.configStatus, 'unconfigured');
  assert.notEqual(stats.data.configStatusText, errorText);
});

test('四个云函数不再写死学校旧模板，也不调用真实微信地址', () => {
  const files = [
    'cloudfunctions/assignInspectionTasks/index.js',
    'cloudfunctions/revokeInspectionTask/index.js',
    'cloudfunctions/saveInspectionResult/index.js',
    'cloudfunctions/sendSubscriptionMessage/index.js'
  ];
  for (const file of files) {
    const source = fs.readFileSync(path.join(ROOT, file), 'utf8');
    assert.equal(source.includes(OLD_TASK_TEMPLATE), false, file);
    assert.equal(source.includes(OLD_PROBLEM_TEMPLATE), false, file);
    assert.equal(source.includes('api.weixin.qq.com'), false, file);
    assert.equal(source.includes("require('./_shared/inspection-rules')"), true, file);
    assert.match(source, /exports\.main = require\('\.\/_shared\/guard'\)\.protect\(/);
  }
  const execute = fs.readFileSync(path.join(ROOT, 'pages/teacher/inspection-execute/inspection-execute.js'), 'utf8');
  assert.equal(execute.includes('JSON.stringify(form'), false);
  assert.equal(execute.includes('phone: userInfo.phone'), false);
  assert.equal(execute.includes('phone: app.globalData'), false);
});
