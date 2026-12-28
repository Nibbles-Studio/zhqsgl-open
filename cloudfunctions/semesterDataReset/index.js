const cloud = require('wx-server-sdk');

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });

const db = cloud.database();
const command = db.command;
const PAGE_SIZE = 1;
const DELETE_BATCH_SIZE = 10;
const COLLECTIONS_TO_CLEAR = ['inspections', 'rectifications', 'problems'];
const CREATION_TIME_FIELDS = {
  inspection_stu: ['createTime'],
  inspections: ['createdAt', 'createTime'],
  rectifications: ['createdAt', 'createTime'],
  problems: ['createTime']
};
const CONFIRMATION = '删除学期数据';

function parseDateRange(startDate, endDate) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(startDate || '') || !/^\d{4}-\d{2}-\d{2}$/.test(endDate || '') || startDate > endDate) {
    throw new Error('日期范围无效');
  }

  const start = new Date(`${startDate}T00:00:00+08:00`);
  const end = new Date(`${endDate}T23:59:59.999+08:00`);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
    throw new Error('日期范围无效');
  }
  return { start, end };
}

function assertAdmin(actor) {
  if (!actor || actor.role !== 'admin' || !actor._id) {
    throw new Error('仅管理员可以执行学期数据清理');
  }
}

function queryForCollection(name, range) {
  const collection = db.collection(name);
  const fields = CREATION_TIME_FIELDS[name] || [];
  if (fields.length === 1) {
    return collection.where({ [fields[0]]: command.gte(range.start).and(command.lte(range.end)) });
  }
  const start = command.gte(range.start);
  const end = command.lte(range.end);
  return collection.where(command.or([
    { [fields[0]]: start.and(end) },
    { [fields[1]]: start.and(end) }
  ]));
}

async function getCount(name, range) {
  try {
    const query = queryForCollection(name, range);
    const result = await query.count();
    return result.total || 0;
  } catch (error) {
    if (isMissingCollectionError(error)) {
      console.warn(`集合 ${name} 不存在，按 0 条处理`);
      return 0;
    }
    throw error;
  }
}

function isMissingCollectionError(error) {
  const code = String(error && (error.errCode || error.code) || '');
  const message = String(error && error.message || '');
  return code === '-502005' || /DATABASE_COLLECTION_NOT_EXIST|collection not exist/i.test(message);
}

function containsCloudFileId(value) {
  if (typeof value === 'string') return value.startsWith('cloud://');
  if (Array.isArray(value)) return value.some(containsCloudFileId);
  if (value && typeof value === 'object') return Object.values(value).some(containsCloudFileId);
  return false;
}

function collectImageReferences(value, fileIds, externalUrls, hasCloudFileId = false) {
  if (typeof value === 'string') {
    if (value.startsWith('cloud://')) fileIds.add(value);
    else if (!hasCloudFileId && /^https?:\/\//i.test(value)) externalUrls.add(value);
    return;
  }
  if (Array.isArray(value)) {
    value.forEach(item => collectImageReferences(item, fileIds, externalUrls));
    return;
  }
  if (value && typeof value === 'object') {
    const cloudFileAvailable = hasCloudFileId || containsCloudFileId(value);
    Object.keys(value).forEach(key => collectImageReferences(value[key], fileIds, externalUrls, cloudFileAvailable));
  }
}

function collectRecordImages(record, fileIds, externalUrls) {
  ['photos', 'rectificationPhotos', 'images', 'issuePhotos'].forEach(field => {
    if (record[field]) collectImageReferences(record[field], fileIds, externalUrls);
  });
}

async function createPreview(range, name) {
  if (!['inspection_stu', ...COLLECTIONS_TO_CLEAR].includes(name)) {
    throw new Error('待预览集合无效');
  }
  return {
    collection: name,
    count: await getCount(name, range)
  };
}

async function deleteFileBatch(fileIds, result) {
  for (let offset = 0; offset < fileIds.length; offset += DELETE_BATCH_SIZE) {
    const batch = fileIds.slice(offset, offset + DELETE_BATCH_SIZE);
    try {
      const response = await cloud.deleteFile({ fileList: batch });
      const fileResults = response.fileList || [];
      for (const file of fileResults) {
        if (file.status === 0 || file.status === 'success' || (!file.errCode && !file.errMsg)) {
          result.cloudFiles += 1;
        } else {
          result.failedCloudFiles += 1;
        }
      }
      if (fileResults.length < batch.length) result.failedCloudFiles += batch.length - fileResults.length;
    } catch (error) {
      console.error('删除云存储图片失败:', error);
      result.failedCloudFiles += batch.length;
    }
  }
}

async function deleteCollectionBatch(name, range, result, seenFileIds) {
  const query = queryForCollection(name, range);
  let response;
  try {
    response = await query.limit(PAGE_SIZE).get();
  } catch (error) {
    if (isMissingCollectionError(error)) {
      console.warn(`集合 ${name} 不存在，跳过清理`);
      return false;
    }
    throw error;
  }
  const rows = response.data || [];
  if (rows.length === 0) return false;

  const currentFiles = new Set();
  const externalUrls = new Set();
  rows.forEach(row => collectRecordImages(row, currentFiles, externalUrls));
  const filesToDelete = [...currentFiles].filter(fileId => !seenFileIds.has(fileId));
  filesToDelete.forEach(fileId => seenFileIds.add(fileId));
  await deleteFileBatch(filesToDelete, result);

  const ids = rows.map(row => row._id).filter(Boolean);
  for (let offset = 0; offset < ids.length; offset += DELETE_BATCH_SIZE) {
    const batchIds = ids.slice(offset, offset + DELETE_BATCH_SIZE);
    const removeResult = await db.collection(name).where({ _id: command.in(batchIds) }).remove();
    result.deleted[name] += (removeResult.stats && removeResult.stats.removed) || 0;
  }
  return rows.length === PAGE_SIZE;
}

async function executeCleanupBatch(range, name) {
  if (!['inspection_stu', ...COLLECTIONS_TO_CLEAR].includes(name)) {
    throw new Error('待清理集合无效');
  }
  const result = {
    deleted: { [name]: 0, cloudFiles: 0 },
    failedCloudFiles: 0
  };
  const seenFileIds = new Set();
  result.hasMore = await deleteCollectionBatch(name, range, result, seenFileIds);
  result.complete = !result.hasMore;
  return result;
}

exports.main = async (event, context, actor) => {
  try {
    assertAdmin(actor);
    const range = parseDateRange(event.startDate, event.endDate);

    if (event.action === 'preview') {
      return { success: true, data: await createPreview(range, event.collection) };
    }

    if (event.action !== 'execute' || event.confirmation !== CONFIRMATION) {
      return { success: false, message: '清理确认信息无效' };
    }

    const data = await executeCleanupBatch(range, event.collection);
    return { success: true, data };
  } catch (error) {
    console.error('学期数据清理失败:', error);
    return { success: false, message: error.message || '学期数据清理失败' };
  }
};
exports.main = require('./_shared/guard').protect('semesterDataReset', cloud, exports.main);
