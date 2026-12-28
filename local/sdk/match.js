'use strict';

const { LocalDatabaseError } = require('./errors');
const {
  isPlainObject,
  assertKey,
  valuesAt,
  equalValues,
  compareFilter
} = require('./values');
const {
  QUERY_OPS,
  isFieldCommand,
  isLogicCommand,
  isServerDate,
  isCloudRegExp,
  isAggOp,
  isQueryStyleAgg,
  FieldCommand
} = require('./commands');

function rejectOperatorObject(value, label) {
  if (Array.isArray(value)) {
    for (const item of value) rejectOperatorObject(item, label);
    return;
  }
  if (!isPlainObject(value)) return;
  for (const key of Object.keys(value)) {
    if (key.startsWith('$')) {
      throw new LocalDatabaseError(`未实现查询运算符 ${key}，已拒绝执行，避免${label}`);
    }
    rejectOperatorObject(value[key], label);
  }
}

function compileRegExp(expected) {
  if (expected instanceof RegExp) {
    if (expected.source.length === 0 || expected.source.length > 256) {
      throw new LocalDatabaseError('正则长度无效，已拒绝执行');
    }
    if (expected.flags.includes('g')) throw new LocalDatabaseError('查询正则不支持 g 标记');
    return new RegExp(expected.source, expected.flags);
  }
  if (isCloudRegExp(expected)) return new RegExp(expected.regexp.source, expected.regexp.flags);
  return null;
}

function matchesRegex(value, regexp) {
  if (typeof value === 'string') {
    regexp.lastIndex = 0;
    return regexp.test(value);
  }
  if (Array.isArray(value)) return value.some((item) => matchesRegex(item, regexp));
  return false;
}

function contained(value, expected) {
  if (equalValues(value, expected)) return true;
  if (Array.isArray(value) && !Array.isArray(expected)) {
    return value.some((item) => equalValues(item, expected));
  }
  return false;
}

function inList(value, list) {
  if (list.some((item) => equalValues(value, item))) return true;
  if (Array.isArray(value)) return value.some((item) => list.some((candidate) => equalValues(item, candidate)));
  return false;
}

function compareOp(op, left, right) {
  const diff = compareFilter(left, right);
  if (diff == null) return false;
  if (op === 'gt') return diff > 0;
  if (op === 'gte') return diff >= 0;
  if (op === 'lt') return diff < 0;
  if (op === 'lte') return diff <= 0;
  throw new LocalDatabaseError(`未实现比较运算符 ${op}`);
}

function matchCommand(doc, path, command) {
  if (command.op === 'chain') return command.parts.every((part) => matchCommand(doc, path, part));
  if (!QUERY_OPS.has(command.op)) {
    throw new LocalDatabaseError(`查询不能使用 ${command.op}，已拒绝执行`);
  }
  const values = valuesAt(doc, path);
  const missing = values.length === 0;
  if (command.op === 'exists') return command.operand === true ? !missing : missing;
  if (command.op === 'eq') {
    if (command.operand === null) return missing || values.some((value) => value === null);
    rejectOperatorObject(command.operand, '把运算符当成普通值比较');
    return values.some((value) => contained(value, command.operand));
  }
  if (command.op === 'neq') return !matchCommand(doc, path, new FieldCommand('eq', command.operand));
  if (command.op === 'in' || command.op === 'nin') {
    rejectOperatorObject(command.operand, '把运算符当成 in 的候选值');
    const hit = values.some((value) => inList(value, command.operand));
    return command.op === 'in' ? hit : !hit;
  }
  return values.some((value) => compareOp(command.op, value, command.operand));
}

function matchField(doc, path, expected) {
  if (isServerDate(expected)) throw new LocalDatabaseError('serverDate 不能用于查询条件');
  if (isLogicCommand(expected)) {
    throw new LocalDatabaseError('逻辑条件要放在 where 顶层或 $and / $or 里，不能当作字段值忽略');
  }
  if (isAggOp(expected)) {
    if (!isQueryStyleAgg(expected)) {
      throw new LocalDatabaseError('match 里的聚合表达式不能当作普通值，已拒绝执行');
    }
    return matchCommand(doc, path, new FieldCommand(expected.op, expected.args[0]));
  }
  if (isFieldCommand(expected)) return matchCommand(doc, path, expected);
  const regexp = compileRegExp(expected);
  if (regexp) return valuesAt(doc, path).some((value) => matchesRegex(value, regexp));
  if (isPlainObject(expected)) rejectOperatorObject(expected, '把运算符当成普通值比较');
  if (expected === null) {
    const values = valuesAt(doc, path);
    return values.length === 0 || values.some((value) => value === null);
  }
  return valuesAt(doc, path).some((value) => contained(value, expected));
}

function matchQuery(doc, query) {
  if (isLogicCommand(query)) {
    if (query.op === 'and') return query.items.every((item) => matchQuery(doc, item));
    if (query.op === 'or') return query.items.some((item) => matchQuery(doc, item));
    throw new LocalDatabaseError(`未实现逻辑运算符 ${query.op}`);
  }
  if (!isPlainObject(query)) throw new LocalDatabaseError('查询条件必须是对象或 _.and / _.or');
  for (const key of Object.keys(query)) {
    if (key === '$and' || key === '$or') {
      const items = query[key];
      if (!Array.isArray(items) || items.length === 0) {
        throw new LocalDatabaseError(`${key} 需要非空条件数组`);
      }
      const matched = items.map((item) => matchQuery(doc, item));
      if (key === '$and' ? matched.some((item) => !item) : matched.every((item) => !item)) return false;
      continue;
    }
    if (key.startsWith('$')) {
      throw new LocalDatabaseError(`未实现查询运算符 ${key}，已拒绝执行，避免条件被忽略`);
    }
    assertKey(key);
    if (!matchField(doc, key, query[key])) return false;
  }
  return true;
}

module.exports = {
  matchQuery,
  rejectOperatorObject
};
