'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { describe, test, afterEach } = require('node:test');

const ROOT = path.resolve(__dirname, '..');
const MODULE_PATH = path.join(ROOT, 'utils/school-config.js');
const OLD_TASK_ID = '1e3udFGswrG7AP8AGc30wBuPNc9_7NZCQpsJjExcjEU';
const OLD_PROBLEM_ID = 'p_xOo06lP-pBNly5Ds_Xh8gAt-py0Qit2AHI6TtWiXg';
const TASK_ID = 'TaskNotice01';
const PROBLEM_ID = 'ProblemNote1';

function read(relativePath) {
  return fs.readFileSync(path.join(ROOT, relativePath), 'utf8');
}

function loadModule() {
  delete require.cache[require.resolve(MODULE_PATH)];
  return require(MODULE_PATH);
}

function applyData(data, update) {
  Object.keys(update || {}).forEach((key) => {
    if (!key.includes('.')) {
      data[key] = update[key];
      return;
    }
    const parts = key.split('.');
    let cursor = data;
    for (let index = 0; index < parts.length - 1; index += 1) {
      if (!cursor[parts[index]] || typeof cursor[parts[index]] !== 'object') cursor[parts[index]] = {};
      cursor = cursor[parts[index]];
    }
    cursor[parts[parts.length - 1]] = update[key];
  });
}

function bindPage(definition) {
  const page = {
    data: JSON.parse(JSON.stringify(definition.data)),
    _alive: true,
    setData(update, callback) {
      applyData(this.data, update);
      if (typeof callback === 'function') callback.call(this);
    }
  };
  Object.keys(definition).forEach((key) => {
    if (key === 'data') return;
    const value = definition[key];
    page[key] = typeof value === 'function' ? value.bind(page) : value;
  });
  return page;
}

function loadPage(relativePath) {
  const file = path.join(ROOT, relativePath);
  let definition = null;
  global.Page = (value) => {
    definition = value;
  };
  delete require.cache[require.resolve(file)];
  require(file);
  if (!definition) throw new Error('页面没有注册 ' + relativePath);
  return definition;
}

function adminUser(id) {
  return {
    ok: true,
    mustChangePassword: false,
    user: { _id: id || 'admin-1', id: id || 'admin-1', role: 'admin', name: '示例管理员' }
  };
}

function teacherUser() {
  return {
    ok: true,
    mustChangePassword: false,
    user: { _id: 'teacher-1', id: 'teacher-1', role: 'teacher', name: '示例教师', department: '存档学院' }
  };
}

function studentUser() {
  return {
    ok: true,
    mustChangePassword: false,
    user: { _id: 'student-1', id: 'student-1', role: 'student', name: '示例学生', studentId: 'S-DEMO-0001' }
  };
}

function installSession(sessionFor, cloud) {
  const calls = [];
  const subscribes = [];
  const toasts = [];
  const storageWrites = [];
  const navigations = [];
  const app = {
    globalData: {
      userInfo: { _id: 'teacher-1', id: 'teacher-1', role: 'teacher', userId: 'teacher-1' },
      userRole: 'teacher',
      hasLogin: false
    },
    confirmSession: async (options) => sessionFor(options || {}),
    setUserInfo() {},
    logout() {}
  };
  global.getApp = () => app;
  global.wx = {
    cloud: {
      callFunction(options) {
        calls.push({ name: options && options.name, data: options && options.data });
        const result = cloud(options || {});
        return Promise.resolve({ result });
      }
    },
    getStorageSync() { return ''; },
    setStorageSync(key, value) { storageWrites.push({ key, value }); },
    removeStorageSync() {},
    showToast(options) { toasts.push(options || {}); },
    showLoading() {},
    hideLoading() {},
    showModal() {},
    navigateTo(options) { navigations.push(options && options.url); },
    navigateBack() {},
    reLaunch() {},
    stopPullDownRefresh() {},
    getSetting() {
      return Promise.resolve({ subscriptionsSetting: { itemSettings: {}, mainSwitch: true }, authSetting: { 'scope.subscribeMessage': true } });
    },
    requestSubscribeMessage(options) {
      subscribes.push(options || {});
      const result = {};
      ((options && options.tmplIds) || []).forEach((id) => {
        result[id] = 'accept';
      });
      return Promise.resolve(result);
    },
    nextTick(callback) { callback(); }
  };
  return { app, calls, subscribes, toasts, storageWrites, navigations };
}

function configured(config) {
  return { configured: true, version: 1, config: config };
}

afterEach(() => {
  delete global.Page;
  delete global.wx;
  delete global.getApp;
  delete require.cache[require.resolve(MODULE_PATH)];
});

describe('学校配置客户端', () => {
  test('默认配置是独立副本，沿用四个学院和七个问题标签', () => {
    const school = loadModule();
    const first = school.defaultConfig();
    const second = school.defaultConfig();
    assert.equal(first.schoolName, '');
    assert.deepEqual(first.colleges, ['计算机学院', '电子工程学院', '机械工程学院', '经济管理学院']);
    assert.deepEqual(first.buildings, []);
    assert.equal(first.inspection.scoringEnabled, false);
    assert.equal(first.inspection.issueTypes.length, 7);
    assert.deepEqual(first.inspection.issueTypes.map((item) => item.id), [
      'hygiene_poor', 'smoking', 'balcony_clutter', 'electrical_hazard', 'fire_hazard', 'weapon', 'pet'
    ]);
    assert.equal(first.inspection.issueTypes.every((item) => item.deduction === 0), true);
    assert.deepEqual(first.notifications, { taskTemplateId: '', problemTemplateId: '' });
    first.schoolName = '被改掉的学校';
    first.colleges.push('临时学院');
    first.buildings.push({ campus: '东校区', name: '01' });
    first.inspection.issueTypes[0].name = '被改掉的标签';
    first.notifications.taskTemplateId = TASK_ID;
    assert.equal(second.schoolName, '');
    assert.equal(second.colleges.includes('临时学院'), false);
    assert.deepEqual(second.buildings, []);
    assert.equal(second.inspection.issueTypes[0].name, '寝室内卫生较差');
    assert.equal(second.notifications.taskTemplateId, '');
    assert.equal(school.defaultConfig().colleges.length, 4);
  });

  test('未登录不拉取配置，失败信息带 code，版本冲突保持原样', async () => {
    const school = loadModule();
    const source = read('utils/school-config.js');
    assert.match(source, /wx\.cloud\.callFunction\(\{\s*name:\s*'getSchoolConfig'/);
    assert.match(source, /wx\.cloud\.callFunction\(\{\s*name:\s*'saveSchoolConfig'/);
    assert.equal(source.includes('setStorageSync'), false);
    assert.equal(source.includes('getStorageSync'), false);

    const loggedOut = installSession(async () => ({ ok: false, code: 'UNAUTHENTICATED', message: '请重新登录', user: null }), () => {
      throw new Error('未登录不应调用云函数');
    });
    await assert.rejects(school.loadSchoolConfig(), (error) => {
      assert.equal(error.code, 'UNAUTHENTICATED');
      assert.equal(error.message, '请重新登录');
      return true;
    });
    assert.equal(loggedOut.calls.length, 0);

    const conflicted = installSession(async () => adminUser(), (options) => {
      assert.deepEqual(options.data, { version: 2, config: { schoolName: '示例大学' } });
      return { success: false, code: 'VERSION_CONFLICT', message: '配置已更新，请刷新' };
    });
    const draft = { schoolName: '示例大学' };
    await assert.rejects(school.saveSchoolConfig(2, draft), (error) => {
      assert.equal(error.code, 'VERSION_CONFLICT');
      assert.equal(error.message, '配置已更新，请刷新');
      assert.equal(error.config, undefined);
      return true;
    });
    assert.equal(draft.schoolName, '示例大学');
    assert.equal(conflicted.storageWrites.length, 0);
  });

  test('读写都返回 data 原样，无效版本不发起保存', async () => {
    const school = loadModule();
    const payload = { configured: false, version: 0, config: null };
    installSession(async () => adminUser(), (options) => {
      if (options.name === 'getSchoolConfig') {
        assert.deepEqual(options.data, {});
        return { success: true, data: payload };
      }
      if (options.name === 'saveSchoolConfig') {
        return { success: true, data: { configured: true, version: 1, config: options.data.config } };
      }
      throw new Error('意外调用 ' + options.name);
    });
    const loaded = await school.loadSchoolConfig();
    assert.equal(loaded, payload);
    const savedConfig = school.defaultConfig();
    savedConfig.schoolName = '示例大学';
    const saved = await school.saveSchoolConfig(0, savedConfig);
    assert.equal(saved.config, savedConfig);
    assert.equal(saved.version, 1);
    await assert.rejects(school.saveSchoolConfig(undefined, savedConfig), (error) => error.code === 'INVALID_VERSION');
    await assert.rejects(school.saveSchoolConfig(0, null), (error) => error.code === 'INVALID_CONFIG');
  });

  test('账号切换后不交回上一个账号的配置', async () => {
    const school = loadModule();
    let current = adminUser('admin-a');
    let release;
    const gate = new Promise((resolve) => {
      release = resolve;
    });
    installSession(async () => current, () => gate.then(() => ({
      success: true,
      data: { configured: true, version: 1, config: { schoolName: '甲校', colleges: ['文学院'] } }
    })));
    const pending = school.loadSchoolConfig();
    current = teacherUser();
    release();
    await assert.rejects(pending, (error) => error.code === 'ACCOUNT_CHANGED');
    current = teacherUser();
    global.wx.cloud.callFunction = (options) => {
      assert.equal(options.name, 'getSchoolConfig');
      return Promise.resolve({
        result: { success: true, data: { configured: true, version: 3, config: { schoolName: '乙校' } } }
      });
    };
    const next = await school.loadSchoolConfig({ role: 'teacher' });
    assert.equal(next.config.schoolName, '乙校');
  });

  test('学院保留存量并忽略空白，楼栋只标注已授权数据', () => {
    const school = loadModule();
    const names = school.collegeNames(['文学院', ' 文学院 ', ''], ['存档学院', '   ', '文学院']);
    assert.deepEqual(names, ['文学院', '存档学院']);
    assert.deepEqual(school.collegeNames(null, ['01学院']), [
      '计算机学院', '电子工程学院', '机械工程学院', '经济管理学院', '01学院'
    ]);

    const labeled = school.labelAuthorizedBuildings({
      '01号楼': '01',
      '1号楼': '1',
      '东校区01号楼': '东校区01号楼',
      '西校区01号楼': '西校区01号楼'
    }, [
      { campus: '钱湖', name: '01' },
      { campus: '东校区', name: '1' },
      { campus: '西校区', name: '1' },
      { campus: '', name: '02' },
      { campus: '南校区', name: '9' }
    ]);
    assert.deepEqual(labeled.buildings, ['钱湖01号楼', '1号楼', '东校区01号楼', '西校区01号楼']);
    assert.equal(labeled.buildingMapping['钱湖01号楼'], '01');
    assert.equal(labeled.buildingMapping['1号楼'], '1');
    assert.equal(Object.values(labeled.buildingMapping).includes('9'), false);
    assert.equal(Object.values(labeled.buildingMapping).includes('02'), false);
    assert.equal(school.buildingLabelFor('01', labeled.buildingMapping), '钱湖01号楼');
    assert.equal(school.buildingLabelFor('', labeled.buildingMapping), '');

    const collided = school.labelAuthorizedBuildings({
      '01号楼': '01',
      '钱湖01号楼': '钱湖01号楼'
    }, [{ campus: '钱湖', name: '01' }]);
    assert.equal(collided.buildingMapping['钱湖01号楼'], '钱湖01号楼');
    assert.equal(collided.buildingMapping['01号楼'], '01');
  });
});

describe('页面消费学校配置', () => {
  test('旧模板号已从教师设置和学生上报移除', () => {
    ['pages/teacher/settings/settings.js', 'pages/student/report-menu/report-menu.js'].forEach((file) => {
      const text = read(file);
      assert.equal(text.includes(OLD_TASK_ID), false, file);
      assert.equal(text.includes(OLD_PROBLEM_ID), false, file);
      assert.equal(text.includes('p_xOo06'), false, file);
      assert.equal(text.includes('1e3udFG'), false, file);
    });
  });

  test('管理员读取失败可重试，不盲写学校配置，空白学院保持空白', async () => {
    let mode = 'fail';
    const host = installSession(async (options) => {
      assert.equal(options.role, 'admin');
      return adminUser();
    }, (options) => {
      if (options.name === 'getSchoolConfig') {
        if (mode === 'fail') return { success: false, code: 'SCHOOL_CONFIG_UNAVAILABLE', message: '学校配置暂时无法读取' };
        return {
          success: true,
          data: configured({
            schoolName: '示例大学',
            colleges: ['文学院'],
            buildings: [],
            inspection: { scoringEnabled: false, issueTypes: [] },
            notifications: { taskTemplateId: '', problemTemplateId: '' }
          })
        };
      }
      if (options.name === 'addUser') return { success: true, data: { temporaryPassword: 'Temp-pass-009', mustChangePassword: true } };
      return { success: true, data: { userList: [], hasMore: false } };
    });
    const page = bindPage(loadPage('pages/admin/users/users.js'));
    await page.loadSchoolConfigState();
    assert.equal(page.data.schoolConfigRetry, true);
    assert.match(page.data.schoolConfigStatus, /请重试|暂时无法读取/);
    assert.deepEqual(page.data.departmentOptions.map((item) => item.value), ['计算机学院', '电子工程学院', '机械工程学院', '经济管理学院']);
    page.showAddUser();
    assert.equal(page.data.newUser.college, '');
    page.setData({
      'newUser.name': '韩老师',
      'newUser.phone': '13800008111',
      'newUser.role': 'teacher'
    });
    page.saveUser();
    await Promise.resolve();
    assert.equal(host.calls.some((item) => item.name === 'saveSchoolConfig'), false);
    assert.equal(host.calls.some((item) => item.name === 'addUser'), true);
    assert.equal(host.calls.find((item) => item.name === 'addUser').data.college, '');
    assert.equal(host.calls.find((item) => item.name === 'addUser').data.department, '');

    mode = 'ready';
    page.setData({ newUser: { college: '' } });
    await page.retrySchoolConfig();
    assert.equal(page.data.schoolConfigRetry, false);
    assert.equal(page.data.schoolLabel, '示例大学');
    assert.deepEqual(page.data.departmentOptions.map((item) => item.value), ['文学院']);
    assert.equal(page.data.newUser.college, '');
    page.setData({
      selectedUser: { _id: 'user-9', name: '陈同学', college: '计算机学院', department: '计算机学院', phone: '13800008003', role: 'student' }
    });
    page.editUser();
    assert.equal(page.data.newUser.college, '计算机学院');
    assert.equal(page.data.departmentOptions.some((item) => item.value === '计算机学院'), true);
    assert.equal(page.data.departmentOptions.some((item) => item.value === '文学院'), true);
  });

  test('教师设置只订阅已配置模板，未配置不标成功', async () => {
    const responses = [];
    const host = installSession(async (options) => {
      assert.equal(options.role, 'teacher');
      return teacherUser();
    }, () => ({
      success: true,
      data: configured({
        schoolName: '示例大学',
        colleges: ['文学院'],
        buildings: [],
        inspection: { scoringEnabled: false, issueTypes: [] },
        notifications: { taskTemplateId: TASK_ID, problemTemplateId: 'bad id' }
      })
    }));
    global.wx.requestSubscribeMessage = (options) => {
      host.subscribes.push(options);
      const answer = responses.shift() || 'reject';
      const result = {};
      (options.tmplIds || []).forEach((id) => {
        result[id] = answer;
      });
      return Promise.resolve(result);
    };
    const page = bindPage(loadPage('pages/teacher/settings/settings.js'));
    page.setData({ userInfo: { _id: 'teacher-1', department: '存档学院' } });
    await page.refreshSchoolConfig();
    assert.equal(page.data.schoolLabel, '示例大学');
    assert.equal(page.data.taskSubscribeEnabled, true);
    assert.equal(page.data.problemSubscribeEnabled, false);
    assert.equal(page.data.problemSubscribeHint, '消息模板不可用');
    assert.equal(page.data.departmentNames.includes('文学院'), true);
    assert.equal(page.data.departmentNames.includes('存档学院'), true);
    assert.equal(page.data.subscriptionStatus, 'unsubscribed');

    await page.onSubscribeProblem();
    assert.equal(host.subscribes.length, 0);
    assert.equal(host.toasts.some((item) => item.icon === 'success'), false);

    responses.push('reject');
    await page.onSubscribeTask();
    assert.deepEqual(host.subscribes[0].tmplIds, [TASK_ID]);
    assert.equal(page.data.subscriptionStatus, 'unsubscribed');
    assert.equal(host.toasts.some((item) => item.title === '订阅成功'), false);

    responses.push('accept');
    await page.onSubscribeTask();
    assert.equal(host.toasts.some((item) => item.title === '订阅成功'), true);
    assert.equal(host.calls.some((item) => item.name === 'updateUserSubscriptionStatus'), true);
  });

  test('学生上报在配置不可用时仍可查寝，只配一个模板时只订阅那一个', async () => {
    let configMode = 'down';
    const subscribeAnswers = [];
    const host = installSession(async (options) => {
      assert.equal(options.role, 'student');
      return studentUser();
    }, (options) => {
      if (options.name === 'getUserInfo') {
        return { success: true, data: { _id: 'student-1', role: 'student', name: '示例学生', studentId: 'S-DEMO-0001', _openid: 'bound' } };
      }
      if (options.name === 'getStudentInspectionTasks') return { success: true, data: [{ dormitoryNumber: 'DEMO-1-101' }] };
      if (options.name === 'getSchoolConfig') {
        if (configMode === 'down') return { success: false, message: '学校配置暂时无法读取' };
        return {
          success: true,
          data: configured({
            schoolName: '示例大学',
            colleges: ['文学院'],
            buildings: [],
            inspection: { scoringEnabled: false, issueTypes: [] },
            notifications: { taskTemplateId: '', problemTemplateId: PROBLEM_ID }
          })
        };
      }
      return { success: false, message: '意外调用' };
    });
    global.wx.requestSubscribeMessage = (options) => {
      host.subscribes.push(options);
      const answer = subscribeAnswers.shift() || 'reject';
      const result = {};
      (options.tmplIds || []).forEach((id) => {
        result[id] = answer;
      });
      return Promise.resolve(result);
    };
    const page = bindPage(loadPage('pages/student/report-menu/report-menu.js'));
    page._alive = true;
    await page.onLoad();
    assert.equal(page.data.hasInspectionTask, true);
    assert.equal(page.data.schoolConfigMode, 'unavailable');
    assert.equal(page.data.stepsCurrent, 1);
    const beforeNavigate = host.navigations.length;
    page.navigateToInspection();
    assert.equal(host.navigations.length, beforeNavigate + 1);
    await page.onSubscribeTask();
    await page.onSubscribeProblem();
    assert.equal(host.subscribes.length, 0);
    assert.equal(host.toasts.some((item) => item.title === '订阅成功'), false);

    configMode = 'one';
    page._skipShow = false;
    await page.bootstrap();
    assert.equal(page.data.problemSubscribeEnabled, true);
    assert.equal(page.data.taskSubscribeEnabled, false);
    assert.equal(page.data.schoolLabel, '示例大学');
    subscribeAnswers.push('reject');
    await page.onSubscribeProblem();
    assert.deepEqual(host.subscribes[0].tmplIds, [PROBLEM_ID]);
    assert.equal(host.toasts.some((item) => item.title === '订阅成功'), false);
    subscribeAnswers.push('accept');
    await page.onSubscribeProblem();
    assert.equal(page.data.subProblemAccepted, true);
    assert.equal(host.toasts.some((item) => item.title === '订阅成功'), true);
    assert.equal(page.data.hasInspectionTask, true);
  });

  test('寝室筛选只使用已授权楼栋，保留前导零和不同校区', async () => {
    installSession(async (options) => {
      assert.equal(options.role, 'teacher');
      return teacherUser();
    }, (options) => {
      if (options.name === 'getDormitoryFilterOptions') {
        return {
          success: true,
          data: {
            buildings: ['01号楼', '1号楼', '东校区01号楼', '西校区01号楼'],
            floors: ['1楼'],
            classes: [],
            buildingMapping: {
              '01号楼': '01',
              '1号楼': '1',
              '东校区01号楼': '东校区01号楼',
              '西校区01号楼': '西校区01号楼'
            }
          }
        };
      }
      if (options.name === 'getSchoolConfig') {
        return {
          success: true,
          data: configured({
            schoolName: '示例大学',
            colleges: ['文学院'],
            buildings: [
              { campus: '钱湖', name: '01' },
              { campus: '东校区', name: '1' },
              { campus: '西校区', name: '1' },
              { campus: '', name: '02' },
              { campus: '南校区', name: '9' }
            ],
            inspection: { scoringEnabled: false, issueTypes: [] },
            notifications: { taskTemplateId: '', problemTemplateId: '' }
          })
        };
      }
      throw new Error('意外调用 ' + options.name);
    });
    const page = bindPage(loadPage('pages/teacher/dormitory-list/dormitory-list.js'));
    page.setData({
      userRole: 'teacher',
      viewAll: false,
      dormitories: [
        { dormitoryNumber: 'A-101', building: '01' },
        { dormitoryNumber: 'B-101', building: '1' },
        { dormitoryNumber: 'C-101', building: '' }
      ],
      originalDormitories: []
    });
    await page.generateFilterOptions();
    assert.equal(page.data.schoolLabel, '示例大学');
    assert.equal(page.data.buildings.includes('钱湖01号楼'), true);
    assert.equal(page.data.buildings.includes('1号楼'), true);
    assert.equal(page.data.buildings.includes('东校区01号楼'), true);
    assert.equal(page.data.buildings.includes('西校区01号楼'), true);
    assert.equal(page.data.buildings.includes('南校区9号楼') || page.data.buildings.includes('9'), false);
    assert.equal(page.data.buildingMapping['钱湖01号楼'], '01');
    assert.equal(page.data.buildingMapping['1号楼'], '1');
    assert.equal(page.data.dormitories[0].buildingLabel, '钱湖01号楼');
    assert.equal(page.data.dormitories[1].buildingLabel, '1号楼');
    assert.equal(page.data.dormitories[2].buildingLabel, '');
    page.selectBuildingFilter({ currentTarget: { dataset: { value: '钱湖01号楼' } } });
    assert.equal(page.data.tempFilterOptions.building, '01');
  });

  test('查寝分配保留学生原学院，空白不被默认学院填上', async () => {
    installSession(async (options) => {
      assert.equal(options.role, 'teacher');
      return teacherUser();
    }, () => ({
      success: true,
      data: configured({
        schoolName: '示例大学',
        colleges: ['文学院'],
        buildings: [],
        inspection: { scoringEnabled: false, issueTypes: [] },
        notifications: { taskTemplateId: TASK_ID, problemTemplateId: '' }
      })
    }));
    const page = bindPage(loadPage('pages/teacher/inspection-assign/inspection-assign.js'));
    const students = [
      { name: '甲', college: '计算机学院', class: '一班', grade: '2022', studentId: 'S1', dormitoryNumber: '101' },
      { name: '乙', college: '', class: '一班', grade: '2022', studentId: 'S2', dormitoryNumber: '102' },
      { name: '丙', college: '存档学院', class: '二班', grade: '2022', studentId: 'S3', dormitoryNumber: '103' }
    ];
    page.setData({ students: students });
    await page.refreshSchoolColleges();
    assert.equal(page.data.schoolLabel, '示例大学');
    assert.equal(page.data.students[1].college, '');
    const labels = page.data.collegeOptions.map((item) => item.label);
    assert.equal(labels[0], '全部学院');
    assert.equal(labels.includes('文学院'), true);
    assert.equal(labels.includes('计算机学院'), true);
    assert.equal(labels.includes('存档学院'), true);
    assert.equal(labels.includes(''), false);
    assert.equal(page.data.filteredStudents.length, 3);
    const index = page.data.collegeOptions.findIndex((item) => item.value === '存档学院');
    page.onCollegePickerChange({ detail: { value: index } });
    assert.equal(page.data.filteredStudents.length, 1);
    assert.equal(page.data.filteredStudents[0].name, '丙');
    assert.equal(page.data.students[1].college, '');
  });
});
