'use strict';

// 单学校单环境只有一条配置。主键固定为 school。
// 首次写入用 add：第二个请求撞上同一 _id 会失败，不能用 set 把对方盖掉。
// 之后用 version 做条件更新。本地 SDK 的 add 会在集合不存在时自动建表，
// 所以写入前必须先读；集合不存在就停止，不能把失败报成成功。

const COLLECTION = 'school_config';
const DOCUMENT_ID = 'school';
const MAX_VERSION = 10000000;
const CATEGORIES = new Set(['hygiene', 'safety', 'discipline', 'other']);
const SEVERITIES = new Set(['warning', 'danger']);
const FORBIDDEN_EVENT_KEYS = [
  'collection',
  'collectionName',
  'role',
  'permissions',
  'acl',
  'actor',
  'operator',
  'operatorId',
  'operatorRole',
  'currentRole',
  'userRole',
  'callerRole',
  'password',
  'passwordHash',
  'secret',
  'secretId',
  'secretKey'
];

function fail(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

function isPlainObject(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function errorText(error) {
  return String(error && (error.errMsg || error.message || ''));
}

function isMissingCollection(error) {
  if (!error) return false;
  const code = error.errCode != null ? error.errCode : error.code;
  const text = errorText(error);
  return code === -502005
    || code === 'COLLECTION_NOT_EXIST'
    || text.includes('DATABASE_COLLECTION_NOT_EXIST')
    || text.includes('collection not exist')
    || text.includes('Db or Table not exist');
}

// document.get:fail 也会包住超时和权限错误。只有明确的文档缺失才能当成未配置。
function isMissingDocument(error) {
  if (!error || isMissingCollection(error)) return false;
  if (error.code === 'DOCUMENT_NOT_EXIST') return true;
  const text = errorText(error);
  return text.includes(`document.get:fail document with _id ${DOCUMENT_ID} does not exist`);
}

function isDuplicate(error) {
  if (!error || isMissingCollection(error)) return false;
  const code = error.errCode != null ? error.errCode : error.code;
  const text = errorText(error).toLowerCase();
  return code === -502001
    || code === 11000
    || code === '11000'
    || text.includes('duplicate')
    || text.includes('e11000')
    || text.includes('already exist')
    || text.includes('已存在');
}

function isVersion(value) {
  return Number.isInteger(value) && value >= 0 && value <= MAX_VERSION;
}

function assertStoredVersion(value) {
  if (!isVersion(value) || value < 1) {
    throw fail('INVALID_CONFIG', '学校配置无效');
  }
}

function hasForbiddenSelector(event) {
  if (!isPlainObject(event)) return true;
  return FORBIDDEN_EVENT_KEYS.some((key) => Object.prototype.hasOwnProperty.call(event, key));
}

function requiredText(value, min, max) {
  if (typeof value !== 'string' || value.includes('\0')) return null;
  if (value.length > max || value.trim().length < min) return null;
  return value;
}

function campusText(value) {
  if (typeof value !== 'string' || value.includes('\0') || value.length > 40) return null;
  return value;
}

function collegesOf(value) {
  if (!Array.isArray(value) || value.length < 1 || value.length > 100) return null;
  const list = [];
  const seen = new Set();
  for (let index = 0; index < value.length; index += 1) {
    if (!Object.prototype.hasOwnProperty.call(value, index)) return null;
    const name = requiredText(value[index], 1, 40);
    if (name == null || seen.has(name)) return null;
    seen.add(name);
    list.push(name);
  }
  return list;
}

function buildingsOf(value) {
  if (!Array.isArray(value) || value.length < 1 || value.length > 200) return null;
  const list = [];
  const seen = new Set();
  for (let index = 0; index < value.length; index += 1) {
    if (!Object.prototype.hasOwnProperty.call(value, index)) return null;
    const item = value[index];
    if (!isPlainObject(item)) return null;
    const campus = campusText(item.campus);
    const name = requiredText(item.name, 1, 40);
    if (campus == null || name == null) return null;
    const key = campus + '\0' + name;
    if (seen.has(key)) continue;
    seen.add(key);
    list.push({ campus, name });
  }
  if (!list.length) return null;
  return list;
}

function issueTypesOf(value) {
  if (!Array.isArray(value) || value.length < 1 || value.length > 50) return null;
  const list = [];
  const seen = new Set();
  for (let index = 0; index < value.length; index += 1) {
    if (!Object.prototype.hasOwnProperty.call(value, index)) return null;
    const item = value[index];
    if (!isPlainObject(item) || typeof item.id !== 'string') return null;
    if (!/^[a-z][a-z0-9_]{0,39}$/.test(item.id) || seen.has(item.id)) return null;
    const name = requiredText(item.name, 1, 40);
    if (name == null || !CATEGORIES.has(item.category) || !SEVERITIES.has(item.severity)) return null;
    if (!Number.isInteger(item.deduction) || item.deduction < 0 || item.deduction > 100) return null;
    seen.add(item.id);
    list.push({
      id: item.id,
      name,
      category: item.category,
      severity: item.severity,
      deduction: item.deduction
    });
  }
  return list;
}

function templateId(value) {
  if (value === '') return '';
  if (typeof value !== 'string' || !/^[A-Za-z0-9_-]{10,128}$/.test(value)) return null;
  return value;
}

function validateConfig(value) {
  if (!isPlainObject(value)) return null;
  const schoolName = requiredText(value.schoolName, 1, 60);
  const colleges = collegesOf(value.colleges);
  const buildings = buildingsOf(value.buildings);
  if (schoolName == null || !colleges || !buildings) return null;
  if (!isPlainObject(value.inspection) || typeof value.inspection.scoringEnabled !== 'boolean') return null;
  const issueTypes = issueTypesOf(value.inspection.issueTypes);
  if (!issueTypes || !isPlainObject(value.notifications)) return null;
  const taskTemplateId = templateId(value.notifications.taskTemplateId);
  const problemTemplateId = templateId(value.notifications.problemTemplateId);
  if (taskTemplateId == null || problemTemplateId == null) return null;
  return {
    schoolName,
    colleges,
    buildings,
    inspection: {
      scoringEnabled: value.inspection.scoringEnabled,
      issueTypes
    },
    notifications: {
      taskTemplateId,
      problemTemplateId
    }
  };
}

function publicRecord(doc) {
  if (!isPlainObject(doc) || !isVersion(doc.version) || doc.version < 1) return null;
  const config = validateConfig(doc.config);
  if (!config) return null;
  return { configured: true, version: doc.version, config };
}

async function readSchoolConfig(db) {
  if (!db || typeof db.collection !== 'function') {
    throw fail('DATABASE_UNAVAILABLE', '数据库不可用');
  }
  let result;
  try {
    result = await db.collection(COLLECTION).doc(DOCUMENT_ID).get();
  } catch (error) {
    if (isMissingDocument(error)) {
      return { configured: false, version: 0, config: null };
    }
    throw error;
  }
  if (!isPlainObject(result) || !isPlainObject(result.data)) {
    throw fail('DATABASE_ERROR', '学校配置暂时无法完成');
  }
  const parsed = publicRecord(result.data);
  if (!parsed) throw fail('DATA_INTEGRITY', '学校配置记录不完整');
  return parsed;
}

async function confirmWritten(db, version) {
  const again = await readSchoolConfig(db);
  if (!again.configured || again.version !== version) {
    throw fail('VERSION_CONFLICT', '学校配置已被更新，请重新读取后再保存');
  }
  return again;
}

async function writeSchoolConfig(db, version, config) {
  const normalized = validateConfig(config);
  if (!normalized || !isVersion(version)) {
    throw fail('INVALID_CONFIG', '学校配置无效');
  }
  const current = await readSchoolConfig(db);
  if (!current.configured) {
    if (version !== 0) {
      throw fail('VERSION_CONFLICT', '学校配置已被更新，请重新读取后再保存');
    }
    assertStoredVersion(1);
    try {
      await db.collection(COLLECTION).add({
        data: {
          _id: DOCUMENT_ID,
          version: 1,
          config: normalized,
          updatedAt: Date.now()
        }
      });
    } catch (error) {
      if (isDuplicate(error)) {
        throw fail('VERSION_CONFLICT', '学校配置已被更新，请重新读取后再保存');
      }
      throw error;
    }
    return confirmWritten(db, 1);
  }
  if (current.version !== version) {
    throw fail('VERSION_CONFLICT', '学校配置已被更新，请重新读取后再保存');
  }
  const nextVersion = version + 1;
  assertStoredVersion(nextVersion);
  const updated = await db.collection(COLLECTION).where({
    _id: DOCUMENT_ID,
    version
  }).update({
    data: {
      version: nextVersion,
      config: normalized,
      updatedAt: Date.now()
    }
  });
  const count = updated && updated.stats ? updated.stats.updated : null;
  if (count !== 1) {
    throw fail('VERSION_CONFLICT', '学校配置已被更新，请重新读取后再保存');
  }
  return confirmWritten(db, nextVersion);
}

function failureResult(error) {
  const code = error && typeof error.code === 'string' ? error.code : '';
  if (code === 'VERSION_CONFLICT') {
    return { success: false, code: 'VERSION_CONFLICT', message: '学校配置已被更新，请重新读取后再保存' };
  }
  if (code === 'INVALID_CONFIG') {
    return { success: false, code: 'INVALID_CONFIG', message: '学校配置无效' };
  }
  if (code === 'DATA_INTEGRITY') {
    return { success: false, code: 'DATA_INTEGRITY', message: '学校配置记录不完整' };
  }
  if (isMissingCollection(error) || code === 'COLLECTION_MISSING') {
    return { success: false, code: 'COLLECTION_MISSING', message: '学校配置集合尚未初始化' };
  }
  return { success: false, code: 'DATABASE_ERROR', message: '学校配置暂时无法完成' };
}

module.exports = {
  COLLECTION,
  DOCUMENT_ID,
  MAX_VERSION,
  failureResult,
  hasForbiddenSelector,
  isDuplicate,
  isMissingCollection,
  isMissingDocument,
  isVersion,
  readSchoolConfig,
  validateConfig,
  writeSchoolConfig
};
