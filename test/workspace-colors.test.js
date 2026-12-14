'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { createWorkspaceColors } = require('../src/workspace-colors');

const token = 'titleBar.activeBackground';
const oldColor = '#112233';
const newColor = '#aa0000';
const state = { bars: ['title'], owned: {} };
const model = { ...state, choice: { type: 'palette', id: 'brick' } };

function fixture() {
  const disk = { record: undefined, colors: { [token]: oldColor }, writes: 0 };
  const storage = {
    read: async () => disk.record,
    write: async record => { disk.record = JSON.parse(JSON.stringify(record)); },
  };
  const config = {
    write: async colors => { disk.writes++; disk.colors = { ...colors }; },
  };
  const open = () => createWorkspaceColors(storage, state, () => ({ ...disk.colors }), colors => config.write(colors));
  return { disk, storage, config, open };
}

test('a failed recovery journal write never changes workspace settings', async () => {
  const { disk, storage, open } = fixture();
  const workspace = open();
  await workspace.recover();
  storage.write = async () => { throw new Error('Cannot write journal'); };
  await assert.rejects(workspace.apply(model, { [token]: newColor }, true), /Cannot write journal/);
  assert.equal(disk.writes, 0);
  assert.deepEqual(disk.colors, { [token]: oldColor });
});

test('failure to commit ownership after writing settings restores only still-matching colors', async () => {
  const { disk, storage, open } = fixture();
  const workspace = open();
  await workspace.recover();
  const write = storage.write;
  storage.write = async record => {
    if (record.state.choice) {
      assert.equal(disk.colors[token], newColor);
      assert.deepEqual(disk.record.pending[0], { key: token, before: oldColor, after: newColor });
      disk.colors['titleBar.activeForeground'] = '#abcdef';
      throw new Error('Cannot commit ownership');
    }
    await write(record);
  };
  await assert.rejects(workspace.apply(model, { [token]: newColor, 'titleBar.activeForeground': '#ffffff' }, true), /Cannot commit ownership/);
  assert.deepEqual(disk.colors, { [token]: oldColor, 'titleBar.activeForeground': '#abcdef' });
  assert.deepEqual(disk.record, { state });
});

test('preparing a write preserves unrelated edits and aborts if a target changed meanwhile', async () => {
  const { disk, storage, open } = fixture();
  const workspace = open();
  await workspace.recover();
  const write = storage.write;
  let modifyTarget = true;
  storage.write = async record => {
    await write(record);
    if (record.pending) {
      disk.colors['editor.background'] = '#ffffff';
      if (modifyTarget) disk.colors[token] = '#224466';
    }
  };
  await assert.rejects(workspace.apply(model, { [token]: newColor }, true), /Workspace colors changed/);
  assert.equal(disk.writes, 0);
  assert.deepEqual(disk.colors, { [token]: '#224466', 'editor.background': '#ffffff' });
  modifyTarget = false;
  await workspace.apply(model, { [token]: newColor }, true);
  assert.deepEqual(disk.colors, { [token]: newColor, 'editor.background': '#ffffff' });
  assert.equal(disk.record.state.owned[token].original, '#224466');
});
