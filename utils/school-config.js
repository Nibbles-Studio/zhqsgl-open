// 客户端学校配置。默认值是独立副本，不读取本地缓存，也不带身份字段。

const DEFAULT_COLLEGES = [
  '计算机学院',
  '电子工程学院',
  '机械工程学院',
  '经济管理学院'
];

const DEFAULT_ISSUE_TYPES = [
  { id: 'hygiene_poor', name: '寝室内卫生较差', category: 'hygiene', severity: 'warning', deduction: 0 },
  { id: 'smoking', name: '寝室有烟头', category: 'safety', severity: 'danger', deduction: 0 },
  { id: 'balcony_clutter', name: '阳台有杂物堆积', category: 'hygiene', severity: 'warning', deduction: 0 },
  { id: 'electrical_hazard', name: '私拉电线', category: 'safety', severity: 'warning', deduction: 0 },
  { id: 'fire_hazard', name: '有违规电器', category: 'safety', severity: 'danger', deduction: 0 },
  { id: 'weapon', name: '有违规藏匿管制刀具', category: 'safety', severity: 'danger', deduction: 0 },
  { id: 'pet', name: '擅自饲养宠物', category: 'discipline', severity: 'danger', deduction: 0 }
];

const TEMPLATE_ID = /^[A-Za-z0-9_-]{10,128}$/;

function defaultConfig() {
  return {
    schoolName: '',
    colleges: DEFAULT_COLLEGES.slice(),
    buildings: [],
    inspection: {
      scoringEnabled: false,
      issueTypes: DEFAULT_ISSUE_TYPES.map((item) => ({
        id: item.id,
        name: item.name,
        category: item.category,
        severity: item.severity,
        deduction: item.deduction
      }))
    },
    notifications: {
      taskTemplateId: '',
      problemTemplateId: ''
    }
  };
}

function rejectWith(message, code) {
  const error = new Error(message);
  error.code = code;
  return error;
}

function safeMessage(message, fallback) {
  if (typeof message !== 'string') return fallback;
  const text = message.replace(/[\u0000-\u001f]/g, ' ').trim();
  if (!text) return fallback;
  return text.slice(0, 200);
}

function accountId(user) {
  if (!user || typeof user !== 'object') return '';
  const id = user._id || user.id || user.userId;
  if (typeof id === 'string' && id) return id;
  if (typeof id === 'number' && Number.isFinite(id)) return String(id);
  return '';
}

async function loggedInUser(options) {
  const hint = options && typeof options === 'object' ? options : {};
  if (typeof getApp !== 'function') {
    throw rejectWith('请重新登录', 'UNAUTHENTICATED');
  }
  let app;
  try {
    app = getApp();
  } catch (error) {
    void error;
    throw rejectWith('请重新登录', 'UNAUTHENTICATED');
  }
  if (!app || typeof app.confirmSession !== 'function') {
    throw rejectWith('请重新登录', 'UNAUTHENTICATED');
  }
  const sessionOptions = { redirect: false, notify: false };
  if (hint.role === 'admin' || hint.role === 'teacher' || hint.role === 'student') {
    sessionOptions.role = hint.role;
  }
  let auth;
  try {
    auth = await app.confirmSession(sessionOptions);
  } catch (error) {
    void error;
    throw rejectWith('请重新登录', 'UNAUTHENTICATED');
  }
  if (!auth || auth.ok !== true || auth.mustChangePassword || !auth.user || !accountId(auth.user)) {
    const code = auth && typeof auth.code === 'string' && auth.code ? auth.code : 'UNAUTHENTICATED';
    const message = safeMessage(auth && auth.message, '请重新登录');
    throw rejectWith(message, code);
  }
  return auth.user;
}

function readPayload(response, fallback) {
  const result = response && response.result && typeof response.result === 'object' ? response.result : null;
  if (result && result.success === true && result.data && typeof result.data === 'object' && !Array.isArray(result.data)) {
    return result.data;
  }
  const code = result && result.code === 'VERSION_CONFLICT'
    ? 'VERSION_CONFLICT'
    : (result && typeof result.code === 'string' && result.code ? result.code : 'SCHOOL_CONFIG_UNAVAILABLE');
  const fallbackMessage = code === 'VERSION_CONFLICT' ? '配置版本冲突，请刷新后重试' : fallback;
  throw rejectWith(safeMessage(result && result.message, fallbackMessage), code);
}

function cloudFailure(error, fallback) {
  const code = error && error.code === 'VERSION_CONFLICT'
    ? 'VERSION_CONFLICT'
    : (error && typeof error.code === 'string' && error.code ? error.code : 'SCHOOL_CONFIG_UNAVAILABLE');
  const fallbackMessage = code === 'VERSION_CONFLICT' ? '配置版本冲突，请刷新后重试' : fallback;
  const message = code === 'VERSION_CONFLICT'
    ? safeMessage(error && error.message, fallbackMessage)
    : fallbackMessage;
  throw rejectWith(message, code);
}

async function loadSchoolConfig(options) {
  const before = await loggedInUser(options);
  const userId = accountId(before);
  if (typeof wx === 'undefined' || !wx.cloud || typeof wx.cloud.callFunction !== 'function') {
    throw rejectWith('学校配置暂时无法读取', 'SCHOOL_CONFIG_UNAVAILABLE');
  }
  let response;
  try {
    response = await wx.cloud.callFunction({
      name: 'getSchoolConfig',
      data: {}
    });
  } catch (error) {
    throw cloudFailure(error, '学校配置暂时无法读取');
  }
  const after = await loggedInUser(options);
  if (accountId(after) !== userId) {
    throw rejectWith('登录账号已变化，请重试', 'ACCOUNT_CHANGED');
  }
  return readPayload(response, '学校配置暂时无法读取');
}

async function saveSchoolConfig(version, config) {
  const before = await loggedInUser({ role: 'admin' });
  const userId = accountId(before);
  if (typeof version !== 'number' || !Number.isInteger(version) || version < 0) {
    throw rejectWith('配置版本无效，请刷新后重试', 'INVALID_VERSION');
  }
  if (!config || typeof config !== 'object' || Array.isArray(config)) {
    throw rejectWith('没有可保存的学校配置', 'INVALID_CONFIG');
  }
  if (typeof wx === 'undefined' || !wx.cloud || typeof wx.cloud.callFunction !== 'function') {
    throw rejectWith('学校配置暂时无法保存', 'SCHOOL_CONFIG_UNAVAILABLE');
  }
  let response;
  try {
    response = await wx.cloud.callFunction({
      name: 'saveSchoolConfig',
      data: {
        version: version,
        config: config
      }
    });
  } catch (error) {
    throw cloudFailure(error, '学校配置暂时无法保存');
  }
  const after = await loggedInUser({ role: 'admin' });
  if (accountId(after) !== userId) {
    throw rejectWith('登录账号已变化，请重试', 'ACCOUNT_CHANGED');
  }
  return readPayload(response, '学校配置暂时无法保存');
}

function usableNames(list) {
  if (!Array.isArray(list)) return [];
  const names = [];
  const seen = new Set();
  list.forEach((item) => {
    if (typeof item !== 'string') return;
    const name = item.trim();
    if (!name || seen.has(name)) return;
    seen.add(name);
    names.push(name);
  });
  return names;
}

function collegeNames(sourceColleges, extras) {
  const configured = usableNames(sourceColleges);
  const base = configured.length ? configured : usableNames(defaultConfig().colleges);
  const seen = new Set(base);
  const names = base.slice();
  usableNames(extras).forEach((name) => {
    if (seen.has(name)) return;
    seen.add(name);
    names.push(name);
  });
  return names;
}

function validTemplateId(value) {
  if (typeof value !== 'string') return '';
  const id = value.trim();
  if (!TEMPLATE_ID.test(id)) return '';
  return id;
}

function templateHint(raw, id) {
  if (id) return '可以订阅';
  if (raw == null || (typeof raw === 'string' && raw.trim() === '')) return '学校未配置该消息模板';
  return '消息模板不可用';
}

function subscriptionView(data) {
  if (!data || data.configured !== true || !data.config || typeof data.config !== 'object') {
    return {
      mode: 'missing',
      schoolLabel: '',
      statusText: '学校尚未配置，暂不能订阅',
      retry: false,
      taskTemplateId: '',
      problemTemplateId: '',
      taskEnabled: false,
      problemEnabled: false,
      taskHint: '学校未配置该消息模板',
      problemHint: '学校未配置该消息模板'
    };
  }
  const config = data.config;
  const notifications = config.notifications && typeof config.notifications === 'object' ? config.notifications : {};
  const taskTemplateId = validTemplateId(notifications.taskTemplateId);
  const problemTemplateId = validTemplateId(notifications.problemTemplateId);
  const schoolLabel = typeof config.schoolName === 'string' ? config.schoolName.trim() : '';
  return {
    mode: 'ready',
    schoolLabel: schoolLabel,
    statusText: '',
    retry: false,
    taskTemplateId: taskTemplateId,
    problemTemplateId: problemTemplateId,
    taskEnabled: !!taskTemplateId,
    problemEnabled: !!problemTemplateId,
    taskHint: templateHint(notifications.taskTemplateId, taskTemplateId),
    problemHint: templateHint(notifications.problemTemplateId, problemTemplateId)
  };
}

function buildingText(value) {
  if (value === undefined || value === null) return '';
  return String(value).trim();
}

function isPureNumber(value) {
  return /^\d+$/.test(value);
}

function matchesBuilding(entry, item) {
  const name = buildingText(item && item.name);
  if (!name) return false;
  if (name === entry.raw || name === entry.display) return true;
  if (isPureNumber(entry.raw) && name === entry.raw + '号楼') return true;
  if (isPureNumber(name) && (entry.raw === name || entry.display === name + '号楼')) return true;
  return false;
}

function labelAuthorizedBuildings(buildingMapping, configBuildings) {
  const mapping = buildingMapping && typeof buildingMapping === 'object' ? buildingMapping : {};
  const configs = Array.isArray(configBuildings) ? configBuildings : [];
  const entries = [];
  Object.keys(mapping).forEach((display) => {
    const raw = mapping[display];
    if (raw === undefined || raw === null || raw === '') return;
    entries.push({ display: String(display), raw: String(raw) });
  });
  const labeled = entries.map((entry) => {
    const hits = configs.filter((item) => matchesBuilding(entry, item));
    const campuses = [];
    hits.forEach((item) => {
      const campus = buildingText(item && item.campus);
      if (campuses.indexOf(campus) < 0) campuses.push(campus);
    });
    let label = entry.display;
    if (campuses.length === 1 && campuses[0] && label.indexOf(campuses[0]) !== 0) {
      label = campuses[0] + label;
    }
    return { label: label, display: entry.display, raw: entry.raw };
  });
  const used = new Set();
  const chosen = new Array(labeled.length);
  labeled.forEach((item, index) => {
    if (item.label !== item.display) return;
    used.add(item.display);
    chosen[index] = item.display;
  });
  labeled.forEach((item, index) => {
    if (chosen[index]) return;
    let label = item.label;
    if (used.has(label)) label = item.display;
    if (used.has(label)) {
      let suffix = 2;
      label = item.display + '（' + suffix + '）';
      while (used.has(label)) {
        suffix += 1;
        label = item.display + '（' + suffix + '）';
      }
    }
    used.add(label);
    chosen[index] = label;
  });
  const resultMapping = {};
  const buildings = [];
  labeled.forEach((item, index) => {
    resultMapping[chosen[index]] = item.raw;
    buildings.push(chosen[index]);
  });
  return { buildings: buildings, buildingMapping: resultMapping };
}

function buildingLabelFor(raw, buildingMapping) {
  if (raw === undefined || raw === null || raw === '') return '';
  const text = String(raw);
  const mapping = buildingMapping && typeof buildingMapping === 'object' ? buildingMapping : {};
  const labels = Object.keys(mapping);
  for (let index = 0; index < labels.length; index += 1) {
    if (mapping[labels[index]] === text) return labels[index];
  }
  return text;
}

module.exports = {
  defaultConfig,
  loadSchoolConfig,
  saveSchoolConfig,
  collegeNames,
  subscriptionView,
  validTemplateId,
  labelAuthorizedBuildings,
  buildingLabelFor
};
