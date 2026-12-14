'use strict';

const { randomUUID } = require('node:crypto');
const { open, unlink } = require('node:fs/promises');
const { join } = require('node:path');

async function publishFile(directory, contents, publish) {
  const temporary = join(directory, `${randomUUID()}.tmp`);
  const file = await open(temporary, 'wx', 0o600);
  try {
    try {
      await file.writeFile(contents);
      await file.sync();
    } finally {
      await file.close();
    }
    return await publish(temporary);
  } finally {
    await unlink(temporary).catch(() => {});
  }
}

module.exports = { publishFile };
