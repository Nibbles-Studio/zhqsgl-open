'use strict';

const fs = require('fs');
const path = require('path');

const BUILTIN_TAGS = new Set([
  'ad', 'ad-custom', 'audio', 'block', 'button', 'camera', 'canvas', 'channel-live',
  'channel-video', 'checkbox', 'checkbox-group', 'cover-image', 'cover-view',
  'draggable-sheet', 'editor', 'form', 'functional-page-navigator', 'grid-view',
  'icon', 'image', 'import', 'include', 'input', 'keyboard-accessory', 'label',
  'list-view', 'live-player', 'live-pusher', 'map', 'match-media', 'movable-area',
  'movable-view', 'navigation-bar', 'navigator', 'nested-scroll-body',
  'nested-scroll-header', 'official-account', 'open-container', 'open-data',
  'page-container', 'page-meta', 'picker', 'picker-view', 'picker-view-column',
  'progress', 'radio', 'radio-group', 'rich-text', 'root-portal', 'scroll-view',
  'selection', 'share-element', 'slider', 'slot', 'snapshot', 'span', 'sticky-header',
  'sticky-section', 'store-home', 'store-product', 'swiper', 'swiper-item', 'switch',
  'template', 'text', 'textarea', 'video', 'view', 'voip-room', 'web-view', 'wxs'
]);

const TAG_PATTERN = /<([A-Za-z][\w-]*)\b/g;

function listTags(source) {
  const tags = new Set();
  TAG_PATTERN.lastIndex = 0;
  let match = TAG_PATTERN.exec(source);
  while (match) {
    tags.add(match[1]);
    match = TAG_PATTERN.exec(source);
  }
  return [...tags];
}

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

function componentKeys(file) {
  if (!fs.existsSync(file)) return [];
  try {
    const json = readJson(file);
    return Object.keys(json.usingComponents || {});
  } catch (error) {
    return [];
  }
}

function walkFiles(dir, extension, acc) {
  if (!fs.existsSync(dir)) return acc;
  fs.readdirSync(dir).forEach((name) => {
    if (name === 'node_modules' || name === 'miniprogram_npm' || name === 'local-adapter') return;
    const full = path.join(dir, name);
    const stat = fs.statSync(full);
    if (stat.isDirectory()) walkFiles(full, extension, acc);
    else if (name.endsWith(extension)) acc.push(full);
  });
  return acc;
}

function tdesignPath(tag) {
  const name = tag.slice(2);
  return `tdesign-miniprogram/${name}/${name}`;
}

function tdesignEntryExists(projectDir, tag) {
  const name = tag.slice(2);
  return fs.existsSync(path.join(projectDir, 'miniprogram_npm', 'tdesign-miniprogram', name, `${name}.js`));
}

function registerGlobals(app, projectDir) {
  if (!app.usingComponents) app.usingComponents = {};
  const added = [];
  const missingPackages = [];
  const used = new Set();
  walkFiles(projectDir, '.wxml', []).forEach((file) => {
    listTags(fs.readFileSync(file, 'utf8')).forEach((tag) => {
      if (tag.startsWith('t-')) used.add(tag);
    });
  });
  [...used].sort().forEach((tag) => {
    if (app.usingComponents[tag]) return;
    if (!tdesignEntryExists(projectDir, tag)) {
      missingPackages.push(tag);
      return;
    }
    app.usingComponents[tag] = tdesignPath(tag);
    added.push(tag);
  });
  return { added, missingPackages };
}

function auditComponents(projectDir) {
  const app = readJson(path.join(projectDir, 'app.json'));
  const globalKeys = new Set(Object.keys(app.usingComponents || {}));
  const unresolved = [];
  walkFiles(projectDir, '.wxml', []).forEach((file) => {
    const jsonPath = file.replace(/\.wxml$/, '.json');
    const localKeys = new Set(componentKeys(jsonPath));
    listTags(fs.readFileSync(file, 'utf8')).forEach((tag) => {
      if (BUILTIN_TAGS.has(tag) || globalKeys.has(tag) || localKeys.has(tag)) return;
      unresolved.push({
        file: path.relative(projectDir, file).split(path.sep).join('/'),
        tag
      });
    });
  });
  return {
    unresolved,
    globalComponents: [...globalKeys].sort()
  };
}

module.exports = {
  BUILTIN_TAGS,
  listTags,
  registerGlobals,
  auditComponents
};
