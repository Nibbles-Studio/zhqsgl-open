'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const { LocalDatabaseError } = require('./errors');
const { isPlainObject } = require('./values');
const { ensureDir, assertInside, readRegularFile, atomicWrite } = require('./fsutil');

const MAX_BYTES = 20 * 1024 * 1024;
const DEFAULT_TTL_MS = 2 * 60 * 60 * 1000;
const MAX_TTL_MS = DEFAULT_TTL_MS;

function assertCloudPath(cloudPath) {
  if (typeof cloudPath !== 'string' || cloudPath.length === 0 || cloudPath.length > 512) {
    throw new LocalDatabaseError('cloudPath 无效');
  }
  if (cloudPath.includes('\0') || cloudPath.includes('\\') || cloudPath.startsWith('/') || /^[A-Za-z]:/.test(cloudPath)) {
    throw new LocalDatabaseError('cloudPath 不能是绝对路径或越界路径');
  }
  const parts = cloudPath.split('/');
  if (parts.some((part) => part === '' || part === '.' || part === '..')) {
    throw new LocalDatabaseError('cloudPath 不能包含空段或 ..');
  }
}

function toBuffer(content) {
  if (typeof content === 'string') return Buffer.from(content, 'utf8');
  if (Buffer.isBuffer(content)) return Buffer.from(content);
  if (content instanceof Uint8Array) return Buffer.from(content);
  throw new LocalDatabaseError('fileContent 需要字符串或二进制');
}

function parseFileId(fileID) {
  if (typeof fileID !== 'string') throw new LocalDatabaseError('fileID 无效');
  const matched = /^cloud:\/\/local\/([a-f0-9]{32})$/.exec(fileID);
  if (!matched) throw new LocalDatabaseError('fileID 无效');
  return matched[1];
}

function ttlMs(maxAge) {
  if (maxAge == null) return DEFAULT_TTL_MS;
  if (typeof maxAge !== 'number' || !Number.isFinite(maxAge) || maxAge < 1 || maxAge > MAX_TTL_MS / 1000) {
    throw new LocalDatabaseError('临时链接有效期必须是 1 到 7200 秒');
  }
  return Math.floor(maxAge * 1000);
}

function readJson(file, fallback) {
  const bytes = readRegularFile(file);
  if (bytes == null) return fallback();
  try {
    const parsed = JSON.parse(bytes.toString('utf8'));
    if (!parsed || parsed.version !== 1) throw new Error('version');
    return parsed;
  } catch (error) {
    throw new LocalDatabaseError(`${path.basename(file)} 损坏或无法识别，没有覆盖它`);
  }
}

class FileStore {
  constructor(root) {
    this.root = root;
    this.blobDir = path.join(root, 'blobs');
    this.manifestPath = path.join(root, 'files.json');
    this.ticketPath = path.join(root, 'tickets.json');
    const manifest = readJson(this.manifestPath, () => ({ version: 1, files: {} }));
    const tickets = readJson(this.ticketPath, () => ({ version: 1, tickets: {} }));
    if (!isPlainObject(manifest.files) || !isPlainObject(tickets.tickets)) {
      throw new LocalDatabaseError('文件索引无法识别，没有覆盖它');
    }
    this.files = manifest.files;
    this.tickets = tickets.tickets;
    this.chain = Promise.resolve();
    this.pruneTickets();
  }

  enqueue(work) {
    const run = this.chain.then(work);
    this.chain = run.then(() => undefined, () => undefined);
    return run;
  }

  blobPath(id) {
    if (!/^[a-f0-9]{32}$/.test(id)) throw new LocalDatabaseError('fileID 无效');
    return assertInside(this.root, path.join(this.blobDir, id));
  }

  pruneTickets() {
    const now = Date.now();
    for (const ticket of Object.keys(this.tickets)) {
      const record = this.tickets[ticket];
      if (!record || typeof record.expiresAt !== 'number' || record.expiresAt <= now || !this.files[record.fileId]) {
        delete this.tickets[ticket];
      }
    }
  }

  saveManifest() {
    atomicWrite(this.manifestPath, JSON.stringify({ version: 1, files: this.files }));
  }

  saveTickets() {
    this.pruneTickets();
    atomicWrite(this.ticketPath, JSON.stringify({ version: 1, tickets: this.tickets }));
  }

  upload(cloudPath, fileContent) {
    return this.enqueue(() => {
      assertCloudPath(cloudPath);
      const body = toBuffer(fileContent);
      if (body.length > MAX_BYTES) throw new LocalDatabaseError('文件超过 20MB，已拒绝保存');
      const id = crypto.randomBytes(16).toString('hex');
      const target = this.blobPath(id);
      ensureDir(this.blobDir);
      fs.chmodSync(this.blobDir, 0o700);
      atomicWrite(target, body);
      const previous = this.files[id];
      this.files[id] = { cloudPath, size: body.length, createdAt: Date.now() };
      try {
        this.saveManifest();
      } catch (error) {
        if (previous === undefined) delete this.files[id];
        else this.files[id] = previous;
        throw error;
      }
      return { fileID: `cloud://local/${id}`, statusCode: 200 };
    });
  }

  readFile(fileID) {
    return this.enqueue(() => {
      const id = parseFileId(fileID);
      const meta = this.files[id];
      if (!meta) throw new LocalDatabaseError('文件不存在');
      const target = this.blobPath(id);
      const bytes = readRegularFile(target);
      if (bytes == null) throw new LocalDatabaseError('文件不存在');
      return Buffer.from(bytes);
    });
  }

  fileUrl(fileID, maxAge) {
    return this.enqueue(() => {
      const ttl = ttlMs(maxAge);
      const id = parseFileId(fileID);
      if (!this.files[id]) throw new LocalDatabaseError('文件不存在');
      const ticket = crypto.randomBytes(32).toString('base64url');
      this.tickets[ticket] = { fileId: id, expiresAt: Date.now() + ttl };
      try {
        this.saveTickets();
      } catch (error) {
        delete this.tickets[ticket];
        throw error;
      }
      return `/files/${ticket}`;
    });
  }

  readDownload(ticket) {
    return this.enqueue(() => {
      if (typeof ticket !== 'string' || !/^[A-Za-z0-9_-]{20,128}$/.test(ticket)) return null;
      const record = this.tickets[ticket];
      if (!record || record.expiresAt <= Date.now() || !this.files[record.fileId]) return null;
      const bytes = readRegularFile(this.blobPath(record.fileId));
      return bytes == null ? null : Buffer.from(bytes);
    });
  }

  remove(fileID) {
    return this.enqueue(() => {
      let id;
      try {
        id = parseFileId(fileID);
      } catch (error) {
        return { fileID: typeof fileID === 'string' ? fileID : '', status: -1, errMsg: 'fileID 无效' };
      }
      if (!this.files[id]) return { fileID, status: -1, errMsg: '文件不存在' };
      const previous = this.files[id];
      const previousTickets = [];
      delete this.files[id];
      for (const ticket of Object.keys(this.tickets)) {
        if (this.tickets[ticket] && this.tickets[ticket].fileId === id) {
          previousTickets.push([ticket, this.tickets[ticket]]);
          delete this.tickets[ticket];
        }
      }
      try {
        this.saveManifest();
        this.saveTickets();
      } catch (error) {
        this.files[id] = previous;
        for (const [ticket, record] of previousTickets) this.tickets[ticket] = record;
        throw error;
      }
      const target = this.blobPath(id);
      if (fs.existsSync(target)) {
        const stat = fs.lstatSync(target);
        if (!stat.isFile()) throw new LocalDatabaseError('拒绝删除非普通文件');
        fs.unlinkSync(target);
      }
      return { fileID, status: 0 };
    });
  }
}

module.exports = {
  FileStore,
  MAX_BYTES
};
