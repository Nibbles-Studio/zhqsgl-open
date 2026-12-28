const cloud = require('wx-server-sdk');

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });

const db = cloud.database();
const command = db.command;
const DELETE_BATCH_SIZE = 10;
const ACTIONS = ['listYears', 'preview', 'deleteBatch'];

function assertAdmin(actor) {
  if (!actor || actor.role !== 'admin' || !actor._id) {
    throw new Error('仅管理员可以执行学年人员更新');
  }
}

function buildYearQuery(enrollmentYear) {
  const year = String(enrollmentYear || '').trim();
  if (!year) throw new Error('请选择学生入学年份');
  const conditions = [
    { enrollmentYear: year },
    { enrollmentYear: `${year}级` },
    { enrollmentYear: `${year}届` }
  ];
  const numericYear = Number(year);
  if (Number.isFinite(numericYear) && String(numericYear) === year) {
    conditions.push({ enrollmentYear: numericYear });
  }
  return command.and([
    { role: 'student' },
    command.or(conditions)
  ]);
}

async function listEnrollmentYears() {
  const result = await db.collection('users').aggregate()
    .match({ role: 'student', enrollmentYear: command.exists(true).and(command.neq('')) })
    .group({ _id: '$enrollmentYear' })
    .end();
  const enrollmentYears = [...new Set((result.list || [])
    .map(item => String(item._id || '').trim().replace(/[级届]$/, ''))
    .filter(Boolean))]
    .sort((a, b) => Number(b) - Number(a));
  return { enrollmentYears };
}

async function previewYear(enrollmentYear) {
  const where = buildYearQuery(enrollmentYear);
  const query = db.collection('users').where(where);
  const [countResult, classResults, legacyClassResults] = await Promise.all([
    query.count(),
    db.collection('users').aggregate()
      .match(where)
      .group({ _id: '$class' })
      .end(),
    db.collection('users').aggregate()
      .match(where)
      .group({ _id: '$className' })
      .end()
  ]);
  const classNames = [...new Set([
    ...(classResults.list || []),
    ...(legacyClassResults.list || [])
  ].map(item => String(item._id || '').trim()).filter(Boolean))].sort();
  return {
    enrollmentYear: String(enrollmentYear),
    count: countResult.total || 0,
    classNames
  };
}

async function deleteYearBatch(enrollmentYear, confirmation) {
  const year = String(enrollmentYear || '').trim();
  const expected = `删除${year}级学生`;
  if (confirmation !== expected) throw new Error('删除确认文字不匹配');

  const result = await db.collection('users').where(buildYearQuery(year))
    .field({ _id: true })
    .limit(DELETE_BATCH_SIZE)
    .get();
  const ids = (result.data || []).map(user => user._id).filter(Boolean);
  if (!ids.length) return { deletedCount: 0, hasMore: false };

  const removed = await db.collection('users').where({ _id: command.in(ids) }).remove();
  const deletedCount = (removed.stats && removed.stats.removed) || 0;
  return { deletedCount, hasMore: ids.length === DELETE_BATCH_SIZE };
}

exports.main = async (event, context, actor) => {
  try {
    assertAdmin(actor);
    if (!ACTIONS.includes(event.action)) throw new Error('不支持的学年人员更新操作');

    if (event.action === 'listYears') {
      return { success: true, data: await listEnrollmentYears() };
    }
    if (event.action === 'preview') {
      return { success: true, data: await previewYear(event.enrollmentYear) };
    }
    return {
      success: true,
      data: await deleteYearBatch(event.enrollmentYear, event.confirmation)
    };
  } catch (error) {
    console.error('学年人员更新失败:', error);
    return { success: false, message: error.message || '学年人员更新失败' };
  }
};
exports.main = require('./_shared/guard').protect('semesterPersonnelUpdate', cloud, exports.main);
