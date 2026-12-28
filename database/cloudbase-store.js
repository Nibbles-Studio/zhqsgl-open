'use strict';

const { ADMIN_ACL } = require('./schema');
const { InitError, scrub } = require('./init-lib');

// 只在真实 --apply 时加载。管理端 SDK 与小程序依赖分开，本文件不引用 wx-server-sdk。
// 接口对照 docs.cloudbase.net 管理端 Node SDK（文档型数据库、安全规则）和 node-sdk 数据库文档：
// - @cloudbase/manager-node 的 init({ secretId, secretKey, envId })
// - database.createCollectionIfNotExists / createCollection / checkCollectionExists
// - database.checkIndexExists(collection, indexName)
// - database.updateCollection(collection, { CreateIndexes })，不能和 DropIndexes 一起传
// - 已存在的索引若再次传入会被先删后建，所以先 checkIndexExists，存在则跳过
// - commonService().call({ Action: 'ModifySafeRule', Param: { CollectionName, EnvId, AclTag } })
// - @cloudbase/node-sdk 的 init({ env, secretId, secretKey })
// - db.collection(name).add(文档) 直接传文档，不要套小程序云函数那种 { data } 包裹
// - where().limit().get() 的结果在 data 数组

function loadManagerSdk() {
  try {
    return require('@cloudbase/manager-node');
  } catch (error) {
    throw new InitError(
      'SDK_MISSING',
      '管理机未安装 @cloudbase/manager-node。不要把它装进小程序依赖。没有写入数据。'
    );
  }
}

function loadDataSdk() {
  try {
    return require('@cloudbase/node-sdk');
  } catch (error) {
    throw new InitError(
      'SDK_MISSING',
      '管理机未安装 @cloudbase/node-sdk。文档读写使用它，权限和索引使用管理端 SDK。没有写入数据。'
    );
  }
}

function openManager(CloudBase, config) {
  if (CloudBase && typeof CloudBase.init === 'function') {
    return CloudBase.init(config);
  }
  if (typeof CloudBase === 'function') {
    return new CloudBase(config);
  }
  throw new InitError('SDK_MISSING', '@cloudbase/manager-node 没有可用的 init。没有写入数据。');
}

function openDataApp(imported, config) {
  const sdk = imported && imported.default && typeof imported.default.init === 'function'
    ? imported.default
    : imported;
  if (!sdk || typeof sdk.init !== 'function') {
    throw new InitError('SDK_MISSING', '@cloudbase/node-sdk 没有可用的 init。没有写入数据。');
  }
  return sdk.init(config);
}

function readList(result) {
  if (!result) return [];
  if (Array.isArray(result.data)) return result.data;
  if (Array.isArray(result.list)) return result.list;
  return [];
}

function readId(result) {
  if (!result) return '';
  if (result._id || result.id) return result._id || result.id;
  if (result.data && (result.data._id || result.data.id)) return result.data._id || result.data.id;
  return '';
}

function toManagerIndex(indexSpec) {
  return {
    IndexName: indexSpec.name,
    MgoKeySchema: {
      MgoIsUnique: Boolean(indexSpec.unique),
      MgoIndexKeys: indexSpec.keys.map((key) => ({
        Name: key.field,
        Direction: String(key.direction),
      })),
    },
  };
}

function createCloudBaseStore(options) {
  const envId = options && options.envId;
  const secretId = options && options.credentials && options.credentials.secretId;
  const secretKey = options && options.credentials && options.credentials.secretKey;
  const secrets = [secretId, secretKey, options && options.password];
  if (!envId || !secretId || !secretKey) {
    throw new InitError('CREDENTIALS_MISSING', '真实写入缺少环境 ID 或腾讯云密钥。没有连接云端。');
  }

  const manager = openManager(loadManagerSdk(), {
    secretId,
    secretKey,
    envId,
  });
  const database = manager.database;
  const commonService = typeof manager.commonService === 'function'
    ? manager.commonService()
    : null;
  if (!database || !commonService || typeof commonService.call !== 'function') {
    throw new InitError('SDK_MISSING', '管理端 SDK 缺少 database 或 commonService().call。没有写入数据。');
  }

  const dataApp = openDataApp(loadDataSdk(), {
    env: envId,
    secretId,
    secretKey,
  });
  const db = dataApp && typeof dataApp.database === 'function' ? dataApp.database() : null;
  if (!db || typeof db.collection !== 'function') {
    throw new InitError('SDK_MISSING', '@cloudbase/node-sdk 没有 database().collection。没有写入数据。');
  }

  function fail(code, message, error) {
    const detail = error && error.message ? `：${error.message}` : '';
    throw new InitError(code, scrub(`${message}${detail}`, secrets));
  }

  function missingCollection(error) {
    const message = String(error && (error.message || error.code || error));
    return message.includes('DATABASE_COLLECTION_NOT_EXIST')
      || message.includes('collection not exist')
      || message.includes('-502005')
      || message.includes('ResourceNotFound');
  }

  async function collectionExists(name) {
    if (typeof database.checkCollectionExists !== 'function') return true;
    try {
      const result = await database.checkCollectionExists(name);
      return Boolean(result && result.Exists);
    } catch (error) {
      if (missingCollection(error)) return false;
      fail('INIT_FAILED', `检查集合 ${name} 失败`, error);
    }
  }

  async function queryOne(collectionName, where) {
    if (!(await collectionExists(collectionName))) return null;
    try {
      const result = await db.collection(collectionName).where(where).limit(1).get();
      return readList(result)[0] || null;
    } catch (error) {
      if (missingCollection(error)) return null;
      fail('INIT_FAILED', `读取 ${collectionName} 失败`, error);
    }
  }

  return {
    kind: 'cloudbase',
    async ensureCollection(name) {
      try {
        if (typeof database.createCollectionIfNotExists === 'function') {
          await database.createCollectionIfNotExists(name);
          return { action: 'ensure' };
        }
        const exists = await database.checkCollectionExists(name);
        if (exists && exists.Exists) return { action: 'exists' };
        await database.createCollection(name);
        return { action: 'created' };
      } catch (error) {
        fail('INIT_FAILED', `创建集合 ${name} 失败`, error);
      }
    },
    async findUsersByRole(role) {
      const found = await queryOne('users', { role });
      return found ? [found] : [];
    },
    async findUserByPhone(phone) {
      return queryOne('users', { phone });
    },
    async findRoles() {
      if (!(await collectionExists('roles'))) return [];
      try {
        const result = await db.collection('roles').limit(100).get();
        return readList(result);
      } catch (error) {
        if (missingCollection(error)) return [];
        fail('INIT_FAILED', '读取角色失败', error);
      }
    },
    async findByField(collectionName, field, value) {
      if (!(await collectionExists(collectionName))) return [];
      try {
        const result = await db.collection(collectionName).where({ [field]: value }).limit(20).get();
        return readList(result);
      } catch (error) {
        if (missingCollection(error)) return [];
        fail('INIT_FAILED', `读取 ${collectionName} 失败`, error);
      }
    },
    async insert(collectionName, doc) {
      if (doc && Object.prototype.hasOwnProperty.call(doc, 'password')) {
        throw new InitError('PLAINTEXT_PASSWORD', '拒绝写入 password 明文字段');
      }
      const payload = Object.assign({}, doc);
      delete payload._id;
      try {
        const result = await db.collection(collectionName).add(payload);
        const id = readId(result);
        if (!id) {
          throw new InitError('INIT_FAILED', `写入 ${collectionName} 后没有文档 ID，已中止，不报告成功。`);
        }
        return { _id: id };
      } catch (error) {
        if (error instanceof InitError) throw error;
        fail('INIT_FAILED', `写入 ${collectionName} 失败`, error);
      }
    },
    async ensureIndex(collectionName, indexSpec) {
      try {
        const exists = await database.checkIndexExists(collectionName, indexSpec.name);
        if (exists && exists.Exists) return { action: 'exists' };
        await database.updateCollection(collectionName, {
          CreateIndexes: [toManagerIndex(indexSpec)],
        });
        return { action: 'created' };
      } catch (error) {
        fail('INDEX_FAILED', `创建索引 ${collectionName}.${indexSpec.name} 失败，已中止，不报告成功`, error);
      }
    },
    async setAdminOnly(collectionName) {
      try {
        await commonService.call({
          Action: 'ModifySafeRule',
          Param: {
            CollectionName: collectionName,
            EnvId: envId,
            AclTag: ADMIN_ACL,
          },
        });
        return { action: 'set', acl: ADMIN_ACL };
      } catch (error) {
        fail('INIT_FAILED', `设置 ${collectionName} 为仅管理端可读写失败`, error);
      }
    },
  };
}

module.exports = {
  createCloudBaseStore,
};
