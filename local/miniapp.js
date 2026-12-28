'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { normalizeBaseUrl, assertToken } = require('./client/cloud');
const { rewriteWxCloud, rewriteWxDownload, countWxCloudCode } = require('./client/rewrite');
const { registerGlobals, auditComponents } = require('./client/components');
const { installTdesign } = require('./client/tdesign');
const { manualSteps } = require('./devtools');

const ROOT_FILES = ['app.js', 'app.json', 'app.wxss', 'app.d.ts', 'sitemap.json', 'theme.json'];
const ROOT_DIRS = ['pages', 'utils', 'behaviors', 'config', 'styles', 'images', 'components'];
const PUBLIC_FILES = [
  'project.config.json',
  'project.private.config.json',
  'app.json',
  'LOCAL_DEVELOPMENT.txt',
  'package.json'
];

function existingRealPath(dir) {
  let current = path.resolve(dir);
  const suffix = [];
  while (!fs.existsSync(current)) {
    suffix.unshift(path.basename(current));
    const parent = path.dirname(current);
    if (parent === current) break;
    current = parent;
  }
  const base = fs.existsSync(current) ? fs.realpathSync(current) : current;
  return path.join(base, ...suffix);
}

function isInside(parent, child) {
  const parentReal = existingRealPath(parent);
  const childReal = existingRealPath(child);
  if (childReal === parentReal) return true;
  const relative = path.relative(parentReal, childReal);
  return Boolean(relative) && !relative.startsWith('..') && !path.isAbsolute(relative);
}

function assertOutput(repoRoot, outputDir) {
  const resolved = path.resolve(outputDir);
  if (resolved === path.resolve(repoRoot, '.local-wechat')) return resolved;
  if (isInside(os.tmpdir(), resolved)) return resolved;
  throw new Error('本地副本只能写到仓库 .local-wechat 或系统临时目录');
}

function copyFiltered(source, destination) {
  fs.cpSync(source, destination, {
    recursive: true,
    filter(from) {
      const base = path.basename(from);
      if (base === 'node_modules' || base === '.git' || base === 'miniprogram_npm' || base === 'local-adapter') return false;
      if (base.startsWith('.env') || base === 'project.private.config.json') return false;
      return true;
    }
  });
}

function requireSpecifier(fromFile, projectDir, fileName) {
  let relative = path.relative(path.dirname(fromFile), path.join(projectDir, 'local-adapter', fileName));
  relative = relative.split(path.sep).join('/');
  if (!relative.startsWith('.')) relative = `./${relative}`;
  return relative;
}

function walkJs(dir, acc) {
  fs.readdirSync(dir).forEach((name) => {
    if (name === 'node_modules' || name === 'miniprogram_npm' || name === 'local-adapter') return;
    const full = path.join(dir, name);
    if (fs.statSync(full).isDirectory()) walkJs(full, acc);
    else if (name.endsWith('.js')) acc.push(full);
  });
  return acc;
}

function synthesizePages(projectDir, app) {
  const synthesized = [];
  (app.pages || []).forEach((page) => {
    if (!fs.existsSync(path.join(projectDir, `${page}.js`)) || !fs.existsSync(path.join(projectDir, `${page}.wxml`))) return;
    const jsonPath = path.join(projectDir, `${page}.json`);
    const wxssPath = path.join(projectDir, `${page}.wxss`);
    if (!fs.existsSync(jsonPath)) {
      fs.writeFileSync(jsonPath, `${JSON.stringify({ usingComponents: {} }, null, 2)}\n`);
      synthesized.push(`${page}.json`);
    }
    if (!fs.existsSync(wxssPath)) {
      fs.writeFileSync(wxssPath, '/* 源工程没有该样式文件，本地副本补了空文件，便于开发者工具打开页面。 */\n');
      synthesized.push(`${page}.wxss`);
    }
  });
  return synthesized;
}

function writeProjectConfig(projectDir) {
  const config = {
    description: '智慧寝室管理小程序（本地开发副本）。不要上传，不要合并回正式工程。',
    packOptions: {
      ignore: [
        { type: 'folder', value: 'cloudfunctions' },
        { type: 'folder', value: 'server' },
        { type: 'file', value: 'LOCAL_DEVELOPMENT.txt' }
      ],
      include: []
    },
    setting: {
      urlCheck: false,
      es6: true,
      enhance: true,
      postcss: true,
      minified: true,
      minifyWXSS: true,
      minifyWXML: true,
      nodeModules: true,
      packNpmManually: true,
      packNpmRelationList: [],
      babelSetting: { ignore: [], disablePlugins: [], outputPath: '' },
      uglifyFileName: false,
      uploadWithSourceMap: false,
      useIsolateContext: true,
      useMultiFrameRuntime: true,
      useApiHook: true,
      useApiHostProcess: true,
      userConfirmedBundleSwitch: false,
      bundle: false,
      coverView: true,
      showShadowRootInWxmlPanel: true,
      scopeDataCheck: false,
      lazyloadPlaceholderEnable: false,
      preloadBackgroundData: false,
      autoAudits: false,
      newFeature: false,
      compileHotReLoad: false,
      showES6CompileOption: false
    },
    compileType: 'miniprogram',
    miniprogramRoot: './',
    libVersion: '2.19.4',
    appid: 'touristappid',
    projectname: '智慧寝室管理小程序-本地',
    condition: {},
    editorSetting: { tabIndent: 'insertSpaces', tabSize: 2 },
    simulatorPluginLibVersion: {}
  };
  fs.writeFileSync(path.join(projectDir, 'project.config.json'), `${JSON.stringify(config, null, 2)}\n`);
  fs.writeFileSync(path.join(projectDir, 'project.private.config.json'), `${JSON.stringify({
    description: '本地开发者工具私有配置，不含密钥。',
    projectname: '智慧寝室管理小程序-本地',
    setting: {
      urlCheck: false,
      ignoreDevUnusedFiles: false,
      bigPackageSizeSupport: true
    },
    libVersion: '2.19.4'
  }, null, 2)}\n`);
}

function writeAdapter(projectDir, baseUrl, token) {
  const adapterDir = path.join(projectDir, 'local-adapter');
  fs.mkdirSync(adapterDir, { recursive: true });
  fs.copyFileSync(path.join(__dirname, 'client', 'cloud.js'), path.join(adapterDir, 'cloud-core.js'));
  fs.copyFileSync(path.join(__dirname, 'client', 'wx-entry.js'), path.join(adapterDir, 'cloud.js'));
  const downloadCore = fs.readFileSync(path.join(__dirname, 'client', 'download.js'), 'utf8')
    .replace("require('./cloud.js')", "require('./cloud-core.js')");
  if (downloadCore.includes("require('./cloud.js')") || !downloadCore.includes("require('./cloud-core.js')")) {
    throw new Error('本地下载适配未能指向副本里的 cloud-core.js');
  }
  fs.writeFileSync(path.join(adapterDir, 'download-core.js'), downloadCore);
  fs.copyFileSync(path.join(__dirname, 'client', 'download-entry.js'), path.join(adapterDir, 'download.js'));
  const config = `// 仅本地开发副本使用。禁止提交，禁止打进正式包。\nmodule.exports = ${JSON.stringify({ baseUrl, token }, null, 2)};\n`;
  fs.writeFileSync(path.join(adapterDir, 'config.js'), config, { mode: 0o600 });
}

function assertNoToken(projectDir, token) {
  PUBLIC_FILES.forEach((name) => {
    const contents = fs.readFileSync(path.join(projectDir, name), 'utf8');
    if (contents.includes(token)) throw new Error(`${name} 含有本地密钥`);
  });
}

async function prepareMiniapp(options) {
  const settings = options || {};
  const baseUrl = normalizeBaseUrl(settings.baseUrl);
  const token = assertToken(settings.token);
  const repoRoot = path.resolve(settings.rootDir || path.join(__dirname, '..'));
  const outputDir = assertOutput(repoRoot, settings.outputDir || path.join(repoRoot, '.local-wechat'));
  fs.rmSync(outputDir, { recursive: true, force: true });
  fs.mkdirSync(outputDir, { recursive: true });
  try {
    ROOT_FILES.forEach((name) => {
      const source = path.join(repoRoot, name);
      if (fs.existsSync(source) && fs.statSync(source).isFile()) {
        fs.copyFileSync(source, path.join(outputDir, name));
      }
    });
    ROOT_DIRS.forEach((name) => {
      const source = path.join(repoRoot, name);
      if (fs.existsSync(source) && fs.statSync(source).isDirectory()) {
        copyFiltered(source, path.join(outputDir, name));
      }
    });
    const appPath = path.join(outputDir, 'app.json');
    if (!fs.existsSync(appPath)) throw new Error('源工程缺少 app.json，无法准备本地小程序');
    const app = JSON.parse(fs.readFileSync(appPath, 'utf8'));
    const synthesized = synthesizePages(outputDir, app);
    const rewritten = [];
    const downloadRewritten = [];
    const directDatabaseFiles = [];
    walkJs(outputDir, []).forEach((file) => {
      const source = fs.readFileSync(file, 'utf8');
      const cloudRewritten = rewriteWxCloud(source, requireSpecifier(file, outputDir, 'cloud.js'));
      const downloadInput = cloudRewritten.count ? cloudRewritten.code : source;
      const downloadRewrittenFile = rewriteWxDownload(downloadInput, requireSpecifier(file, outputDir, 'download.js'));
      if (cloudRewritten.count === 0 && downloadRewrittenFile.count === 0) return;
      const next = downloadRewrittenFile.count ? downloadRewrittenFile.code : downloadInput;
      fs.writeFileSync(file, next);
      const relative = path.relative(outputDir, file).split(path.sep).join('/');
      if (cloudRewritten.count) rewritten.push(relative);
      if (downloadRewrittenFile.count) downloadRewritten.push(relative);
      if (next.includes('__localCloud.database')) directDatabaseFiles.push(relative);
    });
    const tdesign = await installTdesign(outputDir);
    const registration = registerGlobals(app, outputDir);
    fs.writeFileSync(appPath, `${JSON.stringify(app, null, 2)}\n`);
    const audit = auditComponents(outputDir);
    if (registration.missingPackages.length || audit.unresolved.length) {
      throw new Error(`组件引用未就绪：${JSON.stringify({
        missing: registration.missingPackages,
        unresolved: audit.unresolved
      })}`);
    }
    const missingSources = [];
    (app.pages || []).forEach((page) => {
      ['.js', '.wxml', '.json', '.wxss'].forEach((ext) => {
        if (!fs.existsSync(path.join(outputDir, page + ext))) missingSources.push(page + ext);
      });
    });
    if (missingSources.length) {
      throw new Error(`页面文件缺失：${missingSources.join(', ')}`);
    }
    writeProjectConfig(outputDir);
    writeAdapter(outputDir, baseUrl, token);
    fs.writeFileSync(path.join(outputDir, 'package.json'), `${JSON.stringify({
      name: 'zhqsgl-local-wechat',
      private: true,
      description: '本地副本标记。组件已预构建到 miniprogram_npm，请不要在此目录执行 npm install。'
    }, null, 2)}\n`);
    fs.writeFileSync(path.join(outputDir, 'LOCAL_DEVELOPMENT.txt'), `${[
      '这是隔离的本地开发副本，由 local/miniapp.js 生成。',
      '不要上传、不要合并进正式小程序，不要把本目录提交到 git。',
      '',
      ...manualSteps(outputDir),
      '',
      'TDesign 已按锁定版本预构建到 miniprogram_npm。不要在本目录执行 npm install，也不要点击「构建 npm」。',
      '图标字体仍使用 TDesign 官方静态地址，不走微信云开发，也不携带本地密钥。',
      '小程序端直接调用数据库会失败。登录、云函数和云文件走本机服务。',
      '页面里的 wx.downloadFile 只下载当前配置的 127.0.0.1 票据，并带上本地密钥。重定向不会继续请求。',
      '身份由本地服务按本次开发会话识别，请求里不传递调用者身份。',
      ''
    ].join('\n')}`);
    const report = {
      baseUrl,
      pages: (app.pages || []).length,
      rewritten,
      downloadRewritten,
      directDatabaseFiles,
      componentsAdded: registration.added,
      unresolvedComponents: audit.unresolved,
      synthesized,
      missingSources,
      tdesign: {
        version: tdesign.version,
        integrity: tdesign.integrity,
        cached: tdesign.cached
      },
      manualSteps: manualSteps(outputDir),
      notes: [
        '直接数据库调用在本地会失败，登录和云函数经 POST /call 访问本机服务。',
        '页面直接调用的 wx.downloadFile 只访问当前配置的回环票据，密钥不会发往其他地址。',
        '图标字体仍指向 TDesign 官方静态地址，不连接微信云。',
        '本机若未安装微信开发者工具，需要按官方页面下载后手动导入。'
      ]
    };
    if (JSON.stringify(report).includes(token)) throw new Error('准备报告含有本地密钥');
    fs.writeFileSync(path.join(outputDir, 'local-adapter', 'prepare-report.json'), `${JSON.stringify(report, null, 2)}\n`);
    assertNoToken(outputDir, token);
    if (countWxCloudCode(fs.readFileSync(path.join(outputDir, 'app.js'), 'utf8')) !== 0) {
      throw new Error('app.js 仍有未替换的 wx.cloud 调用');
    }
    return outputDir;
  } catch (error) {
    fs.rmSync(outputDir, { recursive: true, force: true });
    throw error;
  }
}

module.exports = {
  prepareMiniapp
};
