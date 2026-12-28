'use strict';

const {
  ENV_VARS,
  ADMIN_ACL,
  COLLECTIONS,
  INDEXES,
  ROLE_TEMPLATES,
  DEMO_SEED,
  STORAGE_GUIDANCE,
  CLIENT_DIRECT_COLLECTIONS,
  SCHEMA_VERSION,
} = require('./schema');

class InitError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
    this.ok = false;
  }
}

function createMemoryStore() {
  const collections = new Map();
  let sequence = 0;

  function bucket(name) {
    if (!collections.has(name)) {
      collections.set(name, { created: false, docs: [], indexes: [], acl: null });
    }
    return collections.get(name);
  }

  function clone(value) {
    return JSON.parse(JSON.stringify(value));
  }

  return {
    kind: 'memory',
    async ensureCollection(name) {
      const bucketState = bucket(name);
      const created = !bucketState.created;
      bucketState.created = true;
      return { action: created ? 'created' : 'exists' };
    },
    async findUsersByRole(role) {
      const bucketState = collections.get('users');
      if (!bucketState) return [];
      return clone(bucketState.docs.filter((doc) => doc.role === role));
    },
    async findUserByPhone(phone) {
      const bucketState = collections.get('users');
      if (!bucketState) return null;
      const found = bucketState.docs.find((doc) => doc.phone === phone);
      return found ? clone(found) : null;
    },
    async findRoles() {
      const bucketState = collections.get('roles');
      if (!bucketState) return [];
      return clone(bucketState.docs);
    },
    async findByField(collectionName, field, value) {
      const bucketState = collections.get(collectionName);
      if (!bucketState) return [];
      return clone(bucketState.docs.filter((doc) => doc[field] === value));
    },
    async insert(collectionName, doc) {
      const bucketState = bucket(collectionName);
      if (!bucketState.created) {
        throw new InitError('INIT_FAILED', `集合 ${collectionName} 尚未创建`);
      }
      sequence += 1;
      const stored = clone(doc);
      stored._id = stored._id || `local_${collectionName}_${sequence}`;
      bucketState.docs.push(stored);
      return { _id: stored._id };
    },
    async ensureIndex(collectionName, indexSpec) {
      const bucketState = bucket(collectionName);
      const exists = bucketState.indexes.some((item) => item.name === indexSpec.name);
      if (exists) return { action: 'exists' };
      bucketState.indexes.push(clone(indexSpec));
      return { action: 'created' };
    },
    async setAdminOnly(collectionName) {
      const bucketState = bucket(collectionName);
      bucketState.acl = ADMIN_ACL;
      return { action: 'set', acl: ADMIN_ACL };
    },
    snapshot() {
      const picture = {};
      for (const [name, bucketState] of collections) {
        picture[name] = clone(bucketState);
      }
      return picture;
    },
  };
}

function requiredHash(passwordHash, label) {
  if (!passwordHash) {
    throw new InitError('MISSING_PARAMETERS', `缺少${label}的演示密码哈希。没有写入该用户。`);
  }
  return passwordHash;
}

function rejectPlainPassword(doc) {
  if (doc && Object.prototype.hasOwnProperty.call(doc, 'password')) {
    throw new InitError('PLAINTEXT_PASSWORD', '拒绝写入 password 明文字段');
  }
}

async function insertClean(store, collectionName, doc) {
  rejectPlainPassword(doc);
  return store.insert(collectionName, doc);
}

function isAdminRole(role) {
  return role === 'admin' || role === 'super_admin';
}

function resolveDemoSeed(options) {
  if (typeof options.enableDemoSeed === 'boolean') return options.enableDemoSeed;
  if (options.mode === 'demo') return true;
  if (options.mode !== 'apply') return false;
  const env = options.env || {};
  const flag = String(env[ENV_VARS.demoSeed] || '').trim().toLowerCase();
  const kind = String(env[ENV_VARS.envKind] || '').trim().toLowerCase();
  return (flag === '1' || flag === 'true') && kind === 'demo';
}

function readAdminInput(options) {
  const env = options.env || {};
  const given = options.admin || {};
  return {
    name: stringOrEmpty(given.name !== undefined ? given.name : env[ENV_VARS.adminName]),
    phone: stringOrEmpty(given.phone !== undefined ? given.phone : env[ENV_VARS.adminPhone]),
    password: given.password !== undefined ? String(given.password) : stringOrEmpty(env[ENV_VARS.adminPassword]),
  };
}

function readRawSecret(value) {
  if (typeof value !== 'string') return '';
  return value;
}

function resolveDemoSecrets(settings) {
  const env = settings.env || {};
  const map = settings.demoPasswords || settings.passwords || {};
  const studentMap = map.students && typeof map.students === 'object' ? map.students : {};
  const shared = readRawSecret(settings.demoPassword)
    || readRawSecret(settings.password)
    || readRawSecret(map.shared)
    || stringOrEmpty(env[ENV_VARS.demoPassword]);
  const students = {};
  for (const student of DEMO_SEED.students) {
    students[student.studentId] = readRawSecret(studentMap[student.studentId])
      || readRawSecret(map.student)
      || shared;
  }
  return {
    shared,
    admin: readRawSecret(map.admin) || shared,
    teacher: readRawSecret(map.teacher) || shared,
    students,
  };
}

function applyDemoAdminDefaults(adminInput, demoSecrets, mode) {
  if (mode !== 'demo') return adminInput;
  return {
    name: adminInput.name || DEMO_SEED.admin.name,
    phone: adminInput.phone || DEMO_SEED.admin.phone,
    password: adminInput.password || demoSecrets.admin,
  };
}

function demoLoginCatalog() {
  const teacher = DEMO_SEED.teacher;
  return {
    passwordFrom: `initLocalDemo({ password }) 或环境变量 ${ENV_VARS.demoPassword}`,
    accounts: [
      {
        role: 'admin',
        name: DEMO_SEED.admin.name,
        phone: DEMO_SEED.admin.phone,
        login: [{ phone: DEMO_SEED.admin.phone }],
      },
      {
        role: 'teacher',
        name: teacher.name,
        phone: teacher.phone,
        teacherId: teacher.staffId,
        login: [{ phone: teacher.phone }, { studentId: teacher.staffId }],
      },
      ...DEMO_SEED.students.map((student) => ({
        role: 'student',
        name: student.name,
        phone: student.phone,
        studentId: student.studentId,
        dormitoryNumber: DEMO_SEED.dormitory.dormitoryNumber,
        login: [{ phone: student.phone }, { studentId: student.studentId }],
      })),
    ],
    dormitory: {
      dormitoryNumber: DEMO_SEED.dormitory.dormitoryNumber,
      dormitoryId: DEMO_SEED.dormitory.dormitoryNumber,
      building: DEMO_SEED.dormitory.building,
      floor: DEMO_SEED.dormitory.floor,
      teachersField: 'teachers.teacherId 是辅导员 users._id',
      studentField: 'users.teacherId 是辅导员 users._id，users.dormitoryId 是寝室文档 _id',
    },
  };
}

function stringOrEmpty(value) {
  if (value === undefined || value === null) return '';
  return String(value).trim();
}

function missingAdminFields(admin) {
  const missing = [];
  if (!admin.name) missing.push(ENV_VARS.adminName);
  if (!admin.phone) missing.push(ENV_VARS.adminPhone);
  if (!admin.password) missing.push(ENV_VARS.adminPassword);
  return missing;
}

function assertAdminInput(admin) {
  const missing = missingAdminFields(admin);
  if (missing.length > 0) {
    throw new InitError(
      'MISSING_PARAMETERS',
      `缺少首位管理员参数：${missing.join('、')}。没有写入数据。`
    );
  }
  if (!/^1[3-9]\d{9}$/.test(admin.phone)) {
    throw new InitError('INVALID_PHONE', '管理员手机号须为 11 位中国大陆手机号。没有写入数据。');
  }
  assertStrongPassword(admin);
}

function assertStrongPassword(admin) {
  const password = admin.password;
  const length = [...password].length;
  const denylist = [
    'password',
    'password123',
    '1234567890',
    '12345678901',
    'admin123456',
    'qwerty1234',
    'changeme123',
  ];
  const lowered = password.toLowerCase();
  const weak = length < 10
    || length > 128
    || !/[A-Za-z]/.test(password)
    || !/\d/.test(password)
    || password === admin.phone
    || password === admin.name
    || password.includes(admin.phone)
    || denylist.includes(lowered);
  if (weak) {
    throw new InitError(
      'WEAK_PASSWORD',
      '密码须为 10 到 128 位，同时包含字母和数字，且不能等于或包含手机号、姓名或常见弱口令。没有写入数据。'
    );
  }
}

function validateCloudTarget(options) {
  if (options.target !== 'cloudbase') return;
  const envId = stringOrEmpty(options.targetEnvId);
  const confirm = stringOrEmpty(options.confirmEnvId);
  if (!envId || confirm !== envId) {
    throw new InitError(
      'CONFIRMATION_REQUIRED',
      '真实写入必须同时给出一致的 --env 和 --confirm。没有连接云端。'
    );
  }
  const env = options.env || {};
  const declared = stringOrEmpty(env[ENV_VARS.envId] || env[ENV_VARS.envIdAlias]);
  if (declared && declared !== envId) {
    throw new InitError(
      'ENV_MISMATCH',
      `${ENV_VARS.envId} 与 --env 不一致，已拒绝写入。`
    );
  }
  const credentials = options.credentials || {};
  if (!credentials.secretId || !credentials.secretKey) {
    throw new InitError(
      'CREDENTIALS_MISSING',
      `凭据只从环境变量 ${ENV_VARS.secretId} 和 ${ENV_VARS.secretKey} 读取。没有连接云端。`
    );
  }
}

async function loadSharedHasher() {
  let imported;
  try {
    imported = require('../server/shared/password');
  } catch (error) {
    throw new InitError(
      'PASSWORD_HASHER_UNAVAILABLE',
      '未找到 server/shared/password.js 的 hashPassword。可在测试中注入替身，待共享模块就绪后再联调。没有写入数据。'
    );
  }
  if (!imported || typeof imported.hashPassword !== 'function') {
    throw new InitError(
      'PASSWORD_HASHER_UNAVAILABLE',
      'server/shared/password.js 未导出 hashPassword。没有写入数据。'
    );
  }
  return imported.hashPassword;
}

async function hashPlainPassword(plain, options) {
  const hashPassword = options.hashPassword || await loadSharedHasher();
  const passwordHash = await hashPassword(plain);
  if (typeof passwordHash !== 'string' || passwordHash.length === 0 || passwordHash === plain || passwordHash.includes(plain)) {
    throw new InitError('PASSWORD_HASHER_INVALID', '哈希结果不可用，已中止。没有写入口令。');
  }
  return passwordHash;
}

function roleMatches(doc, template) {
  return doc.code === template.code || doc.role === template.code || doc.name === template.name;
}

function baseWarnings() {
  return [
    {
      code: 'CLIENT_DB_BLOCKED',
      message: '这些集合保持仅管理端可读写，小程序端不能直接读写；当前页面经云函数访问。',
    },
    {
      code: 'STORAGE_UNCHANGED',
      message: STORAGE_GUIDANCE.reason,
    },
    {
      code: 'PHONE_UNIQUE_EMPTY',
      message: 'users.phone 唯一索引会拒绝重复值和重复的空字符串。',
    },
  ];
}

function publicAdmin(action, extra) {
  return Object.assign({ action }, extra || {});
}

async function initialize(options) {
  const settings = options || {};
  const mode = settings.mode || 'dry-run';
  const target = settings.target || 'memory';
  const env = settings.env || {};
  const now = typeof settings.now === 'function' ? settings.now() : Date.now();
  const dryRun = mode === 'dry-run';
  const demoSeed = resolveDemoSeed({
    mode,
    env,
    enableDemoSeed: settings.enableDemoSeed,
  });

  if (target === 'cloudbase') {
    validateCloudTarget(Object.assign({}, settings, { target, env }));
  }

  const store = settings.store;
  if (!store) {
    throw new InitError('MISSING_PARAMETERS', '缺少可注入的存储。没有写入数据。');
  }

  const existingAdmins = [
    ...(await store.findUsersByRole('admin')),
    ...(await store.findUsersByRole('super_admin')),
  ];
  const needsAdmin = existingAdmins.length === 0;
  const demoSecrets = resolveDemoSecrets(settings);
  const adminInput = applyDemoAdminDefaults(
    readAdminInput(Object.assign({}, settings, { env })),
    demoSecrets,
    mode
  );

  let passwordHash = '';
  let demoHashes = null;
  if (!dryRun && (needsAdmin || demoSeed)) {
    if (needsAdmin) {
      assertAdminInput(adminInput);
      const samePhone = await store.findUserByPhone(adminInput.phone);
      if (samePhone && !isAdminRole(samePhone.role)) {
        throw new InitError(
          'ADMIN_PHONE_CONFLICT',
          '该手机号已属于现有用户，拒绝把它改成管理员，也没有覆盖原记录。'
        );
      }
    }
    if (demoSeed) {
      demoHashes = await prepareDemoHashes(store, demoSecrets, settings);
    }
    if (needsAdmin) {
      passwordHash = await hashPlainPassword(adminInput.password, settings);
    }
  }

  const plan = {
    ok: true,
    mode,
    target,
    applied: false,
    readyToApply: !needsAdmin || missingAdminFields(adminInput).length === 0,
    collections: COLLECTIONS.map((item) => ({ name: item.name, action: 'ensure' })),
    indexes: INDEXES.map((item) => ({ collection: item.collection, name: item.name, action: 'ensure' })),
    permissions: COLLECTIONS.map((item) => ({ name: item.name, acl: ADMIN_ACL })),
    roles: ROLE_TEMPLATES.map((item) => ({ code: item.code, action: 'ensure' })),
    admin: needsAdmin
      ? publicAdmin('create', {
        name: adminInput.name || null,
        phone: adminInput.phone || null,
        missing: missingAdminFields(adminInput),
      })
      : publicAdmin('skipped-existing', { userId: existingAdmins[0]._id }),
    demoSeed: {
      enabled: demoSeed,
      action: demoSeed ? 'create-if-absent' : 'disabled',
      login: demoSeed ? demoLoginCatalog() : null,
    },
    storage: {
      applied: false,
      targetAcl: STORAGE_GUIDANCE.targetAcl,
      reason: STORAGE_GUIDANCE.reason,
    },
    warnings: baseWarnings(),
    message: dryRun
      ? '这是演练，没有连接云端，也没有写入数据。'
      : '尚未写入。',
  };

  if (needsAdmin && missingAdminFields(adminInput).length > 0) {
    plan.readyToApply = false;
    plan.admin.action = 'missing-parameters';
  }

  if (dryRun) {
    if (needsAdmin && plan.admin.action !== 'missing-parameters') {
      try {
        assertAdminInput(adminInput);
      } catch (error) {
        plan.readyToApply = false;
        plan.admin.action = error.code === 'WEAK_PASSWORD' ? 'weak-password' : 'invalid';
        plan.admin.missing = missingAdminFields(adminInput);
        plan.message = `${error.message} 演练没有写入数据。`;
      }
    }
    return plan;
  }

  const report = {
    ok: true,
    mode,
    target,
    applied: true,
    collections: [],
    indexes: [],
    permissions: [],
    roles: [],
    demoSeed: { enabled: demoSeed, created: [], skipped: [], login: demoSeed ? demoLoginCatalog() : null },
    storage: {
      applied: false,
      targetAcl: STORAGE_GUIDANCE.targetAcl,
      reason: STORAGE_GUIDANCE.reason,
    },
    warnings: baseWarnings(),
  };

  for (const item of COLLECTIONS) {
    const result = await store.ensureCollection(item.name);
    report.collections.push({ name: item.name, action: result.action });
  }

  for (const item of INDEXES) {
    const result = await store.ensureIndex(item.collection, {
      name: item.name,
      unique: item.unique,
      keys: item.keys,
    });
    report.indexes.push({ collection: item.collection, name: item.name, action: result.action });
  }

  for (const item of COLLECTIONS) {
    const result = await store.setAdminOnly(item.name);
    report.permissions.push({ name: item.name, acl: result.acl });
  }

  const roleIds = {};
  for (const template of ROLE_TEMPLATES) {
    const roles = await store.findRoles();
    const existing = roles.find((doc) => roleMatches(doc, template));
    if (existing) {
      roleIds[template.code] = existing._id;
      report.roles.push({ code: template.code, action: 'skipped-existing', roleId: existing._id });
      continue;
    }
    const inserted = await insertClean(store, 'roles', {
      code: template.code,
      name: template.name,
      role: template.role,
      permissions: template.permissions.slice(),
      createdAt: now,
    });
    roleIds[template.code] = inserted._id;
    report.roles.push({ code: template.code, action: 'created', roleId: inserted._id });
  }

  if (!needsAdmin) {
    report.admin = publicAdmin('skipped-existing', { userId: existingAdmins[0]._id });
  } else {
    const inserted = await insertClean(store, 'users', {
      name: adminInput.name,
      realName: adminInput.name,
      phone: adminInput.phone,
      role: 'admin',
      roleId: roleIds.admin,
      status: '正常',
      passwordHash,
      authVersion: 0,
      mustChangePassword: false,
      createTime: now,
      updateTime: now,
      createdAt: now,
    });
    report.admin = publicAdmin('created', {
      userId: inserted._id,
      name: adminInput.name,
      phone: adminInput.phone,
      mustChangePassword: false,
      authVersion: 0,
    });
  }

  if (demoSeed) {
    await applyDemoSeed(store, roleIds, now, report.demoSeed, demoHashes || { teacher: '', students: {} });
  }

  const metaRows = await store.findByField('init_meta', 'key', 'bootstrap');
  if (metaRows.length === 0) {
    await insertClean(store, 'init_meta', {
      key: 'bootstrap',
      schemaVersion: SCHEMA_VERSION,
      adminBootstrapped: true,
      createdAt: now,
    });
    report.meta = { action: 'created' };
  } else {
    report.meta = { action: 'skipped-existing' };
  }

  report.message = target === 'cloudbase'
    ? '已写入指定云环境。已有管理员和已有用户记录没有被覆盖。'
    : '已写入注入的存储。没有连接云端。';
  return report;
}

function requireDemoPassword(plain) {
  if (!plain) {
    throw new InitError(
      'MISSING_PARAMETERS',
      `缺少演示密码 ${ENV_VARS.demoPassword}。调用 initLocalDemo({ password }) 传入，不要写进仓库。没有写入数据。`
    );
  }
}

async function prepareDemoHashes(store, demoSecrets, settings) {
  const hashes = { teacher: '', students: {} };
  const teacher = await store.findUserByPhone(DEMO_SEED.teacher.phone);
  if (teacher && teacher.seed !== 'sturgeon-demo') return hashes;

  if (!teacher) {
    requireDemoPassword(demoSecrets.teacher);
    assertStrongPassword({
      name: DEMO_SEED.teacher.name,
      phone: DEMO_SEED.teacher.phone,
      password: demoSecrets.teacher,
    });
  }

  const dorms = await store.findByField(
    'dormitories',
    'dormitoryNumber',
    DEMO_SEED.dormitory.dormitoryNumber
  );
  const dorm = dorms[0];
  const studentsBlocked = Boolean(dorm && dorm.seed !== 'sturgeon-demo');
  const pendingStudents = [];
  if (!studentsBlocked) {
    for (const student of DEMO_SEED.students) {
      const existing = await store.findUserByPhone(student.phone);
      if (existing) continue;
      const plain = demoSecrets.students[student.studentId];
      requireDemoPassword(plain);
      assertStrongPassword({ name: student.name, phone: student.phone, password: plain });
      pendingStudents.push({ student, plain });
    }
  }

  if (!teacher) hashes.teacher = await hashPlainPassword(demoSecrets.teacher, settings);
  for (const item of pendingStudents) {
    hashes.students[item.student.studentId] = await hashPlainPassword(item.plain, settings);
  }
  return hashes;
}

async function applyDemoSeed(store, roleIds, now, summary, demoHashes) {
  const teacherSpec = DEMO_SEED.teacher;
  let teacher = await store.findUserByPhone(teacherSpec.phone);
  if (teacher && teacher.seed !== 'sturgeon-demo') {
    summary.skipped.push('teacher-phone-exists');
    return;
  }
  if (teacher) {
    summary.skipped.push('teacher');
  } else {
    const inserted = await insertClean(store, 'users', {
      name: teacherSpec.name,
      realName: teacherSpec.name,
      phone: teacherSpec.phone,
      teacherId: teacherSpec.staffId,
      role: 'teacher',
      roleId: roleIds.teacher,
      department: teacherSpec.department,
      status: '正常',
      passwordHash: requiredHash(demoHashes.teacher, '辅导员'),
      authVersion: 0,
      mustChangePassword: false,
      seed: 'sturgeon-demo',
      createTime: now,
      updateTime: now,
    });
    teacher = { _id: inserted._id, seed: 'sturgeon-demo' };
    summary.created.push('teacher');
  }

  let dorm = (await store.findByField('dormitories', 'dormitoryNumber', DEMO_SEED.dormitory.dormitoryNumber))[0];
  if (dorm && dorm.seed !== 'sturgeon-demo') {
    summary.skipped.push('dormitory-exists');
    return;
  }
  if (dorm) {
    summary.skipped.push('dormitory');
  } else {
    const inserted = await insertClean(store, 'dormitories', {
      dormitoryNumber: DEMO_SEED.dormitory.dormitoryNumber,
      dormitoryId: DEMO_SEED.dormitory.dormitoryNumber,
      building: DEMO_SEED.dormitory.building,
      floor: DEMO_SEED.dormitory.floor,
      capacity: DEMO_SEED.dormitory.capacity,
      status: 'active',
      occupiedCount: DEMO_SEED.students.length,
      teachers: [{ teacherId: teacher._id, teacherName: teacherSpec.name }],
      students: DEMO_SEED.students.map((student) => ({
        class: student.className,
        studentId: student.studentId,
        name: student.name,
      })),
      seed: 'sturgeon-demo',
      createTime: now,
      updateTime: now,
    });
    dorm = { _id: inserted._id };
    summary.created.push('dormitory');
  }

  for (const student of DEMO_SEED.students) {
    const existing = await store.findUserByPhone(student.phone);
    if (existing) {
      summary.skipped.push(student.studentId);
      continue;
    }
    await insertClean(store, 'users', {
      name: student.name,
      realName: student.name,
      phone: student.phone,
      studentId: student.studentId,
      role: 'student',
      roleId: roleIds.student,
      gender: student.gender,
      class: student.className,
      teacherId: teacher._id,
      dormitoryNumber: DEMO_SEED.dormitory.dormitoryNumber,
      dormitoryId: dorm._id,
      status: '正常',
      passwordHash: requiredHash(demoHashes.students[student.studentId], student.studentId),
      authVersion: 0,
      mustChangePassword: false,
      seed: 'sturgeon-demo',
      createTime: now,
      updateTime: now,
    });
    summary.created.push(student.studentId);
  }
}

function parseArgs(argv) {
  const args = {
    mode: 'dry-run',
    targetEnvId: '',
    confirmEnvId: '',
    help: false,
  };
  const list = argv || [];
  for (let i = 0; i < list.length; i += 1) {
    const token = list[i];
    if (token === '--help' || token === '-h') {
      args.help = true;
    } else if (token === '--dry-run') {
      args.mode = 'dry-run';
    } else if (token === '--demo') {
      if (args.mode === 'apply') {
        throw new InitError('MISSING_PARAMETERS', '--demo 和 --apply 不能同时使用。');
      }
      args.mode = 'demo';
    } else if (token === '--apply') {
      if (args.mode === 'demo') {
        throw new InitError('MISSING_PARAMETERS', '--demo 和 --apply 不能同时使用。');
      }
      args.mode = 'apply';
    } else if (token === '--env') {
      args.targetEnvId = stringOrEmpty(list[i + 1]);
      i += 1;
    } else if (token === '--confirm') {
      args.confirmEnvId = stringOrEmpty(list[i + 1]);
      i += 1;
    } else if (token === '--secret-id' || token === '--secret-key' || token === '--password') {
      throw new InitError('CREDENTIALS_MISSING', '口令和云凭据不能放在命令行参数里，只读取环境变量。');
    } else {
      throw new InitError('MISSING_PARAMETERS', `不能识别的参数 ${token}。`);
    }
  }
  return args;
}

function helpText() {
  return [
    '寝室小程序数据库初始化',
    '',
    '  node database/init.js',
    '      演练。不连接云端，不写数据，不需要云账号。',
    '  node database/init.js --demo',
    '      在内存中演示。写入虚构师生和寝室，进程结束即丢弃。',
    '  node database/init.js --apply --env <环境ID> --confirm <同一个环境ID>',
    '      写入真实环境。必须显式确认环境 ID。',
    '',
    '首位管理员环境变量：',
    `  ${ENV_VARS.adminName}  姓名`,
    `  ${ENV_VARS.adminPhone}  手机号`,
    `  ${ENV_VARS.adminPassword}  10 到 128 位强密码`,
    '',
    '真实写入另需：',
    `  ${ENV_VARS.secretId}`,
    `  ${ENV_VARS.secretKey}`,
    `  若设置了 ${ENV_VARS.envId} 或 ${ENV_VARS.envIdAlias}，必须与 --env 相同。`,
    '',
    '虚构种子只在 --demo，或 --apply 且同时满足',
    `  ${ENV_VARS.demoSeed}=1 与 ${ENV_VARS.envKind}=demo 时写入。`,
    `演示密码用 ${ENV_VARS.demoPassword}，或由 initLocalDemo({ password }) 传入。`,
    '三种身份都只保存同一套 hashPassword 的结果，仓库里不写可用密码。',
    '输出不会打印密码或哈希。',
  ].join('\n');
}

function exitCodeFor(error) {
  if (!error || !error.code) return 1;
  if (error.code === 'SDK_MISSING') return 3;
  if (error.code === 'INDEX_FAILED' || error.code === 'INIT_FAILED' || error.code === 'PLAINTEXT_PASSWORD') return 1;
  return 2;
}

function scrub(text, secrets) {
  let output = String(text);
  const unique = [...new Set((secrets || []).filter((item) => item && String(item).length >= 4))];
  unique.sort((left, right) => String(right).length - String(left).length);
  for (const secret of unique) {
    output = output.split(String(secret)).join('[redacted]');
  }
  return output;
}

async function initLocalDemo(options = {}) {
  const store = options.store || createMemoryStore();
  return initialize({
    mode: 'demo',
    target: options.target || 'memory',
    store,
    env: options.env || {},
    admin: options.admin,
    demoPassword: options.password,
    demoPasswords: options.passwords,
    hashPassword: options.hashPassword,
    enableDemoSeed: true,
    now: options.now,
  });
}

module.exports = {
  InitError,
  createMemoryStore,
  initialize,
  initLocalDemo,
  demoDirectory: demoLoginCatalog,
  parseArgs,
  resolveDemoSeed,
  validateCloudTarget,
  helpText,
  exitCodeFor,
  scrub,
  ENV_VARS,
};
