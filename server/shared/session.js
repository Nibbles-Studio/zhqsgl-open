'use strict';

const { isAllowedRole } = require('./roles');

const SESSION_COLLECTION = 'auth_sessions';
const USER_COLLECTION = 'users';
const SESSION_TTL_MS = 12 * 60 * 60 * 1000;
const TEMP_SESSION_TTL_MS = 15 * 60 * 1000;

const PASSWORD_KEYS = [
  'password',
  'passwordHash',
  'currentPassword',
  'newPassword',
  'oldPassword',
  'plainPassword',
  'temporaryPassword'
];

class SessionError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'SessionError';
    this.code = code;
  }
}

function now(cloud) {
  if (cloud && typeof cloud.now === 'function') {
    const value = Number(cloud.now());
    if (Number.isFinite(value)) return value;
  }
  return Date.now();
}

function readContext(cloud) {
  if (!cloud || typeof cloud.getWXContext !== 'function') return {};
  try {
    const context = cloud.getWXContext();
    return context && typeof context === 'object' ? context : {};
  } catch (error) {
    return {};
  }
}

function readOpenId(cloud) {
  const openid = readContext(cloud).OPENID;
  if (typeof openid !== 'string') return '';
  return openid.trim();
}

function normalizeVersion(value) {
  const number = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(number)) return 0;
  return number;
}

function userIdOf(user) {
  if (!user || (typeof user._id !== 'string' && typeof user._id !== 'number')) return '';
  return String(user._id);
}

function isActive(user) {
  if (!user || typeof user !== 'object') return false;
  const status = typeof user.status === 'string' ? user.status.trim() : '';
  return status === 'active' || status.toLowerCase() === 'active' || status === '正常';
}

function publicUser(user) {
  if (!user || typeof user !== 'object') return null;
  const id = userIdOf(user)
    || (user.id != null && user.id !== '' ? String(user.id) : '')
    || (user.userId != null && user.userId !== '' ? String(user.userId) : '');
  const name = user.name || user.realName || '';
  return {
    _id: id,
    id,
    userId: id,
    name,
    realName: user.realName || name,
    role: user.role || '',
    phone: user.phone || '',
    studentId: user.studentId || '',
    teacherId: user.teacherId || '',
    employeeId: user.employeeId || '',
    college: user.college || '',
    department: user.department || '',
    dormitoryNumber: user.dormitoryNumber || '',
    dormitory: user.dormitory || user.dormitoryNumber || '',
    building: user.building || '',
    buildingNumber: user.buildingNumber || '',
    mustChangePassword: user.mustChangePassword === true
  };
}

function database(cloud) {
  if (!cloud || typeof cloud.database !== 'function') {
    throw new SessionError('UNAUTHENTICATED', '缺少可信登录身份');
  }
  return cloud.database();
}

async function listWhere(db, query) {
  const result = await db.collection(SESSION_COLLECTION).where(query).get();
  return result && Array.isArray(result.data) ? result.data : [];
}

async function removeDoc(db, id) {
  if (!id) return;
  await db.collection(SESSION_COLLECTION).doc(id).remove();
}

async function removeWhere(db, query) {
  const rows = await listWhere(db, query);
  for (const row of rows) {
    await removeDoc(db, row._id);
  }
  return rows.length;
}

function withoutSecrets(user) {
  const actor = { ...user };
  for (const key of PASSWORD_KEYS) delete actor[key];
  return actor;
}

function temporaryDeadline(user, issuedAt) {
  const cap = issuedAt + TEMP_SESSION_TTL_MS;
  if (user.temporaryPasswordExpiresAt == null || user.temporaryPasswordExpiresAt === '') {
    return cap;
  }
  const deadline = Number(user.temporaryPasswordExpiresAt);
  if (!Number.isFinite(deadline)) {
    throw new SessionError('FORBIDDEN', '临时密码已过期');
  }
  if (deadline <= issuedAt) {
    throw new SessionError('FORBIDDEN', '临时密码已过期');
  }
  return Math.min(cap, deadline);
}

async function issueSession(cloud, user) {
  const openid = readOpenId(cloud);
  if (!openid) throw new SessionError('UNAUTHENTICATED', '缺少可信登录身份');
  const userId = userIdOf(user);
  if (!userId || !isActive(user) || !isAllowedRole(user.role)) {
    throw new SessionError('FORBIDDEN', '用户当前不可登录');
  }

  const issuedAt = now(cloud);
  const temporary = user.mustChangePassword === true;
  const expiresAt = temporary
    ? temporaryDeadline(user, issuedAt)
    : issuedAt + SESSION_TTL_MS;
  const record = {
    openid,
    userId,
    authVersion: normalizeVersion(user.authVersion),
    issuedAt,
    expiresAt,
    temporary
  };

  const db = database(cloud);
  await removeWhere(db, { openid });
  await removeWhere(db, { userId });
  await db.collection(SESSION_COLLECTION).add({ data: record });
  return {
    userId,
    expiresAt,
    temporary,
    authVersion: record.authVersion
  };
}

async function loadUser(db, userId) {
  try {
    const result = await db.collection(USER_COLLECTION).doc(userId).get();
    return result && result.data ? result.data : null;
  } catch (error) {
    return null;
  }
}

async function resolveActor(cloud) {
  try {
    const openid = readOpenId(cloud);
    if (!openid) return null;
    const db = database(cloud);
    const rows = await listWhere(db, { openid });
    if (!rows.length) return null;
    rows.sort((left, right) => (right.issuedAt || 0) - (left.issuedAt || 0));
    const session = rows[0];
    for (const extra of rows.slice(1)) {
      await removeDoc(db, extra._id);
    }

    const current = now(cloud);
    const expired = !session.expiresAt || session.expiresAt <= current
      || (session.temporary === true && session.issuedAt && current - session.issuedAt > TEMP_SESSION_TTL_MS);
    if (expired) {
      await removeDoc(db, session._id);
      return null;
    }

    const user = await loadUser(db, session.userId);
    if (!user) {
      await removeDoc(db, session._id);
      return null;
    }
    if (!user._id) user._id = session.userId;
    const versionMatches = normalizeVersion(user.authVersion) === normalizeVersion(session.authVersion);
    const usable = versionMatches && isActive(user) && isAllowedRole(user.role);
    const credentialExpired = session.temporary === true
      && user.temporaryPasswordExpiresAt != null
      && user.temporaryPasswordExpiresAt !== ''
      && Number(user.temporaryPasswordExpiresAt) <= current;
    if (!usable || credentialExpired) {
      await removeDoc(db, session._id);
      return null;
    }
    return withoutSecrets(user);
  } catch (error) {
    return null;
  }
}

async function endSession(cloud) {
  try {
    const openid = readOpenId(cloud);
    if (!openid) return false;
    await removeWhere(database(cloud), { openid });
    return true;
  } catch (error) {
    return false;
  }
}

module.exports = {
  SESSION_COLLECTION,
  SESSION_TTL_MS,
  TEMP_SESSION_TTL_MS,
  SessionError,
  issueSession,
  resolveActor,
  endSession,
  isActive,
  publicUser
};
