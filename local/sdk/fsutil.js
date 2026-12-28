'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const os = require('node:os');

const { LocalDatabaseError } = require('./errors');

function resolveDataDir(dataDir) {
  if (typeof dataDir !== 'string' || dataDir.trim() === '' || dataDir.includes('\0')) {
    throw new LocalDatabaseError('createCloud 需要独立的 dataDir');
  }
  const resolved = path.resolve(dataDir);
  const root = path.parse(resolved).root;
  if (resolved === root) throw new LocalDatabaseError('拒绝把数据库放到文件系统根目录');

  let existing = resolved;
  while (!fs.existsSync(existing)) {
    const parent = path.dirname(existing);
    if (parent === existing) throw new LocalDatabaseError('数据目录无效');
    existing = parent;
  }
  let realExisting;
  try {
    realExisting = fs.realpathSync(existing);
  } catch (error) {
    throw new LocalDatabaseError('数据目录无法解析');
  }
  const suffix = path.relative(existing, resolved);
  const real = path.resolve(realExisting, suffix);
  if (real === root) throw new LocalDatabaseError('拒绝把数据库放到文件系统根目录');
  if (real === fs.realpathSync(os.tmpdir())) {
    throw new LocalDatabaseError('拒绝使用系统临时目录本身，请传入独立子目录');
  }
  return real;
}

function ensureDir(dir) {
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    fs.chmodSync(dir, 0o700);
    return;
  }
  const stat = fs.lstatSync(dir);
  if (!stat.isDirectory()) throw new LocalDatabaseError('dataDir 不是目录');
}

function assertInside(root, target) {
  const resolved = path.resolve(target);
  const relative = path.relative(root, resolved);
  if (relative === '' || relative.startsWith('..') || path.isAbsolute(relative)) {
    throw new LocalDatabaseError('拒绝访问数据目录以外的路径');
  }
  return resolved;
}

function statFile(file) {
  try {
    return fs.lstatSync(file);
  } catch (error) {
    if (error && error.code === 'ENOENT') return null;
    throw error;
  }
}

function readRegularFile(file) {
  const stat = statFile(file);
  if (stat == null) return null;
  if (stat.isSymbolicLink() || !stat.isFile()) {
    throw new LocalDatabaseError('拒绝读取非普通文件，避免跟随符号链接');
  }
  return fs.readFileSync(file);
}

function atomicWrite(file, data) {
  const directory = path.dirname(file);
  ensureDir(directory);
  const existing = statFile(file);
  if (existing && (existing.isSymbolicLink() || !existing.isFile())) {
    throw new LocalDatabaseError('拒绝覆盖非普通文件');
  }
  const tmp = path.join(directory, `.${path.basename(file)}.${process.pid}.${crypto.randomBytes(6).toString('hex')}.tmp`);
  const fd = fs.openSync(tmp, 'w', 0o600);
  try {
    fs.writeFileSync(fd, data);
    fs.fsyncSync(fd);
  } catch (error) {
    try { fs.closeSync(fd); } catch (closeError) { /* 关闭临时文件失败时仍尝试删除 */ }
    try { fs.unlinkSync(tmp); } catch (unlinkError) { /* 临时文件可能尚未创建 */ }
    throw error;
  }
  fs.closeSync(fd);
  fs.chmodSync(tmp, 0o600);
  fs.renameSync(tmp, file);
  fs.chmodSync(file, 0o600);
}

module.exports = {
  resolveDataDir,
  ensureDir,
  assertInside,
  readRegularFile,
  atomicWrite
};
