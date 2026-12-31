import fs from 'node:fs';
import path from 'node:path';
import { build } from 'esbuild';

const root = path.resolve(import.meta.dirname, '..');
const outDir = path.join(root, 'server');
fs.mkdirSync(outDir, { recursive: true });

await Promise.all([
  build({
    entryPoints: [path.join(root, 'src', 'server.ts')],
    outfile: path.join(outDir, 'index.cjs'),
    bundle: true,
    platform: 'node',
    target: 'node22',
    format: 'cjs',
    logLevel: 'info',
  }),
  build({
    entryPoints: [path.join(root, 'src', 'on-stop.ts')],
    outfile: path.join(outDir, 'on-stop.cjs'),
    bundle: true,
    platform: 'node',
    target: 'node22',
    format: 'cjs',
    logLevel: 'info',
  }),
]);

const uiResult = await build({
  entryPoints: [path.join(root, 'ui', 'main.ts')],
  bundle: true,
  platform: 'browser',
  target: 'es2022',
  format: 'iife',
  minify: true,
  write: false,
});

const htmlTemplate = fs.readFileSync(path.join(root, 'ui', 'index.html'), 'utf8');
const cssText = fs.readFileSync(path.join(root, 'ui', 'styles.css'), 'utf8');
const jsText = uiResult.outputFiles[0].text;

// Guard against premature </script> or </style> closing inside bundled assets.
const safeCss = cssText.replace(/<\/style/gi, '<\\/style');
const safeJs = jsText.replace(/<\/script/gi, '<\\/script');
const singleHtml = htmlTemplate
  .replace('/*__INLINE_CSS__*/', () => safeCss)
  .replace('/*__INLINE_JS__*/', () => safeJs);

const hasExternalHtmlRef =
  /<(?:script|link)\b[\s\S]*?(?:src|href)\s*=\s*["']?\s*https?:\/\//i.test(htmlTemplate) ||
  /@import\s+(?:url\(\s*)?["']?\s*https?:\/\//i.test(htmlTemplate) ||
  /url\(\s*["']?\s*https?:\/\//i.test(htmlTemplate);
const hasExternalCssRef =
  /@import\s+(?:url\(\s*)?["']?\s*https?:\/\//i.test(cssText) ||
  /url\(\s*["']?\s*https?:\/\//i.test(cssText);
if (hasExternalHtmlRef || hasExternalCssRef) {
  throw new Error(
    'CSP violation: ui/index.html and ui/styles.css must not reference external http(s) scripts, styles, or URLs',
  );
}
const htmlBytes = Buffer.byteLength(singleHtml, 'utf8');
if (htmlBytes >= 10 * 1024 * 1024) {
  throw new Error(`app.html exceeds 10 MiB limit (${htmlBytes} bytes)`);
}

fs.writeFileSync(path.join(outDir, 'app.html'), singleHtml, 'utf8');
console.log(`Built server/app.html (${(htmlBytes / 1024).toFixed(1)} KB)`);
