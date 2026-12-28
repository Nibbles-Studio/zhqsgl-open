'use strict';

// 虚构的微信云数据库。只在本进程内存里读写，不连接云端。

function clone(value) {
  return structuredClone(value);
}

function comparable(value) {
  if (value instanceof Date) return value.getTime();
  return value;
}

function matchValue(actual, expected) {
  if (expected && typeof expected === 'object' && expected.__op) {
    if (expected.__op === 'in') return expected.list.some((item) => item === actual);
    if (expected.__op === 'eq') return actual === expected.value;
    if (expected.__op === 'neq') return actual !== expected.value;
    if (expected.__op === 'gt') return comparable(actual) > comparable(expected.value);
    if (expected.__op === 'gte') return comparable(actual) >= comparable(expected.value);
    if (expected.__op === 'lt') return comparable(actual) < comparable(expected.value);
    if (expected.__op === 'lte') return comparable(actual) <= comparable(expected.value);
    if (expected.__op === 'and') return expected.parts.every((part) => matchValue(actual, part));
    return false;
  }
  return actual === expected;
}

function matches(doc, query) {
  if (query && typeof query === 'object' && query.__op === 'or') {
    return query.list.some((item) => matches(doc, item));
  }
  if (!query || typeof query !== 'object' || Array.isArray(query)) return false;
  return Object.keys(query).every((key) => matchValue(doc[key], query[key]));
}

function comparison(op, value) {
  const node = { __op: op, value };
  node.and = (other) => ({ __op: 'and', parts: [node, other] });
  return node;
}

const aggregate = {
  eq(value) { return comparison('eq', value); },
  neq(value) { return comparison('neq', value); },
  gt(value) { return comparison('gt', value); },
  gte(value) { return comparison('gte', value); },
  lt(value) { return comparison('lt', value); },
  lte(value) { return comparison('lte', value); },
  in(list) { return { __op: 'in', list: Array.isArray(list) ? list.slice() : [] }; },
  and(parts) { return { __op: 'and', parts: Array.isArray(parts) ? parts.slice() : [] }; },
  or(list) { return { __op: 'or', list: Array.isArray(list) ? list.slice() : [] }; },
  sum(value) { return { __op: 'sum', value }; },
  first(value) { return { __op: 'first', value }; },
  avg(value) { return { __op: 'avg', value }; },
  cond(value) { return { __op: 'cond', value }; },
  push(value) { return { __op: 'push', value }; },
  addToSet(value) { return { __op: 'addToSet', value }; },
  size(value) { return { __op: 'size', value }; }
};

function aggregateChain() {
  const chain = {
    match() { return chain; },
    group() { return chain; },
    sort() { return chain; },
    skip() { return chain; },
    limit() { return chain; },
    project() { return chain; },
    lookup() { return chain; },
    unwind() { return chain; },
    replaceRoot() { return chain; },
    addFields() { return chain; },
    count() { return chain; },
    end() { return Promise.resolve({ list: [] }); }
  };
  return chain;
}

function createMemoryCloud() {
  const tables = new Map();
  const journal = [];
  let sequence = 1;
  const state = {
    initCount: 0,
    openid: '',
    source: 'wx_client',
    now: null
  };

  function tableOf(name) {
    if (!tables.has(name)) tables.set(name, new Map());
    return tables.get(name);
  }

  function write(kind, collection, id) {
    journal.push({ kind, collection, id });
  }

  const command = {
    eq(value) { return comparison('eq', value); },
    neq(value) { return comparison('neq', value); },
    gt(value) { return comparison('gt', value); },
    gte(value) { return comparison('gte', value); },
    lt(value) { return comparison('lt', value); },
    lte(value) { return comparison('lte', value); },
    in(list) { return { __op: 'in', list: Array.isArray(list) ? list.slice() : [] }; },
    or(list) { return { __op: 'or', list: Array.isArray(list) ? list.slice() : [] }; },
    and(parts) { return { __op: 'and', parts: Array.isArray(parts) ? parts.slice() : [] }; },
    exists(flag) { return { __op: 'exists', flag: flag !== false }; },
    remove() { return { __op: 'remove' }; },
    aggregate
  };

  function queryApi(name, query) {
    const table = tableOf(name);
    let limit = Infinity;
    const api = {
      limit(count) {
        limit = count;
        return api;
      },
      field() {
        return api;
      },
      orderBy() {
        return api;
      },
      skip() {
        return api;
      },
      async get() {
        const data = [];
        for (const doc of table.values()) {
          if (!matches(doc, query)) continue;
          data.push(clone(doc));
          if (data.length >= limit) break;
        }
        return { data };
      },
      async count() {
        let total = 0;
        for (const doc of table.values()) {
          if (matches(doc, query)) total += 1;
        }
        return { total };
      },
      async remove() {
        const ids = [];
        for (const doc of table.values()) {
          if (matches(doc, query)) ids.push(doc._id);
        }
        for (const id of ids) {
          table.delete(id);
          write('remove', name, id);
        }
        return { stats: { removed: ids.length } };
      }
    };
    return api;
  }

  function collection(name) {
    const table = tableOf(name);
    return {
      where(query) {
        return queryApi(name, query);
      },
      doc(id) {
        return {
          async get() {
            const doc = table.get(id);
            if (!doc) {
              const error = new Error('document not found');
              error.errCode = -1;
              throw error;
            }
            return { data: clone(doc) };
          },
          async update({ data } = {}) {
            const doc = table.get(id);
            if (!doc) throw new Error('document not found');
            for (const [key, value] of Object.entries(data || {})) {
              if (value && typeof value === 'object' && value.__op === 'remove') delete doc[key];
              else doc[key] = clone(value);
            }
            write('update', name, id);
            return { stats: { updated: 1 } };
          },
          async remove() {
            const removed = table.delete(id);
            if (removed) write('remove', name, id);
            return { stats: { removed: removed ? 1 : 0 } };
          }
        };
      },
      async add({ data } = {}) {
        const provided = data && typeof data._id === 'string' && data._id;
        const id = provided || ('doc_' + sequence);
        if (!provided) sequence += 1;
        const doc = clone(data || {});
        doc._id = id;
        table.set(id, doc);
        write('add', name, id);
        return { _id: id };
      },
      aggregate() {
        return aggregateChain();
      }
    };
  }

  const databaseApi = {
    command,
    collection,
    serverDate() {
      return new Date();
    }
  };

  return {
    DYNAMIC_CURRENT_ENV: 'security-integration',
    state,
    init() {
      state.initCount += 1;
    },
    database() {
      return databaseApi;
    },
    getWXContext() {
      return { OPENID: state.openid, SOURCE: state.source };
    },
    async deleteFile({ fileList } = {}) {
      return { fileList: (fileList || []).map((fileID) => ({ fileID, status: 0 })) };
    },
    async uploadFile() {
      return { fileID: 'cloud://fixture/template' };
    },
    async getTempFileURL({ fileList } = {}) {
      return {
        fileList: (fileList || []).map((fileID) => ({
          fileID,
          tempFileURL: 'https://example.test/template',
          status: 0
        }))
      };
    },
    async downloadFile() {
      return { fileContent: Buffer.alloc(0) };
    },
    async callFunction() {
      return { result: { success: false, code: 'FORBIDDEN', message: '未连接云端' } };
    },
    now() {
      return state.now == null ? Date.now() : state.now;
    },
    setOpenId(value) {
      state.openid = value;
    },
    mark() {
      return journal.length;
    },
    journalSince(mark) {
      return journal.slice(mark).map((entry) => ({ ...entry }));
    },
    snapshot() {
      const picture = {};
      for (const [name, table] of tables) {
        picture[name] = [...table.values()].map((doc) => clone(doc));
      }
      return picture;
    },
    async importDocs(name, docs) {
      for (const doc of docs) {
        await collection(name).add({ data: doc });
      }
    }
  };
}

module.exports = {
  createMemoryCloud
};
