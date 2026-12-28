'use strict';

const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const ROOT = path.resolve(__dirname, '..');
const LICENSE_SHA256 = 'cfc7749b96f63bd31c3c42b5c471bf756814053e847c10f3eb003417bc523d30';

function readText(rel) {
  return fs.readFileSync(path.join(ROOT, rel));
}

function readJson(rel) {
  return JSON.parse(readText(rel).toString('utf8').replace(/^\uFEFF/, ''));
}

function cloudFunctionNames() {
  return fs.readdirSync(path.join(ROOT, 'cloudfunctions')).filter((name) => {
    return fs.existsSync(path.join(ROOT, 'cloudfunctions', name, 'package.json'));
  });
}

function lockRels() {
  const rels = ['package-lock.json', 'local/package-lock.json'];
  for (const name of cloudFunctionNames()) {
    const rel = path.join('cloudfunctions', name, 'package-lock.json');
    if (fs.existsSync(path.join(ROOT, rel))) rels.push(rel);
  }
  return rels;
}

test('LICENSE 与 Apache-2.0 官方全文一致', () => {
  const bytes = readText('LICENSE');
  const hash = crypto.createHash('sha256').update(bytes).digest('hex');
  assert.equal(hash, LICENSE_SHA256);
  const text = bytes.toString('utf8');
  assert.match(text, /Apache License/);
  assert.match(text, /Version 2\.0, January 2004/);
  assert.match(text, /TERMS AND CONDITIONS FOR USE, REPRODUCTION, AND DISTRIBUTION/);
  assert.match(text, /END OF TERMS AND CONDITIONS/);
  assert.match(text, /APPENDIX: How to apply the Apache License to your work\./);
  assert.match(text, /Copyright \[yyyy\] \[name of copyright owner\]/);
  for (let section = 1; section <= 9; section += 1) {
    assert.match(text, new RegExp(`\\n   ${section}\\. `));
  }
  assert.equal(text.includes('NibblesProject'), false);
});

test('根包与根锁的第一方元数据为 v1.0.0 和 Apache-2.0', () => {
  const pkg = readJson('package.json');
  const lock = readJson('package-lock.json');
  assert.equal(pkg.name, 'NibblesProject');
  assert.equal(pkg.version, '1.0.0');
  assert.equal(pkg.private, true);
  assert.equal(pkg.license, 'Apache-2.0');
  assert.equal(lock.name, pkg.name);
  assert.equal(lock.version, pkg.version);
  assert.equal(lock.packages[''].name, pkg.name);
  assert.equal(lock.packages[''].version, pkg.version);
  assert.equal(lock.packages[''].license, 'Apache-2.0');
  assert.deepEqual(lock.packages[''].dependencies, pkg.dependencies);
});

test('local 第一方声明使用项目标识和 Apache-2.0', () => {
  const pkg = readJson('local/package.json');
  const lock = readJson('local/package-lock.json');
  assert.equal(pkg.name, 'NibblesProject-local-adapter');
  assert.equal(pkg.private, true);
  assert.equal(pkg.license, 'Apache-2.0');
  assert.equal(lock.name, pkg.name);
  assert.equal(lock.packages[''].name, pkg.name);
  assert.equal(lock.packages[''].license, 'Apache-2.0');
  assert.deepEqual(lock.packages[''].dependencies, pkg.dependencies);
  assert.equal(lock.packages['node_modules/tdesign-miniprogram'].license, 'MIT');
});

test('云函数第一方包声明统一为 Apache-2.0', () => {
  const names = cloudFunctionNames();
  assert.ok(names.length >= 68);
  for (const name of names) {
    const pkg = readJson(path.join('cloudfunctions', name, 'package.json'));
    assert.equal(pkg.license, 'Apache-2.0', name);
    assert.equal(JSON.stringify(pkg).includes('"license":"ISC"'), false, name);
  }
});

test('锁文件只更新根包许可，第三方许可仍保留', () => {
  for (const rel of lockRels()) {
    const lock = readJson(rel);
    const text = readText(rel).toString('utf8');
    const splitAt = text.indexOf('"node_modules/');
    assert.ok(splitAt > 0, rel);
    const rootText = text.slice(0, splitAt);
    const thirdText = text.slice(splitAt);
    assert.equal(lock.packages[''].license, 'Apache-2.0', rel);
    assert.equal(rootText.includes('"license": "ISC"'), false, rel);
    assert.match(thirdText, /"license": "(?!Apache-2\.0)[^"]+"/, rel);
    const pkgRel = rel.replace(/package-lock\.json$/, 'package.json');
    const pkg = readJson(pkgRel);
    assert.deepEqual(lock.packages[''].dependencies, pkg.dependencies, rel);
  }
  const root = readJson('package-lock.json');
  assert.equal(root.packages['node_modules/tdesign-miniprogram'].license, 'MIT');
  assert.equal(root.packages['node_modules/wx-server-sdk'].license, 'MIT');
  assert.equal(root.packages['node_modules/xlsx'].license, 'Apache-2.0');
});

test('关于页版本为 v1.0.0', () => {
  const info = require(path.join(ROOT, 'config', 'app-info.js'));
  assert.equal(info.about.title, `${info.appName} v1.0.0`);
});

test('第三方声明区分独立安装和随库分发', () => {
  const text = readText('THIRD_PARTY_NOTICES.md').toString('utf8');
  assert.match(text, /NibblesProject/);
  assert.match(text, /Apache-2\.0/);
  assert.match(text, /独立安装的依赖/);
  assert.match(text, /随库分发/);
  assert.match(text, /不构成对第三方代码的再授权/);
  assert.match(text, /MIT/);
  assert.match(text, /ISC/);
  assert.equal(text.includes('Copyright 20'), false);
});
