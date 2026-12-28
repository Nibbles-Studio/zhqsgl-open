'use strict';

function matchToken(source, index, tokens) {
  for (let i = 0; i < tokens.length; i += 1) {
    const item = tokens[i];
    if (!source.startsWith(item.token, index)) continue;
    const prev = index === 0 ? '' : source[index - 1];
    if (/[A-Za-z0-9_$.]/.test(prev)) continue;
    const next = source[index + item.token.length] || '';
    if (/[A-Za-z0-9_]/.test(next)) continue;
    return item;
  }
  return null;
}

function indexOrEnd(source, needle, from) {
  const found = source.indexOf(needle, from);
  return found === -1 ? source.length : found;
}

function consumeQuoted(source, start) {
  const quote = source[start];
  let index = start + 1;
  while (index < source.length) {
    if (source[index] === '\\') {
      index += 2;
      continue;
    }
    if (source[index] === quote) return index + 1;
    index += 1;
  }
  return source.length;
}

function transformRange(source, start, stopOnBrace, tokens) {
  let index = start;
  let out = '';
  let count = 0;
  let depth = 1;
  while (index < source.length) {
    if (source.startsWith('//', index)) {
      const end = indexOrEnd(source, '\n', index);
      out += source.slice(index, end);
      index = end;
      continue;
    }
    if (source.startsWith('/*', index)) {
      const end = source.indexOf('*/', index + 2);
      const next = end === -1 ? source.length : end + 2;
      out += source.slice(index, next);
      index = next;
      continue;
    }
    const ch = source[index];
    if (ch === '"' || ch === '\'') {
      const end = consumeQuoted(source, index);
      out += source.slice(index, end);
      index = end;
      continue;
    }
    if (ch === '`') {
      const consumed = consumeTemplate(source, index, tokens);
      out += consumed.text;
      count += consumed.count;
      index = consumed.end;
      continue;
    }
    if (stopOnBrace && ch === '{') {
      depth += 1;
      out += ch;
      index += 1;
      continue;
    }
    if (stopOnBrace && ch === '}') {
      depth -= 1;
      if (depth === 0) {
        return { code: out, end: index + 1, count };
      }
      out += ch;
      index += 1;
      continue;
    }
    const matched = matchToken(source, index, tokens);
    if (matched) {
      out += matched.name;
      count += 1;
      index += matched.token.length;
      continue;
    }
    out += ch;
    index += 1;
  }
  return { code: out, end: index, count };
}

function consumeTemplate(source, start, tokens) {
  let index = start + 1;
  let text = '`';
  let count = 0;
  while (index < source.length) {
    if (source[index] === '\\') {
      text += source.slice(index, Math.min(source.length, index + 2));
      index += 2;
      continue;
    }
    if (source[index] === '`') {
      text += '`';
      return { text, end: index + 1, count };
    }
    if (source[index] === '$' && source[index + 1] === '{') {
      text += '${';
      const inner = transformRange(source, index + 2, true, tokens);
      text += `${inner.code}}`;
      count += inner.count;
      index = inner.end;
      continue;
    }
    text += source[index];
    index += 1;
  }
  return { text, end: index, count };
}

function transform(source, tokens) {
  return transformRange(source, 0, false, tokens);
}

function rewriteCalls(source, tokens, requirePath, binding) {
  const transformed = transform(source, tokens);
  if (transformed.count === 0) {
    return { code: source, count: 0 };
  }
  const prelude = `const ${binding} = require(${JSON.stringify(requirePath)});\n`;
  return {
    code: insertPrelude(transformed.code, prelude),
    count: transformed.count
  };
}

function insertPrelude(source, prelude) {
  const match = source.match(/^\s*(['"])use strict\1;?/);
  if (!match) return prelude + source;
  let end = match[0].length;
  if (source[end] === '\r') end += 1;
  if (source[end] === '\n') end += 1;
  return source.slice(0, end) + prelude + source.slice(end);
}

function rewriteWxCloud(source, requirePath) {
  return rewriteCalls(
    source,
    [{ token: 'wx.cloud', name: '__localCloud' }],
    requirePath,
    '__localCloud'
  );
}

function rewriteWxDownload(source, requirePath) {
  return rewriteCalls(
    source,
    [{ token: 'wx.downloadFile', name: '__localDownload' }],
    requirePath,
    '__localDownload'
  );
}

function countWxCloudCode(source) {
  return transform(source, [{ token: 'wx.cloud', name: '__localCloud' }]).count;
}

function countWxDownloadCode(source) {
  return transform(source, [{ token: 'wx.downloadFile', name: '__localDownload' }]).count;
}

module.exports = {
  rewriteWxCloud,
  rewriteWxDownload,
  countWxCloudCode,
  countWxDownloadCode
};
