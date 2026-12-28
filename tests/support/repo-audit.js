'use strict';

const fs = require('node:fs');
const path = require('node:path');

const GUARD_PATTERN = /exports\.main\s*=\s*require\(\s*(['"])\.\/_shared\/guard\1\s*\)\.protect\(\s*(['"])([^'"\r\n]+)\2\s*,\s*cloud\s*,\s*exports\.main\s*\)\s*;/g;
const SECRET_LINE = /(?:secretId|secretKey|secret_id|secret_key)\s*[:=]\s*['"]([^'"]+)['"]/gi;
const PRIVATE_KEY = /-----BEGIN [A-Z ]*PRIVATE KEY-----/;
const TENCENT_KEY = /\bAKID[0-9A-Za-z]{12,}\b/;
const STORAGE_KEY = /setStorageSync\(\s*['"]([^'"]+)['"]/g;
const CALL_NAME = /callFunction\(\s*\{[\s\S]{0,180}?name:\s*['"]([A-Za-z][A-Za-z0-9_]*)['"]/g;

const TEXT_EXTENSIONS = new Set(['.js', '.json', '.md', '.wxml', '.wxss', '.yml', '.yaml', '.txt']);
const SKIP_DIRS = new Set(['node_modules', '_shared', '.git', 'miniprogram_npm', '.local', '.local-data', '.local-wechat']);

function walk(dir, files) {
  if (!fs.existsSync(dir)) return files;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (SKIP_DIRS.has(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, files);
    else if (entry.isFile()) files.push(full);
  }
  return files;
}

function listFunctions(root) {
  const functionsRoot = path.join(root, 'cloudfunctions');
  if (!fs.existsSync(functionsRoot)) return [];
  return fs.readdirSync(functionsRoot)
    .filter((name) => /^[A-Za-z0-9_]+$/.test(name))
    .filter((name) => {
      const dir = path.join(functionsRoot, name);
      return fs.statSync(dir).isDirectory() && fs.existsSync(path.join(dir, 'index.js'));
    })
    .sort();
}

function readText(file) {
  return fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '');
}

function guardReport(root) {
  const problems = [];
  for (const name of listFunctions(root)) {
    const indexPath = path.join(root, 'cloudfunctions', name, 'index.js');
    const text = readText(indexPath);
    GUARD_PATTERN.lastIndex = 0;
    const matches = [...text.matchAll(GUARD_PATTERN)];
    if (matches.length !== 1) {
      problems.push(name + (matches.length === 0 ? ' 缺少守卫' : ' 守卫重复'));
      continue;
    }
    if (matches[0][3] !== name) problems.push(name + ' 守卫名是 ' + matches[0][3]);
    if (!/require\(\s*['"]wx-server-sdk['"]\s*\)/.test(text)) problems.push(name + ' 缺少 wx-server-sdk');
    if (!/cloud\.init\s*\(/.test(text)) problems.push(name + ' 缺少 cloud.init');
    if (!/exports\.main\s*=\s*async\s*\(/.test(text)) problems.push(name + ' 缺少 async main');
  }
  return problems;
}

function deployReport(root) {
  const requiredShared = ['guard.js', 'session.js', 'roles.js', 'password.js', 'scope.js', 'scope-access.js'];
  const problems = [];
  for (const name of listFunctions(root)) {
    const dir = path.join(root, 'cloudfunctions', name);
    const packagePath = path.join(dir, 'package.json');
    if (!fs.existsSync(packagePath)) {
      problems.push(name + ' 缺少 package.json');
      continue;
    }
    let pkg;
    try {
      pkg = JSON.parse(readText(packagePath));
    } catch (error) {
      problems.push(name + ' 的 package.json 无法解析');
      continue;
    }
    if (!pkg.dependencies || !pkg.dependencies['wx-server-sdk']) {
      problems.push(name + ' 的 package.json 未声明 wx-server-sdk');
    }
    const sharedDir = path.join(dir, '_shared');
    for (const fileName of requiredShared) {
      const filePath = path.join(sharedDir, fileName);
      if (!fs.existsSync(filePath)) {
        problems.push(name + ' 缺少 _shared/' + fileName);
        continue;
      }
      const stat = fs.lstatSync(filePath);
      if (stat.isSymbolicLink()) problems.push(name + ' 的 _shared/' + fileName + ' 是符号链接');
    }
  }
  return problems;
}

function policyReport(root, roles) {
  const dirs = new Set(listFunctions(root));
  const declared = Object.keys(roles.POLICIES).sort();
  const undeclared = [...dirs].filter((name) => roles.getPolicy(name).kind === 'deny').sort();
  const missingDir = declared.filter((name) => !dirs.has(name)).sort();
  const calls = clientCalls(root);
  const calledButDenied = [...calls].filter((name) => roles.getPolicy(name).kind === 'deny').sort();
  const calledButMissing = [...calls].filter((name) => !dirs.has(name)).sort();
  return { undeclared, missingDir, calledButDenied, calledButMissing, calls: [...calls].sort() };
}

function clientCalls(root) {
  const names = new Set();
  const roots = [path.join(root, 'pages'), path.join(root, 'utils'), path.join(root, 'app.js')];
  for (const start of roots) {
    const files = fs.existsSync(start) && fs.statSync(start).isDirectory() ? walk(start, []) : (fs.existsSync(start) ? [start] : []);
    for (const file of files) {
      if (!file.endsWith('.js') && !file.endsWith('.wxml')) continue;
      const text = readText(file);
      CALL_NAME.lastIndex = 0;
      for (const match of text.matchAll(CALL_NAME)) names.add(match[1]);
    }
  }
  return names;
}

function storageKeys(root) {
  const keys = new Set();
  const roots = [path.join(root, 'pages'), path.join(root, 'utils'), path.join(root, 'app.js')];
  for (const start of roots) {
    const files = fs.existsSync(start) && fs.statSync(start).isDirectory() ? walk(start, []) : (fs.existsSync(start) ? [start] : []);
    for (const file of files) {
      if (!file.endsWith('.js')) continue;
      const text = readText(file);
      STORAGE_KEY.lastIndex = 0;
      for (const match of text.matchAll(STORAGE_KEY)) keys.add(match[1]);
    }
  }
  return [...keys].sort();
}

function directDatabaseHits(root) {
  const hits = [];
  const roots = [path.join(root, 'pages'), path.join(root, 'utils'), path.join(root, 'behaviors'), path.join(root, 'app.js')];
  for (const start of roots) {
    const files = fs.existsSync(start) && fs.statSync(start).isDirectory() ? walk(start, []) : (fs.existsSync(start) ? [start] : []);
    for (const file of files) {
      if (!file.endsWith('.js') && !file.endsWith('.wxml')) continue;
      if (readText(file).includes('wx.cloud.database')) hits.push(path.relative(root, file));
    }
  }
  return hits.sort();
}

function quotedHeaders(text) {
  return [...text.matchAll(/['"]([^'"]+)['"]/g)].map((item) => item[1]);
}

function matchingClose(text, openIndex) {
  const pairs = { '(': ')', '[': ']', '{': '}' };
  const close = pairs[text[openIndex]];
  let depth = 0;
  let quote = '';
  for (let index = openIndex; index < text.length; index += 1) {
    const ch = text[index];
    if (quote) {
      if (ch === '\\') {
        index += 1;
        continue;
      }
      if (ch === quote) quote = '';
      continue;
    }
    if (ch === "'" || ch === '"' || ch === '`') {
      quote = ch;
      continue;
    }
    if (ch === '(' || ch === '[' || ch === '{') depth += 1;
    else if (ch === ')' || ch === ']' || ch === '}') {
      depth -= 1;
      if (depth === 0 && ch === close) return index;
    }
  }
  return -1;
}

function constantArrays(text) {
  const map = new Map();
  for (const match of text.matchAll(/const\s+([A-Z][A-Z0-9_]*)\s*=\s*\[/g)) {
    const open = match.index + match[0].length - 1;
    const end = matchingClose(text, open);
    if (end < 0) continue;
    map.set(match[1], quotedHeaders(text.slice(open, end + 1)));
  }
  return map;
}

function studentTemplateHeaders(templateText) {
  const headers = constantArrays(templateText).get('HEADERS');
  if (headers && headers.length) return headers;
  const start = templateText.indexOf("type === 'student'");
  const end = templateText.indexOf('fileName', start);
  if (start < 0 || end <= start) return [];
  const block = templateText.slice(start, end);
  const row = block.match(/\[\s*['"][^'"]+['"](?:\s*,\s*['"][^'"]+['"])*\s*\]/);
  return row ? quotedHeaders(row[0]) : [];
}

function callBodies(text, name) {
  const bodies = [];
  let from = 0;
  while (from < text.length) {
    const at = text.indexOf(name + '(', from);
    if (at < 0) break;
    if (at > 0 && /[A-Za-z0-9_$]/.test(text[at - 1])) {
      from = at + name.length + 1;
      continue;
    }
    const open = at + name.length;
    const end = matchingClose(text, open);
    if (end < 0) break;
    bodies.push(text.slice(open + 1, end));
    from = end + 1;
  }
  return bodies;
}

function keysInExpression(expression, constants) {
  const headers = [];
  const pattern = /(['"])((?:\\.|(?!\1).)*)\1|\b([A-Z][A-Z0-9_]*)\b/g;
  for (const match of expression.matchAll(pattern)) {
    if (match[1]) headers.push(match[2].replace(/\\(['"\\])/g, '$1'));
    else if (match[3] && constants.has(match[3])) headers.push(...constants.get(match[3]));
  }
  return headers;
}

function importerReadHeaders(importerText) {
  const constants = constantArrays(importerText);
  const reads = [];
  for (const body of callBodies(importerText, 'textOf').concat(callBodies(importerText, 'flagOf'))) {
    for (const hit of body.matchAll(/\brow(?:Data)?\s*\[\s*(['"])([^'"]+)\1\s*\]/g)) reads.push(hit[2]);
    reads.push(...keysInExpression(body, constants));
  }
  for (const body of callBodies(importerText, 'firstText')) {
    reads.push(...keysInExpression(body, constants));
  }
  for (const match of importerText.matchAll(/aliasPick\(\s*\w+\s*,\s*\[([^\]]*)\]/g)) {
    reads.push(...quotedHeaders(match[1]));
  }
  for (const match of importerText.matchAll(/rowData(?:\[[^\]]+\]|\.\w+)+(?:\s*\|\|\s*rowData(?:\[[^\]]+\]|\.\w+)+)*/g)) {
    reads.push(...quotedHeaders(match[0]));
  }
  return [...new Set(reads.filter(Boolean))];
}

function studentImportContract(root) {
  const templateText = readText(path.join(root, 'cloudfunctions/generateStudentImportTemplate/index.js'));
  const importerText = readText(path.join(root, 'cloudfunctions/batchImportUsers/index.js'));
  const template = studentTemplateHeaders(templateText);
  const readHeaders = importerReadHeaders(importerText);
  const readSet = new Set(readHeaders);
  const requiredMatch = importerText.match(/['"]([^'"]+)和([^'"]+)为必填字段['"]/);
  const required = requiredMatch ? [requiredMatch[1], requiredMatch[2]] : [];
  const templateSet = new Set(template);
  return {
    template,
    required,
    readHeaders,
    missingRequired: required.filter((item) => !templateSet.has(item) || !readSet.has(item)),
    unmapped: template.filter((item) => !readSet.has(item)),
    extraReads: readHeaders.filter((item) => !templateSet.has(item)).sort()
  };
}

function secretHits(root) {
  const hits = [];
  for (const file of walk(root, [])) {
    const ext = path.extname(file);
    if (!TEXT_EXTENSIONS.has(ext)) continue;
    const relative = path.relative(root, file);
    if (relative.startsWith('tests/')) continue;
    const text = readText(file);
    if (PRIVATE_KEY.test(text) || TENCENT_KEY.test(text)) hits.push(relative + ' 含私钥或云密钥样式');
    SECRET_LINE.lastIndex = 0;
    for (const match of text.matchAll(SECRET_LINE)) {
      const value = match[1];
      if (/^[A-Z][A-Z0-9_]+$/.test(value)) continue;
      if (/example|placeholder|changeme|your-/i.test(value)) continue;
      if (value.length < 16) continue;
      hits.push(relative + ' 含看起来像真实密钥的赋值');
      break;
    }
  }
  const envFiles = walk(root, []).filter((file) => path.basename(file).startsWith('.env'));
  for (const file of envFiles) hits.push(path.relative(root, file) + ' 是环境文件');
  return hits.sort();
}

function eventActorHits(root) {
  const hits = [];
  for (const name of listFunctions(root)) {
    const text = readText(path.join(root, 'cloudfunctions', name, 'index.js'));
    if (/event\.actor\b/.test(text)) hits.push(name);
  }
  return hits;
}

function schoolNameHits(root) {
  const needle = '大数据与软件工程学院';
  const hits = [];
  for (const file of walk(root, [])) {
    if (!TEXT_EXTENSIONS.has(path.extname(file))) continue;
    const relative = path.relative(root, file);
    if (relative.startsWith('tests/')) continue;
    if (readText(file).includes(needle)) hits.push(relative);
  }
  return hits.sort();
}

module.exports = {
  clientCalls,
  deployReport,
  directDatabaseHits,
  eventActorHits,
  guardReport,
  listFunctions,
  policyReport,
  schoolNameHits,
  secretHits,
  storageKeys,
  studentImportContract
};
