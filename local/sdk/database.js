'use strict';

const { LocalDatabaseError, expose } = require('./errors');
const {
  isPlainObject,
  assertKey,
  pathParts,
  getPath,
  compareSort,
  serialize,
  revive,
  cloneData
} = require('./values');
const {
  UPDATE_OPS,
  QUERY_OPS,
  isFieldCommand,
  isLogicCommand,
  isServerDate,
  isAggOp,
  isCloudRegExp,
  createCommands
} = require('./commands');
const { matchQuery } = require('./match');
const { runPipeline } = require('./aggregate');
const { readRegularFile, atomicWrite } = require('./fsutil');

const DEFAULT_LIMIT = 100;
const MAX_LIMIT = 1000;
const MAX_AGGREGATE = 100000;

function validateCollectionName(name) {
  if (typeof name !== 'string' || !/^[A-Za-z][A-Za-z0-9_-]{0,63}$/.test(name)) {
    throw new LocalDatabaseError('集合名称无效');
  }
  return name;
}

function missingCollection(name) {
  return new LocalDatabaseError(
    `database collection not exist: ${name} (DATABASE_COLLECTION_NOT_EXIST)`,
    -502005,
    'COLLECTION_NOT_EXIST'
  );
}

function requirePlainData(options, label) {
  if (!isPlainObject(options) || !Object.prototype.hasOwnProperty.call(options, 'data')) {
    throw new LocalDatabaseError(`${label} 需要 { data }`);
  }
  return options.data;
}

function resolveWrite(value, seen) {
  if (isServerDate(value)) return new Date(Date.now() + value.offset);
  if (value instanceof Date) return new Date(value.getTime());
  if (isFieldCommand(value) || isLogicCommand(value) || isAggOp(value) || isCloudRegExp(value)) return value;
  if (Array.isArray(value)) {
    if (seen.has(value)) throw new LocalDatabaseError('文档含有循环引用');
    seen.add(value);
    return value.map((item) => resolveWrite(item, seen));
  }
  if (isPlainObject(value)) {
    if (seen.has(value)) throw new LocalDatabaseError('文档含有循环引用');
    seen.add(value);
    const output = {};
    for (const key of Object.keys(value)) {
      assertKey(key);
      if (value[key] === undefined) continue;
      output[key] = resolveWrite(value[key], seen);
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

function assertStored(value) {
  serialize(value);
  return value;
}

function pushItems(operand) {
  const resolved = resolveWrite(operand, new Set());
  if (isPlainObject(resolved) && Object.prototype.hasOwnProperty.call(resolved, 'each')) {
    const keys = Object.keys(resolved);
    if (keys.some((key) => key !== 'each' && key !== 'position' && key !== 'slice')) {
      throw new LocalDatabaseError('push 选项只接受 each、position、slice');
    }
    if (!Array.isArray(resolved.each)) throw new LocalDatabaseError('push.each 需要数组');
    if (resolved.position != null || resolved.slice != null) {
      throw new LocalDatabaseError('本地 push 未实现 position 和 slice，已拒绝写入');
    }
    return resolved.each;
  }
  if (isFieldCommand(resolved) || isLogicCommand(resolved) || isAggOp(resolved)) {
    throw new LocalDatabaseError('push 不能写入查询指令');
  }
  return [resolved];
}

function applyOperator(doc, key, command) {
  if (!UPDATE_OPS.has(command.op)) {
    throw new LocalDatabaseError(`更新不能使用 ${command.op}，已拒绝写入`);
  }
  if (command.op === 'remove') {
    delete doc[key];
    return;
  }
  if (command.op === 'set') {
    const value = resolveWrite(command.operand, new Set());
    if (isFieldCommand(value) || isLogicCommand(value) || isAggOp(value)) {
      throw new LocalDatabaseError('set 的值不能是指令');
    }
    doc[key] = assertStored(value);
    return;
  }
  if (command.op === 'inc' || command.op === 'mul') {
    const current = Object.prototype.hasOwnProperty.call(doc, key) ? doc[key] : 0;
    if (typeof current !== 'number' || !Number.isFinite(current)) {
      throw new LocalDatabaseError(`${command.op} 的当前值不是数字，已拒绝写入`);
    }
    doc[key] = command.op === 'inc' ? current + command.operand : current * command.operand;
    return;
  }
  const current = Object.prototype.hasOwnProperty.call(doc, key) ? doc[key] : [];
  if (!Array.isArray(current)) throw new LocalDatabaseError(`${command.op} 的当前值不是数组，已拒绝写入`);
  if (command.op === 'push') {
    doc[key] = current.concat(pushItems(command.operand).map((item) => assertStored(item)));
    return;
  }
  const needle = resolveWrite(command.operand, new Set());
  if (isFieldCommand(needle) || isLogicCommand(needle) || isAggOp(needle)) {
    throw new LocalDatabaseError(`${command.op} 不能使用查询指令，已拒绝写入`);
  }
  if (command.op === 'pull') {
    doc[key] = current.filter((item) => !equalItem(item, needle));
    return;
  }
  if (!current.some((item) => equalItem(item, needle))) {
    doc[key] = current.concat([assertStored(needle)]);
  }
}

function equalItem(left, right) {
  const { equalValues } = require('./values');
  return equalValues(left, right);
}

function applyKey(doc, key, raw) {
  assertKey(key);
  if (key.startsWith('$')) throw new LocalDatabaseError(`未实现更新写法 ${key}，已拒绝写入`);
  if (isFieldCommand(raw)) {
    applyOperator(doc, key, raw);
    return;
  }
  if (isLogicCommand(raw) || isAggOp(raw) || isCloudRegExp(raw)) {
    throw new LocalDatabaseError('更新值不能是查询条件');
  }
  doc[key] = assertStored(resolveWrite(raw, new Set()));
}

function applyPatch(doc, data) {
  if (!isPlainObject(data)) throw new LocalDatabaseError('更新内容必须是对象');
  const keys = Object.keys(data);
  if (keys.length === 0) throw new LocalDatabaseError('更新内容不能为空');
  for (const key of keys) {
    if (key === '_id') throw new LocalDatabaseError('不能修改 _id');
    if (data[key] === undefined) throw new LocalDatabaseError('更新不能使用 undefined，删除字段请用 command.remove()');
    if (key.includes('.')) {
      applyDotted(doc, key, data[key]);
    } else {
      applyKey(doc, key, data[key]);
    }
  }
}

function applyDotted(doc, path, raw) {
  const parts = pathParts(path);
  let node = doc;
  for (let index = 0; index < parts.length - 1; index += 1) {
    const part = parts[index];
    if (Array.isArray(node)) throw new LocalDatabaseError('不支持按点路径写入数组元素，已拒绝写入');
    const missing = !Object.prototype.hasOwnProperty.call(node, part) || node[part] == null;
    if (missing) {
      if (isFieldCommand(raw) && raw.op === 'remove') return;
      node[part] = {};
    }
    if (!isPlainObject(node[part])) throw new LocalDatabaseError('点路径中间不是对象，已拒绝写入');
    node = node[part];
  }
  applyKey(node, parts[parts.length - 1], raw);
}

function projectDoc(doc, spec) {
  if (!isPlainObject(spec) || Object.keys(spec).length === 0) {
    throw new LocalDatabaseError('field 不能为空');
  }
  const flags = {};
  for (const key of Object.keys(spec)) {
    assertKey(key);
    if (key.includes('.')) throw new LocalDatabaseError('本地 field 暂不支持点路径，已拒绝返回整份文档');
    const value = spec[key];
    if (value === true || value === 1) flags[key] = true;
    else if (value === false || value === 0) flags[key] = false;
    else throw new LocalDatabaseError('field 只能是 true 或 false');
  }
  const names = Object.keys(flags).filter((key) => key !== '_id');
  const include = names.filter((key) => flags[key] === true);
  const exclude = names.filter((key) => flags[key] === false);
  if (include.length > 0 && exclude.length > 0) {
    throw new LocalDatabaseError('field 不能同时保留和排除字段');
  }
  if (include.length > 0) {
    const output = {};
    if (flags._id !== false) output._id = doc._id;
    for (const key of include) {
      if (Object.prototype.hasOwnProperty.call(doc, key)) output[key] = cloneData(doc[key]);
    }
    return output;
  }
  const output = cloneData(doc);
  if (flags._id === false) delete output._id;
  for (const key of exclude) delete output[key];
  return output;
}

function sortDocs(docs, orders) {
  if (orders.length === 0) return docs.slice();
  return docs.map((doc, index) => ({ doc, index })).sort((left, right) => {
    for (const [field, direction] of orders) {
      const diff = compareSort(getPath(left.doc, field), getPath(right.doc, field));
      if (diff !== 0) return direction === 'asc' ? diff : -diff;
    }
    return left.index - right.index;
  }).map((item) => item.doc);
}

class DocumentRef {
  constructor(database, name, id, fieldSpec) {
    this.database = database;
    this.name = name;
    this.id = id;
    this.fieldSpec = fieldSpec || null;
  }

  field(spec) {
    if (this.fieldSpec) throw new LocalDatabaseError('不能重复 field');
    return expose(new DocumentRef(this.database, this.name, this.id, spec), 'document');
  }

  get() {
    return this.database.store.enqueue(() => this.database.store.getDoc(this.name, this.id, this.fieldSpec));
  }

  update(options) {
    return this.database.store.enqueue(() => {
      this.database.store.updateDoc(this.name, this.id, requirePlainData(options, 'update'));
      return { stats: { updated: 1 }, errMsg: 'document.update:ok' };
    });
  }

  set(options) {
    return this.database.store.enqueue(() => this.database.store.setDoc(
      this.name,
      this.id,
      requirePlainData(options, 'set'),
      this.database.getContext()
    ));
  }

  remove() {
    return this.database.store.enqueue(() => this.database.store.removeDoc(this.name, this.id));
  }
}

class Query {
  constructor(database, name, state) {
    this.database = database;
    this.name = name;
    this.state = state;
  }

  where(condition) {
    if (this.state.where !== undefined) throw new LocalDatabaseError('不能重复 where，请用 _.and 组合条件');
    return this._copy({ where: condition == null ? {} : condition });
  }

  orderBy(field, direction) {
    if (typeof field !== 'string' || field.length === 0) throw new LocalDatabaseError('orderBy 字段无效');
    if (direction !== 'asc' && direction !== 'desc') throw new LocalDatabaseError('orderBy 只接受 asc 或 desc');
    pathParts(field);
    return this._copy({ orders: this.state.orders.concat([[field, direction]]) });
  }

  skip(count) {
    if (!Number.isInteger(count) || count < 0 || count > 1000000) {
      throw new LocalDatabaseError('skip 必须是 0 到 1000000 的整数');
    }
    return this._copy({ skip: count });
  }

  limit(count) {
    if (!Number.isInteger(count) || count < 0 || count > MAX_LIMIT) {
      throw new LocalDatabaseError(`limit 必须是 0 到 ${MAX_LIMIT} 的整数，本地不会悄悄截断`);
    }
    return this._copy({ limit: count });
  }

  field(spec) {
    if (this.state.field) throw new LocalDatabaseError('不能重复 field');
    return this._copy({ field: spec });
  }

  get() {
    return this.database.store.enqueue(() => this.database.store.query(this.name, this.state));
  }

  count() {
    return this.database.store.enqueue(() => this.database.store.count(this.name, this.state.where));
  }

  update(options) {
    if (this.state.where === undefined) {
      throw new LocalDatabaseError('禁止不带 where 更新整表');
    }
    const data = requirePlainData(options, 'update');
    return this.database.store.enqueue(() => this.database.store.updateWhere(this.name, this.state.where, data));
  }

  remove() {
    if (this.state.where === undefined) {
      throw new LocalDatabaseError('禁止不带 where 删除整表');
    }
    return this.database.store.enqueue(() => this.database.store.removeWhere(this.name, this.state.where));
  }

  _copy(patch) {
    return expose(new Query(this.database, this.name, { ...this.state, ...patch }), 'query');
  }
}

class Collection extends Query {
  constructor(database, name) {
    super(database, name, { where: undefined, orders: [], skip: 0, limit: null, field: null });
  }

  doc(id) {
    if (typeof id !== 'string' || id.length === 0 || id.length > 128 || id.includes('\0')) {
      throw new LocalDatabaseError('文档 _id 无效');
    }
    return expose(new DocumentRef(this.database, this.name, id), 'document');
  }

  add(options) {
    const data = requirePlainData(options, 'add');
    return this.database.store.enqueue(() => this.database.store.addDocs(this.name, data, this.database.getContext()));
  }

  aggregate() {
    return expose(new Pipeline(this.database, this.name, []), 'aggregate');
  }
}

class Pipeline {
  constructor(database, name, stages) {
    this.database = database;
    this.name = name;
    this.stages = stages;
  }

  match(query) {
    if (query == null) throw new LocalDatabaseError('match 需要条件');
    return this._next({ type: 'match', query });
  }

  group(spec) {
    return this._next({ type: 'group', spec });
  }

  sort(spec) {
    return this._next({ type: 'sort', spec });
  }

  skip(count) {
    if (!Number.isInteger(count) || count < 0 || count > 1000000) {
      throw new LocalDatabaseError('聚合 skip 必须是 0 到 1000000 的整数');
    }
    return this._next({ type: 'skip', n: count });
  }

  limit(count) {
    if (!Number.isInteger(count) || count < 0 || count > MAX_AGGREGATE) {
      throw new LocalDatabaseError(`聚合 limit 必须是 0 到 ${MAX_AGGREGATE} 的整数`);
    }
    return this._next({ type: 'limit', n: count });
  }

  count(field) {
    if (typeof field !== 'string' || !/^[A-Za-z_][A-Za-z0-9_]{0,63}$/.test(field)) {
      throw new LocalDatabaseError('聚合 count 的字段名无效');
    }
    return this._next({ type: 'count', field });
  }

  end() {
    return this.database.store.enqueue(() => {
      const rows = this.database.store.readAll(this.name);
      const list = runPipeline(rows, this.stages);
      if (list.length > MAX_AGGREGATE) {
        throw new LocalDatabaseError('聚合结果超过本地上限，已拒绝截断返回');
      }
      return { list, errMsg: 'aggregate.end:ok' };
    });
  }

  _next(stage) {
    return expose(new Pipeline(this.database, this.name, this.stages.concat([stage])), 'aggregate');
  }
}

class DocumentStore {
  constructor(file) {
    this.file = file;
    this.collections = loadCollections(file);
    this.chain = Promise.resolve();
  }

  enqueue(work) {
    const run = this.chain.then(work);
    this.chain = run.then(() => undefined, () => undefined);
    return run;
  }

  snapshot() {
    return JSON.stringify({ version: 1, collections: serialize(this.collections) });
  }

  restore(text) {
    this.collections = revive(JSON.parse(text).collections);
  }

  mutate(work) {
    const snapshot = this.snapshot();
    try {
      const result = work();
      atomicWrite(this.file, this.snapshot());
      return result;
    } catch (error) {
      this.restore(snapshot);
      throw error;
    }
  }

  ensure(name, create) {
    const current = this.collections[name];
    if (!current || current.exists !== true) {
      if (!create) throw missingCollection(name);
      this.collections[name] = { exists: true, order: [], docs: {} };
    }
    return this.collections[name];
  }

  createCollection(name) {
    validateCollectionName(name);
    return this.mutate(() => {
      if (this.collections[name] && this.collections[name].exists === true) {
        throw new LocalDatabaseError(`collection already exists: ${name}`, -501001, 'COLLECTION_EXISTS');
      }
      this.collections[name] = { exists: true, order: [], docs: {} };
      return { errMsg: 'createCollection:ok' };
    });
  }

  readAll(name) {
    const collection = this.collections[name];
    if (!collection || collection.exists !== true) throw missingCollection(name);
    return collection.order.map((id) => collection.docs[id]);
  }

  matched(name, where) {
    const rows = this.readAll(name);
    if (where === undefined) return rows;
    return rows.filter((doc) => matchQuery(doc, where));
  }

  query(name, state) {
    let rows = sortDocs(this.matched(name, state.where), state.orders);
    const skip = state.skip || 0;
    const limit = state.limit == null ? DEFAULT_LIMIT : state.limit;
    rows = rows.slice(skip, skip + limit);
    if (state.field) rows = rows.map((doc) => projectDoc(doc, state.field));
    else rows = rows.map((doc) => cloneData(doc));
    return { data: rows, errMsg: 'collection.get:ok' };
  }

  count(name, where) {
    return { total: this.matched(name, where).length, errMsg: 'collection.count:ok' };
  }

  getDoc(name, id, fieldSpec) {
    const collection = this.collections[name];
    if (!collection || collection.exists !== true) throw missingCollection(name);
    const doc = collection.docs[id];
    if (!doc) {
      throw new LocalDatabaseError(
        `document.get:fail document with _id ${id} does not exist`,
        -1,
        'DOCUMENT_NOT_EXIST'
      );
    }
    return { data: fieldSpec ? projectDoc(doc, fieldSpec) : cloneData(doc), errMsg: 'document.get:ok' };
  }

  addDocs(name, data, context) {
    const rows = Array.isArray(data) ? data : [data];
    if (rows.length === 0 || rows.length > MAX_LIMIT) {
      throw new LocalDatabaseError(`单次新增必须是 1 到 ${MAX_LIMIT} 条，本地不会只写入一部分`);
    }
    const prepared = rows.map((row, index) => prepareInsert(row, index, context));
    const seen = new Set();
    for (const row of prepared) {
      if (seen.has(row._id)) throw new LocalDatabaseError(`文档 _id 重复：${row._id}`);
      seen.add(row._id);
    }
    return this.mutate(() => {
      const collection = this.ensure(name, true);
      for (const row of prepared) {
        if (collection.docs[row._id]) throw new LocalDatabaseError(`文档 _id 已存在：${row._id}`);
      }
      for (const row of prepared) {
        collection.docs[row._id] = row;
        collection.order.push(row._id);
      }
      if (Array.isArray(data)) return { _ids: prepared.map((row) => row._id), errMsg: 'collection.add:ok' };
      return { _id: prepared[0]._id, errMsg: 'collection.add:ok' };
    });
  }

  updateDoc(name, id, data) {
    this.mutate(() => {
      const collection = this.ensure(name, false);
      if (!collection.docs[id]) {
        throw new LocalDatabaseError(`document.update:fail document with _id ${id} does not exist`, -1, 'DOCUMENT_NOT_EXIST');
      }
      applyPatch(collection.docs[id], data);
    });
  }

  setDoc(name, id, data, context) {
    if (!isPlainObject(data)) throw new LocalDatabaseError('set 的 data 必须是对象');
    if (Array.isArray(data)) throw new LocalDatabaseError('set 不接受数组');
    return this.mutate(() => {
      const collection = this.ensure(name, true);
      const existed = Boolean(collection.docs[id]);
      const next = { _id: id };
      const resolved = resolveWrite(data, new Set());
      for (const key of Object.keys(resolved)) {
        if (key === '_id') {
          if (resolved[key] !== id) throw new LocalDatabaseError('set 不能改成另一个 _id');
          continue;
        }
        if (isFieldCommand(resolved[key]) || isLogicCommand(resolved[key]) || isAggOp(resolved[key])) {
          throw new LocalDatabaseError('set 会整份覆盖，不接受更新指令。请用 update');
        }
        next[key] = assertStored(resolved[key]);
      }
      if (!existed && context && context.openid && !Object.prototype.hasOwnProperty.call(next, '_openid')) {
        next._openid = context.openid;
      }
      collection.docs[id] = next;
      if (!existed) collection.order.push(id);
      return {
        _id: id,
        stats: { updated: existed ? 1 : 0, created: existed ? 0 : 1 },
        errMsg: 'document.set:ok'
      };
    });
  }

  removeDoc(name, id) {
    return this.mutate(() => {
      const collection = this.ensure(name, false);
      if (!collection.docs[id]) return { stats: { removed: 0 }, errMsg: 'document.remove:ok' };
      delete collection.docs[id];
      collection.order = collection.order.filter((item) => item !== id);
      return { stats: { removed: 1 }, errMsg: 'document.remove:ok' };
    });
  }

  updateWhere(name, where, data) {
    return this.mutate(() => {
      const rows = this.matched(name, where);
      if (rows.length > MAX_LIMIT) {
        throw new LocalDatabaseError(`单次最多更新 ${MAX_LIMIT} 条，请分批。本地不会只改一部分`, -1, 'LOCAL_LIMIT');
      }
      for (const row of rows) applyPatch(row, data);
      return { stats: { updated: rows.length }, errMsg: 'collection.update:ok' };
    });
  }

  removeWhere(name, where) {
    return this.mutate(() => {
      const rows = this.matched(name, where);
      if (rows.length > MAX_LIMIT) {
        throw new LocalDatabaseError(`单次最多删除 ${MAX_LIMIT} 条，请分批。本地不会只删一部分`, -1, 'LOCAL_LIMIT');
      }
      const collection = this.ensure(name, false);
      const ids = new Set(rows.map((row) => row._id));
      for (const id of ids) delete collection.docs[id];
      collection.order = collection.order.filter((id) => !ids.has(id));
      return { stats: { removed: ids.size }, errMsg: 'collection.remove:ok' };
    });
  }
}

function prepareInsert(row, index, context) {
  if (!isPlainObject(row)) throw new LocalDatabaseError(`第 ${index + 1} 条新增数据必须是对象`);
  const resolved = resolveWrite(row, new Set());
  for (const key of Object.keys(resolved)) {
    if (isFieldCommand(resolved[key]) || isLogicCommand(resolved[key]) || isAggOp(resolved[key]) || isCloudRegExp(resolved[key])) {
      throw new LocalDatabaseError('新增文档不能包含查询或更新指令');
    }
  }
  let id = resolved._id;
  if (id == null) id = require('node:crypto').randomBytes(16).toString('hex');
  if (typeof id !== 'string' || id.length === 0 || id.length > 128 || id.includes('\0')) {
    throw new LocalDatabaseError('文档 _id 无效');
  }
  const doc = { ...resolved, _id: id };
  if (context && context.openid && !Object.prototype.hasOwnProperty.call(row, '_openid')) {
    doc._openid = context.openid;
  }
  return assertStored(doc);
}

function loadCollections(file) {
  const bytes = readRegularFile(file);
  if (bytes == null) return {};
  const text = bytes.toString('utf8');
  if (text.trim() === '') throw new LocalDatabaseError('本地数据库文件是空的，没有覆盖它');
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    throw new LocalDatabaseError('本地数据库文件损坏，没有覆盖它');
  }
  if (!parsed || parsed.version !== 1 || !isPlainObject(parsed.collections)) {
    throw new LocalDatabaseError('本地数据库文件版本无法识别，没有覆盖它');
  }
  const collections = revive(parsed.collections);
  for (const name of Object.keys(collections)) {
    validateCollectionName(name);
    const collection = collections[name];
    if (!collection || collection.exists !== true || !Array.isArray(collection.order) || !isPlainObject(collection.docs)) {
      throw new LocalDatabaseError('本地数据库文件结构无法识别，没有覆盖它');
    }
    if (collection.order.length !== Object.keys(collection.docs).length) {
      throw new LocalDatabaseError('本地数据库文件的文档索引不一致，没有覆盖它');
    }
    for (const id of collection.order) {
      if (!collection.docs[id] || collection.docs[id]._id !== id) {
        throw new LocalDatabaseError('本地数据库文件的文档索引不一致，没有覆盖它');
      }
    }
  }
  return collections;
}

function createDatabase(file, getContext) {
  const store = new DocumentStore(file);
  const commands = createCommands();
  const database = expose(new Database(store, getContext, commands), 'database');
  return { database, store };
}

class Database {
  constructor(store, getContext, commands) {
    this.store = store;
    this.getContext = getContext;
    this.command = commands.command;
    this.RegExp = commands.CloudRegExp;
    this.serverDate = commands.serverDate;
  }

  get Geo() {
    throw new LocalDatabaseError('本地数据库不支持地理位置查询，不会把条件丢掉后继续');
  }

  createCollection(name) {
    return this.store.enqueue(() => this.store.createCollection(name));
  }

  collection(name) {
    return expose(new Collection(this, validateCollectionName(name)), 'collection');
  }
}

module.exports = {
  createDatabase,
  DEFAULT_LIMIT,
  MAX_LIMIT
};
