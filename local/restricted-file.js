'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

function isInside(parent, child) {
  const relative = path.relative(parent, child);
  return Boolean(relative) && !relative.startsWith('..') && !path.isAbsolute(relative);
}

function existingReal(target) {
  let current = path.resolve(target);
  const missing = [];
  while (!fs.existsSync(current)) {
    const parent = path.dirname(current);
    if (parent === current) break;
    missing.unshift(path.basename(current));
    current = parent;
  }
  const real = fs.existsSync(current) ? fs.realpathSync(current) : current;
  return path.resolve(real, ...missing);
}

function resolveLocalRoot(repoRoot, requested) {
  const repo = path.resolve(repoRoot);
  const chosen = path.resolve(requested || path.join(repo, '.local'));
  if (chosen === path.parse(chosen).root) {
    throw new Error('拒绝把本地数据放到文件系统根目录');
  }
  if (chosen === repo) {
    throw new Error('本地数据目录不能是仓库根目录');
  }
  const fallback = path.resolve(repo, '.local');
  if (chosen === fallback) return chosen;
  const temporary = fs.realpathSync(os.tmpdir());
  const realChosen = existingReal(chosen);
  if (realChosen === temporary || !isInside(temporary, realChosen)) {
    throw new Error('本地数据目录只能是仓库 .local，或系统临时目录中的独立子目录');
  }
  return chosen;
}

function ensurePrivateDir(dir) {
  if (fs.existsSync(dir)) {
    const stat = fs.lstatSync(dir);
    if (stat.isSymbolicLink() || !stat.isDirectory()) {
      throw new Error('拒绝使用符号链接作为本地数据目录');
    }
  } else {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  }
  fs.chmodSync(dir, 0o700);
}

function writeRestricted(file, contents) {
  const directory = path.dirname(file);
  ensurePrivateDir(directory);
  if (fs.existsSync(file)) {
    const existing = fs.lstatSync(file);
    if (existing.isSymbolicLink() || !existing.isFile()) {
      throw new Error('拒绝覆盖非普通文件');
    }
  }
  const temporary = path.join(
    directory,
    `.${path.basename(file)}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`
  );
  const fd = fs.openSync(temporary, 'w', 0o600);
  try {
    fs.writeFileSync(fd, contents);
    fs.fsyncSync(fd);
  } catch (error) {
    try { fs.closeSync(fd); } catch (closeError) { /* 关闭失败时仍删除临时文件 */ }
    try { fs.unlinkSync(temporary); } catch (unlinkError) { /* 临时文件可能尚未留下 */ }
    throw error;
  }
  fs.closeSync(fd);
  fs.chmodSync(temporary, 0o600);
  fs.renameSync(temporary, file);
  fs.chmodSync(file, 0o600);
}

function readRestricted(file) {
  const stat = fs.lstatSync(file);
  if (stat.isSymbolicLink() || !stat.isFile()) {
    throw new Error('拒绝读取非普通文件');
  }
  return fs.readFileSync(file);
}

function redact(text, secrets) {
  let output = String(text);
  const list = [...new Set((secrets || []).filter((item) => typeof item === 'string' && item.length >= 4))];
  list.sort((left, right) => right.length - left.length);
  for (const secret of list) output = output.split(secret).join('[redacted]');
  return output;
}

function removeOwnDirectory(dir) {
  if (!fs.existsSync(dir)) return;
  const stat = fs.lstatSync(dir);
  if (stat.isSymbolicLink()) throw new Error('拒绝通过符号链接删除本地数据');
  if (!stat.isDirectory()) throw new Error('本地数据路径不是目录');
  fs.rmSync(dir, { recursive: true, force: false });
}

module.exports = {
  ensurePrivateDir,
  isInside,
  readRestricted,
  redact,
  removeOwnDirectory,
  resolveLocalRoot,
  writeRestricted
};
