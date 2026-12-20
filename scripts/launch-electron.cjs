const { spawn } = require('node:child_process');
const electronPath = require('electron');

const env = {
  ...process.env,
  NODE_ENV: process.env.NODE_ENV || 'development',
};

// Completely remove ELECTRON_RUN_AS_NODE inherited from VS Code / Electron-based IDE terminals
delete env.ELECTRON_RUN_AS_NODE;

const args = process.argv.slice(2);
const targetArgs = args.length > 0 ? args : ['.'];

const child = spawn(electronPath, targetArgs, {
  stdio: 'inherit',
  env,
  windowsHide: false,
});

child.on('exit', (code, signal) => {
  if (signal) {
    process.kill(process.pid, signal);
  } else {
    process.exit(code ?? 0);
  }
});
