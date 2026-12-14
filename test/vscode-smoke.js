'use strict';

const assert = require('node:assert/strict');
const { mkdtemp, rm } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const vscode = require('vscode');
const { createWorkspaceColors, createWorkspaceColorStore } = require('../src/workspace-colors');

// Run through the VS Code desktop test host, in a disposable workspace/profile.
exports.run = async function run() {
  const extension = vscode.extensions.getExtension('dk6v.vscode-window-color');
  assert.ok(extension);
  assert.equal(extension.packageJSON.displayName, 'Window Color');
  await extension.activate();
  const commands = await vscode.commands.getCommands();
  for (const { command } of extension.packageJSON.contributes.commands) {
    assert.ok(commands.includes(command), `Missing command: ${command}`);
  }

  const config = () => vscode.workspace.getConfiguration('workbench');
  const current = () => config().inspect('colorCustomizations')?.workspaceValue;
  const update = value => config().update('colorCustomizations', value, vscode.ConfigurationTarget.Workspace);
  const before = { 'editor.background': '#112233' };
  assert.deepEqual(current(), before);
  await vscode.commands.executeCommand('windowColor.reset');
  assert.deepEqual(current(), before);

  const scratch = await mkdtemp(join(tmpdir(), 'window-color-smoke-'));
  try {
    const storage = createWorkspaceColorStore(scratch);
    const open = () => createWorkspaceColors(storage, undefined, current, update);
    const state = { bars: ['title'], owned: {} };
    const token = 'titleBar.activeBackground';
    const foreground = 'titleBar.activeForeground';
    const background = '#782b21';

    const workspace = open();
    await workspace.recover();
    await workspace.apply({ ...state, choice: { type: 'palette', id: 'brick' } }, { [token]: background, [foreground]: '#ffffff' }, true);
    assert.equal(current()[token], background);
    assert.equal((await storage.read()).state.owned[token].applied, background);

    await update({ ...current(), [foreground]: '#abcdef' });
    const restarted = open();
    await restarted.recover();
    await restarted.apply(state, {}, true);
    assert.deepEqual(current(), { ...before, [foreground]: '#abcdef' });

    await storage.write({ state, pending: [{ key: token, after: background }] });
    await update({ ...before, [token]: background });
    await open().recover();
    assert.deepEqual(current(), before);
    assert.equal((await storage.read()).pending, undefined);
  } finally {
    await update(before);
    await rm(scratch, { recursive: true, force: true });
  }
  console.log('Window Color smoke test passed');
};
