'use strict';

const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const CATEGORIES = [
  'local-database',
  'account-file',
  'private-key',
  'credential',
  'user-path',
  'school-name',
  'personal-identifier',
  'secret-literal',
  'cloud-key',
  'symlink-escape',
  'nested-git',
  'vendored-tree',
];

const DENYLIST_CATEGORIES = new Set(['school-name', 'personal-identifier']);
const TEXT_EXTENSIONS = new Set([
  '.js', '.mjs', '.cjs', '.ts', '.tsx', '.jsx', '.json', '.md', '.txt',
  '.yml', '.yaml', '.wxml', '.wxss', '.wxs', '.html', '.xml', '.css', '.svg',
  '.command', '.sh', '.properties', '.ini', '.toml', '.lock',
]);
const DATABASE_EXTENSIONS = new Set([
  '.db', '.sqlite', '.sqlite3', '.db-wal', '.db-shm', '.sqlite-wal', '.sqlite-shm',
]);
const KEY_EXTENSIONS = new Set(['.pem', '.key', '.pfx', '.p12', '.keystore']);
const ACCOUNT_NAMES = new Set([
  'demo-accounts.json', 'accounts.json', 'credentials.json', 'credentials.yml',
  'credentials.yaml', '.netrc',
]);
const PRIVATE_KEY_NAMES = new Set(['id_rsa', 'id_dsa', 'id_ecdsa', 'id_ed25519']);
const LOCAL_DIRS = new Set(['.local', '.local-data', '.local-wechat']);
const VENDORED_DIRS = new Set(['node_modules', 'miniprogram_npm']);
const PLACEHOLDER_USERS = new Set([
  'example', 'example-user', 'yourname', 'your-name', 'username', 'user',
  'placeholder', 'changeme', 'someone', 'demo', 'me', 'fictional', 'nobody', 'anon',
]);
const OFFICIAL_HOSTS = new Set([
  'developers.weixin.qq.com',
  'mp.weixin.qq.com',
  'api.weixin.qq.com',
  'servicewechat.com',
  'res.wx.qq.com',
  'registry.npmjs.org',
  'registry.npmmirror.com',
  'github.com',
  'www.apache.org',
  'opensource.org',
  'tdesign.gtimg.com',
  'nodejs.org',
]);
const MAX_TEXT_BYTES = 1024 * 1024;
const MAX_DENYLIST_BYTES = 1024 * 1024;

const USER_PATH = /(?:^|[^A-Za-z0-9_])\/(?:Users|home)\/([A-Za-z0-9._-]{1,32})\//g;
const WIN_USER = /[A-Za-z]:\\+(?:Users)\\+([A-Za-z0-9._ -]{1,32})\\+/g;
const MACHINE_TEMP = /\/(?:private\/)?var\/folders\//g;
const PRIVATE_KEY_BLOCK = /-----BEGIN [A-Z ]*PRIVATE KEY-----/;
const CLOUD_KEY = /\bAKID[0-9A-Za-z]{16,128}\b/g;
const SECRET_ASSIGN = /(?:secretId|secretKey|secret_id|secret_key|api[_-]?key|access[_-]?key|password|passwd|token|private[_-]?key)\s*[:=]\s*(['"])([^'"\r\n]{12,})\1/gi;
const PHONE = /(?<!\d)1[3-9]\d{9}(?!\d)/g;
const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const INTEGRITY = /sha(?:256|384|512)-[A-Za-z0-9+/=]{20,}/g;
const URL_TEXT = /https?:\/\/[^\s)'"<>]+/g;

function helpText() {
  return [
    '发布隐私检查',
    '',
    '检查发布快照里是否混入本地数据库、账号、密钥、凭证、用户路径，',
    '以及外部名单中的旧校名和个人标识。',
    '标准输出只有相对位置和分类，不打印匹配到的内容。',
    '',
    '用法',
    '  node scripts/check-release-privacy.js [--root 目录] [--inventory auto|git|walk] [--denylist 文件]',
    '  node scripts/check-release-privacy.js --self-test',
    '',
    '退出码',
    '  0  没有发现',
    '  1  有发现',
    '  2  无法完成检查',
    '',
    '文件清单',
    '  没有 .git 的目录按发布快照逐个文件列出，不读取指向目录外的符号链接。',
    '  有 .git 的工作树使用 git ls-files 的已跟踪文件，以及未被忽略的未跟踪文件。',
    '  工作树清单不使用本机全局 git 配置，只使用仓库自己的忽略规则。',
    '  被忽略的本地库、账号和密钥不在工作树清单里。它们被拷进没有 .git 的发布目录后，walk 清单会检查到。',
    '  不进入 node_modules、miniprogram_npm 和 .git。这些目录或文件本身分别记为 vendored-tree 或 nested-git。',
    '',
    '外部名单',
    '  旧校名和个人标识不要写进仓库，也不要可逆编码后写进仓库。',
    '  需要额外检查时，把名单放在仓库外，用 --denylist 或环境变量 STURGEON_PRIVACY_DENYLIST 传入。',
    '  文本格式是「分类<TAB>词条」，分类只能是 school-name 或 personal-identifier。也可以用同样两个字段的 JSON。',
    '  名单不会被打印。直接出现和可逆编码都归到原来的分类。',
    '',
    '不会单独报错的内容',
    '  占位符，例如 /Users/example/project、C:\\Users\\example\\project、changeme、touristappid。',
    '  模拟测试文件里的口令字面量。测试文件里的私钥块、云密钥样式、用户路径和外部名单仍然会报。',
    '  微信、npm、GitHub、Apache 和 Node.js 的官方地址。',
    '  第三方包的 sha256、sha384、sha512 integrity 哈希。',
    '  secretId、password、openid、appid 这类常规字段名；只有较长的字面量值才继续判断。',
    '  连续四个 0 的电话号码视为占位号码。',
    '',
    '边界',
    '  这是发布前的辅助检查，不是完整的人工审查，也不能证明没有遗漏。',
    '  它不连接微信云，不上传源码。',
    '  默认不读取 .env、密钥、账号文件和本地数据库的内容，只按路径分类。',
    '  文本最多阅读 1 MiB，更大的文件只做路径分类。',
    '  持续集成不携带私人名单。发布前应在本地用外部名单再跑一次。',
    '',
    '分类',
    '  ' + CATEGORIES.join('、'),
  ].join('\n');
}

function fail(code, message) {
  const error = new Error(message || code);
  error.code = code;
  return error;
}

function parseArgs(argv) {
  const args = {
    root: '',
    denylist: process.env.STURGEON_PRIVACY_DENYLIST || '',
    inventory: 'auto',
    selfTest: false,
    help: false,
  };
  const list = argv || [];
  for (let index = 0; index < list.length; index += 1) {
    const token = list[index];
    if (token === '--help' || token === '-h') {
      args.help = true;
    } else if (token === '--self-test') {
      args.selfTest = true;
    } else if (token === '--root') {
      args.root = String(list[index + 1] || '');
      index += 1;
    } else if (token === '--denylist') {
      args.denylist = String(list[index + 1] || '');
      index += 1;
    } else if (token === '--inventory') {
      args.inventory = String(list[index + 1] || '');
      index += 1;
    } else {
      throw fail('BAD_ARGUMENT', '不能识别的参数');
    }
  }
  if (!args.root) args.root = process.cwd();
  if (!['auto', 'git', 'walk'].includes(args.inventory)) {
    throw fail('BAD_ARGUMENT', 'inventory 只能是 auto、git 或 walk');
  }
  if ((argv || []).includes('--denylist') && !args.denylist) {
    throw fail('BAD_ARGUMENT', '缺少名单文件');
  }
  return args;
}

function isInside(rootReal, candidate) {
  const relative = path.relative(rootReal, candidate);
  return relative === '' || (relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative));
}

function toPosix(root, file) {
  return path.relative(root, file).split(path.sep).join('/');
}

function blankGitConfig() {
  const file = path.join(os.tmpdir(), 'sturgeon-release-privacy-gitconfig');
  if (!fs.existsSync(file)) fs.writeFileSync(file, '');
  return file;
}

function gitCommandEnv() {
  const blank = blankGitConfig();
  return Object.assign({}, process.env, {
    GIT_CONFIG_GLOBAL: blank,
    GIT_CONFIG_SYSTEM: blank,
    GIT_AUTHOR_NAME: 'Release Check',
    GIT_AUTHOR_EMAIL: 'release-check@example.com',
    GIT_COMMITTER_NAME: 'Release Check',
    GIT_COMMITTER_EMAIL: 'release-check@example.com',
  });
}

function runGit(cwd, args) {
  const result = spawnSync('git', [
    '-c', 'user.name=Release Check',
    '-c', 'user.email=release-check@example.com',
    '-c', 'commit.gpgsign=false',
    '-c', 'init.defaultBranch=main',
  ].concat(args), {
    cwd,
    encoding: 'utf8',
    env: gitCommandEnv(),
  });
  if (result.error || result.status !== 0) throw fail('GIT_FAILED', 'git 命令没有成功');
  return result.stdout || '';
}

function resolveMode(root, mode) {
  if (mode === 'git' || mode === 'walk') return mode;
  return fs.existsSync(path.join(root, '.git')) ? 'git' : 'walk';
}

function classifySkipped(relative, name) {
  if (name === '.git' || relative === '.git' || relative.startsWith('.git/')) {
    return { path: relative || '.git', line: 0, category: 'nested-git' };
  }
  if (VENDORED_DIRS.has(name)) return { path: relative, line: 0, category: 'vendored-tree' };
  return null;
}

function considerSymlink(rootReal, full, relative) {
  let resolved;
  try {
    resolved = fs.realpathSync(full);
  } catch (error) {
    return { escape: { path: relative, line: 0, category: 'symlink-escape' } };
  }
  if (!isInside(rootReal, resolved)) {
    return { escape: { path: relative, line: 0, category: 'symlink-escape' } };
  }
  let stat;
  try {
    stat = fs.statSync(full);
  } catch (error) {
    return { escape: { path: relative, line: 0, category: 'symlink-escape' } };
  }
  if (stat.isDirectory()) return { directory: true };
  if (stat.isFile()) return { file: true };
  return { escape: { path: relative, line: 0, category: 'symlink-escape' } };
}

function listWalk(root) {
  const rootReal = fs.realpathSync(root);
  const files = [];
  const findings = [];
  const visited = new Set();

  function visit(dir) {
    let dirReal;
    try {
      dirReal = fs.realpathSync(dir);
    } catch (error) {
      findings.push({ path: toPosix(root, dir), line: 0, category: 'symlink-escape' });
      return;
    }
    if (!isInside(rootReal, dirReal) || visited.has(dirReal)) {
      if (!isInside(rootReal, dirReal)) {
        findings.push({ path: toPosix(root, dir), line: 0, category: 'symlink-escape' });
      }
      return;
    }
    visited.add(dirReal);
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      const relative = toPosix(root, full);
      const skipped = classifySkipped(relative, entry.name);
      if (skipped) {
        findings.push(skipped);
        continue;
      }
      if (entry.isSymbolicLink()) {
        const target = considerSymlink(rootReal, full, relative);
        if (target.escape) findings.push(target.escape);
        else if (target.directory) visit(full);
        else if (target.file) files.push(relative);
      } else if (entry.isDirectory()) {
        visit(full);
      } else if (entry.isFile()) {
        files.push(relative);
      }
    }
  }

  visit(root);
  return { files, findings };
}

function listGit(root) {
  const result = spawnSync('git', [
    '-C', root,
    '-c', 'core.quotepath=false',
    'ls-files', '-z', '--cached', '--others', '--exclude-standard',
  ], {
    encoding: 'buffer',
    env: gitCommandEnv(),
    maxBuffer: 32 * 1024 * 1024,
  });
  if (result.error || result.status !== 0) throw fail('GIT_INVENTORY', '无法列出工作树文件');
  const rootReal = fs.realpathSync(root);
  const files = [];
  const findings = [];
  const names = result.stdout.toString('utf8').split('\0').filter(Boolean);
  for (const name of names) {
    if (path.isAbsolute(name) || name.split('/').includes('..')) {
      findings.push({ path: name.split(path.sep).join('/'), line: 0, category: 'symlink-escape' });
      continue;
    }
    const relative = name.split(path.sep).join('/');
    const parts = relative.split('/');
    if (parts.includes('.git')) {
      findings.push({ path: relative, line: 0, category: 'nested-git' });
      continue;
    }
    const vendored = parts.find((part) => VENDORED_DIRS.has(part));
    if (vendored) {
      findings.push({ path: parts.slice(0, parts.indexOf(vendored) + 1).join('/'), line: 0, category: 'vendored-tree' });
      continue;
    }
    const full = path.join(root, name);
    let listed;
    try {
      listed = fs.lstatSync(full);
    } catch (error) {
      continue;
    }
    if (listed.isSymbolicLink()) {
      const target = considerSymlink(rootReal, full, relative);
      if (target.escape) findings.push(target.escape);
      else if (target.file) files.push(relative);
      continue;
    }
    if (listed.isFile()) files.push(relative);
  }
  return { files, findings };
}

function listInventory(root, mode) {
  const abs = path.resolve(root);
  if (!fs.existsSync(abs) || !fs.statSync(abs).isDirectory()) {
    throw fail('BAD_ROOT', '待检查的目录不存在');
  }
  const selected = resolveMode(abs, mode || 'auto');
  const listed = selected === 'git' ? listGit(abs) : listWalk(abs);
  return {
    mode: selected,
    root: abs,
    files: [...new Set(listed.files)].sort(),
    findings: dedupe(listed.findings),
  };
}

function isCredentialName(base) {
  if (/^\.env(?:\..+)?\.example$/.test(base)) return false;
  return base === '.env' || base.startsWith('.env.');
}

function categoriesForPath(relative) {
  const base = path.posix.basename(relative);
  const extension = path.posix.extname(base).toLowerCase();
  const parts = relative.split('/');
  const categories = [];
  if (DATABASE_EXTENSIONS.has(extension) || parts.some((part) => LOCAL_DIRS.has(part))) {
    categories.push('local-database');
  }
  if (ACCOUNT_NAMES.has(base)) categories.push('account-file');
  const keyName = base.endsWith('.pub') ? base.slice(0, -4) : base;
  if (KEY_EXTENSIONS.has(extension) || PRIVATE_KEY_NAMES.has(keyName)) categories.push('private-key');
  if (isCredentialName(base) || base === 'project.private.config.json' || base.endsWith('.local.json') || parts.includes('secrets')) {
    categories.push('credential');
  }
  return categories;
}

function maskBenign(line) {
  return line
    .replace(INTEGRITY, (match) => ' '.repeat(match.length))
    .replace(URL_TEXT, (match) => {
      let host = '';
      try {
        host = new URL(match).hostname.toLowerCase();
      } catch (error) {
        return match;
      }
      return OFFICIAL_HOSTS.has(host) ? ' '.repeat(match.length) : match;
    });
}

function isPlaceholderSecret(value) {
  const text = String(value || '');
  if (text.length < 12) return true;
  if (/^wx\.[A-Za-z.]+$/.test(text)) return true;
  if (/^[A-Z][A-Z0-9_]+$/.test(text)) return true;
  if (/example|placeholder|changeme|your[-_]|redacted|dummy|fictional|touristappid|x{4,}|\*{3,}/i.test(text)) {
    return true;
  }
  if (text.includes('process.env') || text.includes('${')) return true;
  return false;
}

function isPlaceholderUser(name) {
  return PLACEHOLDER_USERS.has(String(name || '').trim().toLowerCase());
}

function isPlaceholderPhone(value) {
  return /0{4,}/.test(value) || value === '13800138000';
}

function isPlaceholderEmail(value) {
  const host = String(value).split('@')[1] || '';
  return host === 'example.com' || host === 'example.org' || host === 'example.net'
    || host === 'users.noreply.github.com' || host === 'localhost';
}

function escapeRegExp(value) {
  return value.replace(/[\\^$+*?()|[\]{}]/g, '\\$&');
}

function containsTerm(text, term) {
  if (Array.from(term).length < 2) return false;
  if (/[^\u0000-\u007f]/.test(term)) return text.includes(term);
  const expression = new RegExp('(?:^|[^A-Za-z0-9])' + escapeRegExp(term) + '(?:$|[^A-Za-z0-9])');
  return expression.test(text);
}

function encodings(term) {
  const raw = Buffer.from(term, 'utf8');
  if (raw.length < 6) return [];
  const base64 = raw.toString('base64');
  const bare = base64.replace(/=+$/g, '');
  const url = bare.replace(/\+/g, '-').replace(/\//g, '_');
  return [...new Set([base64, bare, url, encodeURIComponent(term)])].filter((item) => item.length >= 8 && item !== term);
}

function bounded(text, needle) {
  let from = 0;
  while (from <= text.length - needle.length) {
    const at = text.indexOf(needle, from);
    if (at < 0) return false;
    const before = at === 0 ? '' : text[at - 1];
    const after = text[at + needle.length] || '';
    if (!/[A-Za-z0-9+/=_-]/.test(before) && !/[A-Za-z0-9+/=_-]/.test(after)) return true;
    from = at + needle.length;
  }
  return false;
}

function preparedTerms(terms) {
  return (terms || []).map((term) => ({
    category: term.category,
    term: term.term,
    encoded: encodings(term.term),
  }));
}

function contentFindings(relative, text, terms) {
  const findings = [];
  const inTests = relative === 'tests' || relative.startsWith('tests/');
  const lines = text.split(/\r?\n/);
  for (let index = 0; index < lines.length; index += 1) {
    const masked = maskBenign(lines[index]);
    const line = index + 1;
    const add = (category) => findings.push({ path: relative, line, category });
    if (PRIVATE_KEY_BLOCK.test(masked)) add('private-key');
    for (const match of masked.matchAll(CLOUD_KEY)) {
      if (!isPlaceholderSecret(match[0])) add('cloud-key');
    }
    for (const match of masked.matchAll(USER_PATH)) {
      if (!isPlaceholderUser(match[1])) add('user-path');
    }
    for (const match of masked.matchAll(WIN_USER)) {
      if (!isPlaceholderUser(match[1])) add('user-path');
    }
    if (MACHINE_TEMP.test(masked)) add('user-path');
    USER_PATH.lastIndex = 0;
    WIN_USER.lastIndex = 0;
    CLOUD_KEY.lastIndex = 0;
    MACHINE_TEMP.lastIndex = 0;
    if (!inTests) {
      for (const match of masked.matchAll(SECRET_ASSIGN)) {
        if (!isPlaceholderSecret(match[2])) add('secret-literal');
      }
      SECRET_ASSIGN.lastIndex = 0;
      for (const match of masked.matchAll(PHONE)) {
        if (!isPlaceholderPhone(match[0])) add('personal-identifier');
      }
      PHONE.lastIndex = 0;
      for (const match of masked.matchAll(EMAIL)) {
        if (!isPlaceholderEmail(match[0])) add('personal-identifier');
      }
      EMAIL.lastIndex = 0;
    }
    for (const term of terms) {
      if (containsTerm(masked, term.term) || term.encoded.some((encoded) => bounded(masked, encoded))) {
        add(term.category);
      }
    }
  }
  return findings;
}

function readIfText(root, relative) {
  const full = path.join(root, relative);
  let stat;
  try {
    stat = fs.lstatSync(full);
  } catch (error) {
    return null;
  }
  if (!stat.isFile() || stat.size > MAX_TEXT_BYTES) return null;
  const extension = path.posix.extname(relative).toLowerCase();
  if (extension && !TEXT_EXTENSIONS.has(extension)) return null;
  let buffer;
  try {
    buffer = fs.readFileSync(full);
  } catch (error) {
    return null;
  }
  if (buffer.includes(0)) return null;
  return buffer.toString('utf8');
}

function loadDenylist(file, root) {
  if (!file) return [];
  let denyStat;
  try {
    denyStat = fs.lstatSync(file);
  } catch (error) {
    throw fail('DENYLIST', '找不到外部名单文件');
  }
  if (!denyStat.isFile() || denyStat.size > MAX_DENYLIST_BYTES) {
    throw fail('DENYLIST', '外部名单文件无法使用');
  }
  if (root) {
    let denyReal;
    let rootReal;
    try {
      denyReal = fs.realpathSync(file);
      rootReal = fs.realpathSync(root);
    } catch (error) {
      throw fail('DENYLIST', '外部名单文件无法使用');
    }
    if (isInside(rootReal, denyReal)) throw fail('DENYLIST', '名单文件必须放在被检查的目录之外，并且不要提交');
  }
  let text;
  try {
    text = fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '');
  } catch (error) {
    throw fail('DENYLIST', '外部名单文件无法使用');
  }
  return parseDenylist(text);
}

function addTerm(terms, category, term) {
  const value = String(term || '').trim();
  if (!DENYLIST_CATEGORIES.has(category)) throw fail('DENYLIST', '名单分类无法使用');
  if (Array.from(value).length < 2 || Array.from(value).length > 80) {
    throw fail('DENYLIST', '名单词条长度无法使用');
  }
  if (!terms.some((item) => item.category === category && item.term === value)) {
    terms.push({ category, term: value });
  }
}

function parseDenylist(text) {
  const body = text.trim();
  const terms = [];
  if (!body) return terms;
  if (body.startsWith('{')) {
    let data;
    try {
      data = JSON.parse(body);
    } catch (error) {
      throw fail('DENYLIST', '外部名单文件无法使用');
    }
    if (!data || typeof data !== 'object' || Array.isArray(data)) throw fail('DENYLIST', '外部名单文件无法使用');
    for (const key of Object.keys(data)) addTermList(terms, key, data[key]);
    return terms;
  }
  for (const line of body.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const splitAt = trimmed.indexOf('\t');
    if (splitAt <= 0) throw fail('DENYLIST', '外部名单文件无法使用');
    addTerm(terms, trimmed.slice(0, splitAt).trim(), trimmed.slice(splitAt + 1));
  }
  return terms;
}

function addTermList(terms, category, value) {
  if (!Array.isArray(value)) throw fail('DENYLIST', '外部名单文件无法使用');
  for (const term of value) addTerm(terms, category, term);
}

function dedupe(findings) {
  const seen = new Set();
  const result = [];
  for (const finding of findings) {
    if (!CATEGORIES.includes(finding.category)) continue;
    const key = finding.path + '\0' + finding.line + '\0' + finding.category;
    if (seen.has(key)) continue;
    seen.add(key);
    result.push({ path: finding.path, line: finding.line || 0, category: finding.category });
  }
  return result;
}

function formatFindings(findings) {
  return dedupe(findings)
    .sort((left, right) => {
      if (left.path !== right.path) return left.path < right.path ? -1 : 1;
      if (left.line !== right.line) return left.line - right.line;
      return left.category < right.category ? -1 : left.category > right.category ? 1 : 0;
    })
    .map((finding) => (finding.line ? finding.path + ':' + finding.line + '\t' + finding.category : finding.path + '\t' + finding.category))
    .join('\n');
}

function scan(root, options) {
  const settings = options || {};
  const inventory = settings.inventory && settings.inventory.files
    ? settings.inventory
    : listInventory(root, settings.mode || 'auto');
  const terms = preparedTerms(settings.terms || loadDenylist(settings.denylist || '', inventory.root));
  const findings = inventory.findings.slice();
  for (const relative of inventory.files) {
    const pathCategories = categoriesForPath(relative);
    for (const category of pathCategories) {
      findings.push({ path: relative, line: 0, category });
    }
    if (pathCategories.length) continue;
    const text = readIfText(inventory.root, relative);
    if (text === null) continue;
    findings.push(...contentFindings(relative, text, terms));
  }
  return {
    mode: inventory.mode,
    files: inventory.files,
    findings: dedupe(findings),
  };
}

function writeFile(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
}

function expect(condition, code) {
  if (!condition) throw fail(code || 'SELF_TEST', 'self-test 未通过');
}

function hiddenUserPath() {
  return '/Users/' + 'fictional-student' + '/work';
}

function hiddenSchool() {
  return '澄湾' + '虚构学校';
}

function hiddenPerson() {
  return '测试' + '生甲';
}

function runSelfCase(parent, name, fn) {
  const dir = path.join(parent, name);
  fs.mkdirSync(dir);
  try {
    const report = fn(dir);
    const rendered = formatFindings(report.findings);
    const packed = rendered + '\n' + (report.extra || '');
    for (const value of report.hidden || []) expect(!packed.includes(value), 'ECHO');
    for (const category of report.present || []) {
      expect(report.findings.some((item) => item.category === category), 'MISSING ' + category);
    }
    for (const category of report.absent || []) {
      expect(!report.findings.some((item) => item.category === category), 'UNEXPECTED ' + category);
    }
    if (report.files) {
      expect(report.files.every((file) => report.inventory.includes(file)), 'INVENTORY');
      expect(report.inventory.length === report.files.length, 'INVENTORY');
    }
  } catch (error) {
    throw fail('SELF_TEST', 'self-test 未通过: ' + name + (error && error.code ? ' ' + error.code : ''));
  }
}

function selfTest() {
  const parent = fs.mkdtempSync(path.join(os.tmpdir(), 'release-privacy-self-'));
  try {
    runSelfCase(parent, 'clean', (dir) => {
      writeFile(path.join(dir, 'readme.md'), [
        '官方说明见 https://developers.weixin.qq.com/miniprogram/dev/devtools/download.html',
        '占位路径 /Users/example/project 和 C:\\Users\\example\\project',
        '"integrity": "sha512-' + 'A'.repeat(88) + '"',
        "const fields = { secretId: process.env.TENCENTCLOUD_SECRETID, password: '', openid: '', appid: 'touristappid' };",
        '页面 /pages/student/home/home 与 /pages/teacher/home/home',
      ].join('\n'));
      const result = scan(dir, { mode: 'walk' });
      expect(result.findings.length === 0, 'CLEAN');
      return { findings: result.findings };
    });
    runSelfCase(parent, 'blocked', (dir) => {
      const userPath = hiddenUserPath();
      const school = hiddenSchool();
      const person = hiddenPerson();
      const secret = 'nk-' + crypto.randomBytes(18).toString('hex');
      const cloud = 'AKID' + crypto.randomBytes(12).toString('hex');
      writeFile(path.join(dir, 'local.db'), 'not-read');
      writeFile(path.join(dir, '.env'), 'not-read');
      writeFile(path.join(dir, 'demo-accounts.json'), 'not-read');
      writeFile(path.join(dir, 'id_rsa'), 'not-read');
      writeFile(path.join(dir, 'src', 'note.js'), 'const home = "' + userPath + '";\n');
      writeFile(path.join(dir, 'src', 'literal.js'), 'const password = "' + secret + '";\n');
      writeFile(path.join(dir, 'src', 'cloud.js'), 'const value = "' + cloud + '";\n');
      writeFile(path.join(dir, 'src', 'names.txt'), school + '\n' + Buffer.from(person, 'utf8').toString('base64') + '\n');
      const outside = path.join(parent, 'outside-secret.txt');
      writeFile(outside, 'outside-' + crypto.randomBytes(8).toString('hex'));
      fs.symlinkSync(outside, path.join(dir, 'escaped'));
      const denylist = path.join(parent, 'denylist.txt');
      writeFile(denylist, 'school-name\t' + school + '\npersonal-identifier\t' + person + '\n');
      const result = scan(dir, { mode: 'walk', denylist });
      expect(!formatFindings(result.findings).includes('not-read'), 'ECHO');
      return {
        findings: result.findings,
        present: ['local-database', 'credential', 'account-file', 'private-key', 'user-path', 'secret-literal', 'cloud-key', 'school-name', 'personal-identifier', 'symlink-escape'],
        hidden: [userPath, secret, cloud, school, person, Buffer.from(person, 'utf8').toString('base64'), fs.readFileSync(outside, 'utf8')],
      };
    });
    runSelfCase(parent, 'worktree', (dir) => {
      const main = path.join(dir, 'main');
      const linked = path.join(dir, 'linked');
      fs.mkdirSync(main);
      runGit(main, ['init', '-b', 'main']);
      writeFile(path.join(main, '.gitignore'), '*.db\n.env\n');
      writeFile(path.join(main, 'readme.txt'), 'clean\n');
      runGit(main, ['add', '.gitignore', 'readme.txt']);
      runGit(main, ['commit', '-m', 'fixture']);
      runGit(main, ['worktree', 'add', '--detach', linked]);
      writeFile(path.join(linked, 'local.db'), 'ignored-database');
      writeFile(path.join(linked, '.env'), 'ignored-credential');
      const tracked = hiddenUserPath();
      writeFile(path.join(linked, 'tracked.js'), 'const home = "' + tracked + '";\n');
      runGit(linked, ['add', 'tracked.js']);
      runGit(linked, ['commit', '-m', 'tracked']);
      writeFile(path.join(linked, 'extra.js'), 'const pending = true;\n');
      writeFile(path.join(main, 'only-main.js'), 'const home = "' + tracked + '";\n');
      const result = scan(linked, { mode: 'auto' });
      expect(result.mode === 'git', 'INVENTORY');
      expect(!result.files.includes('local.db') && !result.files.includes('.env'), 'INVENTORY');
      expect(!result.files.includes('only-main.js'), 'INVENTORY');
      expect(result.files.includes('tracked.js') && result.files.includes('extra.js'), 'INVENTORY');
      const copied = path.join(dir, 'snapshot');
      fs.mkdirSync(copied);
      for (const name of ['readme.txt', '.gitignore', 'tracked.js', 'extra.js', 'local.db', '.env']) {
        fs.copyFileSync(path.join(linked, name), path.join(copied, name));
      }
      const walked = scan(copied, { mode: 'walk' });
      expect(walked.files.includes('local.db') && walked.files.includes('.env'), 'INVENTORY');
      return {
        findings: result.findings,
        inventory: result.files,
        files: ['.gitignore', 'readme.txt', 'tracked.js', 'extra.js'],
        present: ['user-path'],
        absent: ['local-database', 'credential'],
        hidden: [tracked, 'ignored-database', 'ignored-credential'],
        extra: walked.files.join('\n') + '\n' + formatFindings(walked.findings),
      };
    });
  } finally {
    fs.rmSync(parent, { recursive: true, force: true });
  }
  return { ok: true };
}

function run(argv, io) {
  const stdout = io && io.stdout ? io.stdout : process.stdout;
  const stderr = io && io.stderr ? io.stderr : process.stderr;
  let args;
  try {
    args = parseArgs(argv);
  } catch (error) {
    stderr.write((error.message || '无法完成检查') + '\n');
    return 2;
  }
  if (args.help) {
    stdout.write(helpText() + '\n');
    return 0;
  }
  try {
    if (args.selfTest) {
      selfTest();
      return 0;
    }
    const result = scan(args.root, { mode: args.inventory, denylist: args.denylist });
    const rendered = formatFindings(result.findings);
    if (!result.findings.length) return 0;
    stdout.write(rendered + '\n');
    stderr.write('findings ' + result.findings.length + '\n自动扫描不是完整的人工审查。\n');
    return 1;
  } catch (error) {
    stderr.write((error && error.message ? error.message : '无法完成检查') + '\n');
    return 2;
  }
}

if (require.main === module) {
  process.exitCode = run(process.argv.slice(2));
}

module.exports = {
  CATEGORIES,
  formatFindings,
  helpText,
  listInventory,
  loadDenylist,
  parseArgs,
  run,
  runGit,
  scan,
  selfTest,
};
