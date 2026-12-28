const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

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
  const navigations = [];
  const toasts = [];
  const storageReads = [];
  global.wx = {
    getStorageSync(key) {
      storageReads.push(key);
      return { role: 'admin', isLoggedIn: true, loginPersistent: true, _id: 'cached-admin' };
    },
    setStorageSync() {},
    removeStorageSync() {},
    reLaunch(options) {
      navigations.push(options && options.url);
    },
    navigateTo() {},
    showToast(options) {
      toasts.push(options || {});
    },
    showLoading() {},
    hideLoading() {},
    stopPullDownRefresh() {},
    showModal() {},
    previewImage() {},
    chooseMedia() {},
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
      userInfo: { role: 'admin', isLoggedIn: true, _id: 'cached-admin' },
      userRole: 'admin',
      hasLogin: true,
      loginPersistent: true
    },
    confirmSession
  };
  global.getApp = () => app;
  global.getCurrentPages = () => [];
  return { app, calls, uploads, navigations, toasts, storageReads };
}

test('学生首页用服务端会话加载本人寝室，不读本地登录标记', async () => {
  const host = installHost(async (options) => {
    assert.equal(options.role, 'student');
    return {
      ok: true,
      mustChangePassword: false,
      user: {
        _id: 'student-1',
        role: 'student',
        name: '演示学生',
        studentId: 'S-DEMO-0001',
        dormitoryNumber: 'DEMO-1-101',
        isLoggedIn: false
      }
    };
  }, (options) => {
    if (options.name === 'getDormitoryInfo') {
      return {
        success: true,
        data: {
          number: 'DEMO-1-101',
          building: '演示楼',
          members: [{ name: '演示学生' }],
          inspections: []
        }
      };
    }
    return { success: true, data: [] };
  });
  const page = bindPage(loadDefinition('pages/student/home/home.js'));
  await page.onLoad();
  await page.onShow();
  assert.equal(page.data.dormitoryInfo.number, 'DEMO-1-101');
  assert.equal(host.navigations.length, 0);
  assert.equal(host.storageReads.length, 0);
  const dormCalls = host.calls.filter((item) => item.name === 'getDormitoryInfo');
  assert.equal(dormCalls.length, 1);
  assert.deepEqual(dormCalls[0].data, { includeMembers: true });
  assert.equal(page.data.userInfo.role, 'student');
  assert.equal(page.data.userInfo.isLoggedIn, undefined);
});

test('会话确认超时或无效时学生首页不跳登录，也不用缓存继续查寝室', async () => {
  const host = installHost(async () => ({
    ok: false,
    timeout: true,
    code: 'TIMEOUT',
    user: null,
    mustChangePassword: false
  }), () => ({ success: true, data: { number: 'OTHER-9-999', members: [] } }));
  const page = bindPage(loadDefinition('pages/student/home/home.js'));
  await page.onLoad();
  await page.onShow();
  assert.equal(host.navigations.length, 0);
  assert.equal(host.calls.some((item) => item.name === 'getDormitoryInfo'), false);
  assert.equal(page.data.dormitoryInfo.number, '');
});

test('检查页只请求一次本人记录，整改按检查字段提交', async () => {
  const host = installHost(async () => ({
    ok: true,
    mustChangePassword: false,
    user: { _id: 'student-1', role: 'student', name: '演示学生', studentId: 'S-DEMO-0001' }
  }), (options) => {
    if (options.name === 'getStudentInspections') {
      return { success: true, data: { recentInspections: [], rectificationList: [], historyInspections: [] } };
    }
    if (options.name === 'getStudentInspectionStats') {
      return { success: true, data: { totalInspections: 1, avgScore: 90, pendingRectifications: 1, completedRectifications: 0 } };
    }
    if (options.name === 'submitRectification') {
      return { success: true, message: '整改提交成功', data: { rectificationId: 'rect-1' } };
    }
    return { success: false, message: '意外调用' };
  });
  const page = bindPage(loadDefinition('pages/student/inspection/inspection.js'));
  await page.onLoad();
  await page.onShow();
  assert.equal(host.calls.filter((item) => item.name === 'getStudentInspections').length, 1);
  assert.deepEqual(host.calls.find((item) => item.name === 'getStudentInspections').data, {});
  assert.equal(host.storageReads.length, 0);
  assert.equal(host.navigations.length, 0);

  page.setData({
    showRectificationDialog: true,
    currentRectification: { id: 'inspection-1' },
    rectificationForm: {
      inspectionId: 'inspection-1',
      description: '地面纸屑已清理（虚构联调）',
      photos: [{ url: 'cloud://local/e2e-rectification' }],
      completedTime: ''
    }
  });
  await page.submitRectification();
  const submitted = host.calls.filter((item) => item.name === 'submitRectification');
  assert.equal(submitted.length, 1);
  assert.equal(submitted[0].data.inspectionId, 'inspection-1');
  assert.equal(submitted[0].data.content, '地面纸屑已清理（虚构联调）');
  assert.deepEqual(submitted[0].data.photos, ['cloud://local/e2e-rectification']);
  assert.equal(typeof submitted[0].data.time, 'string');
  assert.equal(submitted[0].data.time.length <= 40, true);
  assert.equal(submitted[0].data.rectificationForm, undefined);
  assert.equal(submitted[0].data.studentId, undefined);
  assert.equal(page.data.showRectificationDialog, false);
  assert.equal(host.toasts.some((item) => item.title === '提交成功'), true);
  assert.equal(host.uploads.length, 0);
});

test('整改照片先上传临时文件，失败时保留表单', async () => {
  let failSubmit = true;
  const host = installHost(async () => ({
    ok: true,
    user: { _id: 'student-1', role: 'student' },
    mustChangePassword: false
  }), (options) => {
    if (options.name === 'getStudentInspections') {
      return { success: true, data: { recentInspections: [], rectificationList: [], historyInspections: [] } };
    }
    if (options.name === 'submitRectification' && failSubmit) {
      return { success: false, code: 'FORBIDDEN', message: '无权限提交该寝室的整改' };
    }
    if (options.name === 'submitRectification') {
      return { success: true, message: '整改提交成功' };
    }
    return { success: false, message: '意外调用' };
  });
  const page = bindPage(loadDefinition('pages/student/inspection/inspection.js'));
  page.setData({
    showRectificationDialog: true,
    currentRectification: { inspectionId: 'inspection-2' },
    rectificationForm: {
      inspectionId: '',
      description: '已补充照片',
      photos: [{ tempFilePath: 'http://tmp/rectification.jpg' }],
      completedTime: ''
    }
  });
  await page.submitRectification();
  assert.equal(host.uploads.length, 1);
  assert.equal(host.uploads[0].filePath, 'http://tmp/rectification.jpg');
  const failed = host.calls.find((item) => item.name === 'submitRectification');
  assert.deepEqual(failed.data.photos, ['cloud://local/uploaded-photo']);
  assert.equal(failed.data.inspectionId, 'inspection-2');
  assert.equal(failed.data.content, '已补充照片');
  assert.equal(page.data.showRectificationDialog, true);
  assert.equal(host.toasts.some((item) => item.title === '无权限提交该寝室的整改'), true);

  failSubmit = false;
  host.toasts.length = 0;
  await page.submitRectification();
  assert.equal(page.data.showRectificationDialog, false);
  assert.equal(host.toasts.some((item) => item.title === '提交成功'), true);
});

test('旧用户工具不再把本地永久登录当成已登录', () => {
  installHost(async () => ({ ok: false, user: null }), () => ({ success: false }));
  delete require.cache[require.resolve('../utils/user-utils')];
  const userUtils = require('../utils/user-utils');
  assert.equal(userUtils.restoreUserLoginState(), null);
  assert.equal(userUtils.isUserLoggedIn(), false);
  assert.equal(userUtils.getCurrentUserInfo(), null);
});
