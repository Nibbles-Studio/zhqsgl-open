'use strict';

const { LocalDatabaseError } = require('./errors');
const {
  isPlainObject,
  assertKey,
  getPath,
  equalValues,
  compareFilter,
  compareSort,
  cloneData,
  serialize
} = require('./values');
const { ACCUMULATORS, isAggOp, isServerDate, isFieldCommand, isLogicCommand } = require('./commands');
const { matchQuery } = require('./match');

function evalExpr(doc, expr) {
  if (isAggOp(expr)) return evalAgg(doc, expr);
  if (isServerDate(expr) || isFieldCommand(expr) || isLogicCommand(expr)) {
    throw new LocalDatabaseError('聚合表达式不能使用 serverDate 或查询指令');
  }
  if (typeof expr === 'string' && expr.startsWith('$')) {
    if (expr.startsWith('$$')) throw new LocalDatabaseError('本地聚合未实现系统变量，已拒绝执行');
    const value = getPath(doc, expr.slice(1));
    return value === undefined ? null : value;
  }
  if (Array.isArray(expr)) return expr.map((item) => evalExpr(doc, item));
  if (isPlainObject(expr)) {
    const output = {};
    for (const key of Object.keys(expr)) {
      assertKey(key);
      output[key] = evalExpr(doc, expr[key]);
    }
    return output;
  }
  return expr;
}

function expressionPair(agg) {
  if (agg.args.length === 2) return agg.args;
  if (agg.args.length === 1 && Array.isArray(agg.args[0]) && agg.args[0].length === 2) return agg.args[0];
  throw new LocalDatabaseError(`$.${agg.op} 需要两个操作数，已拒绝把它当成恒真条件`);
}

function evalAgg(doc, agg) {
  if (ACCUMULATORS.has(agg.op)) {
    throw new LocalDatabaseError(`$.${agg.op} 只能写在 group 里`);
  }
  if (agg.op === 'literal') return agg.args[0];
  if (agg.op === 'cond') {
    const spec = agg.args[0];
    return evalExpr(doc, evalExpr(doc, spec.if) ? spec.then : spec.else);
  }
  if (agg.op === 'eq' || agg.op === 'neq' || agg.op === 'gt' || agg.op === 'gte' || agg.op === 'lt' || agg.op === 'lte') {
    const [left, right] = expressionPair(agg).map((item) => evalExpr(doc, item));
    if (agg.op === 'eq') return equalValues(left, right);
    if (agg.op === 'neq') return !equalValues(left, right);
    const diff = compareFilter(left, right);
    if (diff == null) return false;
    if (agg.op === 'gt') return diff > 0;
    if (agg.op === 'gte') return diff >= 0;
    if (agg.op === 'lt') return diff < 0;
    return diff <= 0;
  }
  throw new LocalDatabaseError(`本地聚合未实现 $.${agg.op}，已拒绝执行`);
}

function asNumber(value, op) {
  if (value == null) return 0;
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  throw new LocalDatabaseError(`$.${op} 需要数字或空值，已拒绝把其他类型当成 0`);
}

function accumulate(op, expr, docs) {
  if (op === 'sum' || op === 'avg') {
    let total = 0;
    for (const doc of docs) total += asNumber(evalExpr(doc, expr), op);
    if (op === 'sum') return total;
    return docs.length === 0 ? null : total / docs.length;
  }
  if (op === 'first' || op === 'last') {
    if (docs.length === 0) return null;
    const source = op === 'first' ? docs[0] : docs[docs.length - 1];
    return cloneData(evalExpr(source, expr));
  }
  if (op === 'min' || op === 'max') {
    let best = null;
    let seen = false;
    for (const doc of docs) {
      const value = evalExpr(doc, expr);
      if (value == null) continue;
      if (!seen || (op === 'min' ? compareSort(value, best) < 0 : compareSort(value, best) > 0)) {
        best = value;
        seen = true;
      }
    }
    return seen ? cloneData(best) : null;
  }
  if (op === 'push') return docs.map((doc) => cloneData(evalExpr(doc, expr)));
  if (op === 'addToSet') {
    const items = [];
    for (const doc of docs) {
      const value = evalExpr(doc, expr);
      if (!items.some((item) => equalValues(item, value))) items.push(cloneData(value));
    }
    return items;
  }
  throw new LocalDatabaseError(`本地聚合未实现累计 $.${op}`);
}

function groupKey(doc, idSpec) {
  if (typeof idSpec === 'string' || idSpec == null || typeof idSpec === 'number' || typeof idSpec === 'boolean') {
    const value = evalExpr(doc, idSpec);
    return value === undefined ? null : value;
  }
  if (isPlainObject(idSpec)) {
    const output = {};
    for (const key of Object.keys(idSpec)) {
      assertKey(key);
      output[key] = evalExpr(doc, idSpec[key]);
    }
    return output;
  }
  throw new LocalDatabaseError('group._id 只支持字段路径、字面量或路径对象');
}

function groupDocs(docs, spec) {
  if (!isPlainObject(spec) || !Object.prototype.hasOwnProperty.call(spec, '_id')) {
    throw new LocalDatabaseError('group 需要 _id');
  }
  const accumulators = [];
  for (const key of Object.keys(spec)) {
    if (key === '_id') continue;
    assertKey(key);
    if (!isAggOp(spec[key]) || !ACCUMULATORS.has(spec[key].op)) {
      throw new LocalDatabaseError(`group.${key} 必须是 $.sum、$.first 等累计运算，已拒绝忽略`);
    }
    accumulators.push([key, spec[key]]);
  }
  const order = [];
  const buckets = new Map();
  for (const doc of docs) {
    const keyValue = groupKey(doc, spec._id);
    const keyText = JSON.stringify(serialize(keyValue));
    if (!buckets.has(keyText)) {
      buckets.set(keyText, { key: keyValue, docs: [] });
      order.push(keyText);
    }
    buckets.get(keyText).docs.push(doc);
  }
  return order.map((keyText) => {
    const bucket = buckets.get(keyText);
    const row = { _id: cloneData(bucket.key) };
    for (const [name, agg] of accumulators) {
      row[name] = accumulate(agg.op, agg.args[0], bucket.docs);
    }
    return row;
  });
}

function sortDocs(docs, spec) {
  if (!isPlainObject(spec) || Object.keys(spec).length === 0) {
    throw new LocalDatabaseError('聚合 sort 需要至少一列');
  }
  const fields = Object.keys(spec).map((field) => {
    assertKey(field);
    const direction = spec[field];
    if (direction !== 1 && direction !== -1) {
      throw new LocalDatabaseError('聚合 sort 只接受 1 或 -1');
    }
    return [field, direction];
  });
  return docs.slice().sort((left, right) => {
    for (const [field, direction] of fields) {
      const diff = compareSort(left[field], right[field]);
      if (diff !== 0) return direction === 1 ? diff : -diff;
    }
    return 0;
  });
}

function runPipeline(docs, stages) {
  let list = docs.map((doc) => cloneData(doc));
  for (const stage of stages) {
    if (stage.type === 'match') list = list.filter((doc) => matchQuery(doc, stage.query));
    else if (stage.type === 'group') list = groupDocs(list, stage.spec);
    else if (stage.type === 'sort') list = sortDocs(list, stage.spec);
    else if (stage.type === 'skip') list = list.slice(stage.n);
    else if (stage.type === 'limit') list = list.slice(0, stage.n);
    else if (stage.type === 'count') list = [{ [stage.field]: list.length }];
    else throw new LocalDatabaseError(`本地聚合未实现阶段 ${stage.type}，已拒绝执行`);
  }
  return list;
}

module.exports = {
  runPipeline
};
