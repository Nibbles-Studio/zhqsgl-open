'use strict';

const FULL_SCORE = 100;
const RULE_MARKER = '__rule_version__';
const CATEGORIES = new Set(['hygiene', 'safety', 'discipline', 'other']);
const SEVERITIES = new Set(['warning', 'danger']);
const ISSUE_ID = /^[a-z][a-z0-9_]{0,39}$/;
const TEMPLATE_ID = /^[A-Za-z0-9_-]{10,128}$/;

function fail(code, message) {
  return { ok: false, code, message };
}

function asArray(value) {
  return Array.isArray(value) ? value : null;
}

function loadReader() {
  let mod;
  try {
    mod = require('./school-config');
  } catch (error) {
    return null;
  }
  if (!mod || typeof mod.readSchoolConfig !== 'function') return null;
  return mod.readSchoolConfig;
}

async function readSavedSchoolConfig(db) {
  const read = loadReader();
  if (!read) return fail('CONFIG_READ_FAILED', '学校配置读取失败');
  let result;
  try {
    result = await read(db);
  } catch (error) {
    return fail('CONFIG_READ_FAILED', '学校配置读取失败');
  }
  if (!result || typeof result !== 'object' || typeof result.configured !== 'boolean' || !Number.isInteger(result.version)) {
    return fail('CONFIG_READ_FAILED', '学校配置读取失败');
  }
  if (result.configured === false) {
    if (result.version !== 0 || result.config !== null) {
      return fail('CONFIG_READ_FAILED', '学校配置读取失败');
    }
    return { ok: true, configured: false, version: 0, config: null };
  }
  if (result.version < 1 || !result.config || typeof result.config !== 'object' || Array.isArray(result.config)) {
    return fail('CONFIG_READ_FAILED', '学校配置读取失败');
  }
  return { ok: true, configured: true, version: result.version, config: result.config };
}

function validateCatalog(types) {
  const list = asArray(types);
  if (!list || list.length < 1 || list.length > 50) {
    return fail('RULE_INVALID', '问题标签规则无效，已停止计分');
  }
  const seen = new Set();
  const normalized = [];
  for (const type of list) {
    if (!type || typeof type !== 'object' || Array.isArray(type)) {
      return fail('RULE_INVALID', '问题标签规则无效，已停止计分');
    }
    const id = type.id;
    const name = type.name;
    if (typeof id !== 'string' || !ISSUE_ID.test(id) || seen.has(id)) {
      return fail('RULE_INVALID', '问题标签规则无效，已停止计分');
    }
    if (typeof name !== 'string' || name.length < 1 || name.length > 40) {
      return fail('RULE_INVALID', '问题标签规则无效，已停止计分');
    }
    if (!CATEGORIES.has(type.category) || !SEVERITIES.has(type.severity)) {
      return fail('RULE_INVALID', '问题标签规则无效，已停止计分');
    }
    if (!Number.isInteger(type.deduction) || type.deduction < 0 || type.deduction > 100) {
      return fail('RULE_INVALID', '问题标签规则无效，已停止计分');
    }
    seen.add(id);
    normalized.push({
      id,
      name,
      category: type.category,
      severity: type.severity,
      deduction: type.deduction
    });
  }
  return { ok: true, types: normalized };
}

function clientRuleVersion(inspectionData) {
  if (inspectionData.ruleVersion == null || inspectionData.ruleVersion === '') return { version: null };
  const value = inspectionData.ruleVersion;
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) return { invalid: true };
  return { version: value };
}

function stripRuleMarker(checkItems) {
  const items = asArray(checkItems);
  if (!items) return [];
  return items.filter((item) => !item || item.id !== RULE_MARKER);
}

function scoreInspectionIssues(types, rawIssues) {
  const catalog = validateCatalog(types);
  if (!catalog.ok) return catalog;
  const byId = new Map(catalog.types.map((type) => [type.id, type]));
  if (rawIssues == null) rawIssues = [];
  if (!Array.isArray(rawIssues)) {
    return fail('UNKNOWN_ISSUE', '存在无法识别的问题标签，已停止计分');
  }
  const seen = new Set();
  const issues = [];
  let deduction = 0;
  for (const raw of rawIssues) {
    const id = typeof raw === 'string' ? raw : raw && typeof raw.id === 'string' ? raw.id : '';
    if (!id) return fail('UNKNOWN_ISSUE', '存在无法识别的问题标签，已停止计分');
    if (seen.has(id)) continue;
    seen.add(id);
    const rule = byId.get(id);
    if (!rule) return fail('UNKNOWN_ISSUE', '存在未配置的问题标签，已停止计分');
    deduction += rule.deduction;
    const description = raw && typeof raw === 'object' && typeof raw.description === 'string'
      ? raw.description.slice(0, 200)
      : '';
    issues.push({
      id: rule.id,
      name: rule.name,
      category: rule.category,
      severity: rule.severity,
      deduction: rule.deduction,
      description
    });
  }
  return {
    ok: true,
    totalScore: Math.max(0, FULL_SCORE - deduction),
    deduction,
    fullScore: FULL_SCORE,
    issues
  };
}

async function decideInspectionScore(db, inspectionData) {
  if (!inspectionData || typeof inspectionData !== 'object' || Array.isArray(inspectionData)) {
    return fail('INVALID_INSPECTION', '缺少检查数据');
  }
  const loaded = await readSavedSchoolConfig(db);
  if (!loaded.ok) return loaded;
  const clientVersion = clientRuleVersion(inspectionData);
  const next = {
    ...inspectionData,
    checkItems: stripRuleMarker(inspectionData.checkItems),
    issues: Array.isArray(inspectionData.issues) ? inspectionData.issues.slice() : inspectionData.issues
  };
  delete next.ruleVersion;
  const inspection = loaded.configured ? loaded.config.inspection : null;
  const scoringEnabled = Boolean(loaded.configured && inspection && inspection.scoringEnabled === true);
  if (scoringEnabled) {
    if (clientVersion.invalid) {
      return fail('RULE_EXPIRED', '查寝规则版本无效，请重新确认后再提交');
    }
    if (clientVersion.version === null) {
      return fail('RULE_EXPIRED', '缺少查寝规则版本，请重新确认后再提交');
    }
    if (clientVersion.version !== loaded.version) {
      return fail('RULE_EXPIRED', '查寝规则已更新，请重新确认后再提交');
    }
  }
  if (!scoringEnabled) {
    if (next.totalScore === undefined || next.totalScore === null) {
      return fail('SCORE_REQUIRED', '缺少总分');
    }
    const score = Number(next.totalScore);
    if (!Number.isFinite(score)) return fail('SCORE_REQUIRED', '缺少总分');
    next.totalScore = score;
    next.scoreRule = {
      authoritative: false,
      configured: loaded.configured,
      version: loaded.version,
      scoringEnabled: false
    };
    return { ok: true, mode: loaded.configured ? 'disabled' : 'unconfigured', inspectionData: next };
  }
  const scored = scoreInspectionIssues(inspection.issueTypes, next.issues);
  if (!scored.ok) return scored;
  next.issues = scored.issues.map((issue) => ({ ...issue, ruleVersion: loaded.version }));
  next.totalScore = scored.totalScore;
  next.scoreRule = {
    authoritative: true,
    configured: true,
    version: loaded.version,
    scoringEnabled: true,
    fullScore: FULL_SCORE,
    deduction: scored.deduction
  };
  return { ok: true, mode: 'scored', inspectionData: next };
}

function templateValue(notifications, notice) {
  if (!notifications || typeof notifications !== 'object' || Array.isArray(notifications)) return undefined;
  if (notice === 'task') return notifications.taskTemplateId;
  if (notice === 'problem') return notifications.problemTemplateId;
  return undefined;
}

async function selectNoticeTemplate(db, notice, requestedTemplateId) {
  if (notice !== 'task' && notice !== 'problem') {
    return fail('TEMPLATE_REJECTED', '不能指定订阅模板');
  }
  const loaded = await readSavedSchoolConfig(db);
  if (!loaded.ok) return loaded;
  if (!loaded.configured) return fail('NOT_CONFIGURED', '未配置订阅消息');
  const value = templateValue(loaded.config.notifications, notice);
  if (value == null || value === '') return fail('TEMPLATE_DISABLED', '订阅消息未开启');
  if (typeof value !== 'string' || !TEMPLATE_ID.test(value)) {
    return fail('TEMPLATE_INVALID', '订阅模板无效');
  }
  if (typeof requestedTemplateId === 'string' && requestedTemplateId !== '' && requestedTemplateId !== value) {
    return fail('TEMPLATE_REJECTED', '不能指定订阅模板');
  }
  return { ok: true, notice, templateId: value };
}

async function deliverNotice(cloud, db, notice, payload) {
  const selected = await selectNoticeTemplate(db, notice, null);
  if (!selected.ok) return { sent: false, code: selected.code, message: selected.message };
  if (!cloud || typeof cloud.callFunction !== 'function') {
    return { sent: false, code: 'NOTIFY_FAILED', message: '通知发送失败' };
  }
  try {
    const result = await cloud.callFunction({
      name: 'sendSubscriptionMessage',
      data: {
        notice,
        studentIds: payload.studentIds,
        taskName: payload.taskName,
        taskContent: payload.taskContent,
        assignTime: payload.assignTime,
        assignerName: payload.assignerName,
        inspectionId: payload.inspectionId
      }
    });
    const body = result && result.result;
    if (body && body.success === true) {
      return { sent: true, code: 'SENT', message: body.message || '通知已发送' };
    }
    return {
      sent: false,
      code: body && body.code ? body.code : 'NOTIFY_FAILED',
      message: body && body.message ? body.message : '通知发送失败'
    };
  } catch (error) {
    return { sent: false, code: 'NOTIFY_FAILED', message: '通知发送失败' };
  }
}

module.exports = {
  FULL_SCORE,
  RULE_MARKER,
  readSavedSchoolConfig,
  validateCatalog,
  scoreInspectionIssues,
  decideInspectionScore,
  selectNoticeTemplate,
  deliverNotice
};
