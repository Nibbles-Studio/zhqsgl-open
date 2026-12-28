const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Module = require('module');

const ROOT = path.join(__dirname, '..');
const SCHOOL_MODULE = path.join(ROOT, 'utils', 'school-config.js');
const SETTINGS_URL = '/pages/admin/settings/settings';
const IMPORT_URL = '/pages/admin/users/users?openImport=1';

const ISSUE = {
  id: 'hygiene_poor',
  name: '寝室内卫生较差',
  category: 'hygiene',
  severity: 'warning',
  deduction: 0
};

function sampleConfig(overrides) {
  return {
    schoolName: '虚构大学',
    colleges: ['计算机学院', '电子工程学院'],
    buildings: [{ campus: '虚构校区', name: '01' }],
    inspection: {
      scoringEnabled: false,
      issueTypes: [Object.assign({}, ISSUE)]
    },
    notifications: {
      taskTemplateId: '',
      problemTemplateId: ''
    },
    ...overrides
  };
}

function emptySetup() {
  const config = sampleConfig({ schoolName: '', buildings: [] });
  return config;
}

function bindPage(definition) {
  const page = {
    data: JSON.parse(JSON.stringify(definition.data)),
    setData(patch) {
      Object.keys(patch || {}).forEach((key) => {
        if (!key.includes('.')) {
          this.data[key] = patch[key];
          return;
        }
        const parts = key.split('.');
        let cursor = this.data;
        for (let index = 0; index < parts.length - 1; index += 1) {
          if (!cursor[parts[index]] || typeof cursor[parts[index]] !== 'object') cursor[parts[index]] = {};
          cursor = cursor[parts[index]];
        }
        cursor[parts[parts.length - 1]] = patch[key];
      });
    }
  };
  Object.keys(definition).forEach((key) => {
    if (key === 'data') return;
    const value = definition[key];
    page[key] = typeof value === 'function' ? value.bind(page) : value;
  });
  return page;
}

function loadDefinition(relativePath) {
  const file = path.join(ROOT, relativePath);
  let definition = null;
  global.Page = (value) => {
    definition = value;
  };
  delete require.cache[require.resolve(file)];
  require(file);
  if (!definition) throw new Error(`页面没有注册 ${relativePath}`);
  return definition;
}

function installSchoolModule(impl) {
  if (!installSchoolModule.original) {
    installSchoolModule.original = Module._resolveFilename;
    Module._resolveFilename = function resolveSchool(request, parent, isMain, options) {
      const normalized = String(request).replace(/\\/g, '/');
      if (
        normalized === '../../../utils/school-config'
        || normalized.endsWith('/utils/school-config')
        || normalized.endsWith('/utils/school-config.js')
      ) {
        return SCHOOL_MODULE;
      }
      return installSchoolModule.original.call(this, request, parent, isMain, options);
    };
  }
  const mod = new Module(SCHOOL_MODULE);
  mod.filename = SCHOOL_MODULE;
  mod.loaded = true;
  mod.exports = impl;
  require.cache[SCHOOL_MODULE] = mod;
}

function installWx(options) {
  const navigations = [];
  const toasts = [];
  const modals = [];
  const calls = [];
  global.wx = {
    navigateTo(item) {
      navigations.push(item && item.url);
    },
    redirectTo(item) {
      navigations.push(item && item.url);
    },
    reLaunch(item) {
      navigations.push(item && item.url);
    },
    switchTab(item) {
      navigations.push(item && item.url);
    },
    showToast(item) {
      toasts.push(item || {});
    },
    showLoading() {},
    hideLoading() {},
    stopPullDownRefresh() {},
    showModal(item) {
      modals.push(item || {});
      if (item && item.success) item.success({ confirm: !!(options && options.modalConfirm) });
    },
    cloud: {
      callFunction(item) {
        calls.push(item || {});
        return Promise.resolve({ result: { success: true, data: { systemStats: {}, realtimeData: {}, coreStats: {} } } });
      }
    }
  };
  global.getCurrentPages = () => [];
  return { navigations, toasts, modals, calls };
}

function installSession(result) {
  const app = {
    globalData: {},
    confirmSession: async (options) => {
      app.confirmations = (app.confirmations || 0) + 1;
      app.lastRole = options && options.role;
      return typeof result === 'function' ? result(options) : result;
    }
  };
  global.getApp = () => app;
  return app;
}

function adminAuth() {
  return {
    ok: true,
    mustChangePassword: false,
    user: { _id: 'admin-demo', role: 'admin', name: '虚构管理员' }
  };
}

function input(value, index, field) {
  return {
    detail: { value },
    currentTarget: { dataset: { index, field } }
  };
}

async function openSettings(impl, sessionResult) {
  installSchoolModule(impl);
  installSession(sessionResult || adminAuth());
  installWx();
  const page = bindPage(loadDefinition('pages/admin/settings/settings.js'));
  await page.onLoad();
  return page;
}

function read(relativePath) {
  return fs.readFileSync(path.join(ROOT, relativePath), 'utf8');
}

test('页面注册保持登录页为首项，并提供学校配置入口', () => {
  const app = JSON.parse(read('app.json'));
  assert.equal(app.pages[0], 'pages/login/login');
  assert.equal(app.pages.includes('pages/admin/settings/settings'), true);
  assert.equal(app.pages.filter((item) => item === 'pages/admin/settings/settings').length, 1);
  const settings = read('pages/admin/settings/settings.js');
  const dashboard = read('pages/admin/dashboard/dashboard.js');
  const wxml = read('pages/admin/settings/settings.wxml');
  const wxss = read('pages/admin/settings/settings.wxss');
  assert.equal(settings.includes('userRegister'), false);
  assert.equal(settings.includes('addUser'), false);
  assert.equal(settings.includes('wx.cloud'), false);
  assert.equal(settings.includes('loadSchoolConfig'), true);
  assert.equal(settings.includes('saveSchoolConfig'), true);
  assert.equal(settings.includes('defaultConfig'), true);
  assert.equal(settings.includes(IMPORT_URL), true);
  assert.equal(settings.includes("if (!this.data.saved) return;"), true);
  assert.equal(settings.includes("code: 'ALREADY_SAVED'"), true);
  assert.equal(/reLaunch/.test(dashboard), false);
  assert.equal(/saveSchoolConfig\s*\(/.test(dashboard), false);
  assert.equal(dashboard.includes(IMPORT_URL), false);
  const importButtons = wxml.match(/bind:tap="openUserImport"/g) || [];
  const savedAt = wxml.indexOf('wx:if="{{saved}}"');
  const importAt = wxml.indexOf('bind:tap="openUserImport"');
  const stepErrorAt = wxml.indexOf('class="step-error"');
  assert.equal(importButtons.length, 1);
  assert.equal(savedAt >= 0 && importAt > savedAt && importAt < stepErrorAt, true);
  assert.equal(wxml.includes('下载模板并导入学生'), true);
  assert.equal(wxml.includes('currentStep === steps.length - 1 && !saved'), true);
  assert.equal(wxml.includes('去账户管理导入用户'), false);
  assert.equal(wxml.includes('数据库初始化'), false);
  assert.equal(wxml.includes('密钥'), false);
  assert.equal(wxml.includes('不注册管理员'), false);
  assert.equal(wxml.includes('上一步'), true);
  assert.equal(wxml.includes('保存配置'), true);
  assert.equal(wxml.includes('重新加载'), true);
  assert.equal(wxml.includes('第 {{currentStep + 1}} / {{steps.length}} 步'), true);
  assert.equal(wxss.includes('env(safe-area-inset-bottom)'), true);
  assert.equal(wxss.includes('max-width: 360px'), true);
  const dashWxml = read('pages/admin/dashboard/dashboard.wxml');
  ['账户管理', '批量更新', '批量导出', '寝室标记', '查寝任务', '学期更新', '学校配置'].forEach((label) => {
    assert.equal(dashWxml.includes(label), true, label);
  });
  assert.equal(dashWxml.includes('bind:tap="navigateToSettings"'), true);
  assert.equal(dashWxml.includes('bind:tap="retrySchoolSetup"'), true);
  assert.equal(read('pages/admin/profile/profile.wxml').includes('bind:click="openSchoolSetup"'), true);
});

test('未配置时仪表盘提示设置，原有入口仍可进入', async () => {
  const loads = [];
  const saves = [];
  installSchoolModule({
    defaultConfig: () => emptySetup(),
    loadSchoolConfig: async () => {
      loads.push('load');
      return { configured: false, version: 0, config: null };
    },
    saveSchoolConfig: async (version, config) => {
      saves.push({ version, config });
      return { configured: true, version: 1, config };
    }
  });
  const ui = installWx();
  installSession(adminAuth());
  const page = bindPage(loadDefinition('pages/admin/dashboard/dashboard.js'));
  try {
    page.onLoad();
    await page.initPageData();
    await page.refreshSchoolSetup();
    assert.equal(page.data.schoolSetup.state, 'unconfigured');
    assert.equal(page.data.schoolSetup.title, '学校尚未完成初始配置');
    assert.equal(page.data.schoolSetup.actionText, '去设置');
    assert.equal(loads.length >= 1, true);
    assert.equal(saves.length, 0);
    assert.equal(ui.navigations.length, 0);
    page.navigateToSettings();
    page.navigateToUserManagement();
    page.navigateToBatchUpdate();
    page.navigateToExportRecords();
    page.navigateToDormitoryTags();
    page.navigateToAssignInspection();
    page.navigateToSemesterReset();
    assert.deepEqual(ui.navigations, [
      SETTINGS_URL,
      '/pages/admin/users/users',
      '/pages/admin/batch-update/batch-update',
      '/pages/admin/export-records/export-records',
      '/pages/admin/dormitory-tags/dormitory-tags',
      '/pages/admin/assign-inspection/assign-inspection',
      '/pages/admin/semester-update/semester-update'
    ]);
  } finally {
    page.onUnload();
  }
});

test('已配置后仪表盘仍可编辑，读取失败不显示成未配置', async () => {
  let mode = 'configured';
  const loads = [];
  installSchoolModule({
    defaultConfig: () => emptySetup(),
    loadSchoolConfig: async () => {
      loads.push(mode);
      if (mode === 'configured') {
        return { configured: true, version: 2, config: sampleConfig() };
      }
      if (mode === 'offline') {
        const error = new Error('timeout');
        error.code = 'TIMEOUT';
        throw error;
      }
      if (mode === 'forbidden') {
        const error = new Error('无权');
        error.code = 'FORBIDDEN';
        throw error;
      }
      return { configured: true, version: 2, config: null };
    },
    saveSchoolConfig: async () => {
      throw new Error('仪表盘不应保存');
    }
  });
  installWx();
  const app = installSession(adminAuth());
  const page = bindPage(loadDefinition('pages/admin/dashboard/dashboard.js'));
  await page.refreshSchoolSetup();
  assert.equal(app.lastRole, 'admin');
  assert.equal(page.data.schoolSetup.state, 'configured');
  assert.equal(page.data.schoolSetup.title, '已配置：虚构大学');
  assert.equal(page.data.schoolSetup.actionText, '编辑配置');
  page.navigateToSettings();

  mode = 'offline';
  await page.retrySchoolSetup();
  assert.equal(page.data.schoolSetup.state, 'error');
  assert.equal(page.data.schoolSetup.title, '学校配置状态未知');
  assert.equal(page.data.schoolSetup.message.includes('网络不可用'), true);
  assert.equal(page.data.schoolSetup.message.includes('尚未完成'), false);

  mode = 'forbidden';
  await page.refreshSchoolSetup();
  assert.equal(page.data.schoolSetup.message.includes('已修改密码的管理员'), true);
  assert.equal(page.data.schoolSetup.state, 'error');

  mode = 'invalid';
  await page.refreshSchoolSetup();
  assert.equal(page.data.schoolSetup.state, 'error');
  assert.notEqual(page.data.schoolSetup.title, '学校尚未完成初始配置');
  assert.equal(loads.includes('configured'), true);
});

test('会话未确认时仪表盘不读取配置，也不跳进设置', async () => {
  let loads = 0;
  installSchoolModule({
    defaultConfig: () => emptySetup(),
    loadSchoolConfig: async () => {
      loads += 1;
      return { configured: false, version: 0, config: null };
    },
    saveSchoolConfig: async () => ({ configured: true, version: 1, config: sampleConfig() })
  });
  const ui = installWx();
  installSession({ ok: false, mustChangePassword: false, user: null });
  const page = bindPage(loadDefinition('pages/admin/dashboard/dashboard.js'));
  await page.initPageData();
  await page.refreshSchoolSetup();
  assert.equal(loads, 0);
  assert.equal(page.data.schoolSetup.state, 'pending');
  assert.equal(ui.navigations.includes(SETTINGS_URL), false);
});

test('个人页可以打开学校配置', () => {
  const ui = installWx();
  global.Page = (value) => {
    global.__profilePage = value;
  };
  delete require.cache[require.resolve(path.join(ROOT, 'pages/admin/profile/profile.js'))];
  require(path.join(ROOT, 'pages/admin/profile/profile.js'));
  const page = bindPage(global.__profilePage);
  page.openSchoolSetup();
  assert.deepEqual(ui.navigations, [SETTINGS_URL]);
});

test('未配置向导沿用默认值，校验通过后保存并给出导入入口', async () => {
  const defaults = emptySetup();
  defaults.colleges = ['计算机学院', '电子工程学院', '机械工程学院', '经济管理学院'];
  defaults.inspection.issueTypes = [
    ISSUE,
    { id: 'smoking', name: '寝室有烟头', category: 'safety', severity: 'danger', deduction: 0 },
    { id: 'balcony_clutter', name: '阳台有杂物堆积', category: 'hygiene', severity: 'warning', deduction: 0 },
    { id: 'electrical_hazard', name: '私拉电线', category: 'safety', severity: 'warning', deduction: 0 },
    { id: 'fire_hazard', name: '有违规电器', category: 'safety', severity: 'danger', deduction: 0 },
    { id: 'weapon', name: '有违规藏匿管制刀具', category: 'safety', severity: 'danger', deduction: 0 },
    { id: 'pet', name: '擅自饲养宠物', category: 'discipline', severity: 'danger', deduction: 0 }
  ];
  const saved = [];
  const page = await openSettings({
    defaultConfig: () => JSON.parse(JSON.stringify(defaults)),
    loadSchoolConfig: async () => ({ configured: false, version: 0, config: null }),
    saveSchoolConfig: async (version, config) => {
      saved.push({ version, config });
      return { configured: true, version: 1, config };
    }
  });
  assert.equal(page.data.mode, 'setup');
  assert.equal(page.data.canWrite, true);
  assert.equal(page.data.version, 0);
  assert.deepEqual(page.data.draft.colleges, defaults.colleges);
  assert.equal(page.data.draft.inspection.issueTypes.length, 7);
  assert.equal(page.data.draft.inspection.scoringEnabled, false);
  assert.equal(page.data.draft.schoolName, '');
  assert.deepEqual(page.data.draft.buildings, []);

  assert.equal(page.nextStep(), false);
  assert.equal(page.data.stepError, '请填写学校名称');
  page.onSchoolNameChange(input('  虚构大学  '));
  assert.equal(page.nextStep(), true);
  assert.equal(page.data.currentStep, 1);
  assert.equal(page.data.draft.schoolName, '虚构大学');
  assert.equal(page.nextStep(), false);
  assert.equal(page.data.stepError, '请至少添加一栋楼');
  page.addBuilding();
  page.onBuildingChange(input('', 0, 'campus'));
  page.onBuildingChange(input('01', 0, 'name'));
  page.addBuilding();
  page.onBuildingChange(input('虚构校区', 1, 'campus'));
  page.onBuildingChange(input('1', 1, 'name'));
  assert.equal(page.nextStep(), true);
  assert.equal(page.data.currentStep, 2);
  page.prevStep();
  assert.equal(page.data.currentStep, 1);
  assert.equal(page.data.draft.buildings[0].name, '01');
  assert.equal(page.data.draft.schoolName, '虚构大学');
  page.onStepTap(input('', 3));
  assert.equal(page.data.currentStep, 3);
  assert.equal(page.data.preview.buildings[0].name, '01');
  assert.equal(page.data.preview.scoringText, '不计分');
  assert.equal(page.data.saved, false);
  const urls = [];
  global.wx.navigateTo = (item) => urls.push(item && item.url);
  page.openUserImport();
  assert.deepEqual(urls, []);
  const result = await page.save();
  assert.equal(result.ok, true);
  assert.equal(saved.length, 1);
  assert.equal(saved[0].version, 0);
  assert.equal(saved[0].config.schoolName, '虚构大学');
  assert.deepEqual(saved[0].config.buildings, [
    { campus: '', name: '01' },
    { campus: '虚构校区', name: '1' }
  ]);
  assert.equal(saved[0].config.buildings[0].name === '01', true);
  assert.equal(typeof saved[0].config.buildings[0].name, 'string');
  assert.equal(saved[0].config.inspection.scoringEnabled, false);
  assert.equal(saved[0].config.inspection.issueTypes.length, 7);
  assert.equal(saved[0].config.notifications.taskTemplateId, '');
  assert.equal(saved[0].config.notifications.problemTemplateId, '');
  assert.deepEqual(Object.keys(saved[0].config).sort(), ['buildings', 'colleges', 'inspection', 'notifications', 'schoolName']);
  assert.equal(JSON.stringify(saved[0].config).includes('password'), false);
  assert.equal(page.data.saved, true);
  assert.equal(page.data.version, 1);
  assert.equal(page.data.successMessage.includes('下载模板'), true);
  assert.equal(page.data.successMessage.includes('导入学生'), true);
  page.openUserImport();
  assert.equal(page.data.userImportUrl, IMPORT_URL);
  assert.deepEqual(urls, [IMPORT_URL]);
  const repeat = await page.save();
  assert.equal(repeat.code, 'ALREADY_SAVED');
  assert.equal(saved.length, 1);
  assert.equal(page.data.draft.schoolName, '虚构大学');
});

test('向导校验拒绝超限、重复、错误编号和模板，并保留回退数据', async () => {
  const page = await openSettings({
    defaultConfig: () => emptySetup(),
    loadSchoolConfig: async () => ({ configured: false, version: 0, config: null }),
    saveSchoolConfig: async () => {
      throw new Error('无效配置不应保存');
    }
  });
  page.onSchoolNameChange(input('虚构大学'));
  page.setData({
    draft: sampleConfig({
      schoolName: '校'.repeat(61)
    })
  });
  assert.equal(page.validateStep(0), '学校名称不能超过60个字');
  page.setData({ draft: sampleConfig({ colleges: [] }) });
  assert.equal(page.validateStep(0), '请至少添加一个学院');
  page.setData({ draft: sampleConfig({ colleges: [' 计算机学院 ', '计算机学院'] }) });
  assert.equal(page.validateStep(0).includes('不能重复'), true);
  page.setData({ draft: sampleConfig({ colleges: ['院'.repeat(41)] }) });
  assert.equal(page.validateStep(0).includes('不能超过40个字'), true);

  page.setData({ draft: sampleConfig({ buildings: [{ campus: '', name: '01' }, { campus: '', name: '01' }] }) });
  assert.equal(page.validateStep(1).includes('不能重复'), true);
  page.setData({ draft: sampleConfig({ buildings: [{ campus: '', name: '01' }, { campus: '', name: '1' }] }) });
  assert.equal(page.validateStep(1), '');
  page.setData({ draft: sampleConfig({ buildings: [{ campus: '区'.repeat(41), name: '01' }] }) });
  assert.equal(page.validateStep(1).includes('校区名称不能超过40个字'), true);

  const badId = sampleConfig();
  badId.inspection.issueTypes[0].id = 'Hygiene';
  page.setData({ draft: badId });
  assert.equal(page.validateStep(2).includes('小写字母'), true);
  const badScore = sampleConfig();
  badScore.inspection.issueTypes[0].deduction = 101;
  page.setData({ draft: badScore });
  assert.equal(page.validateStep(2).includes('0到100'), true);
  const fraction = sampleConfig();
  fraction.inspection.issueTypes[0].deduction = 1.5;
  page.setData({ draft: fraction });
  assert.equal(page.validateStep(2).includes('0到100'), true);
  const category = sampleConfig();
  category.inspection.issueTypes[0].category = 'health';
  page.setData({ draft: category });
  assert.equal(page.validateStep(2).includes('分类无效'), true);

  page.setData({ draft: sampleConfig({ notifications: { taskTemplateId: 'short', problemTemplateId: '' } }) });
  assert.equal(page.validateStep(3).includes('任务通知模板'), true);
  page.setData({ draft: sampleConfig({ notifications: { taskTemplateId: '', problemTemplateId: 'bad id!!!!' } }) });
  assert.equal(page.validateStep(3).includes('问题通知模板'), true);
  page.setData({ draft: sampleConfig({ notifications: { taskTemplateId: 'task-notice', problemTemplateId: 'a'.repeat(128) } }) });
  assert.equal(page.validateStep(3), '');
  page.setData({ draft: sampleConfig({ notifications: { taskTemplateId: 'a'.repeat(129), problemTemplateId: '' } }) });
  assert.equal(page.validateStep(3).includes('任务通知模板'), true);

  page.onSchoolNameChange(input('虚构学院楼'));
  page.addCollege();
  page.onCollegeChange(input('虚构学院', page.data.draft.colleges.length - 1));
  page.removeCollege(page.data.draft.colleges.length - 1);
  assert.equal(page.data.draft.colleges.includes('虚构学院'), false);
  page.addIssue();
  const added = page.data.draft.inspection.issueTypes.length;
  page.removeIssue(added - 1);
  assert.equal(page.data.draft.inspection.issueTypes.length, added - 1);
  page.onScoringChange({ detail: { value: true } });
  assert.equal(page.data.draft.inspection.scoringEnabled, true);
  page.onIssueChange(input('80', 0, 'deduction'));
  page.onTemplateChange(input('task-notice', undefined, 'taskTemplateId'));
  const saved = [];
  installSchoolModule({
    defaultConfig: () => emptySetup(),
    loadSchoolConfig: async () => ({ configured: false, version: 0, config: null }),
    saveSchoolConfig: async (version, config) => {
      saved.push(config);
      return { configured: true, version: 1, config };
    }
  });
  page.setData({ currentStep: 3, canWrite: true, loaded: true });
  page.onSchoolNameChange(input('虚构大学'));
  const result = await page.save();
  assert.equal(result.ok, true);
  assert.equal(saved[0].inspection.scoringEnabled, true);
  assert.equal(saved[0].inspection.issueTypes[0].deduction, 80);
  assert.equal(saved[0].notifications.taskTemplateId, 'task-notice');
  assert.equal(saved[0].password, undefined);
});

test('读取失败、无权限和无法识别时禁止保存', async () => {
  const saves = [];
  const forbidden = await openSettings({
    defaultConfig: () => emptySetup(),
    loadSchoolConfig: async () => {
      const error = new Error('无权配置');
      error.code = 'FORBIDDEN';
      throw error;
    },
    saveSchoolConfig: async (version, config) => {
      saves.push({ version, config });
      return { configured: true, version: 1, config };
    }
  });
  assert.equal(forbidden.data.loaded, false);
  assert.equal(forbidden.data.canWrite, false);
  assert.equal(forbidden.data.loadError.kind, 'permission');
  assert.equal(forbidden.data.loadError.title, '没有配置权限');
  const blocked = await forbidden.save();
  assert.equal(blocked.code, 'NOT_READY');
  assert.equal(saves.length, 0);

  const offline = await openSettings({
    defaultConfig: () => emptySetup(),
    loadSchoolConfig: async () => {
      const error = new Error('offline');
      error.code = 'OFFLINE';
      throw error;
    },
    saveSchoolConfig: async () => ({ configured: true, version: 1, config: sampleConfig() })
  });
  assert.equal(offline.data.loadError.kind, 'offline');
  assert.equal(offline.data.loadError.message.includes('不能保存'), true);
  assert.equal((await offline.save()).code, 'NOT_READY');

  const expired = await openSettings({
    defaultConfig: () => emptySetup(),
    loadSchoolConfig: async () => {
      const error = new Error('登录失效');
      error.code = 'UNAUTHENTICATED';
      throw error;
    },
    saveSchoolConfig: async () => ({ configured: true, version: 1, config: sampleConfig() })
  });
  assert.equal(expired.data.loadError.title, '登录已失效');

  const unrecognized = await openSettings({
    defaultConfig: () => emptySetup(),
    loadSchoolConfig: async () => ({ configured: true, version: 3, config: { schoolName: '虚构大学' } }),
    saveSchoolConfig: async () => ({ configured: true, version: 4, config: sampleConfig() })
  });
  assert.equal(unrecognized.data.canWrite, false);
  assert.equal(unrecognized.data.loadError.code, 'INVALID_CONFIG');
  assert.equal((await unrecognized.save()).code, 'NOT_READY');

  let loads = 0;
  const anonymous = await openSettings({
    defaultConfig: () => {
      throw new Error('匿名不应取默认配置');
    },
    loadSchoolConfig: async () => {
      loads += 1;
      return { configured: false, version: 0, config: null };
    },
    saveSchoolConfig: async () => ({ configured: true, version: 1, config: sampleConfig() })
  }, { ok: false, user: null, mustChangePassword: true });
  assert.equal(loads, 0);
  assert.equal(anonymous.data.canWrite, false);
  assert.equal(anonymous.data.loadError.kind, 'permission');
});

test('保存失败可重试，离线保持草稿，冲突必须重载后再写', async () => {
  let saveMode = 'fail';
  let loadVersion = 3;
  const calls = [];
  const stored = sampleConfig();
  const page = await openSettings({
    defaultConfig: () => emptySetup(),
    loadSchoolConfig: async () => ({ configured: true, version: loadVersion, config: JSON.parse(JSON.stringify(stored)) }),
    saveSchoolConfig: async (version, config) => {
      calls.push({ version, schoolName: config.schoolName });
      if (saveMode === 'fail') {
        const error = new Error('保存遇到虚构故障');
        error.code = 'SAVE_FAILED';
        throw error;
      }
      if (saveMode === 'offline') {
        const error = new Error('timeout');
        error.code = 'TIMEOUT';
        throw error;
      }
      if (saveMode === 'conflict') {
        const error = new Error('版本冲突，请重载');
        error.code = 'VERSION_CONFLICT';
        throw error;
      }
      if (saveMode === 'expired') {
        const error = new Error('会话失效');
        error.code = 'SESSION_EXPIRED';
        throw error;
      }
      return { configured: true, version: version + 1, config };
    }
  });
  assert.equal(page.data.mode, 'edit');
  page.onSchoolNameChange(input('虚构大学新名'));
  assert.equal(page.data.dirty, true);
  const urls = [];
  global.wx.navigateTo = (item) => urls.push(item && item.url);
  let result = await page.save();
  assert.equal(result.ok, false);
  assert.equal(page.data.saved, false);
  assert.equal(page.data.statusBanner.kind, 'failure');
  assert.equal(page.data.statusBanner.message, '保存遇到虚构故障');
  assert.equal(page.data.canWrite, true);
  assert.equal(page.data.draft.schoolName, '虚构大学新名');
  page.openUserImport();
  assert.deepEqual(urls, []);

  saveMode = 'offline';
  result = await page.save();
  assert.equal(page.data.statusBanner.kind, 'offline');
  assert.equal(page.data.canWrite, true);
  assert.equal(page.data.draft.schoolName, '虚构大学新名');

  saveMode = 'conflict';
  result = await page.save();
  assert.equal(result.code, 'VERSION_CONFLICT');
  assert.equal(page.data.statusBanner.kind, 'conflict');
  assert.equal(page.data.statusBanner.message, '版本冲突，请重载');
  assert.equal(page.data.canWrite, false);
  assert.equal(calls.length, 3);
  const blocked = await page.save();
  assert.equal(blocked.code, 'NOT_READY');
  assert.equal(calls.length, 3);

  loadVersion = 4;
  stored.schoolName = '服务器上的虚构大学';
  await page.reloadFromServer();
  assert.equal(page.data.canWrite, true);
  assert.equal(page.data.version, 4);
  assert.equal(page.data.draft.schoolName, '服务器上的虚构大学');
  page.onSchoolNameChange(input('重载后的虚构大学'));
  saveMode = 'ok';
  result = await page.save();
  assert.equal(result.ok, true);
  assert.equal(page.data.saved, true);
  assert.equal(calls[calls.length - 1].version, 4);
  assert.equal(calls[calls.length - 1].schoolName, '重载后的虚构大学');
  const callsAfterSuccess = calls.length;
  const repeat = await page.save();
  assert.equal(repeat.code, 'ALREADY_SAVED');
  assert.equal(calls.length, callsAfterSuccess);
  assert.equal(page.data.draft.schoolName, '重载后的虚构大学');

  page.continueEditing();
  saveMode = 'expired';
  page.onSchoolNameChange(input('失效前的名字'));
  result = await page.save();
  assert.equal(page.data.statusBanner.title, '登录已失效');
  assert.equal(page.data.canWrite, false);
});

test('保存进行中忽略重复提交，已有配置编辑不套用默认值', async () => {
  let release;
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  let calls = 0;
  let defaultsCalled = 0;
  const existing = sampleConfig();
  const page = await openSettings({
    defaultConfig: () => {
      defaultsCalled += 1;
      return emptySetup();
    },
    loadSchoolConfig: async () => ({ configured: true, version: 5, config: JSON.parse(JSON.stringify(existing)) }),
    saveSchoolConfig: (version, config) => {
      calls += 1;
      return gate.then(() => ({ configured: true, version: version + 1, config }));
    }
  });
  assert.equal(defaultsCalled, 0);
  assert.equal(page.data.draft.schoolName, '虚构大学');
  assert.deepEqual(page.data.draft.colleges, existing.colleges);
  page.onSchoolNameChange(input('编辑中的虚构大学'));
  const first = page.save();
  const second = page.save();
  assert.equal(page.data.saving, true);
  assert.equal(calls, 1);
  release();
  const firstResult = await first;
  const secondResult = await second;
  assert.equal(firstResult.ok, true);
  assert.equal(secondResult.code, 'SAVING');
  assert.equal(page.data.version, 6);
  assert.equal(calls, 1);
  assert.equal(defaultsCalled, 0);
  const third = await page.save();
  assert.equal(third.code, 'ALREADY_SAVED');
  assert.equal(calls, 1);
  page.continueEditing();
  assert.equal(page.data.saved, false);
  assert.equal(page.data.currentStep, 0);
  assert.equal(page.data.draft.schoolName, '编辑中的虚构大学');
});

test('重新加载失败时保留已读草稿并继续禁止写入', async () => {
  let fail = false;
  const page = await openSettings({
    defaultConfig: () => emptySetup(),
    loadSchoolConfig: async () => {
      if (fail) {
        const error = new Error('暂时读不到');
        error.code = 'NETWORK';
        throw error;
      }
      return { configured: true, version: 2, config: sampleConfig() };
    },
    saveSchoolConfig: async () => {
      throw new Error('重载失败后不应保存');
    }
  });
  page.onSchoolNameChange(input('未保存的虚构大学'));
  fail = true;
  await page.reloadFromServer();
  assert.equal(page.data.loaded, true);
  assert.equal(page.data.canWrite, false);
  assert.equal(page.data.draft.schoolName, '未保存的虚构大学');
  assert.equal(page.data.statusBanner.kind, 'offline');
  assert.equal((await page.save()).code, 'NOT_READY');
});

test('账号变化和无效版本会停止写入', async () => {
  const changed = await openSettings({
    defaultConfig: () => emptySetup(),
    loadSchoolConfig: async () => {
      const error = new Error('登录账号已变化，请重试');
      error.code = 'ACCOUNT_CHANGED';
      throw error;
    },
    saveSchoolConfig: async () => {
      throw new Error('不应保存');
    }
  });
  assert.equal(changed.data.canWrite, false);
  assert.equal(changed.data.loadError.code, 'ACCOUNT_CHANGED');
  assert.equal(changed.data.loadError.title, '登录已变化');
  assert.equal((await changed.save()).code, 'NOT_READY');

  const page = await openSettings({
    defaultConfig: () => emptySetup(),
    loadSchoolConfig: async () => ({ configured: true, version: 2, config: sampleConfig() }),
    saveSchoolConfig: async () => {
      const error = new Error('配置版本无效，请刷新后重试');
      error.code = 'INVALID_VERSION';
      throw error;
    }
  });
  const result = await page.save();
  assert.equal(result.code, 'INVALID_VERSION');
  assert.equal(page.data.canWrite, false);
  assert.equal(page.data.statusBanner.kind, 'conflict');
  assert.equal(page.data.statusBanner.retry, true);
});

test('下拉刷新在有未保存修改时先确认', async () => {
  let loads = 0;
  const page = await openSettings({
    defaultConfig: () => emptySetup(),
    loadSchoolConfig: async () => {
      loads += 1;
      return { configured: false, version: 0, config: null };
    },
    saveSchoolConfig: async (version, config) => ({ configured: true, version: 1, config })
  });
  assert.equal(loads, 1);
  page.onSchoolNameChange(input('虚构大学'));
  global.wx.showModal = (item) => {
    page.__modal = item;
  };
  page.onPullDownRefresh();
  assert.equal(page.__modal.title, '重新加载配置');
  page.__modal.success({ confirm: false });
  assert.equal(loads, 1);
  assert.equal(page.data.draft.schoolName, '虚构大学');
  page.onPullDownRefresh();
  page.__modal.success({ confirm: true });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(loads, 2);
  assert.equal(page.data.draft.schoolName, '');
});
