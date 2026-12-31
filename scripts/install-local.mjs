import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const targetDir = path.join(os.homedir(), '.gemini', 'config', 'plugins', 'agent-effort');

fs.mkdirSync(targetDir, { recursive: true });

for (const file of ['plugin.json', 'hooks.json', 'mcp_config.json', 'README.md']) {
  const src = path.join(root, file);
  if (fs.existsSync(src)) {
    fs.copyFileSync(src, path.join(targetDir, file));
  }
}

for (const dir of ['assets', 'server']) {
  const srcDir = path.join(root, dir);
  const dstDir = path.join(targetDir, dir);
  fs.mkdirSync(dstDir, { recursive: true });
  for (const name of fs.readdirSync(srcDir)) {
    const src = path.join(srcDir, name);
    const dst = path.join(dstDir, name);
    if (fs.statSync(src).isFile()) {
      fs.copyFileSync(src, dst);
    }
  }
}

console.log(`Installed agent-effort plugin to ${targetDir}`);
