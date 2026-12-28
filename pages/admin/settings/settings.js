// 管理员学校配置向导。读写只走 utils/school-config，读取成功前不允许保存。
const session = require('../../../utils/session');

const USER_IMPORT_URL = '/pages/admin/users/users?openImport=1';
const CATEGORIES = ['hygiene', 'safety', 'discipline', 'other'];
const SEVERITIES = ['warning', 'danger'];
const CATEGORY_LABELS = {
  hygiene: '卫生',
  safety: '安全',
  discipline: '纪律',
  other: '其他'
};
const SEVERITY_LABELS = {
  warning: '提醒',
  danger: '严重'
};

const STEPS = [
  { key: 'school', title: '学校和学院', short: '学校' },
  { key: 'buildings', title: '校区和楼栋', short: '楼栋' },
  { key: 'inspection', title: '查寝问题与扣分', short: '查寝' },
  { key: 'confirm', title: '通知模板与确认', short: '确认' }
];

function schoolApi() {
  let api;
  try {
    api = require('../../../utils/school-config');
  } catch (error) {
    const wrapped = new Error('学校配置模块不可用');
    wrapped.code = 'MODULE_UNAVAILABLE';
    throw wrapped;
  }
  if (!api || typeof api.defaultConfig !== 'function' || typeof api.loadSchoolConfig !== 'function' || typeof api.saveSchoolConfig !== 'function') {
    const error = new Error('学校配置模块不可用');
    error.code = 'MODULE_UNAVAILABLE';
    throw error;
  }
  return api;
}

function trimText(value) {
  return typeof value === 'string' ? value.trim() : value;
}

function parseDeduction(value) {
  let number = null;
  if (typeof value === 'number' && Number.isInteger(value)) number = value;
  else if (typeof value === 'string' && /^(0|[1-9]\d*)$/.test(value.trim())) number = Number(value.trim());
  if (number === null || number < 0 || number > 100) return null;
  return number;
}

function validTemplate(value) {
  if (typeof value !== 'string') return false;
  const text = value.trim();
  return text === '' || /^[A-Za-z0-9_-]{10,128}$/.test(text);
}

function typeSound(config) {
  if (!config || typeof config !== 'object' || Array.isArray(config)) return false;
  if (typeof config.schoolName !== 'string') return false;
  if (!Array.isArray(config.colleges) || config.colleges.some((item) => typeof item !== 'string')) return false;
  if (!Array.isArray(config.buildings) || config.buildings.some((item) => (
    !item || typeof item !== 'object' || typeof item.campus !== 'string' || typeof item.name !== 'string'
  ))) return false;
  const inspection = config.inspection;
  if (!inspection || typeof inspection !== 'object' || typeof inspection.scoringEnabled !== 'boolean' || !Array.isArray(inspection.issueTypes)) return false;
  if (inspection.issueTypes.some((item) => (
    !item
    || typeof item !== 'object'
    || typeof item.id !== 'string'
    || typeof item.name !== 'string'
    || typeof item.category !== 'string'
    || typeof item.severity !== 'string'
    || (typeof item.deduction !== 'number' && typeof item.deduction !== 'string')
  ))) return false;
  const notifications = config.notifications;
  if (!notifications || typeof notifications !== 'object') return false;
  if (typeof notifications.taskTemplateId !== 'string' || typeof notifications.problemTemplateId !== 'string') return false;
  return true;
}

function cloneConfig(config) {
  return {
    schoolName: config.schoolName,
    colleges: config.colleges.slice(),
    buildings: config.buildings.map((item) => ({ campus: item.campus, name: item.name })),
    inspection: {
      scoringEnabled: config.inspection.scoringEnabled,
      issueTypes: config.inspection.issueTypes.map((item) => ({
        id: item.id,
        name: item.name,
        category: item.category,
        severity: item.severity,
        deduction: item.deduction
      }))
    },
    notifications: {
      taskTemplateId: config.notifications.taskTemplateId,
      problemTemplateId: config.notifications.problemTemplateId
    }
  };
}

function blankIssue() {
  return {
    id: '',
    name: '',
    category: 'hygiene',
    severity: 'warning',
    deduction: 0
  };
}

function errorCode(error) {
  if (error && error.code) return String(error.code);
  const text = String((error && (error.errMsg || error.message)) || '');
  if (/timeout/i.test(text)) return 'TIMEOUT';
  if (/offline|network|断开连接|request:fail/i.test(text)) return 'OFFLINE';
  return '';
}

function describeError(error, action) {
  const code = errorCode(error);
  const offline = code === 'TIMEOUT' || code === 'NO_CLOUD' || code === 'OFFLINE' || code === 'NETWORK' || code === 'NETWORK_ERROR';
  const expired = code === 'UNAUTHENTICATED' || code === 'PASSWORD_CHANGE_REQUIRED' || code === 'SESSION_EXPIRED';
  const forbidden = code === 'FORBIDDEN';
  const conflict = code === 'VERSION_CONFLICT';
  if (expired || code === 'ACCOUNT_CHANGED') {
    return {
      kind: 'permission',
      code: code || 'UNAUTHENTICATED',
      title: code === 'ACCOUNT_CHANGED' ? '登录已变化' : '登录已失效',
      message: code === 'ACCOUNT_CHANGED'
        ? ((error && error.message) || '登录账号已变化，请重试。当前内容不会写入。')
        : '请使用已修改密码的管理员重新登录。当前内容不会写入。',
      retry: true
    };
  }
  if (forbidden) {
    return {
      kind: 'permission',
      code,
      title: '没有配置权限',
      message: '只有已修改密码的管理员可以配置学校。',
      retry: true
    };
  }
  if (offline) {
    return {
      kind: 'offline',
      code: code || 'OFFLINE',
      title: '网络不可用',
      message: action === 'load'
        ? '暂时无法读取学校配置。读取成功前不能保存，以免覆盖已有数据。'
        : '网络中断，本次没有保存。请联网后重试，或重新加载服务器配置。',
      retry: true
    };
  }
  if (conflict || code === 'INVALID_VERSION') {
    return {
      kind: 'conflict',
      code: code || 'VERSION_CONFLICT',
      title: code === 'INVALID_VERSION' ? '配置版本无效' : '配置已更新',
      message: (error && error.message) || (code === 'INVALID_VERSION'
        ? '配置版本无效，请重新加载后再保存。'
        : '配置已被其他人更新。请重新加载后再修改保存，未保存内容会被服务器配置替换。'),
      retry: true
    };
  }
  if (code === 'INVALID_CONFIG' || code === 'INVALID_RESPONSE') {
    return {
      kind: 'failure',
      code,
      title: '配置无法编辑',
      message: (error && error.message) || '学校配置无法识别，已禁止保存，避免覆盖已有数据。请重新加载。',
      retry: true
    };
  }
  return {
    kind: 'failure',
    code: code || 'FAILED',
    title: action === 'load' ? '读取失败' : '保存失败',
    message: (error && error.message) || (action === 'load'
      ? '读取学校配置失败。请重试，读取成功前不能保存。'
      : '保存学校配置失败，请稍后重试。'),
    retry: true
  };
}

function validateSchool(draft) {
  const name = trimText(draft && draft.schoolName);
  if (typeof name !== 'string') return '学校名称无效';
  if (!name) return '请填写学校名称';
  if (name.length > 60) return '学校名称不能超过60个字';
  return '';
}

function validateColleges(draft) {
  if (!draft || !Array.isArray(draft.colleges)) return '学院列表无效';
  if (draft.colleges.length < 1) return '请至少添加一个学院';
  if (draft.colleges.length > 100) return '学院最多100个';
  const seen = new Set();
  for (let index = 0; index < draft.colleges.length; index += 1) {
    const name = trimText(draft.colleges[index]);
    const label = `第${index + 1}个学院`;
    if (typeof name !== 'string') return `${label}名称无效`;
    if (!name) return `${label}名称不能为空`;
    if (name.length > 40) return `${label}名称不能超过40个字`;
    if (seen.has(name)) return `学院名称不能重复：${name}`;
    seen.add(name);
  }
  return '';
}

function validateBuildings(draft) {
  if (!draft || !Array.isArray(draft.buildings)) return '楼栋列表无效';
  if (draft.buildings.length < 1) return '请至少添加一栋楼';
  if (draft.buildings.length > 200) return '楼栋最多200个';
  const seen = new Set();
  for (let index = 0; index < draft.buildings.length; index += 1) {
    const item = draft.buildings[index];
    const label = `第${index + 1}栋楼`;
    if (!item || typeof item !== 'object') return `${label}信息无效`;
    const campus = trimText(item.campus);
    const name = trimText(item.name);
    if (typeof campus !== 'string') return `${label}的校区名称无效`;
    if (campus.length > 40) return `${label}的校区名称不能超过40个字`;
    if (typeof name !== 'string') return `${label}的名称无效`;
    if (!name) return `${label}请填写楼栋名称`;
    if (name.length > 40) return `${label}的名称不能超过40个字`;
    const key = `${campus}\0${name}`;
    if (seen.has(key)) return campus ? `同一校区的楼栋名称不能重复：${campus} ${name}` : `楼栋名称不能重复：${name}`;
    seen.add(key);
  }
  return '';
}

function validateIssues(draft) {
  const inspection = draft && draft.inspection;
  if (!inspection || typeof inspection !== 'object') return '查寝问题无效';
  if (inspection.scoringEnabled !== true && inspection.scoringEnabled !== false) return '请设置是否启用扣分';
  if (!Array.isArray(inspection.issueTypes)) return '问题标签无效';
  if (inspection.issueTypes.length < 1) return '请至少保留一个问题标签';
  if (inspection.issueTypes.length > 50) return '问题标签最多50项';
  const seen = new Set();
  for (let index = 0; index < inspection.issueTypes.length; index += 1) {
    const item = inspection.issueTypes[index];
    const label = `第${index + 1}个问题`;
    if (!item || typeof item !== 'object') return `${label}无效`;
    const id = trimText(item.id);
    const name = trimText(item.name);
    if (typeof id !== 'string' || !/^[a-z][a-z0-9_]{0,39}$/.test(id)) {
      return `${label}编号需以小写字母开头，只能包含小写字母、数字和下划线，最长40位`;
    }
    if (seen.has(id)) return `问题编号不能重复：${id}`;
    seen.add(id);
    if (typeof name !== 'string' || !name) return `${label}名称不能为空`;
    if (name.length > 40) return `${label}名称不能超过40个字`;
    if (!CATEGORIES.includes(item.category)) return `${label}分类无效`;
    if (!SEVERITIES.includes(item.severity)) return `${label}等级无效`;
    if (parseDeduction(item.deduction) === null) return `${label}扣分需为0到100的整数`;
  }
  return '';
}

function validateTemplates(draft) {
  const notifications = draft && draft.notifications;
  if (!notifications || typeof notifications !== 'object') return '通知设置无效';
  if (!validTemplate(notifications.taskTemplateId)) {
    return '任务通知模板 ID 需留空，或为10到128位字母、数字、下划线或连字符';
  }
  if (!validTemplate(notifications.problemTemplateId)) {
    return '问题通知模板 ID 需留空，或为10到128位字母、数字、下划线或连字符';
  }
  return '';
}

function validateStepDraft(draft, step) {
  if (!draft) return '配置尚未读取';
  if (step === 0) return validateSchool(draft) || validateColleges(draft);
  if (step === 1) return validateBuildings(draft);
  if (step === 2) return validateIssues(draft);
  if (step === 3) return validateTemplates(draft);
  return '步骤无效';
}

function toConfig(draft) {
  return {
    schoolName: trimText(draft.schoolName),
    colleges: draft.colleges.map((item) => trimText(item)),
    buildings: draft.buildings.map((item) => ({
      campus: trimText(item.campus),
      name: trimText(item.name)
    })),
    inspection: {
      scoringEnabled: draft.inspection.scoringEnabled,
      issueTypes: draft.inspection.issueTypes.map((item) => ({
        id: trimText(item.id),
        name: trimText(item.name),
        category: item.category,
        severity: item.severity,
        deduction: parseDeduction(item.deduction)
      }))
    },
    notifications: {
      taskTemplateId: trimText(draft.notifications.taskTemplateId),
      problemTemplateId: trimText(draft.notifications.problemTemplateId)
    }
  };
}

function eventValue(event) {
  if (typeof event === 'string') return event;
  if (event && event.detail && Object.prototype.hasOwnProperty.call(event.detail, 'value')) return event.detail.value;
  return '';
}

function eventIndex(event) {
  if (typeof event === 'number') return event;
  const raw = event && event.currentTarget && event.currentTarget.dataset
    ? event.currentTarget.dataset.index
    : undefined;
  const index = Number(raw);
  return Number.isInteger(index) ? index : -1;
}

Page({
  data: {
    steps: STEPS,
    categories: [
      { value: 'hygiene', label: '卫生' },
      { value: 'safety', label: '安全' },
      { value: 'discipline', label: '纪律' },
      { value: 'other', label: '其他' }
    ],
    severities: [
      { value: 'warning', label: '提醒' },
      { value: 'danger', label: '严重' }
    ],
    loading: true,
    loaded: false,
    canWrite: false,
    saving: false,
    saved: false,
    dirty: false,
    configured: false,
    version: 0,
    mode: 'setup',
    currentStep: 0,
    stepError: '',
    draft: null,
    preview: null,
    loadError: null,
    statusBanner: null,
    successMessage: '',
    userImportUrl: USER_IMPORT_URL
  },

  async onLoad() {
    await this.reloadFromServer();
  },

  onShow() {
    // 返回本页时保留未保存修改，不自动重拉。
  },

  onPullDownRefresh() {
    const stop = () => {
      if (typeof wx !== 'undefined' && wx.stopPullDownRefresh) wx.stopPullDownRefresh();
    };
    if (this.data.saving) {
      stop();
      return;
    }
    if (this.data.dirty) {
      wx.showModal({
        title: '重新加载配置',
        content: '重新加载会用服务器上的配置替换当前未保存的修改。',
        confirmText: '重新加载',
        cancelText: '留下',
        success: (res) => {
          if (res && res.confirm) this.reloadFromServer().finally(stop);
          else stop();
        },
        fail: stop
      });
      return;
    }
    this.reloadFromServer().finally(stop);
  },

  failLoad(error, previous) {
    const banner = describeError(error, 'load');
    if (previous && previous.draft) {
      this.setData({
        loading: false,
        loaded: true,
        canWrite: false,
        draft: previous.draft,
        version: previous.version,
        configured: previous.configured,
        mode: previous.mode,
        saved: false,
        loadError: null,
        statusBanner: banner
      });
      return;
    }
    this.setData({
      loading: false,
      loaded: false,
      canWrite: false,
      draft: null,
      saved: false,
      dirty: false,
      loadError: banner,
      statusBanner: null
    });
  },

  async reloadFromServer() {
    if (this.data.saving) return;
    const previous = this.data.loaded && this.data.draft
      ? {
        draft: this.data.draft,
        version: this.data.version,
        configured: this.data.configured,
        mode: this.data.mode
      }
      : null;
    this.setData({ loading: true, canWrite: false, statusBanner: null });
    try {
      const user = await session.requireRole(getApp(), 'admin');
      if (!user) {
        this.failLoad(Object.assign(new Error('无权配置'), { code: 'FORBIDDEN' }), previous);
        return;
      }
      const api = schoolApi();
      const data = await api.loadSchoolConfig();
      this.applyServerData(api, data);
    } catch (error) {
      this.failLoad(error, previous);
    }
  },

  applyServerData(api, data) {
    if (!data || typeof data !== 'object' || !Number.isInteger(data.version)) {
      const error = new Error('服务器返回的学校配置无法识别，已禁止保存，避免覆盖已有数据。请重新加载。');
      error.code = 'INVALID_CONFIG';
      throw error;
    }
    if (data.configured === true) {
      if (!typeSound(data.config)) {
        const error = new Error('服务器返回的学校配置无法识别，已禁止保存，避免覆盖已有数据。请重新加载。');
        error.code = 'INVALID_CONFIG';
        throw error;
      }
      this.setData({
        loading: false,
        loaded: true,
        canWrite: true,
        configured: true,
        version: data.version,
        mode: 'edit',
        draft: cloneConfig(data.config),
        currentStep: 0,
        stepError: '',
        dirty: false,
        saved: false,
        loadError: null,
        statusBanner: null,
        preview: null,
        successMessage: ''
      });
      return;
    }
    if (data.configured !== false || data.config != null) {
      const error = new Error('服务器返回的学校配置无法识别，已禁止保存，避免覆盖已有数据。请重新加载。');
      error.code = 'INVALID_CONFIG';
      throw error;
    }
    const defaults = api.defaultConfig();
    if (!typeSound(defaults)) {
      const error = new Error('默认配置无法识别，已禁止保存，避免覆盖已有数据。请重新加载。');
      error.code = 'INVALID_CONFIG';
      throw error;
    }
    this.setData({
      loading: false,
      loaded: true,
      canWrite: true,
      configured: false,
      version: data.version,
      mode: 'setup',
      draft: cloneConfig(defaults),
      currentStep: 0,
      stepError: '',
      dirty: false,
      saved: false,
      loadError: null,
      statusBanner: null,
      preview: null,
      successMessage: ''
    });
  },

  mutate(updater) {
    if (!this.data.draft || !this.data.canWrite) return;
    const draft = cloneConfig(this.data.draft);
    updater(draft);
    this.setData({
      draft,
      dirty: true,
      saved: false,
      stepError: '',
      successMessage: ''
    });
  },

  normalizeDraft() {
    if (!this.data.draft) return null;
    const draft = toConfig(this.data.draft);
    this.setData({ draft });
    return draft;
  },

  validateStep(step) {
    return validateStepDraft(this.data.draft, step);
  },

  validateAll() {
    for (let step = 0; step < STEPS.length; step += 1) {
      const message = validateStepDraft(this.data.draft, step);
      if (message) return { step, message };
    }
    return null;
  },

  buildConfig() {
    return toConfig(this.data.draft);
  },

  makePreview() {
    const config = toConfig(this.data.draft);
    return {
      schoolName: config.schoolName,
      colleges: config.colleges,
      buildings: config.buildings.map((item) => ({
        campus: item.campus,
        name: item.name,
        label: item.campus ? `${item.campus} ${item.name}` : item.name
      })),
      scoringEnabled: config.inspection.scoringEnabled,
      scoringText: config.inspection.scoringEnabled ? '启用扣分' : '不计分',
      issues: config.inspection.issueTypes.map((item) => ({
        id: item.id,
        name: item.name,
        categoryLabel: CATEGORY_LABELS[item.category] || item.category,
        severityLabel: SEVERITY_LABELS[item.severity] || item.severity,
        deduction: item.deduction
      })),
      taskTemplateText: config.notifications.taskTemplateId || '关闭',
      problemTemplateText: config.notifications.problemTemplateId || '关闭'
    };
  },

  nextStep() {
    if (!this.data.canWrite || !this.data.draft) {
      this.setData({ stepError: '配置还不能编辑' });
      return false;
    }
    this.normalizeDraft();
    const message = this.validateStep(this.data.currentStep);
    if (message) {
      this.setData({ stepError: message });
      return false;
    }
    if (this.data.currentStep >= STEPS.length - 1) {
      this.setData({ stepError: '', preview: this.makePreview() });
      return true;
    }
    const currentStep = this.data.currentStep + 1;
    const patch = { currentStep, stepError: '' };
    if (currentStep === STEPS.length - 1) patch.preview = this.makePreview();
    this.setData(patch);
    return true;
  },

  prevStep() {
    if (this.data.currentStep <= 0) return;
    this.setData({
      currentStep: this.data.currentStep - 1,
      stepError: ''
    });
  },

  onStepTap(event) {
    const index = eventIndex(event);
    if (index < 0 || index >= STEPS.length || !this.data.draft) return;
    if (index === this.data.currentStep) return;
    if (index < this.data.currentStep) {
      this.setData({ currentStep: index, stepError: '' });
      return;
    }
    if (!this.data.canWrite) return;
    this.normalizeDraft();
    for (let step = 0; step < index; step += 1) {
      const message = this.validateStep(step);
      if (message) {
        this.setData({ currentStep: step, stepError: message });
        return;
      }
    }
    const patch = { currentStep: index, stepError: '' };
    if (index === STEPS.length - 1) patch.preview = this.makePreview();
    this.setData(patch);
  },

  onSchoolNameChange(event) {
    const value = eventValue(event);
    this.mutate((draft) => {
      draft.schoolName = value;
    });
  },

  onCollegeChange(event) {
    const index = eventIndex(event);
    const value = eventValue(event);
    this.mutate((draft) => {
      if (!draft.colleges[index] && draft.colleges[index] !== '') return;
      draft.colleges[index] = value;
    });
  },

  addCollege() {
    if (!this.data.draft) return;
    if (this.data.draft.colleges.length >= 100) {
      this.setData({ stepError: '学院最多100个' });
      return;
    }
    this.mutate((draft) => {
      draft.colleges.push('');
    });
  },

  removeCollege(event) {
    const index = eventIndex(event);
    this.mutate((draft) => {
      if (index < 0 || index >= draft.colleges.length) return;
      draft.colleges.splice(index, 1);
    });
  },

  onBuildingChange(event) {
    const index = eventIndex(event);
    const field = event && event.currentTarget && event.currentTarget.dataset
      ? event.currentTarget.dataset.field
      : '';
    if (field !== 'campus' && field !== 'name') return;
    const value = eventValue(event);
    this.mutate((draft) => {
      if (!draft.buildings[index]) return;
      draft.buildings[index][field] = value;
    });
  },

  addBuilding() {
    if (!this.data.draft) return;
    if (this.data.draft.buildings.length >= 200) {
      this.setData({ stepError: '楼栋最多200个' });
      return;
    }
    this.mutate((draft) => {
      draft.buildings.push({ campus: '', name: '' });
    });
  },

  removeBuilding(event) {
    const index = eventIndex(event);
    this.mutate((draft) => {
      if (index < 0 || index >= draft.buildings.length) return;
      draft.buildings.splice(index, 1);
    });
  },

  onScoringChange(event) {
    const value = event && event.detail ? event.detail.value : event;
    if (value !== true && value !== false) return;
    this.mutate((draft) => {
      draft.inspection.scoringEnabled = value;
    });
  },

  onIssueChange(event) {
    const index = eventIndex(event);
    const field = event && event.currentTarget && event.currentTarget.dataset
      ? event.currentTarget.dataset.field
      : '';
    if (!['id', 'name', 'category', 'severity', 'deduction'].includes(field)) return;
    const value = eventValue(event);
    this.mutate((draft) => {
      const issue = draft.inspection.issueTypes[index];
      if (!issue) return;
      issue[field] = value;
    });
  },

  addIssue() {
    if (!this.data.draft) return;
    if (this.data.draft.inspection.issueTypes.length >= 50) {
      this.setData({ stepError: '问题标签最多50项' });
      return;
    }
    this.mutate((draft) => {
      draft.inspection.issueTypes.push(blankIssue());
    });
  },

  removeIssue(event) {
    const index = eventIndex(event);
    this.mutate((draft) => {
      if (index < 0 || index >= draft.inspection.issueTypes.length) return;
      draft.inspection.issueTypes.splice(index, 1);
    });
  },

  onTemplateChange(event) {
    const field = event && event.currentTarget && event.currentTarget.dataset
      ? event.currentTarget.dataset.field
      : '';
    if (field !== 'taskTemplateId' && field !== 'problemTemplateId') return;
    const value = eventValue(event);
    this.mutate((draft) => {
      draft.notifications[field] = value;
    });
  },

  async save() {
    if (this.data.saving || this._saveFlight) return { ok: false, code: 'SAVING' };
    if (this.data.saved) return { ok: false, code: 'ALREADY_SAVED' };
    if (this.data.loading) return { ok: false, code: 'LOADING' };
    if (!this.data.canWrite || !this.data.loaded || !this.data.draft) {
      if (!this.data.statusBanner && !this.data.loadError) {
        this.setData({
          statusBanner: {
            kind: 'failure',
            code: 'NOT_READY',
            title: '还不能保存',
            message: '请先重新加载学校配置。读取成功前不会写入。',
            retry: true
          }
        });
      }
      return { ok: false, code: 'NOT_READY' };
    }
    this.normalizeDraft();
    const invalid = this.validateAll();
    if (invalid) {
      const patch = { currentStep: invalid.step, stepError: invalid.message };
      if (invalid.step === STEPS.length - 1) patch.preview = this.makePreview();
      this.setData(patch);
      return { ok: false, code: 'INVALID', message: invalid.message };
    }
    this._saveFlight = true;
    this.setData({ saving: true, stepError: '' });
    try {
      const api = schoolApi();
      const config = this.buildConfig();
      const data = await api.saveSchoolConfig(this.data.version, config);
      if (!data || data.configured !== true || !Number.isInteger(data.version) || !typeSound(data.config || config)) {
        throw Object.assign(new Error('保存结果无效，请重新加载后再确认'), { code: 'INVALID_RESPONSE' });
      }
      const nextConfig = typeSound(data.config) ? data.config : config;
      this.setData({
        saving: false,
        saved: true,
        dirty: false,
        canWrite: true,
        loaded: true,
        configured: true,
        version: data.version,
        mode: 'edit',
        draft: cloneConfig(nextConfig),
        preview: null,
        statusBanner: null,
        loadError: null,
        successMessage: '学校配置已保存。下一步可以下载模板并导入学生。'
      });
      this.setData({ preview: this.makePreview() });
      return { ok: true, version: data.version };
    } catch (error) {
      const banner = describeError(error, 'save');
      const block = banner.kind === 'conflict' || banner.kind === 'permission';
      this.setData({
        saving: false,
        canWrite: block ? false : this.data.canWrite,
        statusBanner: banner
      });
      return { ok: false, code: banner.code };
    } finally {
      this._saveFlight = false;
    }
  },

  continueEditing() {
    this.setData({ saved: false, currentStep: 0, stepError: '' });
  },

  openUserImport() {
    if (!this.data.saved) return;
    wx.navigateTo({
      url: this.data.userImportUrl,
      fail: () => {
        wx.showToast({ title: '暂时无法打开账户管理', icon: 'none' });
      }
    });
  }
});
