'use strict';

const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const runtimeDist = path.join(root, 'node_modules', 'electron', 'dist');
const legalDir = path.join(root, 'dist', 'desktop', 'app', 'assets', 'legal');
const files = [
  ['LICENSE', 'ELECTRON-LICENSE.txt'],
  ['LICENSES.chromium.html', 'CHROMIUM-LICENSES.html'],
];

fs.mkdirSync(legalDir, { recursive: true });
for (const [sourceName, targetName] of files) {
  const sourcePath = path.join(runtimeDist, sourceName);
  if (!fs.existsSync(sourcePath) || fs.statSync(sourcePath).size === 0) {
    throw new Error(`Required Electron runtime notice is missing or empty: ${sourcePath}. Run npm run electron:install first.`);
  }
  fs.copyFileSync(sourcePath, path.join(legalDir, targetName));
}

const electronPackage = require(path.join(root, 'node_modules', 'electron', 'package.json')).version;
const expectedElectronVersion = require(path.join(root, 'package.json')).devDependencies.electron;
if (electronPackage !== expectedElectronVersion) {
  throw new Error(`Electron package version ${electronPackage} does not match the pinned version ${expectedElectronVersion}`);
}

const record = {
  electronPackage,
  notices: files.map(([, targetName]) => ({ file: `assets/legal/${targetName}`, bytes: fs.statSync(path.join(legalDir, targetName)).size })),
};
fs.writeFileSync(path.join(legalDir, 'runtime-notices.json'), JSON.stringify(record, null, 2) + '\n');
console.log(`Copied Electron/Chromium third-party notices for Electron ${record.electronPackage}`);
