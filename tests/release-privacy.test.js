'use strict';

const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const test = require('node:test');

const checker = require('../scripts/check-release-privacy.js');

const repo = path.resolve(__dirname, '..');
const scriptPath = path.join(repo, 'scripts/check-release-privacy.js');

function temporary() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'release-privacy-test-'));
}

function write(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
}

function userPath() {
  return '/Users/' + 'fictional-student' + '/work';
}

function schoolName() {
  return '澄湾' + '虚构学校';
}

function personName() {
  return '测试' + '生甲';
}

function categories(findings) {
  return new Set(findings.map((item) => item.category));
}

function rendered(findings) {
  return checker.formatFindings(findings);
}

function runCli(args) {
  return spawnSync(process.execPath, [scriptPath].concat(args), { encoding: 'utf8' });
}

test('脚本自测使用虚构样例并且不回显', { timeout: 60000 }, () => {
  const result = runCli(['--self-test']);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout, '');
  assert.equal(result.stderr.includes(userPath()), false);
  assert.equal(result.stderr.includes(schoolName()), false);
});

test('帮助说明边界、跑法和辅助审计', () => {
  const result = runCli(['--help']);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /不是完整的人工审查/);
  assert.match(result.stdout, /没有 \.git/);
  assert.match(result.stdout, /工作树/);
  assert.match(result.stdout, /STURGEON_PRIVACY_DENYLIST/);
  assert.match(result.stdout, /不打印匹配到的内容/);
  assert.match(result.stdout, /integrity/);
  assert.match(result.stdout, /touristappid/);
  assert.equal(result.stdout.includes(userPath()), false);
  assert.equal(result.stdout.includes(schoolName()), false);
});

test('占位符、官方地址、完整性哈希、常规字段和页面路径可以通过', () => {
  const dir = temporary();
  try {
    write(path.join(dir, 'app.js'), [
      'const page = "/pages/student/home/home";',
      'const other = "/pages/teacher/home/home";',
      'const docs = "https://developers.weixin.qq.com/miniprogram/dev/devtools/download.html";',
      'const registry = "https://registry.npmjs.org/xlsx";',
      'const home = "/Users/example/project";',
      'const win = "C:\\\\Users\\\\example\\\\project";',
      'const fields = { secretId: process.env.TENCENTCLOUD_SECRETID, password: "", openid: "", appid: "touristappid" };',
      'const lock = { integrity: "sha512-' + 'A'.repeat(88) + '" };',
      'const samplePhone = "13800000000";',
      'const sampleMail = "user@example.com";',
    ].join('\n'));
    write(path.join(dir, '.env.example'), 'TENCENTCLOUD_SECRETID=\n');
    const result = checker.scan(dir, { mode: 'walk' });
    assert.deepEqual(result.findings, []);
    assert.equal(result.mode, 'walk');
    assert.deepEqual(result.files, ['.env.example', 'app.js']);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('发布目录里的数据库、账号、密钥和凭证只报告路径分类', () => {
  const dir = temporary();
  const marker = 'marker-' + crypto.randomBytes(8).toString('hex');
  try {
    write(path.join(dir, 'local.db'), marker);
    write(path.join(dir, '.local', 'store.sqlite'), marker);
    write(path.join(dir, '.env'), marker);
    write(path.join(dir, 'demo-accounts.json'), marker);
    write(path.join(dir, 'id_rsa'), marker);
    write(path.join(dir, 'server.pem'), marker);
    const result = checker.scan(dir, { mode: 'walk' });
    const found = categories(result.findings);
    assert.equal(found.has('local-database'), true);
    assert.equal(found.has('credential'), true);
    assert.equal(found.has('account-file'), true);
    assert.equal(found.has('private-key'), true);
    assert.equal(rendered(result.findings).includes(marker), false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('模拟测试中的口令字面量不报，源码中的字面量要报且不回显', () => {
  const dir = temporary();
  const secret = 'nk-' + crypto.randomBytes(18).toString('hex');
  const cloud = 'AKID' + crypto.randomBytes(12).toString('hex');
  const placeholderCloud = 'AKIDEXAMPLE' + '0123456789ABCD';
  try {
    write(path.join(dir, 'tests', 'mock.js'), 'const password = "' + secret + '";\nconst cloud = "' + cloud + '";\n');
    write(path.join(dir, 'src', 'literal.js'), 'const password = "' + secret + '";\nconst placeholder = "' + placeholderCloud + '";\n');
    const result = checker.scan(dir, { mode: 'walk' });
    const text = rendered(result.findings);
    assert.equal(text.includes('src/literal.js'), true);
    assert.equal(text.includes('secret-literal'), true);
    assert.equal(/tests\/mock\.js:\d+\tsecret-literal/.test(text), false);
    assert.match(text, /tests\/mock\.js:\d+\tcloud-key/);
    assert.equal(text.includes(secret), false);
    assert.equal(text.includes(cloud), false);
    assert.equal(text.includes(placeholderCloud), false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('用户路径、电话和邮箱只给出相对位置', () => {
  const dir = temporary();
  const home = userPath();
  const phone = '139' + '24681357';
  const mail = 'student@' + 'invalid.test';
  try {
    write(path.join(dir, 'src', 'where.txt'), home + '\n' + phone + '\n' + mail + '\n');
    const result = checker.scan(dir, { mode: 'walk' });
    const text = rendered(result.findings);
    assert.match(text, /src\/where\.txt:\d+\tuser-path/);
    assert.match(text, /src\/where\.txt:\d+\tpersonal-identifier/);
    assert.equal(text.includes(home), false);
    assert.equal(text.includes(phone), false);
    assert.equal(text.includes(mail), false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('外部名单匹配原文和可逆编码，且名单不能放在发布目录内', () => {
  const dir = temporary();
  const outside = temporary();
  const school = schoolName();
  const person = personName();
  const encoded = Buffer.from(school, 'utf8').toString('base64');
  try {
    write(path.join(dir, 'notes.txt'), '名称 ' + school + '\n编码 ' + encoded + '\n称呼 ' + person + '\n');
    const denylist = path.join(outside, 'denylist.json');
    write(denylist, JSON.stringify({
      'school-name': [school],
      'personal-identifier': [person],
    }));
    const result = checker.scan(dir, { mode: 'walk', denylist });
    const text = rendered(result.findings);
    assert.match(text, /notes\.txt:\d+\tschool-name/);
    assert.match(text, /notes\.txt:\d+\tpersonal-identifier/);
    assert.equal(text.includes(school), false);
    assert.equal(text.includes(person), false);
    assert.equal(text.includes(encoded), false);
    write(path.join(dir, 'inside-denylist.txt'), 'school-name\t' + school + '\n');
    const rejected = runCli(['--root', dir, '--denylist', path.join(dir, 'inside-denylist.txt'), '--inventory', 'walk']);
    assert.equal(rejected.status, 2);
    assert.match(rejected.stderr, /不要提交/);
    assert.equal(rejected.stdout.includes(school), false);
    assert.equal(rejected.stderr.includes(school), false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
    fs.rmSync(outside, { recursive: true, force: true });
  }
});

test('符号链接、依赖目录和 .git 都不读取目标内容', () => {
  const dir = temporary();
  const outside = temporary();
  const marker = 'outside-' + crypto.randomBytes(8).toString('hex');
  const vendored = 'vendored-' + crypto.randomBytes(8).toString('hex');
  const gitdir = userPath();
  try {
    write(path.join(outside, 'secret.txt'), marker);
    fs.symlinkSync(path.join(outside, 'secret.txt'), path.join(dir, 'escaped'));
    write(path.join(dir, 'node_modules', 'pkg', 'index.js'), 'const password = "' + vendored + '";\n');
    write(path.join(dir, '.git'), 'gitdir: ' + gitdir + '\n');
    const result = checker.scan(dir, { mode: 'walk' });
    const text = rendered(result.findings);
    assert.match(text, /(^|\n)escaped\tsymlink-escape/);
    assert.match(text, /(^|\n)node_modules\tvendored-tree/);
    assert.match(text, /(^|\n)\.git\tnested-git/);
    assert.equal(text.includes(marker), false);
    assert.equal(text.includes(vendored), false);
    assert.equal(text.includes(gitdir), false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
    fs.rmSync(outside, { recursive: true, force: true });
  }
});

test('工作树清单不包含被忽略文件，无 .git 的快照会包含它们', () => {
  const dir = temporary();
  const home = userPath();
  try {
    const main = path.join(dir, 'main');
    const linked = path.join(dir, 'linked');
    fs.mkdirSync(main);
    checker.runGit(main, ['init', '-b', 'main']);
    write(path.join(main, '.gitignore'), '*.db\n.env\n');
    write(path.join(main, 'readme.txt'), 'clean\n');
    checker.runGit(main, ['add', '.gitignore', 'readme.txt']);
    checker.runGit(main, ['commit', '-m', 'fixture']);
    checker.runGit(main, ['worktree', 'add', '--detach', linked]);
    write(path.join(linked, 'local.db'), 'ignored-database');
    write(path.join(linked, '.env'), 'ignored-credential');
    write(path.join(linked, 'tracked.js'), 'const home = "' + home + '";\n');
    checker.runGit(linked, ['add', 'tracked.js']);
    checker.runGit(linked, ['commit', '-m', 'tracked']);
    write(path.join(linked, 'extra.js'), 'const pending = true;\n');
    write(path.join(main, 'only-main.js'), 'const home = "' + home + '";\n');
    const worktree = checker.scan(linked, { mode: 'auto' });
    assert.equal(worktree.mode, 'git');
    assert.deepEqual(worktree.files, ['.gitignore', 'extra.js', 'readme.txt', 'tracked.js']);
    assert.equal(worktree.findings.some((item) => item.path === 'local.db' || item.path === '.env'), false);
    assert.equal(worktree.findings.some((item) => item.path === 'only-main.js'), false);
    assert.equal(rendered(worktree.findings).includes(home), false);
    const snapshot = path.join(dir, 'snapshot');
    fs.mkdirSync(snapshot);
    for (const name of ['.gitignore', 'readme.txt', 'tracked.js', 'extra.js', 'local.db', '.env']) {
      fs.copyFileSync(path.join(linked, name), path.join(snapshot, name));
    }
    const walked = checker.scan(snapshot, { mode: 'walk' });
    assert.equal(walked.mode, 'walk');
    assert.equal(walked.files.includes('local.db'), true);
    assert.equal(walked.files.includes('.env'), true);
    const walkedText = rendered(walked.findings);
    assert.match(walkedText, /(^|\n)local\.db\tlocal-database/);
    assert.match(walkedText, /(^|\n)\.env\tcredential/);
    assert.equal(walkedText.includes('ignored-database'), false);
    assert.equal(walkedText.includes('ignored-credential'), false);
    const missingGit = runCli(['--root', snapshot, '--inventory', 'git']);
    assert.equal(missingGit.status, 2);
    assert.match(missingGit.stderr, /无法列出工作树文件/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('检查程序自身和帮助文本不被自己的通用规则误报', () => {
  const dir = temporary();
  try {
    fs.copyFileSync(scriptPath, path.join(dir, 'check-release-privacy.js'));
    const result = checker.scan(dir, { mode: 'walk' });
    assert.deepEqual(result.findings, []);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('工作流保持只读、固定动作版本，并覆盖约定的检查步骤', () => {
  const workflow = fs.readFileSync(path.join(repo, '.github/workflows/test.yml'), 'utf8');
  assert.match(workflow, /^permissions:\n {2}contents: read\n/m);
  assert.match(workflow, /runs-on: macos-15/);
  assert.match(workflow, /actions\/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1/);
  assert.match(workflow, /actions\/setup-node@8fccf151e3ba8038c300f83b40c8fd1e94f9c5ce/);
  assert.match(workflow, /persist-credentials: false/);
  assert.match(workflow, /package-manager-cache: false/);
  assert.match(workflow, /node-version: 24/);
  assert.match(workflow, /npm ci --ignore-scripts/);
  assert.match(workflow, /node scripts\/prepare-cloud\.js --check/);
  assert.match(workflow, /node database\/init\.js --dry-run/);
  assert.match(workflow, /npm test/);
  assert.match(workflow, /node scripts\/check-release-privacy\.js --inventory git/);
  assert.match(workflow, /command -v lsof/);
  assert.match(workflow, /command -v bash/);
  assert.equal(workflow.includes('pull_request_target'), false);
  assert.equal(workflow.includes('secrets.'), false);
  assert.equal(/\bon:\n(?:.*\n)*? {2}pull_request:/.test(workflow), true);
  assert.equal(/\bon:\n(?:.*\n)*? {2}push:/.test(workflow), true);
  assert.equal(workflow.includes('docker'), false);
  assert.equal(workflow.includes('npm publish'), false);
  assert.equal(workflow.includes('git push'), false);
});

test('安全反馈模板要求私人通告并且不收集敏感原文', () => {
  const template = fs.readFileSync(path.join(repo, '.github/ISSUE_TEMPLATE/security-report.yml'), 'utf8');
  const config = fs.readFileSync(path.join(repo, '.github/ISSUE_TEMPLATE/config.yml'), 'utf8');
  for (const category of checker.CATEGORIES) assert.equal(template.includes(category), true, category);
  assert.match(template, /不能代替人工审查/);
  assert.match(template, /不要粘贴/);
  assert.match(config, /security\/advisories\/new/);
  assert.match(config, /不要写入公开议题/);
  assert.equal(template.includes('password:'), false);
  assert.equal(template.includes(schoolName()), false);
});
