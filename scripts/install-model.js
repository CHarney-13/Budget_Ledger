// Cross-platform entry point for `npm run ai:install`.
const { spawnSync } = require('child_process');
const path = require('path');

const win = process.platform === 'win32';
const script = path.join(__dirname, win ? 'install-model.ps1' : 'install-model.sh');
const result = win
  ? spawnSync('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', script], { stdio: 'inherit' })
  : spawnSync('sh', [script], { stdio: 'inherit' });

process.exit(result.status ?? 1);
