// Cross-platform & cPanel Phusion Passenger ("Setup Node.js App") production entry point
const fs = require('fs');
const path = require('path');

process.env.NODE_ENV = 'production';

const rootDir = __dirname;
try {
  process.chdir(rootDir);
} catch (_) {}
process.env.PRINTFLOW_ROOT_DIR = process.env.PRINTFLOW_ROOT_DIR || rootDir;

const dataDir = process.env.PRINTFLOW_DATA_DIR
  ? path.resolve(process.env.PRINTFLOW_DATA_DIR)
  : path.resolve(rootDir, 'data');

try {
  fs.mkdirSync(path.resolve(dataDir, 'uploads'), { recursive: true });
  fs.mkdirSync(path.resolve(rootDir, 'tmp'), { recursive: true });
} catch (_) {}

const serverBundle = path.resolve(rootDir, 'dist-server', 'server.mjs');
const distIndex = path.resolve(rootDir, 'dist', 'index.html');

if (!fs.existsSync(serverBundle) || !fs.existsSync(distIndex)) {
  console.error('Missing build output (dist/ or dist-server/server.mjs). Run "npm run build" first.');
  process.exit(1);
}

import('./dist-server/server.mjs').catch((err) => {
  console.error('Failed to start PrintFlow AutoPrint server:', err);
  process.exit(1);
});
