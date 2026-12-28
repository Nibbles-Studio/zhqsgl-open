'use strict';

const crypto = require('crypto');
const fs = require('fs');
const https = require('https');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const MAX_BYTES = 20 * 1024 * 1024;
const SPEC_FILES = {
  tslib: 'miniprogram_npm/tslib/index',
  dayjs: 'miniprogram_npm/dayjs/index',
  'dayjs/plugin/localeData': 'miniprogram_npm/dayjs/plugin/localeData',
  'dayjs/locale/en': 'miniprogram_npm/dayjs/locale/en',
  'dayjs/locale/zh-cn': 'miniprogram_npm/dayjs/locale/zh-cn',
  'dayjs/locale/zh-tw': 'miniprogram_npm/dayjs/locale/zh-tw',
  'dayjs/locale/ko': 'miniprogram_npm/dayjs/locale/ko',
  'dayjs/locale/ja': 'miniprogram_npm/dayjs/locale/ja',
  'dayjs/locale/ru': 'miniprogram_npm/dayjs/locale/ru',
  'tinycolor2/esm/tinycolor': 'miniprogram_npm/tinycolor2/esm/tinycolor'
};
const MODULE_NAME = /^[A-Za-z0-9@][A-Za-z0-9@/._-]*$/;

function readPin() {
  const lockPath = path.join(__dirname, '..', 'package-lock.json');
  const lock = JSON.parse(fs.readFileSync(lockPath, 'utf8'));
  const meta = lock.packages && lock.packages['node_modules/tdesign-miniprogram'];
  if (!meta || meta.version !== '1.10.1' || typeof meta.integrity !== 'string' || !meta.integrity.startsWith('sha512-')) {
    throw new Error('local/package-lock.json 中的 tdesign-miniprogram 锁定无效');
  }
  return meta;
}

function sha512(buffer) {
  return `sha512-${crypto.createHash('sha512').update(buffer).digest('base64')}`;
}

function download(url, redirects) {
  return new Promise((resolve, reject) => {
    const request = https.get(url, {
      headers: {
        'user-agent': 'zhqsgl-local-prepare',
        accept: 'application/octet-stream'
      }
    }, (response) => {
      const status = response.statusCode || 0;
      if (status >= 300 && status < 400 && response.headers.location) {
        response.resume();
        if (redirects >= 5) {
          reject(new Error('下载 TDesign 时重定向过多'));
          return;
        }
        let next;
        try {
          next = new URL(response.headers.location, url);
        } catch (error) {
          reject(new Error('下载 TDesign 的重定向地址无效'));
          return;
        }
        if (next.protocol !== 'https:') {
          reject(new Error('拒绝非 HTTPS 的 TDesign 下载'));
          return;
        }
        resolve(download(next.toString(), redirects + 1));
        return;
      }
      if (status !== 200) {
        response.resume();
        reject(new Error(`下载 TDesign 失败（HTTP ${status}）`));
        return;
      }
      const chunks = [];
      let size = 0;
      response.on('data', (chunk) => {
        size += chunk.length;
        if (size > MAX_BYTES) {
          request.destroy();
          reject(new Error('TDesign 压缩包超出预期大小，已中止'));
          return;
        }
        chunks.push(chunk);
      });
      response.on('end', () => resolve(Buffer.concat(chunks)));
    });
    request.on('error', reject);
  });
}

async function loadTarball(meta) {
  const cacheRoot = path.join(os.homedir(), '.cache', 'zhqsgl-local-deps');
  fs.mkdirSync(cacheRoot, { recursive: true });
  const tarballPath = path.join(cacheRoot, `tdesign-miniprogram-${meta.version}.tgz`);
  if (fs.existsSync(tarballPath)) {
    const cached = fs.readFileSync(tarballPath);
    if (sha512(cached) === meta.integrity) return { tarballPath, bytes: cached.length, cached: true };
  }
  const urls = [
    meta.resolved,
    `https://registry.npmjs.org/tdesign-miniprogram/-/tdesign-miniprogram-${meta.version}.tgz`,
    `https://registry.npmmirror.com/tdesign-miniprogram/-/tdesign-miniprogram-${meta.version}.tgz`
  ].filter((url, index, list) => typeof url === 'string' && list.indexOf(url) === index);
  let lastError = null;
  for (const url of urls) {
    try {
      const bytes = await download(url, 0);
      if (sha512(bytes) !== meta.integrity) {
        throw new Error('TDesign 完整性校验失败');
      }
      fs.writeFileSync(tarballPath, bytes, { mode: 0o644 });
      return { tarballPath, bytes: bytes.length, cached: false };
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError || new Error('无法下载锁定版本的 TDesign');
}

function extractDist(tarballPath, version, integrity) {
  const unpackRoot = path.join(os.homedir(), '.cache', 'zhqsgl-local-deps', `tdesign-miniprogram-${version}`);
  const dist = path.join(unpackRoot, 'package', 'miniprogram_dist');
  const marker = path.join(unpackRoot, '.integrity');
  if (fs.existsSync(marker) && fs.readFileSync(marker, 'utf8') === integrity && fs.existsSync(path.join(dist, 'button', 'button.js'))) {
    return dist;
  }
  fs.rmSync(unpackRoot, { recursive: true, force: true });
  fs.mkdirSync(unpackRoot, { recursive: true });
  const extracted = spawnSync('tar', ['-xzf', tarballPath, '-C', unpackRoot], { encoding: 'utf8' });
  if (extracted.status !== 0) {
    throw new Error(`解压 TDesign 失败：${extracted.stderr || extracted.stdout || extracted.status}`);
  }
  if (!fs.existsSync(dist)) {
    throw new Error('TDesign 压缩包中没有 miniprogram_dist');
  }
  fs.writeFileSync(marker, integrity, { mode: 0o644 });
  return dist;
}

function copyDist(dist, destination) {
  fs.cpSync(dist, destination, {
    recursive: true,
    filter(source) {
      return !source.endsWith('.ts') && !source.endsWith('.md');
    }
  });
}

function relativeSpecifier(fromDir, distRoot, mapped) {
  let relative = path.relative(fromDir, path.join(distRoot, mapped)).split(path.sep).join('/');
  if (!relative.startsWith('.')) relative = `./${relative}`;
  return relative;
}

function replaceSpecifier(source, fromDir, distRoot, unknown) {
  function rewrite(spec) {
    if (!spec || spec.startsWith('.') || spec.startsWith('/')) return null;
    if (!MODULE_NAME.test(spec)) return null;
    const mapped = SPEC_FILES[spec];
    if (!mapped) {
      unknown.add(spec);
      return null;
    }
    return relativeSpecifier(fromDir, distRoot, mapped);
  }
  const patterns = [
    /\bfrom\s*(['"])([^'"]+)\1/g,
    /\brequire\(\s*(['"])([^'"]+)\1\s*\)/g,
    /\bimport\s*(['"])([^'"]+)\1/g
  ];
  let next = source;
  patterns.forEach((pattern) => {
    next = next.replace(pattern, (full, quote, spec) => {
      const relative = rewrite(spec);
      if (!relative) return full;
      if (full.startsWith('require')) return `require(${quote}${relative}${quote})`;
      if (full.startsWith('import')) return `import${quote}${relative}${quote}`;
      return `from${quote}${relative}${quote}`;
    });
  });
  return next;
}

function rewriteBareImports(distRoot) {
  const unknown = new Set();
  const files = [];
  function walk(dir) {
    fs.readdirSync(dir).forEach((name) => {
      const full = path.join(dir, name);
      if (fs.statSync(full).isDirectory()) walk(full);
      else if (name.endsWith('.js')) files.push(full);
    });
  }
  walk(distRoot);
  files.forEach((file) => {
    const source = fs.readFileSync(file, 'utf8');
    const rewritten = replaceSpecifier(source, path.dirname(file), distRoot, unknown);
    if (rewritten !== source) fs.writeFileSync(file, rewritten);
  });
  if (unknown.size) {
    throw new Error(`TDesign 含有未锁定的裸模块：${[...unknown].join(', ')}`);
  }
}

async function installTdesign(projectDir) {
  const meta = readPin();
  const loaded = await loadTarball(meta);
  const dist = extractDist(loaded.tarballPath, meta.version, meta.integrity);
  const destination = path.join(projectDir, 'miniprogram_npm', 'tdesign-miniprogram');
  fs.mkdirSync(path.dirname(destination), { recursive: true });
  copyDist(dist, destination);
  rewriteBareImports(destination);
  return {
    version: meta.version,
    integrity: meta.integrity,
    cached: loaded.cached,
    bytes: loaded.bytes
  };
}

module.exports = {
  installTdesign,
  rewriteBareImports,
  SPEC_FILES
};
