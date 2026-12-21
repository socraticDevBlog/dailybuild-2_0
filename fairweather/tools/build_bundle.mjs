#!/usr/bin/env node
/**
 * Single-file bundle builder — inlines all ES modules, CSS, and the vendored
 * Leaflet into ONE self-contained HTML file that runs from file://
 * (double-click, no server of any kind). Dev-time tool only; the app itself
 * never needs Node.
 *
 * Usage:
 *   node tools/build_bundle.mjs                      # → fairweather.html
 *   node tools/build_bundle.mjs --out dist/fw.html   # custom output
 *
 * Supported module syntax (everything the app uses — anything else throws):
 *   import { a, b as c } from './x.js';   (multi-line OK)
 *   export function / class / const / let name ...
 *   export { a, b as c };
 * No default/namespace imports; circular deps are detected and rejected.
 *
 * How it works: each module is wrapped in a function registered in a tiny
 * __modules registry; imports become const destructuring from __require();
 * exports become Object.assign(exports, {...}). Modules execute in dependency
 * order (DFS post-order from the entry). The result is a classic script, so
 * file:// works — no module CORS restrictions.
 */

import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve, relative, posix } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

function moduleId(absPath) {
  return relative(ROOT, absPath).split('\\').join(posix.sep);
}

function parseModule(absPath) {
  const src = readFileSync(absPath, 'utf8');
  const imports = [];

  let body = src.replace(/import\s*\{([^}]*)\}\s*from\s*'([^']+)'\s*;/gs,
    (_match, namesRaw, spec) => {
      const names = namesRaw.split(',').map((s) => s.trim()).filter(Boolean).map((n) => {
        const [exported, local] = n.split(/\s+as\s+/);
        return { exported: exported.trim(), local: (local ?? exported).trim() };
      });
      imports.push({ names, spec: spec.trim() });
      return '';
    });

  const exports = [];
  body = body.replace(/^export\s+((?:async\s+)?function|class|const|let|var)\s+([A-Za-z_$][\w$]*)/gm,
    (_match, kind, name) => {
      exports.push({ exported: name, local: name });
      return `${kind} ${name}`;
    });
  body = body.replace(/^export\s*\{([^}]*)\}\s*;?\s*$/gm,
    (_match, namesRaw) => {
      for (const n of namesRaw.split(',').map((s) => s.trim()).filter(Boolean)) {
        const [local, exported] = n.split(/\s+as\s+/);
        exports.push({ exported: (exported ?? local).trim(), local: local.trim() });
      }
      return '';
    });

  if (/^export\s/m.test(body)) throw new Error(`Unsupported export form in ${absPath}`);
  if (/^\s*import\s*[({*]/m.test(body)) throw new Error(`Unsupported import form in ${absPath}`);

  return { id: moduleId(absPath), absPath, imports, exports, body };
}

function buildGraph(entryAbs) {
  const modules = new Map();
  const order = [];
  const visiting = new Set();

  function visit(absPath) {
    const id = moduleId(absPath);
    if (modules.has(id)) return;
    if (visiting.has(id)) throw new Error(`Circular dependency involving ${id}`);
    visiting.add(id);
    const mod = parseModule(absPath);
    modules.set(id, mod);
    for (const imp of mod.imports) {
      const depAbs = resolve(dirname(absPath), imp.spec);
      imp.resolvedId = moduleId(depAbs);
      visit(depAbs);
    }
    visiting.delete(id);
    order.push(id);
  }

  visit(entryAbs);
  return { modules, order };
}

function emitModule(mod) {
  const lines = [`__modules[${JSON.stringify(mod.id)}] = function(exports, __require) {`];
  for (const imp of mod.imports) {
    const destructure = imp.names
      .map((n) => (n.exported === n.local ? n.local : `${n.exported}: ${n.local}`))
      .join(', ');
    lines.push(`  const { ${destructure} } = __require(${JSON.stringify(imp.resolvedId)});`);
  }
  lines.push(mod.body);
  if (mod.exports.length) {
    const pairs = mod.exports
      .map((e) => (e.exported === e.local ? e.local : `${e.exported}: ${e.local}`))
      .join(', ');
    lines.push(`  Object.assign(exports, { ${pairs} });`);
  }
  lines.push('};');
  return lines.join('\n');
}

function buildAppScript(entryAbs) {
  const { modules, order } = buildGraph(entryAbs);
  const parts = [
    '(function() {',
    "'use strict';",
    'const __modules = {};',
    'const __cache = {};',
    'function __require(id) {',
    '  if (__cache[id]) return __cache[id];',
    '  const exports = {};',
    '  __cache[id] = exports;',
    '  __modules[id](exports, __require);',
    '  return exports;',
    '}',
  ];
  for (const id of order) parts.push(emitModule(modules.get(id)));
  parts.push(`__require(${JSON.stringify(moduleId(entryAbs))});`);
  parts.push('})();');
  return { script: parts.join('\n'), moduleCount: order.length };
}

const MIME = {
  png: 'image/png', gif: 'image/gif', jpg: 'image/jpeg', jpeg: 'image/jpeg',
  svg: 'image/svg+xml', woff: 'font/woff', woff2: 'font/woff2', ttf: 'font/ttf',
};

/** Read a CSS file, rewriting relative url() references to base64 data URIs. */
function inlineCss(cssPath) {
  const cssDir = dirname(cssPath);
  return readFileSync(cssPath, 'utf8').replace(/url\((['"]?)([^'")]+)\1\)/g,
    (match, _quote, url) => {
      if (/^(data:|https?:|#)/.test(url)) return match;
      try {
        const buf = readFileSync(resolve(cssDir, url));
        const ext = url.split('.').pop().toLowerCase();
        const mime = MIME[ext] ?? 'application/octet-stream';
        return `url("data:${mime};base64,${buf.toString('base64')}")`;
      } catch {
        return match;
      }
    });
}

function mustReplace(html, re, makeReplacement, label) {
  if (!re.test(html)) throw new Error(`Could not find ${label} in index.html — adjust the bundler regex.`);
  return html.replace(re, () => makeReplacement());
}

/**
 * Build the single-file bundle.
 * @param {{entry?: string, out?: string}} opts paths relative to repo root
 * @returns {{outAbs: string, bytes: number, moduleCount: number}}
 */
export function buildBundle({ entry = 'js/main.js', out = 'fairweather.html' } = {}) {
  const entryAbs = resolve(ROOT, entry);
  const outAbs = resolve(ROOT, out);
  let html = readFileSync(resolve(ROOT, 'index.html'), 'utf8');

  const leafletCss = inlineCss(resolve(ROOT, 'vendor/leaflet/leaflet.css'));
  const appCss = inlineCss(resolve(ROOT, 'css/app.css'));
  const leafletJs = readFileSync(resolve(ROOT, 'vendor/leaflet/leaflet.js'), 'utf8');
  const { script: appJs, moduleCount } = buildAppScript(entryAbs);

  html = mustReplace(html, /<link[^>]*href="vendor\/leaflet\/leaflet\.css"[^>]*>/,
    () => `<style>\n${leafletCss}\n</style>`, 'leaflet.css link');
  html = mustReplace(html, /<link[^>]*href="css\/app\.css"[^>]*>/,
    () => `<style>\n${appCss}\n</style>`, 'app.css link');
  html = mustReplace(html, /<script[^>]*src="vendor\/leaflet\/leaflet\.js"[^>]*>\s*<\/script>/,
    () => `<script>\n${leafletJs}\n</script>`, 'leaflet.js script');
  html = mustReplace(html, /<script[^>]*type="module"[^>]*src="[^"]*main\.js"[^>]*>\s*<\/script>/,
    () => `<script>\n/*APP-BUNDLE-START*/\n${appJs}\n/*APP-BUNDLE-END*/\n</script>`, 'app module script');

  const leftover = html.match(/<script[^>]*src=|<link[^>]*rel="stylesheet"/g);
  if (leftover) throw new Error(`External references remain after inlining: ${leftover.join(', ')}`);

  writeFileSync(outAbs, html);
  return { outAbs, bytes: html.length, moduleCount };
}

const invokedDirectly = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invokedDirectly) {
  const args = process.argv.slice(2);
  const opts = {};
  for (let i = 0; i < args.length; i += 2) opts[args[i].replace(/^--/, '')] = args[i + 1];
  const result = buildBundle({ entry: opts.entry ?? 'js/main.js', out: opts.out ?? 'fairweather.html' });
  console.log(`Bundled ${result.moduleCount} modules → ${result.outAbs} (${(result.bytes / 1024).toFixed(1)} KB)`);
  console.log('Open it directly in a browser (file:// works — no server needed).');
}
