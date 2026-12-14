'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { PALETTES, normalizeHex, contrast, paletteColors, colorOverrides } = require('../src/colors');
const { reconcile } = require('../src/overrides');

test('accepts HEX with or without #, including shorthand', () => {
  assert.equal(normalizeHex(' A0c '), '#aa00cc');
  assert.equal(normalizeHex('#abcdef'), '#abcdef');
  for (const invalid of ['#12', 'red', '12345678', 'x00']) assert.equal(normalizeHex(invalid), undefined);
});

test('all palettes have distinct light/dark variants and readable text', () => {
  assert.equal(Object.keys(PALETTES).length, 24);
  for (const id of Object.keys(PALETTES)) {
    assert.notEqual(paletteColors(id, 'light').background, paletteColors(id, 'dark').background);
    for (const tone of ['light', 'dark', 'highLight', 'highDark']) {
      const palette = paletteColors(id, tone);
      const tokens = colorOverrides(palette, ['title', 'activity'], tone);
      assert.match(palette.background, /^#[a-f\d]{6}$/);
      assert.ok(contrast(palette.background, palette.foreground) >= 4.5);
      assert.ok(contrast(tokens['titleBar.inactiveBackground'], tokens['titleBar.inactiveForeground']) >= 4.5);
      assert.ok(contrast(tokens['activityBar.background'], tokens['activityBar.inactiveForeground']) >= 4.5);
    }
  }
});

test('only selected bars receive overrides; custom active colors stay unchanged', () => {
  const paint = { background: '#123456', foreground: '#deadbe' };
  assert.deepEqual(colorOverrides(paint, [], 'dark'), {});
  assert.deepEqual(colorOverrides(paint, ['status'], 'light'), {
    'statusBar.background': paint.background,
    'statusBar.inactiveBackground': paint.background,
    'statusBar.foreground': paint.foreground,
    'statusBar.border': paint.background,
  });
  const all = colorOverrides(paint, ['title', 'activity', 'status'], 'dark');
  assert.notEqual(all['titleBar.inactiveBackground'], paint.background);
  assert.equal(all['activityBarTop.background'], paint.background);
  assert.equal(all['titleBar.border'], undefined);
  assert.ok(Object.keys(all).every(key => /^(titleBar|activityBar(Top)?|statusBar)\./.test(key)));
});

test('reset restores previous values and keeps unrelated and theme-specific settings', () => {
  const initial = { 'titleBar.activeBackground': '#333333', '[Theme]': { 'editor.background': '#010101' } };
  const painted = reconcile(initial, {}, { 'titleBar.activeBackground': '#444444', 'titleBar.activeForeground': '#ffffff' });
  assert.equal(painted.next['titleBar.activeBackground'], '#444444');
  assert.deepEqual(reconcile(painted.next, painted.owned, {}).next, initial);
});

test('automatic changes preserve manual edits; explicit application backs them up', () => {
  const key = 'titleBar.activeBackground';
  const first = reconcile({}, {}, { [key]: '#000000' });
  const edited = { [key]: '#123456' };
  const refreshed = reconcile(edited, first.owned, { [key]: '#ffffff' });
  assert.deepEqual(refreshed.next, edited);
  assert.deepEqual(reconcile(edited, refreshed.owned, {}).next, edited);
  const reapplied = reconcile(edited, refreshed.owned, { [key]: '#aaaaaa' }, true);
  assert.equal(reapplied.next[key], '#aaaaaa');
  assert.deepEqual(reconcile(reapplied.next, reapplied.owned, {}).next, edited);
});
