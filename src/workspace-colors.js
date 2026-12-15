'use strict';

const { mkdir, readFile, rename } = require('node:fs/promises');
const { join } = require('node:path');
const { publishFile } = require('./atomic-file');
const { reconcile } = require('./overrides');

function createWorkspaceColorStore(directory) {
  const path = directory && join(directory, 'colors-v1.json');
  return {
    async read() {
      if (!path) return undefined;
      const file = await readFile(path, 'utf8').catch(error => {
        if (error.code === 'ENOENT') return undefined;
        throw error;
      });
      return file === undefined ? undefined : JSON.parse(file);
    },
    async write(record) {
      if (!path) throw new Error('There is no storage directory for this workspace.');
      await mkdir(directory, { recursive: true });
      await publishFile(directory, JSON.stringify(record), temporary => rename(temporary, path));
    },
  };
}

function colorChanges(before, after) {
  return [...new Set([...Object.keys(before), ...Object.keys(after)])]
    .filter(key => before[key] !== after[key])
    .map(key => ({ key, before: before[key], after: after[key] }));
}

function changeColors(current, changes, side) {
  const colors = { ...current };
  for (const change of changes) {
    if (change[side] === undefined) delete colors[change.key];
    else colors[change.key] = change[side];
  }
  return colors;
}

function createWorkspaceColors(storage, legacy, readColors, writeColors) {
  let committed = legacy ?? { bars: ['title'], owned: {} };
  let pending;
  let loaded = false;

  async function store(state, changes) {
    // Publish the pending changes and rollback data together, before touching settings.
    await storage.write({ state, pending: changes });
    committed = state;
    pending = changes;
  }

  async function recover() {
    if (!loaded) {
      const record = await storage.read();
      if (record) {
        committed = record.state;
        pending = record.pending;
      }
      loaded = true;
    }
    if (!pending) return;
    const current = readColors();
    // Roll back only tokens that still have the interrupted write's value.
    const unchanged = pending.filter(({ key, after }) => current[key] === after);
    if (unchanged.length) await writeColors(changeColors(current, unchanged, 'before'));
    await store(committed);
  }

  async function apply(model, desired, explicit, prior = committed.owned) {
    const current = readColors();
    const { next, owned } = reconcile(current, prior, desired, explicit);
    const state = { ...model, owned };
    const changes = colorChanges(current, next);
    if (!changes.length) {
      if (JSON.stringify(state) !== JSON.stringify(committed)) await store(state);
      return false;
    }

    await store(committed, changes);
    // The journal write can take time. Don't overwrite settings from its old snapshot.
    const latest = readColors();
    if (changes.some(({ key, before }) => latest[key] !== before)) {
      await store(committed);
      throw new Error('Workspace colors changed while applying the palette. Try again.');
    }
    try {
      await writeColors(changeColors(latest, changes, 'after'));
      await store(state);
    } catch (error) {
      // A second failure leaves the journal available for the next start or command.
      await recover().catch(() => {});
      throw error;
    }
    return true;
  }

  async function reset(model, previousOwned = {}) {
    const prior = { ...previousOwned, ...committed.owned };
    for (const [key, entry] of Object.entries(committed.owned)) {
      const previous = previousOwned[key];
      // When Tintify replaced an old palette value, restore the value before both palettes.
      if (previous && entry.original === previous.applied) prior[key] = { ...previous, applied: entry.applied };
    }
    return apply(model, {}, true, prior);
  }

  return { read: () => committed, apply, recover, reset };
}

module.exports = { createWorkspaceColors, createWorkspaceColorStore };
