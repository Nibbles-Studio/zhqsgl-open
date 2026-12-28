const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const IDENTITY_KEYS = ['studentId', 'userId', 'openid', 'openId', 'teacherId', 'phone', '_id', 'id'];

function bindPage(definition) {
  const page = {
    data: JSON.parse(JSON.stringify(definition.data)),
    _alive: true,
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
  const file = path.join(__dirname, '..', relativePath);
  let definition = null;
  global.Page = (value) => {
    definition = value;
  };
  delete require.cache[require.resolve(file)];
  require(file);
  if (!definition) throw new Error(`页面没有注册 ${relativePath}`);
  return definition;
}

function installHost(confirmSession, cloudHandler) {
  const calls = [];
  const uploads = [];
  const relaunches = [];
  const navigations = [];
  const toasts = [];
  const storageReads = [];
  const storageWrites = [];
  const logouts = [];
  const logins = [];
  global.wx = {
    getStorageSync(key) {
      storageReads.push(key);
      return { role: 'admin', isLoggedIn: true, loginPersistent: true, _id: 'cached-admin' };
    },
    setStorageSync(key) {
      storageWrites.push(key);
    },
    removeStorageSync() {},
    reLaunch(options) {
      relaunches.push(options && options.url);
    },
    navigateTo(options) {
      navigations.push(options && options.url);
    },
    navigateBack() {},
    showToast(options) {
      toasts.push(options || {});
    },
    showLoading() {},
    hideLoading() {},
    stopPullDownRefresh() {},
    showModal() {},
    previewImage() {},
    login() {
      logins.push(true);
      return Promise.resolve({ code: 'demo-code' });
    },
    getSetting() {
      return Promise.resolve({ subscriptionsSetting: { itemSettings: {}, mainSwitch: true } });
    },
    requestSubscribeMessage() {
      return Promise.resolve({});
    },
    cloud: {
      callFunction(options) {
        calls.push({ name: options && options.name, data: options && options.data });
        const result = cloudHandler(options || {});
        return Promise.resolve({ result });
      },
      uploadFile(options) {
        uploads.push(options || {});
        return Promise.resolve({ fileID: 'cloud://local/uploaded-photo' });
      }
    }
  };
  const app = {
    globalData: {
      userInfo: { role: 'admin', isLoggedIn: true, _id: 'cached-admin', name: '缓存管理员' },
      userRole: 'admin',
      hasLogin: true,
      loginPersistent: true
    },
    confirmSession,
    setUserInfo(userInfo) {
      this.globalData.userInfo = userInfo;
    },
    logout() {
      logouts.push(true);
    }
  };
  global.getApp = () => app;
  global.getCurrentPages = () => [];
  return { app, calls, uploads, relaunches, navigations, toasts, storageReads, storageWrites, logouts, logins };
}

function assertNoIdentity(data) {
  const payload = data || {};
  IDENTITY_KEYS.forEach((key) => {
    assert.equal(payload[key], undefined);
  });
}

function validStudent() {
  return async (options) => {
    assert.equal(options.role, 'student');
    return {
      ok: true,
      mustChangePassword: false,
      user: {
        _id: 'student-1',
        id: 'student-1',
        role: 'student',
        name: '演示学生',
        studentId: 'S-DEMO-0001',
        dormitoryNumber: 'DEMO-1-101',
        gender: 'male',
        phone: '13800000000',
        teacherId: 'teacher-1',
        teacherUserId: 'teacher-user-1',
        isLoggedIn: true,
        loginPersistent: true,
        openid: 'cached-openid',
        _openid: 'cached-openid'
      }
    };
  };
}

function sessionFor(kind) {
  if (kind === 'timeout') {
    return async () => ({
      ok: false,
      timeout: true,
      code: 'TIMEOUT',
      user: null,
      mustChangePassword: false
    });
  }
  if (kind === 'role') {
    return async () => ({
      ok: true,
      mustChangePassword: false,
      user: { _id: 'teacher-1', role: 'teacher', name: '演示教师', studentId: 'T-DEMO-0001' }
    });
  }
  return async () => ({
    ok: false,
    code: 'UNAUTHENTICATED',
    user: null,
    mustChangePassword: false
  });
}

async function openPage(relativePath, options) {
  const page = bindPage(loadDefinition(relativePath));
  await page.onLoad(options || {});
  await page.onShow();
  return page;
}

const guardedPages = [
  ['寝室页', 'pages/student/dormitory/dormitory.js', {}],
  ['检查列表', 'pages/student/inspections/inspections.js', {}],
  ['检查详情', 'pages/student/inspection-detail/inspection-detail.js', { id: 'inspection-1' }],
  ['个人信息', 'pages/student/user-info/user-info.js', {}],
  ['上报菜单', 'pages/student/report-menu/report-menu.js', {}]
];

for (const [label, file, options] of guardedPages) {
  for (const kind of ['timeout', 'invalid', 'role']) {
    test(`${label}在${kind}时不加载业务数据，也不退出登录`, async () => {
      const host = installHost(sessionFor(kind), () => {
        throw new Error('会话无效时不应调用业务云函数');
      });
      await openPage(file, options);
      assert.equal(host.calls.length, 0);
      assert.equal(host.relaunches.length, 0);
      assert.equal(host.logouts.length, 0);
      assert.equal(host.storageReads.length, 0);
      assert.equal(host.storageWrites.length, 0);
    });
  }
}

test('有效学生进入寝室页时按本人寝室查询，不附带缓存身份', async () => {
  const host = installHost(validStudent(), (options) => {
    if (options.name === 'getDormitoryInfo') {
      return {
        success: true,
        data: {
          number: 'DEMO-1-101',
          building: '演示楼',
          inspections: [{
            id: 'inspection-1',
            issues: ['地面纸屑'],
            rectificationStatus: 'pending',
            isStudentInspector: false
          }]
        }
      };
    }
    if (options.name === 'getRoommates') {
      return { success: true, data: { members: [{ name: '演示学生' }] } };
    }
    return { success: false, message: '意外调用' };
  });
  const page = await openPage('pages/student/dormitory/dormitory.js');
  assert.equal(page.data.dormitoryInfo.number, 'DEMO-1-101');
  assert.equal(page.data.dormitoryInfo.status, 'warning');
  assert.equal(page.data.members.length, 1);
  assert.equal(host.relaunches.length, 0);
  assert.equal(host.storageReads.length, 0);
  const dormCalls = host.calls.filter((item) => item.name === 'getDormitoryInfo');
  const roommateCalls = host.calls.filter((item) => item.name === 'getRoommates');
  assert.equal(dormCalls.length, 1);
  assert.deepEqual(dormCalls[0].data, {});
  assert.equal(roommateCalls.length, 1);
  assert.deepEqual(roommateCalls[0].data, { buildingName: '演示楼', roomNumber: 'DEMO-1-101' });
  host.calls.forEach((item) => assertNoIdentity(item.data));
});

test('寝室号未分配时不查询室友', async () => {
  const host = installHost(validStudent(), () => ({
    success: true,
    data: { number: '未分配', building: '未知楼栋', inspections: [] }
  }));
  const page = await openPage('pages/student/dormitory/dormitory.js');
  assert.deepEqual(page.data.members, []);
  assert.equal(host.calls.some((item) => item.name === 'getRoommates'), false);
  assert.deepEqual(host.calls[0].data, {});
});

test('检查列表沿用待整改筛选，且不发送学号', async () => {
  const host = installHost(validStudent(), (options) => {
    assert.equal(options.name, 'getDormitoryInfo');
    return {
      success: true,
      data: {
        inspections: [
          { id: 'pending-1', issues: ['地面纸屑'], rectificationStatus: 'pending' },
          { id: 'done-1', issues: ['阳台'], rectificationStatus: 'approved' },
          { id: 'clean-1', issues: [], status: 'completed' }
        ]
      }
    };
  });
  const page = await openPage('pages/student/inspections/inspections.js', { tab: 'pending' });
  assert.equal(page.data.activeTab, 'pending');
  assert.deepEqual(page.data.inspections.map((item) => item.id), ['pending-1']);
  assert.equal(host.calls.length, 1);
  assert.deepEqual(host.calls[0].data, {});
  assert.equal(host.storageReads.length, 0);
  assert.equal(host.relaunches.length, 0);
});

test('检查详情按记录编号读取，整改照片以字符串提交', async () => {
  const host = installHost(validStudent(), (options) => {
    if (options.name === 'getInspectionDetail') {
      return {
        success: true,
        data: {
          id: 'inspection-1',
          dormitoryNumber: 'DEMO-1-101',
          issues: ['地面纸屑'],
          photos: [],
          inspectionTime: '2026-01-02T00:00:00.000Z'
        }
      };
    }
    if (options.name === 'getPageData') {
      return { success: true, data: {} };
    }
    if (options.name === 'submitRectification') {
      return { success: true, message: '整改提交成功' };
    }
    return { success: false, message: '意外调用' };
  });
  const page = await openPage('pages/student/inspection-detail/inspection-detail.js', { id: 'inspection-1' });
  assert.equal(page.data.inspection.dormitoryNumber, 'DEMO-1-101');
  assert.equal(page.data.userInfo.role, 'student');
  assert.equal(page.data.userInfo.openid, undefined);
  assert.equal(page.data.userInfo.isLoggedIn, undefined);
  const detailCall = host.calls.find((item) => item.name === 'getInspectionDetail');
  assert.deepEqual(detailCall.data, { id: 'inspection-1' });
  const pageDataCall = host.calls.find((item) => item.name === 'getPageData');
  assert.equal(pageDataCall.data.action, 'studentInspectionRectification');
  assert.equal(pageDataCall.data.inspectionId, 'inspection-1');
  assert.equal(pageDataCall.data.studentId, undefined);
  assert.equal(host.relaunches.length, 0);
  assert.equal(host.storageReads.length, 0);

  page.setData({
    showRectificationPopup: true,
    canSubmit: true,
    rectificationDescription: '地面纸屑已清理（虚构联调）',
    rectificationPhotos: []
  });
  await page.submitRectificationForm();
  assert.equal(host.calls.some((item) => item.name === 'submitRectification'), false);
  assert.equal(page.data.showRectificationPopup, true);
  assert.equal(host.toasts.some((item) => item.title === '请上传整改照片'), true);

  page.setData({
    rectificationPhotos: [{ tempFilePath: 'http://tmp/rectification.jpg' }]
  });
  await page.submitRectificationForm();
  const submitted = host.calls.filter((item) => item.name === 'submitRectification');
  assert.equal(submitted.length, 1);
  assert.equal(submitted[0].data.inspectionId, 'inspection-1');
  assert.equal(submitted[0].data.content, '地面纸屑已清理（虚构联调）');
  assert.deepEqual(submitted[0].data.photos, ['cloud://local/uploaded-photo']);
  assert.equal(typeof submitted[0].data.time, 'string');
  assert.equal(submitted[0].data.userInfo, undefined);
  assert.equal(submitted[0].data.studentId, undefined);
  assert.equal(page.data.showRectificationPopup, false);
  assert.equal(host.uploads.length, 1);
});

test('个人信息页向服务端确认学生身份，失败时保留会话且不退出', async () => {
  const host = installHost(validStudent(), (options) => {
    assert.equal(options.name, 'getUserInfo');
    return {
      success: true,
      data: {
        _id: 'student-1',
        role: 'student',
        name: '演示学生',
        studentId: 'S-DEMO-0001',
        gender: 'female',
        phone: '13800000000',
        dormitoryNumber: 'DEMO-1-101',
        educationType: '本科生',
        isPartyMember: true,
        openid: 'raw-openid',
        _openid: 'raw-openid',
        isLoggedIn: true
      }
    };
  });
  const page = await openPage('pages/student/user-info/user-info.js');
  assert.deepEqual(host.calls[0].data, { requiredRole: 'student' });
  assert.equal(page.data.userInfo.gender, '女');
  assert.equal(page.data.userInfo.buildingNumber, 'DEMO');
  assert.equal(page.data.userInfo.identityText.includes('党员'), true);
  assert.equal(page.data.userInfo.openid, undefined);
  assert.equal(page.data.userInfo._openid, undefined);
  assert.equal(page.data.userInfo.isLoggedIn, undefined);
  assert.equal(page.data.userInfo.name, '演示学生');
  assert.equal(host.app.globalData.userInfo.isLoggedIn, undefined);
  assert.equal(host.storageReads.length, 0);
  assert.equal(host.storageWrites.length, 0);
  assert.equal(host.relaunches.length, 0);
  assert.equal(host.logouts.length, 0);

  host.calls.length = 0;
  host.toasts.length = 0;
  const failed = installHost(validStudent(), () => {
    throw new Error('超时');
  });
  const fallbackPage = await openPage('pages/student/user-info/user-info.js');
  assert.equal(fallbackPage.data.userInfo.studentId, 'S-DEMO-0001');
  assert.equal(fallbackPage.data.userInfo.gender, '男');
  assert.equal(fallbackPage.data.userInfo.buildingNumber, 'DEMO');
  assert.equal(failed.logouts.length, 0);
  assert.equal(failed.relaunches.length, 0);
  assert.equal(failed.toasts.some((item) => item.title === '网络错误，请检查网络连接'), true);
});

test('上报菜单用空身份查询任务和绑定，资料失败时仍不登出', async () => {
  const host = installHost(validStudent(), (options) => {
    if (options.name === 'getUserInfo') {
      return {
        success: true,
        data: {
          _id: 'student-1',
          role: 'student',
          name: '演示学生',
          studentId: 'S-DEMO-0001',
          teacherId: 'teacher-1',
          teacherUserId: 'teacher-user-1',
          _openid: 'raw-openid',
          openid: 'raw-openid',
          isLoggedIn: true
        }
      };
    }
    if (options.name === 'getStudentInspectionTasks') {
      return { success: true, data: [{ dormitoryNumber: 'DEMO-1-101' }] };
    }
    if (options.name === 'bindWechatAccount') {
      return { success: true };
    }
    return { success: false, message: '意外调用' };
  });
  const page = await openPage('pages/student/report-menu/report-menu.js');
  const infoCall = host.calls.find((item) => item.name === 'getUserInfo');
  const taskCall = host.calls.find((item) => item.name === 'getStudentInspectionTasks');
  assert.deepEqual(infoCall.data, { requiredRole: 'student' });
  assert.deepEqual(taskCall.data, {});
  assert.equal(page.data.hasInspectionTask, true);
  assert.equal(page.data.bindingOk, true);
  assert.equal(page.data.wechatBindingStatus, 'bound');
  assert.equal(page.data.stepsCurrent, 1);
  assert.equal(page.data.userInfo.openid, undefined);
  assert.equal(page.data.userInfo._openid, undefined);
  assert.equal(page.data.userInfo.isLoggedIn, undefined);
  assert.equal(page.data.userInfo.studentId, 'S-DEMO-0001');
  assert.equal(host.storageReads.length, 0);
  assert.equal(host.relaunches.length, 0);
  assert.equal(host.calls.some((item) => item.data && item.data.requiredRole === 'teacher'), false);

  const beforeNavigate = host.calls.length;
  page.navigateToInspection();
  assert.equal(host.calls.length, beforeNavigate);
  assert.equal(host.navigations.length, 1);
  assert.equal(host.navigations[0].includes('dormitoryNumber=DEMO-1-101'), true);
  assert.equal(host.navigations[0].includes('studentId=student-1'), true);
  assert.equal(host.navigations[0].includes('teacherId=teacher-user-1'), true);

  page.setData({ wechatBindingStatus: 'unbound', bindingOk: false });
  await page.bindWechatAccount();
  const bindCall = host.calls.find((item) => item.name === 'bindWechatAccount');
  assert.deepEqual(bindCall.data, {});
  assert.equal(host.logins.length, 1);
  assert.equal(page.data.wechatBindingStatus, 'bound');
  assert.equal(host.relaunches.length, 0);
  assert.equal(host.logouts.length, 0);

  const failed = installHost(validStudent(), (options) => {
    if (options.name === 'getUserInfo') return { success: false, message: '暂时不可用' };
    if (options.name === 'getStudentInspectionTasks') {
      return { success: true, data: [{ dormitoryNumber: 'DEMO-1-101' }] };
    }
    return { success: false, message: '意外调用' };
  });
  const fallbackPage = await openPage('pages/student/report-menu/report-menu.js');
  assert.equal(fallbackPage.data.userInfo.studentId, 'S-DEMO-0001');
  assert.equal(fallbackPage.data.userInfo.name, '演示学生');
  assert.equal(fallbackPage.data.hasInspectionTask, true);
  assert.equal(fallbackPage.data.wechatBindingStatus, 'error');
  assert.deepEqual(failed.calls.find((item) => item.name === 'getStudentInspectionTasks').data, {});
  assert.equal(failed.logouts.length, 0);
  assert.equal(failed.relaunches.length, 0);
  assert.equal(failed.toasts.some((item) => item.title === '网络错误'), true);
});
