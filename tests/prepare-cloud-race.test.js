'use strict';

const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');

const { prepareCloud } = require('../scripts/prepare-cloud');

const ROOT = path.resolve(__dirname, '..');
const DURATION_MS = 800;
const FUNCTIONS = ['alpha', 'beta', 'gamma'];

function collect(child) {
  return new Promise((resolve, reject) => {
    const out = [];
    const err = [];
    child.stdout.on('data', (chunk) => out.push(chunk));
    child.stderr.on('data', (chunk) => err.push(chunk));
    child.on('error', reject);
    child.on('exit', (code) => {
      resolve({
        code,
        stdout: Buffer.concat(out).toString('utf8'),
        stderr: Buffer.concat(err).toString('utf8')
      });
    });
  });
}

test('并行准备云函数时共享模块始终是完整文件', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'prepare-cloud-race-'));
  try {
    const sharedDir = path.join(root, 'server', 'shared');
    fs.mkdirSync(sharedDir, { recursive: true });
    for (const name of ['guard.js', 'session.js', 'roles.js']) {
      fs.copyFileSync(path.join(ROOT, 'server', 'shared', name), path.join(sharedDir, name));
    }
    fs.writeFileSync(path.join(sharedDir, 'payload.js'), Buffer.alloc(256 * 1024, 0x61));
    for (const name of FUNCTIONS) {
      const dir = path.join(root, 'cloudfunctions', name);
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, 'index.js'), "exports.main = async () => ({ success: true });\n");
    }
    const first = prepareCloud({ root });
    assert.equal(first.length, FUNCTIONS.length);
    assert.equal(first.every((item) => item.status === 'appended'), true);

    const writer = path.join(root, 'writer.js');
    const reader = path.join(root, 'reader.js');
    const prepareScript = path.join(ROOT, 'scripts', 'prepare-cloud.js');
    fs.writeFileSync(writer, `'use strict';
const { prepareCloud } = require(${JSON.stringify(prepareScript)});
const root = ${JSON.stringify(root)};
const until = Date.now() + ${DURATION_MS};
let count = 0;
while (Date.now() < until) {
  prepareCloud({ root });
  count += 1;
}
process.stdout.write(JSON.stringify({ count }));
`);
    fs.writeFileSync(reader, `'use strict';
const fs = require('fs');
const path = require('path');
const root = ${JSON.stringify(root)};
const names = ${JSON.stringify(FUNCTIONS)};
const sharedDir = path.join(root, 'server', 'shared');
const files = fs.readdirSync(sharedDir).filter((name) => name.endsWith('.js'));
const expected = new Map(files.map((name) => [name, fs.readFileSync(path.join(sharedDir, name))]));
const until = Date.now() + ${DURATION_MS};
let reads = 0;
let mismatches = 0;
let empty = 0;
const samples = [];
while (Date.now() < until) {
  for (const name of names) {
    for (const file of files) {
      const dest = path.join(root, 'cloudfunctions', name, '_shared', file);
      let data;
      try {
        data = fs.readFileSync(dest);
      } catch (error) {
        if (error && error.code === 'ENOENT') {
          mismatches += 1;
          if (samples.length < 5) samples.push(name + '/' + file + ':missing');
          continue;
        }
        throw error;
      }
      reads += 1;
      if (data.length === 0) empty += 1;
      if (!data.equals(expected.get(file))) {
        mismatches += 1;
        if (samples.length < 5) samples.push(name + '/' + file + ':' + String(data.length));
      }
    }
  }
}
process.stdout.write(JSON.stringify({ reads, mismatches, empty, samples }));
`);

    const writers = [0, 1, 2, 3].map(() => spawn(process.execPath, [writer], { stdio: ['ignore', 'pipe', 'pipe'] }));
    const readers = [0, 1, 2, 3].map(() => spawn(process.execPath, [reader], { stdio: ['ignore', 'pipe', 'pipe'] }));
    const results = await Promise.all([...writers, ...readers].map(collect));
    for (const result of results) {
      assert.equal(result.code, 0, result.stderr || result.stdout);
    }
    const writes = results.slice(0, writers.length).map((result) => JSON.parse(result.stdout));
    const reads = results.slice(writers.length).map((result) => JSON.parse(result.stdout));
    const writeCount = writes.reduce((sum, item) => sum + item.count, 0);
    const readCount = reads.reduce((sum, item) => sum + item.reads, 0);
    const mismatchCount = reads.reduce((sum, item) => sum + item.mismatches, 0);
    const emptyCount = reads.reduce((sum, item) => sum + item.empty, 0);
    assert.equal(writeCount > 0, true);
    assert.equal(readCount > 0, true);
    assert.equal(mismatchCount, 0, JSON.stringify(reads));
    assert.equal(emptyCount, 0, JSON.stringify(reads));
    for (const name of FUNCTIONS) {
      for (const file of fs.readdirSync(sharedDir)) {
        if (!file.endsWith('.js')) continue;
        const published = fs.readFileSync(path.join(root, 'cloudfunctions', name, '_shared', file));
        assert.equal(published.equals(fs.readFileSync(path.join(sharedDir, file))), true, name + '/' + file);
      }
    }
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
