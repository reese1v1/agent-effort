import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const targetDir = path.join(os.homedir(), '.gemini', 'config', 'plugins', 'agent-effort');

const requiredArtifacts = [
  path.join('server', 'index.cjs'),
  path.join('server', 'on-stop.cjs'),
  path.join('server', 'app.html'),
];
for (const rel of requiredArtifacts) {
  const full = path.join(root, rel);
  if (!fs.existsSync(full)) {
    throw new Error(`Missing required build artifact: ${rel}. Run "npm run build" first.`);
  }
}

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
  fs.rmSync(dstDir, { recursive: true, force: true });
  if (fs.existsSync(srcDir)) {
    fs.cpSync(srcDir, dstDir, { recursive: true });
  }
}

console.log(`Installed agent-effort plugin to ${targetDir}`);
