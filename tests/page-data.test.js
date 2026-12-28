'use strict';

const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const test = require('node:test');

const logic = require('../cloudfunctions/getPageData/logic');
const session = require('../server/shared/session');
const prepare = require('../scripts/prepare-cloud');

const ROOT = path.resolve(__dirname, '..');

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function valuesAt(row, field) {
  const parts = field.split('.');
  let current = [row];
  for (const part of parts) {
    const next = [];
    for (const item of current) {
      if (Array.isArray(item)) {
        for (const entry of item) {
          if (entry && typeof entry === 'object' && Object.prototype.hasOwnProperty.call(entry, part)) {
            next.push(entry[part]);
          }
        }
      } else if (item && typeof item === 'object' && Object.prototype.hasOwnProperty.call(item, part)) {
        next.push(item[part]);
      }
    }
    current = next;
  }
  return current;
}

function matches(row, query) {
  if (!query) return true;
  if (query.__op === 'or') return query.parts.some((part) => matches(row, part));
  return Object.keys(query).every((key) => {
    const actual = valuesAt(row, key);
    const expected = query[key];
    if (expected && expected.__op === 'in') {
      const allowed = expected.list.map((item) => String(item));
      return actual.some((value) => allowed.includes(String(value)));
    }
    return actual.some((value) => value === expected);
  });
}

function createDatabase(tables) {
  const stats = { reads: 0, collections: [] };
  const command = {
    in(list) {
      return { __op: 'in', list: list.slice() };
    },
    or(parts) {
      return { __op: 'or', parts: parts.slice() };
    }
  };
  return {
    stats: stats,
    command: command,
    collection(name) {
      const source = tables[name] || [];
      return {
        where(query) {
          const state = { rows: source.filter((row) => matches(row, query)) };
          const chain = {
            orderBy(field, direction) {
              state.rows = state.rows.slice().sort((left, right) => {
                const av = left[field];
                const bv = right[field];
                if (av === bv) return 0;
                if (av == null) return 1;
                if (bv == null) return -1;
                const compared = av > bv ? 1 : -1;
                return direction === 'desc' ? -compared : compared;
              });
              return chain;
            },
            skip(count) {
              state.rows = state.rows.slice(count);
              return chain;
            },
            limit(count) {
              state.rows = state.rows.slice(0, count);
              return chain;
            },
            async get() {
              stats.reads += 1;
              stats.collections.push(name);
              return { data: state.rows.map((row) => clone(row)) };
            }
          };
          return chain;
        }
      };
    }
  };
}

function actor(partial) {
  return Object.assign({
    _id: 'user-1',
    role: 'student',
    mustChangePassword: false,
    dormitoryNumber: '17-101',
    studentId: '20210001'
  }, partial);
}

function secretUser(extra) {
  return Object.assign({
    password: 'plain-secret',
    passwordHash: 'hash-secret',
    openid: 'openid-secret',
    phone: '13800000000',
    sessionToken: 'token-secret'
  }, extra);
}

test('未知动作和通用查询不会读数据库', async () => {
  const db = createDatabase({ users: [secretUser({ _id: 's1', role: 'student', studentId: '1' })] });
  const denied = await logic.handlePageData(db, { action: 'users', studentIds: ['1'] }, actor({ role: 'admin' }));
  assert.equal(denied.success, false);
  assert.equal(denied.code, 'FORBIDDEN');
  assert.equal(db.stats.reads, 0);

  const proxy = await logic.handlePageData(db, {
    action: 'adminResolveStudents',
    collection: 'users',
    where: { role: 'student' },
    studentIds: ['1']
  }, actor({ role: 'admin' }));
  assert.equal(proxy.code, 'FORBIDDEN');
  assert.equal(db.stats.reads, 0);
});

test('未登录和必须改密时拒绝', async () => {
  const db = createDatabase({});
  const missing = await logic.handlePageData(db, { action: 'studentTaskStatus', dormitoryNumbers: ['17-101'] }, null);
  assert.equal(missing.code, 'UNAUTHENTICATED');
  const changing = await logic.handlePageData(db, { action: 'studentTaskStatus', dormitoryNumbers: ['17-101'] }, actor({ mustChangePassword: true }));
  assert.equal(changing.code, 'PASSWORD_CHANGE_REQUIRED');
  assert.equal(db.stats.reads, 0);
});

test('学生只能看到自己的任务状态，不能改用请求里的学号', async () => {
  const db = createDatabase({
    inspection_stu: [
      { _id: 't1', studentId: 'user-1', dormitoryNumber: '17-201', status: 'assigned' },
      { _id: 't2', studentId: 'user-1', dormitoryNumber: '17-101', status: 'completed' },
      { _id: 't3', studentId: 'other-student', dormitoryNumber: '17-201', status: 'assigned', password: 'hidden' },
      { _id: 't4', studentId: '20210001', dormitoryNumber: '17-301', status: 'overdue' }
    ]
  });
  const result = await logic.handlePageData(db, {
    action: 'studentTaskStatus',
    studentId: 'other-student',
    role: 'admin',
    dormitoryNumbers: ['17-201', '17-301', '17-999']
  }, actor());
  assert.equal(result.success, true);
  assert.deepEqual(result.data.tasks.map((item) => item.dormitoryNumber).sort(), ['17-201', '17-301']);
  assert.equal(JSON.stringify(result).includes('hidden'), false);
  assert.equal(JSON.stringify(result).includes('other-student'), false);

  const teacher = await logic.handlePageData(db, {
    action: 'studentTaskStatus',
    dormitoryNumbers: ['17-201']
  }, actor({ role: 'teacher' }));
  assert.equal(teacher.code, 'FORBIDDEN');
});

test('学生整改只限本寝室', async () => {
  const db = createDatabase({
    inspections: [
      { _id: 'ins-own', dormitoryNumber: '17-101', openid: 'should-hide' },
      { _id: 'ins-other', dormitoryNumber: '17-202' }
    ],
    rectifications: [
      {
        _id: 'rect-own',
        inspectionId: 'ins-own',
        status: 'pending',
        rectificationContent: '已打扫',
        password: 'hidden',
        phone: '13900000000',
        createdAt: '2024-01-02T00:00:00.000Z'
      },
      {
        _id: 'rect-other',
        inspectionId: 'ins-other',
        status: 'pending',
        rectificationContent: '别人的整改'
      }
    ]
  });
  const own = await logic.handlePageData(db, {
    action: 'studentInspectionRectification',
    inspectionId: 'ins-own'
  }, actor());
  assert.equal(own.success, true);
  assert.equal(own.data.rectification.rectificationContent, '已打扫');
  assert.equal(Object.prototype.hasOwnProperty.call(own.data.rectification, 'password'), false);
  assert.equal(Object.prototype.hasOwnProperty.call(own.data.rectification, 'phone'), false);

  const readsBefore = db.stats.collections.filter((name) => name === 'rectifications').length;
  const other = await logic.handlePageData(db, {
    action: 'studentInspectionRectification',
    inspectionId: 'ins-other'
  }, actor());
  assert.equal(other.code, 'FORBIDDEN');
  const readsAfter = db.stats.collections.filter((name) => name === 'rectifications').length;
  assert.equal(readsAfter, readsBefore);

  const noDorm = await logic.handlePageData(db, {
    action: 'studentInspectionRectification',
    inspectionId: 'ins-own'
  }, actor({ dormitoryNumber: '', dormitory: '' }));
  assert.equal(noDorm.code, 'FORBIDDEN');
});

test('教师标签只返回本人记录和请求的寝室', async () => {
  const db = createDatabase({
    dormitory_tag_records: [
      {
        teacherId: 'teacher-1',
        dormitoryNumber: '17-101',
        tags: [{ name: '党员寝室', type: 'special', description: '说明', phone: '13800000000' }]
      },
      { teacherId: 'teacher-2', dormitoryNumber: '17-101', tags: [{ name: '他人标签', type: 'warning' }] },
      { teacherId: 'teacher-1', dormitoryNumber: '18-101', tags: [{ name: '不在本页', type: 'special' }] }
    ]
  });
  const result = await logic.handlePageData(db, {
    action: 'teacherDormitoryTags',
    teacherId: 'teacher-2',
    dormitoryNumbers: ['17-101']
  }, actor({ _id: 'teacher-1', role: 'teacher' }));
  assert.equal(result.success, true);
  assert.equal(result.data.records.length, 1);
  assert.equal(result.data.records[0].tags[0].name, '党员寝室');
  assert.equal(Object.prototype.hasOwnProperty.call(result.data.records[0].tags[0], 'phone'), false);
  assert.equal(JSON.stringify(result).includes('他人标签'), false);
  assert.equal(JSON.stringify(result).includes('不在本页'), false);
});

test('教师整改记录不会越过所管检查', async () => {
  const db = createDatabase({
    inspections: [
      { _id: 'mine', inspectorId: 'teacher-1', dormitoryNumber: '17-101' },
      { _id: 'managed', dormitoryNumber: '17-102', teacherId: 'someone' },
      { _id: 'foreign', inspectorId: 'teacher-2', dormitoryNumber: '19-101', teacherId: 'teacher-2' }
    ],
    dormitories: [
      { _id: 'd1', dormitoryNumber: '17-102', teachers: [{ teacherId: 'teacher-1' }] }
    ],
    rectifications: [
      { _id: 'r1', inspectionId: 'mine', status: 'pending', createdAt: '2024-02-01T00:00:00.000Z', openid: 'hide' },
      { _id: 'r2', inspectionId: 'managed', status: 'approved', createdAt: '2024-03-01T00:00:00.000Z' },
      { _id: 'r3', inspectionId: 'foreign', status: 'pending', description: '机密', passwordHash: 'hash' }
    ]
  });
  const result = await logic.handlePageData(db, {
    action: 'teacherInspectionRectifications',
    inspectionIds: ['mine', 'managed', 'foreign']
  }, actor({ _id: 'teacher-1', role: 'teacher' }));
  assert.equal(result.success, true);
  assert.deepEqual(result.data.rectifications.map((item) => item.inspectionId), ['managed', 'mine']);
  assert.equal(JSON.stringify(result).includes('机密'), false);
  assert.equal(JSON.stringify(result).includes('hide'), false);

  const tooMany = await logic.handlePageData(db, {
    action: 'teacherInspectionRectifications',
    inspectionIds: Array.from({ length: logic.LIMITS.inspectionIds + 1 }, (_, index) => 'id-' + index)
  }, actor({ _id: 'teacher-1', role: 'teacher' }));
  assert.equal(tooMany.code, 'FORBIDDEN');
});

test('标签自检只分页返回所管寝室的待补标签', async () => {
  const dormitories = [];
  for (let index = 0; index < 25; index += 1) {
    dormitories.push({
      _id: 'own-' + index,
      dormitoryNumber: '17-' + String(index + 1).padStart(3, '0'),
      teachers: [{ teacherId: 'teacher-1' }],
      students: [{ name: '学生' + index, isPartyMember: true, phone: '13800000000', studentId: 'S' + index }]
    });
  }
  dormitories.push({
    _id: 'other',
    dormitoryNumber: '19-999',
    teacherId: 'teacher-2',
    teachers: [{ teacherId: 'teacher-2' }],
    students: [{ name: '外寝学生', isPartyMember: true, isCadre: true }]
  });
  dormitories[0].students[0].isPartyMember = true;
  const tags = [{
    teacherId: 'teacher-1',
    dormitoryNumber: '17-001',
    tags: [{ name: '党员寝室' }]
  }];
  const db = createDatabase({ dormitories: dormitories, dormitory_tag_records: tags });
  const teacher = actor({ _id: 'teacher-1', role: 'teacher' });
  const first = await logic.handlePageData(db, { action: 'teacherTagCheck', skip: 0 }, teacher);
  assert.equal(first.success, true);
  assert.equal(first.data.dormitories.length, 20);
  assert.equal(first.data.hasMore, true);
  assert.equal(first.data.dormitories.some((item) => item.dormitoryNumber === '17-001'), false);
  assert.equal(first.data.dormitories.some((item) => item.dormitoryNumber === '19-999'), false);
  assert.equal(JSON.stringify(first).includes('13800000000'), false);
  assert.equal(JSON.stringify(first).includes('外寝学生'), false);
  assert.equal(Object.prototype.hasOwnProperty.call(first.data.dormitories[0], 'students'), false);

  const second = await logic.handlePageData(db, {
    action: 'teacherTagCheck',
    skip: first.data.nextSkip
  }, teacher);
  assert.equal(second.data.dormitories.length, 4);
  assert.equal(second.data.hasMore, false);

  const student = await logic.handlePageData(db, { action: 'teacherTagCheck' }, actor());
  assert.equal(student.code, 'FORBIDDEN');
});

test('标签自检单次扫描有上限', async () => {
  const dormitories = [];
  for (let index = 0; index < 120; index += 1) {
    dormitories.push({
      _id: 'plain-' + index,
      dormitoryNumber: 'A-' + index,
      teacherId: 'teacher-1',
      students: [{ name: '普通', isPartyMember: false, isCadre: false }]
    });
  }
  const db = createDatabase({ dormitories: dormitories });
  const result = await logic.handlePageData(db, { action: 'teacherTagCheck', page: 1 }, actor({
    _id: 'teacher-1',
    role: 'teacher'
  }));
  assert.equal(result.success, true);
  assert.equal(result.data.dormitories.length, 0);
  assert.equal(result.data.hasMore, true);
  assert.equal(result.data.nextSkip, logic.LIMITS.tagCheckScan);
  const dormReads = db.stats.collections.filter((name) => name === 'dormitories').length;
  assert.equal(dormReads, logic.LIMITS.tagCheckScan / logic.LIMITS.tagCheckBatch);
});

test('教师成员和查寝记录限制在所管寝室', async () => {
  const db = createDatabase({
    dormitories: [
      {
        _id: 'd-own',
        dormitoryNumber: '17-101',
        teachers: [{ teacherId: 'teacher-1' }],
        students: [
          { _id: 'stu-1', name: '甲', studentId: '20210001', className: '软工1', isPartyMember: true, phone: '13811111111', password: 'hidden' }
        ]
      },
      {
        _id: 'd-other',
        dormitoryNumber: '18-101',
        teacherId: 'teacher-2',
        students: [{ name: '乙', studentId: '20210002' }]
      }
    ],
    users: [
      secretUser({ _id: 'fallback', role: 'student', studentId: '20210009', name: '丙', dormitoryNumber: '17-102', teacherId: 'teacher-1' })
    ],
    inspections: [
      {
        _id: 'old',
        dormitoryNumber: '17-101',
        inspectionTime: '2024-01-01T00:00:00.000Z',
        inspector: '张老师',
        studentNames: ['甲'],
        issues: [{ name: '地面', severity: 'warning', password: 'hidden' }],
        openid: 'openid-secret'
      },
      {
        _id: 'newer',
        dormitoryNumber: '17-101',
        inspectionTime: '2024-05-01T00:00:00.000Z',
        inspector: '张老师',
        studentNames: ['已搬离'],
        issues: []
      },
      {
        _id: 'foreign',
        dormitoryNumber: '18-101',
        inspectionTime: '2024-06-01T00:00:00.000Z',
        inspector: '别人',
        studentNames: ['乙']
      }
    ]
  });
  const teacher = actor({ _id: 'teacher-1', role: 'teacher' });
  const members = await logic.handlePageData(db, {
    action: 'teacherDormitoryMembers',
    dormitoryNumber: '17-101'
  }, teacher);
  assert.equal(members.success, true);
  assert.equal(members.data.members.length, 1);
  assert.equal(members.data.members[0].name, '甲');
  assert.equal(members.data.members[0].isPartyMember, true);
  assert.equal(JSON.stringify(members).includes('13811111111'), false);
  assert.equal(JSON.stringify(members).includes('hidden'), false);

  const denied = await logic.handlePageData(db, {
    action: 'teacherDormitoryMembers',
    dormitoryNumber: '18-101'
  }, teacher);
  assert.equal(denied.code, 'FORBIDDEN');

  const inspections = await logic.handlePageData(db, {
    action: 'teacherDormitoryInspections',
    dormitoryNumber: '17-101'
  }, teacher);
  assert.deepEqual(inspections.data.studentNames, ['甲']);
  assert.equal(inspections.data.records.length, 1);
  assert.equal(inspections.data.records[0]._id, 'old');
  assert.equal(JSON.stringify(inspections).includes('openid-secret'), false);
  assert.equal(JSON.stringify(inspections).includes('已搬离'), false);

  const admin = await logic.handlePageData(db, {
    action: 'teacherDormitoryInspections',
    dormitoryNumber: '17-101'
  }, actor({ role: 'admin' }));
  assert.equal(admin.code, 'FORBIDDEN');
});

test('没有嵌套学生时只补所管寝室的学生摘要', async () => {
  const db = createDatabase({
    dormitories: [{ _id: 'd', dormitoryNumber: '17-102', teacherId: 'teacher-1', students: [] }],
    users: [
      secretUser({ _id: 'u1', role: 'student', studentId: '20210009', realName: '丙', dormitoryNumber: '17-102', class: '计科2', isCadre: 'true' }),
      secretUser({ _id: 'u2', role: 'teacher', studentId: '20210009', name: '老师', dormitoryNumber: '17-102' }),
      secretUser({ _id: 'u3', role: 'student', name: '外寝', dormitoryNumber: '18-101' })
    ]
  });
  const result = await logic.handlePageData(db, {
    action: 'teacherDormitoryMembers',
    dormitoryNumber: '17-102'
  }, actor({ _id: 'teacher-1', role: 'teacher' }));
  assert.equal(result.data.members.length, 1);
  assert.equal(result.data.members[0].name, '丙');
  assert.equal(result.data.members[0].className, '计科2');
  assert.equal(result.data.members[0].isCadre, true);
  assert.equal(JSON.stringify(result).includes('plain-secret'), false);
  assert.equal(JSON.stringify(result).includes('外寝'), false);
});

test('管理员只按学号解析学生，不返回凭据', async () => {
  const db = createDatabase({
    users: [
      secretUser({ _id: 'stu-1', role: 'student', studentId: '20210001', name: '甲', realName: '甲甲' }),
      secretUser({ _id: 'tea-1', role: 'teacher', studentId: '20210002', name: '教师' }),
      secretUser({ _id: 'stu-2', role: 'student', studentId: '20210003', name: '乙' })
    ]
  });
  const result = await logic.handlePageData(db, {
    action: 'adminResolveStudents',
    studentIds: ['20210001', '20210002']
  }, actor({ _id: 'admin-1', role: 'admin' }));
  assert.equal(result.success, true);
  assert.deepEqual(result.data.students, [{
    _id: 'stu-1',
    studentId: '20210001',
    name: '甲',
    realName: '甲甲'
  }]);
  assert.equal(JSON.stringify(result).includes('plain-secret'), false);
  assert.equal(JSON.stringify(result).includes('13800000000'), false);

  const teacher = await logic.handlePageData(db, {
    action: 'adminResolveStudents',
    studentIds: ['20210001']
  }, actor({ role: 'teacher' }));
  assert.equal(teacher.code, 'FORBIDDEN');

  const tooMany = await logic.handlePageData(db, {
    action: 'adminResolveStudents',
    studentIds: Array.from({ length: logic.LIMITS.studentIds + 1 }, (_, index) => String(20210000 + index))
  }, actor({ _id: 'admin-1', role: 'admin' }));
  assert.equal(tooMany.code, 'FORBIDDEN');
  assert.equal(tooMany.message, '查询范围不正确');
});

test('数据库异常不回传内部错误', async () => {
  const db = createDatabase({});
  db.collection = () => ({
    where() {
      return {
        limit() { return this; },
        async get() {
          throw new Error('passwordHash internal row 17-101');
        }
      };
    }
  });
  const result = await logic.handlePageData(db, {
    action: 'studentTaskStatus',
    dormitoryNumbers: ['17-101']
  }, actor());
  assert.equal(result.success, false);
  assert.equal(result.message, '操作失败');
  assert.equal(JSON.stringify(result).includes('passwordHash'), false);
});

test('云函数入口保留保护层和 actor 参数', () => {
  const source = fs.readFileSync(path.join(ROOT, 'cloudfunctions/getPageData/index.js'), 'utf8');
  assert.match(source, /exports\.main = async \(event, context, actor\) =>/);
  assert.match(source, /protect\('getPageData', cloud, exports\.main\)/);
  assert.equal(source.includes('event.actor'), false);
  const client = fs.readFileSync(path.join(ROOT, 'utils/page-data.js'), 'utf8');
  assert.equal(client.includes('wx.cloud.database'), false);
  assert.match(client, /name: 'getPageData'/);
});

test('客户端脚本不再直接打开数据库', () => {
  const files = [];
  function walk(directory) {
    if (!fs.existsSync(directory)) return;
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      const fullPath = path.join(directory, entry.name);
      if (entry.isDirectory()) {
        if (entry.name === 'node_modules' || entry.name === '_shared') continue;
        walk(fullPath);
      } else if (entry.name.endsWith('.js')) {
        files.push(fullPath);
      }
    }
  }
  walk(path.join(ROOT, 'pages'));
  walk(path.join(ROOT, 'utils'));
  walk(path.join(ROOT, 'behaviors'));
  walk(path.join(ROOT, 'config'));
  files.push(path.join(ROOT, 'app.js'));
  const hits = [];
  for (const file of files) {
    if (!fs.existsSync(file)) continue;
    const text = fs.readFileSync(file, 'utf8');
    if (text.includes('wx.cloud.database')) hits.push(path.relative(ROOT, file));
  }
  assert.deepEqual(hits, []);
});

function createSessionDatabase() {
  const tables = { users: [], auth_sessions: [] };
  let sequence = 1;
  function rows(name) {
    if (!tables[name]) tables[name] = [];
    return tables[name];
  }
  return {
    collection(name) {
      return {
        async add({ data }) {
          const doc = { ...data };
          if (!doc._id) doc._id = 'gen_' + sequence;
          sequence += 1;
          rows(name).push(doc);
          return { _id: doc._id };
        },
        doc(id) {
          return {
            async get() {
              const found = rows(name).find((row) => row._id === id);
              if (!found) throw new Error('document not found');
              return { data: { ...found } };
            },
            async remove() {
              const index = rows(name).findIndex((row) => row._id === id);
              if (index >= 0) rows(name).splice(index, 1);
              return { stats: { removed: index >= 0 ? 1 : 0 } };
            }
          };
        },
        where(query) {
          const matched = () => rows(name).filter((row) => {
            return Object.keys(query || {}).every((key) => row[key] === query[key]);
          });
          return {
            async get() {
              return { data: matched().map((row) => ({ ...row })) };
            }
          };
        }
      };
    }
  };
}

test('prepare-cloud 生成保护行后，第三参才是有效身份', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'page-data-guard-'));
  try {
    const sharedDir = path.join(root, 'server', 'shared');
    const functionDir = path.join(root, 'cloudfunctions', 'getPageData');
    fs.mkdirSync(sharedDir, { recursive: true });
    fs.mkdirSync(functionDir, { recursive: true });
    for (const name of ['guard.js', 'session.js', 'roles.js']) {
      fs.copyFileSync(path.join(ROOT, 'server', 'shared', name), path.join(sharedDir, name));
    }
    fs.writeFileSync(path.join(sharedDir, 'scope.js'), [
      "'use strict';",
      'module.exports = {',
      '  async scopeEvent(name, event) {',
      '    return Object.assign({}, event);',
      '  }',
      '};',
      ''
    ].join('\n'));
    fs.copyFileSync(path.join(ROOT, 'cloudfunctions', 'getPageData', 'logic.js'), path.join(functionDir, 'logic.js'));
    fs.writeFileSync(path.join(functionDir, 'index.js'), [
      "const { handlePageData } = require('./logic');",
      'const cloud = {',
      "  context: { OPENID: '', SOURCE: 'wx_client' },",
      '  sessionDb: null,',
      '  pageDb: null,',
      '  now() { return 1700000000000; },',
      '  getWXContext() { return this.context; },',
      '  database() { return this.sessionDb; }',
      '};',
      'exports.main = async (event, context, actor) => {',
      '  return handlePageData(cloud.pageDb, event, actor);',
      '};',
      'module.exports.cloud = cloud;',
      ''
    ].join('\n'));

    const first = prepare.prepareCloud({ root });
    const again = prepare.prepareCloud({ root });
    assert.equal(first[0].status, 'appended');
    assert.equal(again[0].status, 'present');
    const source = fs.readFileSync(path.join(functionDir, 'index.js'), 'utf8');
    const guards = source.match(/protect\('getPageData', cloud, exports\.main\)/g) || [];
    assert.equal(guards.length, 1);

    const loaded = require(path.join(functionDir, 'index.js'));
    const student = {
      _id: 'user-student',
      role: 'student',
      status: 'active',
      authVersion: 0,
      phone: '13800138000',
      studentId: 'S1001',
      dormitoryNumber: '17-101',
      mustChangePassword: false
    };
    loaded.cloud.sessionDb = createSessionDatabase();
    loaded.cloud.context.OPENID = 'openid-student';
    await loaded.cloud.sessionDb.collection('users').add({ data: student });
    await session.issueSession(loaded.cloud, student);
    loaded.cloud.pageDb = createDatabase({
      inspection_stu: [
        { _id: 'own', studentId: 'user-student', dormitoryNumber: '17-101', status: 'assigned' },
        { _id: 'other', studentId: 'attacker', dormitoryNumber: '17-101', status: 'stolen' }
      ],
      users: [
        { _id: 'stu-1', role: 'student', studentId: 'S1001', name: '甲', password: 'hidden' }
      ]
    });

    const own = await loaded.main({
      action: 'studentTaskStatus',
      studentId: 'attacker',
      actor: { _id: 'attacker', role: 'admin' },
      dormitoryNumbers: ['17-101']
    }, {});
    assert.equal(own.success, true);
    assert.deepEqual(own.data.tasks, [{ dormitoryNumber: '17-101', status: 'assigned' }]);

    const readsAfterOwn = loaded.cloud.pageDb.stats.reads;
    const denied = await loaded.main({
      action: 'adminResolveStudents',
      studentIds: ['S1001'],
      role: 'admin'
    }, {});
    assert.equal(denied.code, 'FORBIDDEN');
    assert.equal(loaded.cloud.pageDb.stats.reads, readsAfterOwn);

    loaded.cloud.context.OPENID = '';
    const anonymous = await loaded.main({
      action: 'studentTaskStatus',
      dormitoryNumbers: ['17-101']
    }, {});
    assert.equal(anonymous.code, 'UNAUTHENTICATED');
    assert.equal(loaded.cloud.pageDb.stats.reads, readsAfterOwn);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
