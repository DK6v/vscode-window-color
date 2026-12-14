'use strict';

const { execFileSync } = require('node:child_process');
const { mkdirSync } = require('node:fs');
const { join } = require('node:path');
const { name, version } = require('../package.json');

const root = join(__dirname, '..');
mkdirSync(join(root, '.artifacts'), { recursive: true });
execFileSync('vsce', [
  'package',
  '--allow-missing-repository',
  '--githubBranch', `v${version}`,
  '--out', `.artifacts/${name}-${version}.vsix`,
], {
  cwd: root,
  stdio: 'inherit',
  shell: process.platform === 'win32',
});
