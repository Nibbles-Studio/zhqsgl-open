'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { describe, test, beforeEach, afterEach } = require('node:test');

const ROOT = path.resolve(__dirname, '..');
const PAGE_PATH = path.join(ROOT, 'pages/admin/users/users.js');
const TEMP_PASSWORD = 'Temp-pass-001';
const RESET_PASSWORD = 'Temp-pass-002';

function quotedFields(block) {
  return [...block.matchAll(/'([^']+)'/g)].map((item) => item[1]);
}

function scopeFields() {
  const text = fs.readFileSync(path.join(ROOT, 'server/shared/scope.js'), 'utf8');
  const addBlock = text.slice(text.indexOf('const ADD_USER_FIELDS'), text.indexOf('const SEMESTER_COLLECTIONS'));
  const updateBlock = text.slice(text.indexOf('const ADMIN_USER_FIELDS'), text.indexOf('const ADD_USER_FIELDS'));
  return {
    add: quotedFields(addBlock),
    update: quotedFields(updateBlock).filter((field) => field !== 'status')
  };
}

function applyData(data, update) {
  for (const [key, value] of Object.entries(update || {})) {
    if (!key.includes('.')) {
      data[key] = value;
      continue;
    }
    const parts = key.split('.');
    let cursor = data;
    for (let index = 0; index < parts.length - 1; index += 1) {
      if (!cursor[parts[index]] || typeof cursor[parts[index]] !== 'object') cursor[parts[index]] = {};
      cursor = cursor[parts[index]];
    }
    cursor[parts[parts.length - 1]] = value;
  }
}

function loadPage() {
  const calls = [];
  const modals = [];
  const toasts = [];
  const storage = [];
  let config;
  global.Page = (definition) => {
    config = definition;
  };
  global.getApp = () => ({ globalData: {} });
  global.wx = {
    cloud: {
      callFunction(options) {
        calls.push({ name: options.name, data: options.data });
        if (options.name === 'addUser') {
          return Promise.resolve({
            result: {
              success: true,
              message: '用户已创建',
              data: {
                userId: 'user-new',
                temporaryPassword: TEMP_PASSWORD,
                mustChangePassword: true
              }
            }
          });
        }
        if (options.name === 'updateUser') {
          return Promise.resolve({ result: { success: true, message: '更新成功' } });
        }
        if (options.name === 'resetUserPassword') {
          return Promise.resolve({
            result: {
              success: true,
              data: { temporaryPassword: RESET_PASSWORD, mustChangePassword: true }
            }
          });
        }
        if (options.name === 'getAdminUsersList') {
          return Promise.resolve({
            result: {
              success: true,
              data: {
                hasMore: false,
                userList: [{
                  _id: 'user-listed',
                  name: '陈同学',
                  role: 'student',
                  status: 'active',
                  phone: '13800008003',
                  studentId: 'S2026001'
                }]
              }
            }
          });
        }
        return Promise.resolve({ result: { success: false, message: '未实现' } });
      }
    },
    showToast(options) { toasts.push(options); },
    showModal(options) { modals.push(options); },
    showLoading() {},
    hideLoading() {},
    setStorageSync(key, value) { storage.push({ key, value }); },
    getStorageSync() { return ''; },
    removeStorageSync() {}
  };
  delete require.cache[require.resolve(PAGE_PATH)];
  const exported = require(PAGE_PATH);
  const ctx = {
    data: structuredClone(config.data),
    setData(update) {
      applyData(ctx.data, update);
    }
  };
  for (const [key, value] of Object.entries(config)) {
    if (typeof value === 'function') ctx[key] = value.bind(ctx);
  }
  return { ctx, calls, modals, toasts, storage, exported };
}

async function flush() {
  await Promise.resolve();
  await Promise.resolve();
}

describe('管理员账号页与 addUser 契约', () => {
  let page;

  beforeEach(() => {
    page = loadPage();
  });

  afterEach(() => {
    delete global.Page;
    delete global.wx;
    delete global.getApp;
    delete require.cache[require.resolve(PAGE_PATH)];
  });

  test('建号载荷只含 scope 允许的字段，不提交状态和口令', async () => {
    const { ctx, calls, modals, storage, exported } = page;
    const fields = scopeFields();
    assert.deepEqual(exported.ADD_ACCOUNT_FIELDS, fields.add);
    assert.deepEqual(exported.UPDATE_ACCOUNT_FIELDS, fields.update);
    assert.equal(exported.blankUser().status, undefined);
    assert.equal(Object.hasOwn(exported.blankUser(), 'customPassword'), false);

    ctx.showAddUser();
    assert.equal(ctx.data.newUser.status, undefined);
    ctx.onNameChange({ detail: { value: '韩同学' } });
    ctx.onPhoneChange({ detail: { value: '13800008111' } });
    ctx.onRoleChange({ detail: { value: 'student' } });
    ctx.onStudentIdChange({ detail: { value: 'S2026111' } });
    ctx.onClassNameChange({ detail: { value: '计算机一班' } });
    ctx.onGenderChange({ detail: { value: '女' } });
    ctx.onCollegeChange({ detail: { value: 1 } });
    ctx.data.newUser.status = '正常';
    ctx.data.newUser.password = 'should-not-send';
    ctx.saveUser();
    await flush();

    const created = calls.filter((item) => item.name === 'addUser');
    assert.equal(created.length, 1);
    assert.equal(calls.some((item) => item.name === 'getAdminUsersList'), true);
    const payload = created[0].data;
    const college = ctx.data.departmentOptions[1].value;
    assert.equal(payload.name, '韩同学');
    assert.equal(payload.phone, '13800008111');
    assert.equal(payload.role, 'student');
    assert.equal(payload.studentId, 'S2026111');
    assert.equal(payload.className, '计算机一班');
    assert.equal(payload.gender, '女');
    assert.equal(payload.college, college);
    assert.equal(payload.department, college);
    assert.equal(Object.hasOwn(payload, 'status'), false);
    assert.equal(Object.hasOwn(payload, 'password'), false);
    assert.equal(Object.hasOwn(payload, 'passwordHash'), false);
    assert.equal(Object.hasOwn(payload, 'temporaryPassword'), false);
    assert.equal(Object.hasOwn(payload, '_id'), false);
    for (const key of Object.keys(payload)) {
      assert.equal(fields.add.includes(key), true, key);
    }
    assert.deepEqual(payload, exported.buildAccountPayload(Object.assign({}, ctx.data.newUser, {
      status: '正常',
      password: 'should-not-send'
    }), false));
    assert.equal(modals.length, 1);
    assert.match(modals[0].content, new RegExp(TEMP_PASSWORD));
    assert.equal(JSON.stringify(ctx.data).includes(TEMP_PASSWORD), false);
    assert.deepEqual(storage, []);
  });

  test('编辑不回写状态，重置只提交用户标识并展示一次临时口令', async () => {
    const { ctx, calls, modals, toasts, storage } = page;
    ctx.setData({
      selectedUser: {
        _id: 'user-9',
        id: 'user-9',
        name: '陈同学',
        phone: '13800008003',
        role: 'student',
        status: '正常',
        college: '计算机学院',
        department: '计算机学院',
        studentId: 'S2026001',
        password: 'old-secret',
        passwordHash: 'scrypt$ignored',
        temporaryPassword: 'temp-secret'
      }
    });
    ctx.editUser();
    assert.equal(ctx.data.newUser.status, undefined);
    assert.equal(ctx.data.isEditMode, true);
    ctx.saveUser();
    await flush();
    assert.equal(calls[0].name, 'updateUser');
    assert.equal(calls[0].data._id, 'user-9');
    assert.equal(Object.hasOwn(calls[0].data, 'status'), false);
    assert.equal(Object.hasOwn(calls[0].data, 'password'), false);
    assert.equal(Object.hasOwn(calls[0].data, 'passwordHash'), false);
    assert.equal(Object.hasOwn(calls[0].data, 'temporaryPassword'), false);
    assert.equal(toasts.some((item) => item.title === '更新成功'), true);
    assert.equal(modals.length, 0);

    ctx.confirmResetPassword();
    await flush();
    assert.equal(calls.at(-1).name, 'resetUserPassword');
    assert.deepEqual(calls.at(-1).data, { userId: 'user-9' });
    assert.equal(ctx.data.resetType, undefined);
    assert.equal(ctx.data.customPassword, undefined);
    assert.match(modals.at(-1).content, new RegExp(RESET_PASSWORD));
    assert.equal(JSON.stringify(ctx.data).includes(RESET_PASSWORD), false);
    assert.deepEqual(storage, []);
  });

  test('列表仍展示并筛选正常状态', async () => {
    const { ctx, calls } = page;
    const markup = fs.readFileSync(path.join(ROOT, 'pages/admin/users/users.wxml'), 'utf8');
    assert.match(markup, /displayStatus/);
    assert.match(markup, /onStatusFilterChange/);
    assert.match(markup, /statusOptions/);

    ctx.onStatusFilterChange({ detail: { value: 1 } });
    await flush();
    assert.equal(ctx.data.statusFilter, '正常');
    assert.equal(calls.at(-1).name, 'getAdminUsersList');
    assert.equal(calls.at(-1).data.statusFilter, '正常');
    assert.equal(ctx.data.userList[0].displayStatus, '正常');
    assert.equal(ctx.data.userList[0].status, 'active');

    ctx.onStatusFilterChange({ detail: { value: '禁用' } });
    await flush();
    assert.equal(ctx.data.statusFilter, '禁用');
    assert.equal(calls.at(-1).data.statusFilter, '禁用');
  });
});
