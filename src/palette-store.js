'use strict';

const { link, mkdir, readFile, readdir, rename } = require('node:fs/promises');
const { join } = require('node:path');
const { publishFile } = require('./atomic-file');

function createPaletteStore(storagePath, legacy) {
  const directory = join(storagePath, 'palettes-v1');
  const pathFor = revision => join(directory, `${revision}.json`);

  async function snapshot() {
    for (let attempt = 0; attempt < 20; attempt++) {
      const files = await readdir(directory).catch(error => {
        if (error.code === 'ENOENT') return [];
        throw error;
      });
      const revision = files.reduce((max, file) => /^\d+\.json$/.test(file) ? Math.max(max, Number.parseInt(file, 10)) : max, 0);
      if (!revision) return { revision, palettes: legacy() };
      const contents = await readFile(pathFor(revision), 'utf8');
      // Another window may have committed and retired this version after readdir.
      if (!contents) continue;
      const palettes = JSON.parse(contents);
      if (!Array.isArray(palettes)) throw new Error('The saved palette library has an invalid format.');
      return { revision, palettes };
    }
    throw new Error('Could not read a current version of the saved palettes. Try again.');
  }

  async function update(change) {
    await mkdir(directory, { recursive: true });
    for (let attempt = 0; attempt < 20; attempt++) {
      const { revision, palettes } = await snapshot();
      const { next, result } = change(palettes);
      if (!next) return result;
      const published = await publishFile(directory, JSON.stringify(next), async temporary => {
        try {
          // An exclusive link publishes the fully written snapshot only if another
          // host hasn't already committed against this revision.
          await link(temporary, pathFor(revision + 1));
          return true;
        } catch (error) {
          if (error.code === 'EEXIST') return false;
          throw error;
        }
      });
      if (!published) continue;
      // Keep the revision occupied so a stale writer cannot publish there later.
      // Do not keep the old palette values (including deleted palettes).
      if (revision) await publishFile(directory, '', temporary => rename(temporary, pathFor(revision))).catch(() => {});
      return result;
    }
    throw new Error('The saved palettes are being changed in another window. Try again.');
  }

  return { list: async () => (await snapshot()).palettes, update };
}

module.exports = { createPaletteStore };
