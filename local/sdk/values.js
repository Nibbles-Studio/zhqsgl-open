'use strict';

const { LocalDatabaseError } = require('./errors');

const BANNED_KEYS = new Set(['__proto__', 'prototype', 'constructor']);
const DATE_KEY = '__localDate';

function isPlainObject(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function assertKey(key) {
  if (typeof key !== 'string' || key.length === 0 || key.includes('\0') || BANNED_KEYS.has(key)) {
    throw new LocalDatabaseError('字段名无效');
  }
}

function isIndex(part) {
  return /^(0|[1-9]\d*)$/.test(part);
}

function pathParts(path) {
  if (typeof path !== 'string' || path.length === 0 || path.length > 256) {
    throw new LocalDatabaseError('字段路径无效');
  }
  const parts = path.split('.');
  if (parts.length > 12 || parts.some((part) => part.length === 0 || part.includes('\0') || BANNED_KEYS.has(part))) {
    throw new LocalDatabaseError('字段路径无效');
  }
  return parts;
}

function walk(node, parts, index) {
  if (index === parts.length) return [node];
  if (node == null || typeof node !== 'object' || node instanceof Date) return [];
  const part = parts[index];
  if (Array.isArray(node)) {
    if (isIndex(part)) {
      const position = Number(part);
      if (position >= node.length) return [];
      return walk(node[position], parts, index + 1);
    }
    const found = [];
    for (const element of node) found.push(...walk(element, parts, index));
    return found;
  }
  if (!Object.prototype.hasOwnProperty.call(node, part)) return [];
  return walk(node[part], parts, index + 1);
}

function valuesAt(doc, path) {
  return walk(doc, pathParts(path), 0);
}

function getPath(doc, path) {
  const parts = pathParts(path);
  let current = doc;
  for (const part of parts) {
    if (current == null || typeof current !== 'object' || current instanceof Date) return undefined;
    if (Array.isArray(current)) {
      if (!isIndex(part) || Number(part) >= current.length) return undefined;
      current = current[Number(part)];
      continue;
    }
    if (!Object.prototype.hasOwnProperty.call(current, part)) return undefined;
    current = current[part];
  }
  return current;
}

function timeOf(value) {
  if (value instanceof Date) {
    const time = value.getTime();
    return Number.isNaN(time) ? null : time;
  }
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}/.test(value)) {
    const time = Date.parse(value);
    return Number.isNaN(time) ? null : time;
  }
  return null;
}

function equalValues(left, right) {
  const leftTime = timeOf(left);
  const rightTime = timeOf(right);
  if (leftTime != null && rightTime != null && (left instanceof Date || right instanceof Date)) {
    return leftTime === rightTime;
  }
  if (Array.isArray(left) || Array.isArray(right)) {
    if (!Array.isArray(left) || !Array.isArray(right) || left.length !== right.length) return false;
    return left.every((item, index) => equalValues(item, right[index]));
  }
  if (isPlainObject(left) || isPlainObject(right)) {
    if (!isPlainObject(left) || !isPlainObject(right)) return false;
    const keys = Object.keys(left);
    if (keys.length !== Object.keys(right).length) return false;
    return keys.every((key) => Object.prototype.hasOwnProperty.call(right, key) && equalValues(left[key], right[key]));
  }
  return left === right;
}

function compareFilter(left, right) {
  const leftTime = timeOf(left);
  const rightTime = timeOf(right);
  if (leftTime != null && rightTime != null) return leftTime - rightTime;
  if (typeof left === 'number' && typeof right === 'number') {
    if (!Number.isFinite(left) || !Number.isFinite(right)) return null;
    return left - right;
  }
  if (typeof left === 'string' && typeof right === 'string') {
    if (left === right) return 0;
    return left < right ? -1 : 1;
  }
  return null;
}

function typeRank(value) {
  if (value == null) return 0;
  if (typeof value === 'number') return 1;
  if (typeof value === 'string') return 2;
  if (typeof value === 'boolean') return 3;
  if (value instanceof Date) return 4;
  if (Array.isArray(value)) return 5;
  return 6;
}

function compareSort(left, right) {
  if (left == null && right == null) return 0;
  if (left == null) return -1;
  if (right == null) return 1;
  const ranked = compareFilter(left, right);
  if (ranked != null) return ranked;
  const rank = typeRank(left) - typeRank(right);
  if (rank !== 0) return rank;
  const textLeft = JSON.stringify(left);
  const textRight = JSON.stringify(right);
  if (textLeft === textRight) return 0;
  return textLeft < textRight ? -1 : 1;
}

function isDateMarker(value) {
  return isPlainObject(value)
    && value[DATE_KEY] === true
    && typeof value.iso === 'string'
    && Object.keys(value).length === 2;
}

function serialize(value) {
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) throw new LocalDatabaseError('不能保存无效日期');
    return { [DATE_KEY]: true, iso: value.toISOString() };
  }
  if (Array.isArray(value)) return value.map((item) => serialize(item));
  if (isPlainObject(value)) {
    const output = {};
    for (const key of Object.keys(value)) {
      assertKey(key);
      output[key] = serialize(value[key]);
    }
    return output;
  }
  if (value == null || typeof value === 'string' || typeof value === 'boolean') return value;
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new LocalDatabaseError('不能保存非有限数字');
    return value;
  }
  throw new LocalDatabaseError('文档含有不能保存的类型');
}

function revive(value) {
  if (Array.isArray(value)) return value.map((item) => revive(item));
  if (isDateMarker(value)) {
    const date = new Date(value.iso);
    if (Number.isNaN(date.getTime())) throw new LocalDatabaseError('数据文件里的日期无效，没有覆盖原文件');
    return date;
  }
  if (isPlainObject(value)) {
    const output = {};
    for (const key of Object.keys(value)) {
      assertKey(key);
      output[key] = revive(value[key]);
    }
    return output;
  }
  if (value == null || typeof value === 'string' || typeof value === 'boolean' || typeof value === 'number') {
    return value;
  }
  throw new LocalDatabaseError('数据文件含有不能识别的类型，没有覆盖原文件');
}

function cloneData(value) {
  return revive(serialize(value));
}

module.exports = {
  DATE_KEY,
  isPlainObject,
  assertKey,
  pathParts,
  valuesAt,
  getPath,
  timeOf,
  equalValues,
  compareFilter,
  compareSort,
  serialize,
  revive,
  cloneData
};
