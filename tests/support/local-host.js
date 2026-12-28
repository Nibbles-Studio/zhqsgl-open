'use strict';

const http = require('node:http');
const https = require('node:https');
const { URL } = require('node:url');

function cloneData(value) {
  if (value === undefined) return undefined;
  return structuredClone(value);
}

function applySetData(data, patch) {
  const source = patch || {};
  Object.keys(source).forEach((key) => {
    const parts = key.split('.');
    let target = data;
    for (let index = 0; index < parts.length - 1; index += 1) {
      const part = parts[index];
      if (!target[part] || typeof target[part] !== 'object') target[part] = {};
      target = target[part];
    }
    target[parts[parts.length - 1]] = source[key];
  });
}

function createHost() {
  const storage = new Map();
  const registry = {};
  const stack = [];
  const navigations = [];
  const toasts = [];
  const modals = [];
  const calls = [];
  const born = new Set();
  let appInstance = null;
  let loadingRoute = '';
  let epoch = 0;
  let modalConfirm = false;
  let responseHasHash = false;

  function request(options) {
    const opts = options || {};
    let target;
    try {
      target = new URL(opts.url);
    } catch (error) {
      if (typeof opts.fail === 'function') opts.fail({ errMsg: 'request:fail invalid url' });
      return;
    }
    if (target.hostname !== '127.0.0.1' || target.protocol !== 'http:') {
      if (typeof opts.fail === 'function') opts.fail({ errMsg: 'request:fail blocked non-loopback' });
      return;
    }
    const body = opts.data === undefined || opts.data === null
      ? null
      : Buffer.from(typeof opts.data === 'string' ? opts.data : JSON.stringify(opts.data));
    const headers = Object.assign({}, opts.header || {});
    if (body) headers['content-length'] = String(body.length);
    const req = (target.protocol === 'https:' ? https : http).request({
      hostname: target.hostname,
      port: target.port,
      path: `${target.pathname}${target.search}`,
      method: opts.method || 'GET',
      headers
    }, (res) => {
      const chunks = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('end', () => {
        const raw = Buffer.concat(chunks).toString('utf8');
        let data = raw;
        if (String(res.headers['content-type'] || '').includes('json')) {
          try {
            data = JSON.parse(raw);
          } catch (error) {
            data = raw;
          }
        }
        if (typeof opts.success === 'function') {
          opts.success({ statusCode: res.statusCode, data, header: res.headers });
        }
      });
    });
    req.on('error', (error) => {
      if (typeof opts.fail === 'function') opts.fail({ errMsg: `request:fail ${error.message}` });
    });
    if (body) req.write(body);
    req.end();
  }

  const wx = {
    request,
    getStorageSync(key) {
      return storage.has(key) ? storage.get(key) : '';
    },
    setStorageSync(key, value) {
      storage.set(key, value);
    },
    removeStorageSync(key) {
      storage.delete(key);
    },
    getStorageInfoSync() {
      return { keys: Array.from(storage.keys()) };
    },
    showToast(options) {
      toasts.push((options && options.title) || '');
    },
    showLoading() {},
    hideLoading() {},
    showModal(options) {
      const opts = options || {};
      modals.push({ title: opts.title || '', content: opts.content || '' });
      const result = { confirm: modalConfirm, cancel: !modalConfirm };
      if (typeof opts.success === 'function') opts.success(result);
      if (typeof opts.complete === 'function') opts.complete(result);
    },
    reLaunch(options) {
      const opts = options || {};
      epoch += 1;
      const leaving = stack.splice(0, stack.length);
      navigations.push({ type: 'reLaunch', url: opts.url || '' });
      leaving.forEach(unload);
      if (typeof opts.success === 'function') opts.success();
      if (typeof opts.complete === 'function') opts.complete();
    },
    navigateTo(options) {
      recordNav('navigateTo', options);
    },
    redirectTo(options) {
      recordNav('redirectTo', options);
    },
    switchTab(options) {
      recordNav('switchTab', options);
    },
    navigateBack(options) {
      recordNav('navigateBack', options);
    },
    stopPullDownRefresh() {},
    onNetworkStatusChange() {},
    onError() {},
    nextTick(callback) {
      process.nextTick(callback);
    },
    getSystemInfoSync() {
      return { platform: 'devtools', windowWidth: 375, windowHeight: 667, pixelRatio: 2 };
    },
    getWindowInfo() {
      return { windowWidth: 375, windowHeight: 667, pixelRatio: 2 };
    },
    getAccountInfoSync() {
      return { miniProgram: { appId: 'touristappid' } };
    },
    getFileSystemManager() {
      return {
        readFile() {
          throw new Error('本地联调没有准备小程序临时文件');
        }
      };
    }
  };

  function recordNav(type, options) {
    const opts = options || {};
    navigations.push({ type, url: opts.url || '' });
    if (typeof opts.success === 'function') opts.success();
    if (typeof opts.complete === 'function') opts.complete();
  }

  function valueHasHash(value, seen) {
    if (typeof value === 'string') return value.includes('scrypt$');
    if (!value || typeof value !== 'object') return false;
    if (seen.has(value)) return false;
    seen.add(value);
    const list = Array.isArray(value) ? value : Object.values(value);
    return list.some((item) => valueHasHash(item, seen));
  }

  function unload(page) {
    if (!page || page._hostUnloaded) return;
    page._hostUnloaded = true;
    page._alive = false;
    if (typeof page.onUnload === 'function') {
      try {
        page.onUnload();
      } catch (error) {
        void error;
      }
    }
  }

  function instantiate(definition) {
    const page = {
      data: cloneData(definition.data || {}),
      setData(update, callback) {
        applySetData(this.data, update);
        if (typeof callback === 'function') callback();
      }
    };
    Object.keys(definition).forEach((key) => {
      if (key === 'data') return;
      page[key] = typeof definition[key] === 'function' ? definition[key].bind(page) : definition[key];
    });
    born.add(page);
    return page;
  }

  function App(definition) {
    const instance = {};
    Object.keys(definition || {}).forEach((key) => {
      instance[key] = typeof definition[key] === 'function' ? definition[key].bind(instance) : definition[key];
    });
    appInstance = instance;
  }

  function Page(definition) {
    if (!loadingRoute) throw new Error('注册页面前没有指定路由');
    registry[loadingRoute] = definition;
  }

  function getApp() {
    return appInstance;
  }

  function install() {
    global.wx = wx;
    global.App = App;
    global.Page = Page;
    global.getApp = getApp;
    global.getCurrentPages = () => stack.filter((page) => page._alive !== false);
    global.Component = function Component() {};
    global.Behavior = function Behavior(definition) { return definition; };
  }

  function attachCloud(cloud) {
    if (!cloud || cloud.__localE2eWrapped) {
      wx.cloud = cloud;
      return cloud;
    }
    const original = cloud.callFunction.bind(cloud);
    cloud.callFunction = function callFunction(options) {
      const task = original(options);
      const name = options && options.name;
      Promise.resolve(task).then((res) => {
        const result = res && res.result;
        if (!responseHasHash && valueHasHash(result, new WeakSet())) responseHasHash = true;
        const userId = result && (result.userId || (result.data && result.data.userId));
        calls.push({
          name,
          ok: !!(result && result.success === true),
          code: result && typeof result.code === 'string' ? result.code : '',
          message: result && typeof result.message === 'string' ? result.message.slice(0, 180) : '',
          userId: typeof userId === 'string' ? userId : '',
          ref: result && result.data && typeof result.data.rectificationId === 'string'
            ? result.data.rectificationId
            : ''
        });
      }, (error) => {
        calls.push({
          name,
          ok: false,
          code: 'LOCAL_HTTP',
          message: String((error && error.message) || '请求失败').slice(0, 180),
          userId: ''
        });
      });
      return task;
    };
    cloud.__localE2eWrapped = true;
    wx.cloud = cloud;
    return cloud;
  }

  function load(route, file) {
    loadingRoute = route;
    require(file);
    loadingRoute = '';
    if (!registry[route]) throw new Error(`页面没有注册 ${route}`);
  }

  async function open(route, query) {
    const definition = registry[route];
    if (!definition) throw new Error(`未加载页面 ${route}`);
    const page = instantiate(definition);
    page.route = route;
    page._alive = true;
    const ticket = epoch;
    stack.push(page);
    if (typeof page.onLoad === 'function') await page.onLoad(query || {});
    if (page._alive && ticket === epoch && typeof page.onShow === 'function') {
      await page.onShow();
    }
    return page;
  }

  function create(route) {
    const definition = registry[route];
    if (!definition) throw new Error(`未加载页面 ${route}`);
    const page = instantiate(definition);
    page.route = route;
    page._alive = true;
    stack.push(page);
    return page;
  }

  function closeAll() {
    const leaving = stack.splice(0, stack.length);
    leaving.forEach(unload);
    born.forEach(unload);
  }

  function takeTemporaryPassword() {
    let found = '';
    modals.forEach((modal) => {
      const match = typeof modal.content === 'string' ? modal.content.match(/临时密码：(\S+)/) : null;
      if (match && !found) found = match[1];
      modal.content = '[redacted]';
    });
    return found;
  }

  function resetUi() {
    navigations.length = 0;
    toasts.length = 0;
  }

  return {
    install,
    attachCloud,
    load,
    open,
    create,
    closeAll,
    takeTemporaryPassword,
    resetUi,
    app: () => appInstance,
    wx,
    navigations,
    toasts,
    calls,
    storage,
    setModalConfirm(value) {
      modalConfirm = !!value;
    },
    responseHasHash: () => responseHasHash
  };
}

function waitUntil(read, timeoutMs, label) {
  const started = Date.now();
  return new Promise((resolve, reject) => {
    const timer = setInterval(() => {
      let value;
      try {
        value = read();
      } catch (error) {
        clearInterval(timer);
        reject(error);
        return;
      }
      if (value) {
        clearInterval(timer);
        resolve(value);
        return;
      }
      if (Date.now() - started >= timeoutMs) {
        clearInterval(timer);
        reject(new Error(label || '等待页面状态超时'));
      }
    }, 40);
  });
}

module.exports = {
  createHost,
  waitUntil
};
