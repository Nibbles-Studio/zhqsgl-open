'use strict';

const cloud = require('wx-server-sdk');
const crypto = require('crypto');

cloud.init({
  env: cloud.DYNAMIC_CURRENT_ENV
});

const passwordLib = require('./_shared/password');
const session = require('./_shared/session');

const ATTEMPT_LIMIT = 5;
const ATTEMPT_WINDOW_MS = 15 * 60 * 1000;
const ATTEMPT_LOCK_MS = 15 * 60 * 1000;
const ROLES = new Set(['admin', 'teacher', 'student']);

function invalidCredentials() {
  return { success: false, code: 'INVALID_CREDENTIALS', message: '账号或密码错误' };
}

function rateLimited() {
  return { success: false, code: 'RATE_LIMITED', message: '尝试过于频繁，请稍后再试' };
}

function sha256(value) {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function asScalarString(value) {
  if (typeof value === 'string') return value.trim();
  if (typeof value === 'number' && Number.isSafeInteger(value)) return String(value);
  return '';
}

function normalizePhone(value) {
  const text = asScalarString(value);
  return /^1[3-9]\d{9}$/.test(text) ? text : '';
}

function normalizeWorkId(value) {
  const text = asScalarString(value);
  return /^[A-Za-z0-9_-]{3,32}$/.test(text) ? text : '';
}

function present(value) {
  return value !== undefined && value !== null && value !== '';
}

function attemptKey(kind, material) {
  return sha256(`v1\n${kind}\n${material}`);
}

async function readAttempt(db, keyHash) {
  const found = await db.collection('auth_attempts').where({ keyHash }).limit(1).get();
  const rows = found && Array.isArray(found.data) ? found.data : [];
  return rows[0] || null;
}

async function writeAttempt(db, existing, keyHash, fields) {
  if (existing && existing._id) {
    await db.collection('auth_attempts').doc(existing._id).update({ data: fields });
    return;
  }
  await db.collection('auth_attempts').add({ data: { keyHash, ...fields } });
}

async function anyLocked(db, keyHashes, now) {
  for (const keyHash of keyHashes) {
    const doc = await readAttempt(db, keyHash);
    if (doc && Number(doc.lockedUntil) > now) return true;
  }
  return false;
}

async function recordFailure(db, keyHashes, now) {
  let reached = false;
  for (const keyHash of keyHashes) {
    const existing = await readAttempt(db, keyHash);
    const lockExpired = existing && Number(existing.lockedUntil) > 0 && Number(existing.lockedUntil) <= now;
    const outside = !existing || lockExpired || (now - Number(existing.windowStart) >= ATTEMPT_WINDOW_MS);
    const failCount = outside ? 1 : (Number(existing.failCount) || 0) + 1;
    const windowStart = outside ? now : Number(existing.windowStart);
    const lockedUntil = failCount >= ATTEMPT_LIMIT ? now + ATTEMPT_LOCK_MS : 0;
    if (failCount >= ATTEMPT_LIMIT) reached = true;
    await writeAttempt(db, existing, keyHash, {
      failCount,
      windowStart,
      lockedUntil,
      updatedAt: now
    });
  }
  return reached;
}

async function clearFailures(db, keyHashes, now) {
  for (const keyHash of keyHashes) {
    const existing = await readAttempt(db, keyHash);
    if (!existing) continue;
    await writeAttempt(db, existing, keyHash, {
      failCount: 0,
      windowStart: now,
      lockedUntil: 0,
      updatedAt: now
    });
  }
}

async function collect(db, query) {
  const result = await db.collection('users').where(query).limit(5).get();
  return result && Array.isArray(result.data) ? result.data : [];
}

async function findCandidates(db, phone, workId) {
  if (phone) return collect(db, { phone });
  const groups = await Promise.all([
    collect(db, { role: 'student', studentId: workId }),
    collect(db, { role: 'teacher', studentId: workId }),
    collect(db, { role: 'teacher', teacherId: workId }),
    collect(db, { role: 'admin', studentId: workId }),
    collect(db, { role: 'admin', teacherId: workId })
  ]);
  const seen = new Map();
  for (const group of groups) {
    for (const user of group) {
      if (user && typeof user._id === 'string' && !seen.has(user._id)) seen.set(user._id, user);
    }
  }
  return [...seen.values()];
}

// 学生文档上的 teacherId 是辅导员引用，不能当作学工号登录条件。
function matchesAccount(user, phone, workId) {
  if (!user || !ROLES.has(user.role)) return false;
  if (phone) return user.phone === phone;
  if (user.role === 'student') return user.studentId === workId;
  return user.studentId === workId || user.teacherId === workId;
}

function withoutSecrets(user) {
  const copy = { ...user };
  delete copy.password;
  delete copy.passwordHash;
  return copy;
}

function temporaryExpired(user, now) {
  const expiresAt = Number(user && user.temporaryPasswordExpiresAt);
  return Number.isFinite(expiresAt) && expiresAt > 0 && now > expiresAt;
}

exports.main = async (event, context, actor) => {
  void actor;
  try {
    const source = event && typeof event === 'object' ? event : {};
    const wxContext = typeof cloud.getWXContext === 'function' ? cloud.getWXContext() : null;
    const openid = wxContext && typeof wxContext.OPENID === 'string' ? wxContext.OPENID.trim() : '';
    if (!openid || openid.length > 128) {
      return { success: false, code: 'UNAUTHENTICATED', message: '请在微信小程序内登录' };
    }

    const hasPhone = present(source.phone);
    const hasWorkId = present(source.studentId);
    if (!hasPhone && !hasWorkId) {
      return { success: false, message: '请输入手机号或学工号' };
    }
    if (hasPhone && hasWorkId) {
      return { success: false, message: '请只填写手机号或学工号' };
    }
    if (typeof source.password !== 'string' || source.password.length === 0) {
      return { success: false, message: '请输入密码' };
    }

    const db = cloud.database();
    const now = Date.now();
    const wxKey = attemptKey('wx', openid);
    if (await anyLocked(db, [wxKey], now)) return rateLimited();

    let phone = '';
    let workId = '';
    if (hasPhone) {
      phone = normalizePhone(source.phone);
      if (!phone) {
        if (await recordFailure(db, [wxKey], now)) return rateLimited();
        return { success: false, message: '请输入正确的手机号' };
      }
    } else {
      workId = normalizeWorkId(source.studentId);
      if (!workId) {
        if (await recordFailure(db, [wxKey], now)) return rateLimited();
        return { success: false, message: '请输入正确的学工号' };
      }
    }

    const keys = [wxKey, attemptKey('id', phone || workId)];
    if (await anyLocked(db, keys, now)) return rateLimited();

    if (source.password.length > passwordLib.MAX_PASSWORD_LENGTH) {
      if (await recordFailure(db, keys, now)) return rateLimited();
      return invalidCredentials();
    }

    const candidates = await findCandidates(db, phone, workId);
    const matched = candidates.filter((user) => matchesAccount(user, phone, workId));
    const user = matched.length === 1 ? matched[0] : null;
    const storedHash = user && typeof user.passwordHash === 'string' ? user.passwordHash : undefined;
    const passwordOk = await passwordLib.verifyPassword(source.password, storedHash);
    if (!user || !passwordOk) {
      if (await recordFailure(db, keys, now)) return rateLimited();
      return invalidCredentials();
    }

    if (temporaryExpired(user, now)) {
      return {
        success: false,
        code: 'TEMPORARY_PASSWORD_EXPIRED',
        message: '临时密码已过期，请联系管理员重新发放'
      };
    }
    if (!session.isActive(user)) {
      return { success: false, code: 'FORBIDDEN', message: '账号未激活或已停用' };
    }

    await clearFailures(db, keys, now);
    const safeUser = withoutSecrets(user);
    await session.issueSession(cloud, { ...safeUser });
    try {
      const stamp = typeof db.serverDate === 'function' ? db.serverDate() : new Date();
      await db.collection('users').doc(user._id).update({ data: { lastLoginTime: stamp } });
    } catch (error) {
      console.error('更新登录时间失败');
    }

    return {
      success: true,
      message: '登录成功',
      data: session.publicUser({ ...safeUser }),
      mustChangePassword: user.mustChangePassword === true
    };
  } catch (error) {
    console.error('用户登录失败');
    return { success: false, message: '登录失败' };
  }
};
exports.main = require('./_shared/guard').protect('userLogin', cloud, exports.main);
