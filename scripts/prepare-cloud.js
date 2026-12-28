'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const GUARD_PATTERN = /exports\.main\s*=\s*require\(\s*(['"])\.\/_shared\/guard\1\s*\)\.protect\(\s*(['"])([^'"\r\n]+)\2\s*,\s*cloud\s*,\s*exports\.main\s*\)\s*;/g;
const REQUIRED_SHARED = ['guard.js', 'session.js', 'roles.js'];

function listFunctions(functionsRoot) {
  if (!fs.existsSync(functionsRoot)) return [];
  return fs.readdirSync(functionsRoot)
    .filter((name) => /^[A-Za-z0-9_]+$/.test(name))
    .filter((name) => {
      const dir = path.join(functionsRoot, name);
      return fs.statSync(dir).isDirectory() && fs.existsSync(path.join(dir, 'index.js'));
    })
    .sort();
}

function sharedFiles(sharedDir) {
  if (!fs.existsSync(sharedDir)) {
    throw new Error('缺少 server/shared，已停止打包');
  }
  const files = fs.readdirSync(sharedDir).filter((name) => {
    return name.endsWith('.js') && fs.statSync(path.join(sharedDir, name)).isFile();
  });
  const missing = REQUIRED_SHARED.filter((name) => !files.includes(name));
  if (missing.length) {
    throw new Error('缺少共享模块 ' + missing.join('、') + '，已停止打包');
  }
  return files;
}

function publishFile(source, dest) {
  const token = process.pid + '-' + crypto.randomBytes(8).toString('hex');
  const temporary = path.join(path.dirname(dest), '.' + path.basename(dest) + '.' + token + '.tmp');
  try {
    // 先写入同目录临时文件，再改名替换。copyFileSync 会先截断目标，并行读取会看到空文件或半截模块。
    fs.copyFileSync(source, temporary);
    fs.renameSync(temporary, dest);
  } catch (error) {
    try {
      fs.unlinkSync(temporary);
    } catch (cleanupError) {
      if (!cleanupError || cleanupError.code !== 'ENOENT') throw error;
    }
    throw error;
  }
}

function copySharedSources(sharedDir, destDir) {
  const files = sharedFiles(sharedDir);
  fs.mkdirSync(destDir, { recursive: true });
  for (const name of files) {
    publishFile(path.join(sharedDir, name), path.join(destDir, name));
  }
  for (const name of fs.readdirSync(destDir)) {
    if (name.endsWith('.js') && !files.includes(name)) {
      fs.unlinkSync(path.join(destDir, name));
    }
  }
  return files;
}

function findGuard(text) {
  GUARD_PATTERN.lastIndex = 0;
  const matches = [...text.matchAll(GUARD_PATTERN)];
  if (!matches.length) return null;
  return {
    name: matches[0][3],
    duplicate: matches.length > 1
  };
}

function detectEol(text) {
  return text.includes('\r\n') ? '\r\n' : '\n';
}

function guardLine(functionName) {
  return "exports.main = require('./_shared/guard').protect('" + functionName + "', cloud, exports.main);";
}

function inspectGuard(indexPath, functionName) {
  const text = fs.readFileSync(indexPath, 'utf8');
  const found = findGuard(text);
  if (!found) return { status: 'missing', name: functionName, indexPath };
  if (found.duplicate) return { status: 'duplicate', name: found.name, indexPath };
  if (found.name !== functionName) return { status: 'mismatch', name: found.name, indexPath };
  return { status: 'present', name: functionName, indexPath };
}

function appendGuardLine(indexPath, functionName) {
  const before = fs.readFileSync(indexPath);
  const text = before.toString('utf8');
  const found = findGuard(text);
  if (found) {
    if (found.duplicate) return { status: 'duplicate', name: found.name, indexPath };
    if (found.name !== functionName) return { status: 'mismatch', name: found.name, indexPath };
    return { status: 'present', name: functionName, indexPath };
  }
  const eol = detectEol(text);
  const separator = text.length === 0 || text.endsWith('\n') ? '' : eol;
  fs.appendFileSync(indexPath, separator + guardLine(functionName) + eol);
  const after = fs.readFileSync(indexPath);
  if (!after.subarray(0, before.length).equals(before)) {
    throw new Error('追加保护行时改动了原文件: ' + indexPath);
  }
  return { status: 'appended', name: functionName, indexPath };
}

function prepareCloud(options = {}) {
  const root = options.root || path.resolve(__dirname, '..');
  const check = options.check === true;
  const functionsRoot = path.join(root, 'cloudfunctions');
  const sharedDir = path.join(root, 'server', 'shared');
  const names = listFunctions(functionsRoot);
  if (!names.length) throw new Error('没有找到云函数');
  if (!check) {
    sharedFiles(sharedDir);
    for (const name of names) {
      copySharedSources(sharedDir, path.join(functionsRoot, name, '_shared'));
    }
  }
  return names.map((name) => {
    const indexPath = path.join(functionsRoot, name, 'index.js');
    return check ? inspectGuard(indexPath, name) : appendGuardLine(indexPath, name);
  });
}

function summary(results) {
  const counts = {};
  for (const result of results) counts[result.status] = (counts[result.status] || 0) + 1;
  return counts;
}

function main(argv, root) {
  const check = argv.includes('--check');
  const results = prepareCloud({ root, check });
  const counts = summary(results);
  const problems = results.filter((result) => result.status !== 'present' && result.status !== 'appended');
  for (const result of results) {
    if (result.status !== 'present') {
      const folder = path.basename(path.dirname(result.indexPath));
      process.stdout.write(result.status + '\t' + folder + '\n');
    }
  }
  process.stdout.write('functions ' + results.length + ' ' + JSON.stringify(counts) + '\n');
  if (problems.length) process.exitCode = 1;
}

if (require.main === module) {
  try {
    main(process.argv.slice(2), path.resolve(__dirname, '..'));
  } catch (error) {
    process.stderr.write(String(error && error.message ? error.message : error) + '\n');
    process.exit(1);
  }
}

module.exports = {
  appendGuardLine,
  copySharedSources,
  publishFile,
  findGuard,
  guardLine,
  inspectGuard,
  listFunctions,
  prepareCloud,
  summary
};
