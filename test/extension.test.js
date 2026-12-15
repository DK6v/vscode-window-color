'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const { createRequire } = require('node:module');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { test, after } = require('node:test');
const vm = require('node:vm');
const manifest = require('../package.json');
const { paletteColors } = require('../src/colors');
const { createPaletteStore } = require('../src/palette-store');
const { createWorkspaceColorStore } = require('../src/workspace-colors');

const customBackgrounds = { title: '#a0c', activity: '#135', status: '#246' };
const normalizedBackgrounds = { title: '#aa00cc', activity: '#113355', status: '#224466' };
const root = fs.mkdtempSync(join(tmpdir(), 'window-color-tests-'));
const profiles = new WeakMap();
after(() => fs.rmSync(root, { recursive: true, force: true }));

function iconColors(item) {
  assert.match(item.iconPath, /^data:image\/svg\+xml;base64,/);
  const svg = Buffer.from(item.iconPath.split(',')[1], 'base64').toString();
  return Array.from(svg.matchAll(/<rect\b[^>]*\bfill="(#[\da-f]{6})"/g), match => match[1]);
}

function harness({ initialState, global = new Map(), autoAck = true } = {}) {
  const filename = require.resolve('../src/extension');
  const localRequire = createRequire(filename);
  const commands = new Map();
  const events = {};
  const errors = [];
  const warnings = [];
  const information = [];
  let latestPanel;
  if (!profiles.has(global)) profiles.set(global, fs.mkdtempSync(join(root, 'profile-')));
  const profile = profiles.get(global);
  const library = createPaletteStore(profile, () => global.get('windowColor.customPalettes') ?? []);
  const workspaceRoot = fs.mkdtempSync(join(root, 'workspace-'));
  const workspaceDirectory = join(workspaceRoot, `${manifest.publisher}.${manifest.name}`);
  const workspaceStore = createWorkspaceColorStore(workspaceDirectory);
  const previousWorkspaceStore = createWorkspaceColorStore(join(workspaceRoot, 'dk6v.vscode-window-color'));
  const readState = async () => (await workspaceStore.read())?.state ?? initialState;
  const ws = { 'editor.background': '#010203' };
  const config = {
    get: key => key === 'colorCustomizations' ? ws.effectiveColors ?? ws.colors : ws[key],
    inspect: () => ({ workspaceValue: ws.colors ?? { 'editor.background': ws['editor.background'] } }),
    update: async (key, value, target) => {
      assert.equal(key, 'colorCustomizations');
      assert.equal(target, 2);
      ws.colors = value;
    },
  };
  const window = {
    activeColorTheme: { kind: 2 },
    onDidChangeActiveColorTheme: cb => { events.theme = cb; return { dispose() {} }; },
    showErrorMessage: async message => { errors.push(message); },
    showWarningMessage: async message => { warnings.push(message); },
    showInformationMessage: async message => { information.push(message); },
    createWebviewPanel: (_viewType, title) => {
      let onMessage;
      let onDispose;
      const panel = {
        posts: [], disposed: false, title,
        webview: {
          cspSource: 'https://example.invalid',
          asWebviewUri: uri => uri,
          onDidReceiveMessage: fn => { onMessage = fn; return { dispose() {} }; },
          postMessage: async message => { panel.posts.push(message); return true; },
        },
        onDidDispose: fn => { onDispose = fn; },
        dispose: () => { panel.disposed = true; onDispose(); },
        reveal() {},
        send: async message => {
          const count = panel.posts.length;
          await onMessage(message);
          const result = panel.posts.at(-1);
          if (autoAck && panel.posts.length !== count && result?.resultId) {
            await onMessage({ type: 'saveReceived', resultId: result.resultId });
          }
        },
      };
      latestPanel = panel;
      return panel;
    },
  };
  const api = {
    Uri: { joinPath: (...parts) => parts.join('/'), parse: uri => uri },
    ViewColumn: { Active: -1 },
    QuickPickItemKind: { Separator: -1 },
    ColorThemeKind: { Light: 1, Dark: 2, HighContrast: 3, HighContrastLight: 4 },
    ConfigurationTarget: { Workspace: 2 },
    commands: {
      registerCommand: (id, run) => { commands.set(id, run); return { dispose() {} }; },
    },
    workspace: {
      workspaceFolders: [{ uri: { scheme: 'file' } }],
      getConfiguration: () => config,
      onDidChangeConfiguration: () => ({ dispose() {} }),
    },
    window,
  };
  const extension = { exports: {} };
  vm.runInThisContext(`(function(require, module) { ${fs.readFileSync(filename, 'utf8')}\n})`, { filename })(
    id => id === 'vscode' ? api : localRequire(id), extension,
  );
  const activate = () => extension.exports.activate({
    extensionUri: 'file:///extension', globalStorageUri: { fsPath: profile }, subscriptions: [],
    storageUri: { fsPath: workspaceDirectory },
    globalState: { get: (key, fallback) => global.get(key) ?? fallback },
    workspaceState: { get: key => key === 'windowColor.state' ? initialState : undefined },
  });
  const run = id => commands.get(`windowColor.${id}`)();
  const openPreview = async () => {
    const original = window.showQuickPick;
    window.showQuickPick = async items => items.find(item => item.label === 'Preview Colors' && !item.kind);
    try {
      await run('pickPalette');
      return latestPanel;
    } finally { window.showQuickPick = original; }
  };
  const applyPalette = async () => { await (await openPreview()).send({ type: 'apply', id: 'brick' }); };
  const switchTheme = async kind => {
    window.activeColorTheme = { kind };
    await events.theme(window.activeColorTheme);
  };
  return { activate, run, switchTheme, window, ws, global, errors, warnings, information, config, workspaceStore, previousWorkspaceStore, readState, profile,
    listPalettes: library.list, openPreview, applyPalette, latestPanel: () => latestPanel };
}

test('Tintify uses the dk6v publisher and keeps its command IDs', () => {
  assert.equal(manifest.displayName, 'Tintify');
  assert.equal(`${manifest.publisher}.${manifest.name}`, 'dk6v.vscode-tintify');
  assert.deepEqual(manifest.contributes.commands.map(command => command.command), ['windowColor.pickPalette', 'windowColor.selectBars', 'windowColor.reset']);
  assert.ok(manifest.contributes.commands.every(command => command.category === manifest.displayName));
  assert.equal(manifest.contributes.commands.find(command => command.command === 'windowColor.pickPalette').title, 'Choose Color');
});

test('the Marketplace icon is a square PNG of at least 128 pixels', () => {
  const png = fs.readFileSync(join(__dirname, '..', manifest.icon));
  assert.deepEqual(png.subarray(0, 8), Buffer.from('89504e470d0a1a0a', 'hex'));
  assert.equal(png.toString('ascii', 12, 16), 'IHDR');
  const width = png.readUInt32BE(16);
  assert.equal(png.readUInt32BE(20), width);
  assert.ok(width >= 128);
});

test('Choose Color shows swatches without HEX codes and applies the selected palette', async () => {
  const { activate, run, window, ws, errors, latestPanel } = harness();
  activate();
  window.showQuickPick = async (items, options) => {
    const [preview, group, ...palettes] = items;
    assert.equal(preview.label, 'Preview Colors');
    assert.deepEqual(group, { label: 'Built-in Palettes', kind: -1 });
    assert.equal(palettes[0].label, 'Brick Dust');
    assert.ok(palettes.every(item => item.id && !item.kind));
    assert.equal(options.placeHolder, 'Choose a color for this workspace');
    assert.equal(options.matchOnDescription, true);
    for (const item of palettes) {
      assert.equal(item.buttons, undefined);
      assert.equal(item.description, undefined);
      assert.deepEqual(iconColors(item), [paletteColors(item.id, 'dark').background]);
    }
    assert.equal(ws.colors, undefined);
    return palettes[0];
  };
  await run('pickPalette');
  assert.equal(ws.colors['titleBar.activeBackground'], paletteColors('brick', 'dark').background);
  assert.equal(latestPanel(), undefined);
  window.showQuickPick = async items => {
    assert.equal(items.find(item => item.id === 'brick')?.description, 'current');
    return undefined;
  };
  await run('pickPalette');
  assert.deepEqual(errors, []);
});

test('Preview Colors shows the sections in order and Cancel closes without applying', async () => {
  const { activate, openPreview, ws, errors } = harness();
  activate();
  const panel = await openPreview();
  assert.equal(panel.title, 'Tintify: Preview');
  assert.match(panel.webview.html, /<title>Tintify: Preview<\/title>/);
  const sections = Array.from(panel.webview.html.matchAll(/\bid="(preview|preview-builtin-list|preview-custom-list|custom-colors)"/g), match => match[1]);
  assert.deepEqual(sections, ['preview', 'preview-builtin-list', 'preview-custom-list', 'custom-colors']);
  assert.match(panel.webview.html, /<details id="preview-builtin" open>\s*<summary\b[^>]*>\s*<h2>Built-in Palettes\b/);
  assert.match(panel.webview.html, /<ul\b[^>]*\bid="preview-custom-list"[^>]*>/);
  assert.match(panel.webview.html, /<button id="add-palette"[^>]*aria-controls="custom-colors"/);
  assert.match(panel.webview.html, /<form id="custom-colors"[^>]*\bhidden\b/);
  assert.match(panel.webview.html, /<button id="save-palette" type="submit"[^>]*>Save &amp; Apply<\/button>/);
  assert.match(panel.webview.html, /<label[^>]*for="custom-title">Shared Color<\/label>/);
  const colors = /<fieldset id="color-fields"[^>]*>([\s\S]*?)<\/fieldset>/.exec(panel.webview.html)?.[1] ?? '';
  assert.match(colors, /<legend>Colors<\/legend>[\s\S]*id="sync-backgrounds"[\s\S]*id="title-color-row"[\s\S]*id="foreground-color-row"/);
  assert.doesNotMatch(colors, /id="custom-name"/);
  assert.doesNotMatch(panel.webview.html, /Preview your changes above|Only checked bars use this palette/);
  assert.match(panel.webview.html, /<legend>Active Bars<\/legend>/);
  for (const [id, label] of [['title', 'Title Bar'], ['activity', 'Activity Bar'], ['status', 'Status Bar']]) {
    assert.ok(panel.webview.html.includes(`<label class="editor-check"><input id="active-${id}" type="checkbox"> ${label}</label>`));
  }
  assert.doesNotMatch(panel.webview.html, /id="list-view"/);
  assert.doesNotMatch(panel.webview.html, /id="back-to-list"/);
  await panel.send({ type: 'ready' });
  assert.equal(panel.posts.at(-1).type, 'preview');
  await panel.send({ type: 'cancel' });
  assert.equal(panel.disposed, true);
  assert.equal(ws.colors, undefined);
  assert.deepEqual(errors, []);
});

test('commands keep their choice through theme changes and reset only their own overrides', async () => {
  const { activate, run, switchTheme, window, ws, errors, applyPalette, openPreview } = harness();
  activate();
  await applyPalette();
  const dark = ws.colors['titleBar.activeBackground'];
  assert.match(dark, /^#[\da-f]{6}$/);

  await switchTheme(1);
  assert.notEqual(ws.colors['titleBar.activeBackground'], dark);
  assert.equal(ws.colors['activityBar.background'], undefined);

  await (await openPreview()).send({ type: 'apply', id: 'custom', backgrounds: customBackgrounds, foreground: '#102030' });
  window.showQuickPick = async items => items.filter(item => ['activity', 'status'].includes(item.id));
  await run('selectBars');
  assert.equal(ws.colors['titleBar.activeBackground'], undefined);
  assert.equal(ws.colors['activityBar.background'], normalizedBackgrounds.activity);
  assert.equal(ws.colors['statusBar.background'], normalizedBackgrounds.status);
  assert.equal(ws.colors['statusBar.foreground'], '#102030');

  activate();
  await switchTheme(3);
  assert.equal(ws.colors['activityBar.background'], normalizedBackgrounds.activity);
  ws.colors['statusBar.foreground'] = '#abcdef';
  await run('reset');
  assert.deepEqual(ws.colors, { 'editor.background': '#010203', 'statusBar.foreground': '#abcdef' });
  assert.deepEqual(errors, []);
});

test('Reset Colors undoes still-matching overrides from the previous extension ID only once', async () => {
  const { activate, run, switchTheme, ws, errors, information, previousWorkspaceStore } = harness();
  const title = 'titleBar.activeBackground';
  const foreground = 'titleBar.activeForeground';
  const previous = { state: { bars: ['title'], owned: {
    [title]: { original: '#112233', applied: '#771122' },
    [foreground]: { applied: '#ffffff' },
    'titleBar.inactiveBackground': { applied: '#552233' },
    'editor.background': { applied: '#010203' },
  } } };
  await previousWorkspaceStore.write(previous);
  const before = { 'editor.background': '#010203', [title]: '#771122', [foreground]: '#abcdef', 'titleBar.inactiveBackground': '#552233' };
  ws.colors = { ...before };
  activate();
  await switchTheme(1);
  assert.deepEqual(ws.colors, before);

  await run('reset');
  assert.deepEqual(ws.colors, { 'editor.background': '#010203', [title]: '#112233', [foreground]: '#abcdef' });
  assert.equal(information.at(-1), 'Tintify: workspace colors reset.');
  assert.deepEqual(await previousWorkspaceStore.read(), previous);

  ws.colors[title] = '#771122';
  activate();
  await run('reset');
  assert.equal(ws.colors[title], '#771122');
  assert.equal(information.at(-1), 'Tintify: no unchanged palette colors to reset.');
  assert.deepEqual(errors, []);
});

test('Reset Colors restores the original theme after a Tintify palette replaced a Window Color palette', async () => {
  const { activate, run, ws, errors, applyPalette, previousWorkspaceStore } = harness();
  const title = 'titleBar.activeBackground';
  const foreground = 'titleBar.activeForeground';
  await previousWorkspaceStore.write({ state: { bars: ['title'], owned: {
    [title]: { original: '#112233', applied: '#334455' },
    [foreground]: { applied: '#eeeeee' },
  } } });
  ws.colors = { 'editor.background': '#010203', [title]: '#334455', [foreground]: '#eeeeee' };
  activate();
  await applyPalette();
  assert.notEqual(ws.colors[title], '#334455');

  await run('reset');
  assert.deepEqual(ws.colors, { 'editor.background': '#010203', [title]: '#112233' });
  assert.deepEqual(errors, []);
});

test('custom palettes validate colors, get a default name, and are reusable across workspaces', async () => {
  const { activate, ws, openPreview, global, listPalettes, errors, switchTheme } = harness();
  activate();
  const panel = await openPreview();
  await panel.send({ type: 'ready' });
  assert.equal(panel.posts.at(-1).custom.name, 'Custom 1');
  assert.match(panel.webview.html, /Shared Color \(HEX\)/);
  assert.match(panel.webview.html, /Activity Bar \(HEX\)/);
  assert.match(panel.webview.html, /Status Bar \(HEX\)/);
  assert.match(panel.webview.html, /Text and icons \(HEX\)/);
  assert.match(panel.webview.html, /type="color"/);
  assert.match(panel.webview.html, /<label[^>]*for="custom-name"[^>]*>Palette name\s+(?:<span[^>]*>)?\(optional\)(?:<\/span>)?<\/label>/);

  assert.deepEqual(panel.posts.at(-1).bars, ['title']);
  assert.equal(ws.colors, undefined);
  await panel.send({ type: 'apply', id: 'custom', backgrounds: { ...customBackgrounds, activity: 'invalid' }, foreground: '#fff' });
  assert.equal(panel.posts.at(-1).type, 'applyFailed');
  assert.equal(ws.colors, undefined);
  assert.equal(panel.disposed, false);
  await panel.send({ type: 'cancel' });
  assert.equal(ws.colors, undefined);
  assert.deepEqual(await listPalettes(), []);

  const next = await openPreview();
  await next.send({ type: 'ready' });
  await next.send({ type: 'apply', id: 'custom', backgrounds: customBackgrounds, foreground: 'FFFFFF' });
  assert.equal(next.disposed, false);
  assert.equal(ws.colors['titleBar.activeBackground'], '#aa00cc');
  assert.equal(ws.colors['titleBar.activeForeground'], '#ffffff');
  assert.equal(ws.colors['commandCenter.background'], undefined);
  const [preset] = await listPalettes();
  assert.equal(preset.label, 'Custom 1');
  assert.deepEqual(preset.backgrounds, normalizedBackgrounds);
  const finished = next.posts.at(-1);
  assert.equal(finished.type, 'saveFinished');
  assert.equal(finished.selected, preset.id);
  assert.equal(finished.options[0].id, preset.id);
  assert.equal(finished.custom.name, 'Custom 2');
  await switchTheme(1);
  assert.equal(ws.colors['titleBar.activeBackground'], '#aa00cc');

  const reopened = await openPreview();
  assert.equal(reopened, next);
  await reopened.send({ type: 'ready' });
  assert.equal(reopened.posts.at(-1).selected, preset.id);
  assert.deepEqual(reopened.posts.at(-1).custom, { backgrounds: normalizedBackgrounds, foreground: '#ffffff', name: 'Custom 2' });
  assert.deepEqual(reopened.posts.at(-1).options.slice(0, 2).map(item => item.label), ['Custom 1', 'Brick Dust']);
  const [customSwatch, builtinSwatch] = reopened.posts.at(-1).options;
  assert.deepEqual(customSwatch.swatches, Object.values(normalizedBackgrounds));
  assert.equal(builtinSwatch.swatches.length, 1);
  await reopened.send({ type: 'apply', id: 'custom', name: 'custom 1', backgrounds: customBackgrounds, foreground: '#000' });
  assert.equal(reopened.posts.at(-1).type, 'applyFailed');
  assert.match(reopened.posts.at(-1).error, /already in use/);
  assert.equal(reopened.disposed, false);
  assert.equal((await listPalettes()).length, 1);

  const other = harness({ global, initialState: { bars: ['title', 'activity', 'status'], owned: {} } });
  other.activate();
  const otherPanel = await other.openPreview();
  await otherPanel.send({ type: 'ready' });
  const items = otherPanel.posts.at(-1).options;
  assert.deepEqual(items.slice(0, 2).map(item => item.custom), [true, false]);
  other.window.showQuickPick = async choices => {
    assert.deepEqual(choices.slice(0, 5).map(item => item.label), ['Preview Colors', 'Custom Palettes', 'Custom 1', 'Built-in Palettes', 'Brick Dust']);
    assert.deepEqual(choices.filter(item => item.kind === -1).map(item => item.label), ['Custom Palettes', 'Built-in Palettes']);
    const custom = choices[2];
    assert.equal(custom.buttons, undefined);
    assert.deepEqual(iconColors(custom), [normalizedBackgrounds.title]);
    assert.equal(custom.description, undefined);
    return custom;
  };
  await other.run('pickPalette');
  assert.equal(other.ws.colors['titleBar.activeBackground'], normalizedBackgrounds.title);
  assert.equal(other.ws.colors['activityBar.background'], normalizedBackgrounds.activity);
  assert.equal(other.ws.colors['statusBar.background'], normalizedBackgrounds.status);
  assert.equal(otherPanel.disposed, true);
  await other.run('reset');
  assert.equal((await listPalettes()).length, 1);
  assert.deepEqual(other.errors, []);
  assert.deepEqual(errors, []);
});

test('only saved custom palettes can be deleted after confirmation, without changing applied colors', async () => {
  const key = 'windowColor.customPalettes';
  const active = { id: 'custom-night', label: 'Night Shift', backgrounds: normalizedBackgrounds, foreground: '#ffffff' };
  const remaining = { id: 'custom-dawn', label: 'Dawn', background: '#123456', foreground: '#ffffff' };
  const global = new Map([[key, [active, remaining]]]);
  const { activate, openPreview, run, window, ws, listPalettes, errors } = harness({ global, initialState: {
    bars: ['title', 'activity', 'status'], owned: {}, choice: { ...active, type: 'custom' },
  } });
  activate();
  const panel = await openPreview();
  await panel.send({ type: 'ready' });
  const applied = ws.colors;
  assert.equal(applied['titleBar.activeBackground'], active.backgrounds.title);

  let prompts = 0;
  let confirmed = false;
  window.showWarningMessage = async (message, options, action) => {
    prompts++;
    assert.match(message, /Night Shift/);
    assert.equal(options.modal, true);
    assert.equal(action, 'Delete');
    return confirmed ? action : undefined;
  };
  await panel.send({ type: 'deletePalette', id: 'brick' });
  assert.equal(prompts, 0);
  await panel.send({ type: 'deletePalette', id: active.id });
  assert.equal(prompts, 1);
  assert.deepEqual(await listPalettes(), [active, remaining]);
  assert.equal(panel.posts.at(-1).type, 'deleteFinished');

  confirmed = true;
  await panel.send({ type: 'deletePalette', id: active.id });
  assert.equal(prompts, 2);
  assert.deepEqual(await listPalettes(), [remaining]);
  const [model, finished] = panel.posts.slice(-2);
  assert.equal(model.type, 'preview');
  assert.deepEqual(model.options.filter(item => item.custom).map(item => item.id), [remaining.id]);
  assert.equal(model.selected, 'custom');
  assert.deepEqual(model.custom.backgrounds, active.backgrounds);
  assert.equal(finished.type, 'deleteFinished');

  window.showQuickPick = async choices => {
    assert.ok(!choices.some(item => item.id === active.id));
    assert.ok(choices.some(item => item.id === remaining.id));
    assert.ok(choices.some(item => item.id === 'brick'));
    return undefined;
  };
  await run('pickPalette');
  assert.equal(panel.disposed, false);
  assert.equal(ws.colors, applied);
  assert.deepEqual(errors, []);
});

test('a synchronized custom palette uses the shared color as each panel background', async () => {
  const { activate, openPreview, ws, listPalettes, errors } = harness({ initialState: {
    bars: ['title', 'activity', 'status'], owned: {},
  } });
  activate();
  const panel = await openPreview();
  await panel.send({ type: 'apply', id: 'custom', sync: true, backgrounds: { title: 'a0c' }, foreground: '#fff' });
  assert.equal(panel.disposed, false);
  const [preset] = await listPalettes();
  assert.deepEqual(preset.backgrounds, { title: '#aa00cc', activity: '#aa00cc', status: '#aa00cc' });
  assert.equal(ws.colors['titleBar.activeBackground'], '#aa00cc');
  assert.equal(ws.colors['activityBar.background'], '#aa00cc');
  assert.equal(ws.colors['statusBar.background'], '#aa00cc');
  assert.deepEqual(errors, []);
});

test('custom active bars are saved, previewed and applied independently of workspace defaults', async () => {
  const { activate, applyPalette, openPreview, switchTheme, global, listPalettes, ws, readState, errors } = harness();
  ws.colors = { 'editor.background': '#010203', 'titleBar.activeBackground': '#112233' };
  activate();
  await applyPalette();
  const panel = await openPreview();
  const request = { type: 'apply', id: 'custom', backgrounds: customBackgrounds, foreground: '#fff' };
  const before = ws.colors;
  await panel.send({ ...request, bars: ['status', 'not-a-bar'] });
  assert.match(panel.posts.at(-1).error, /valid bars/);
  assert.equal(ws.colors, before);
  assert.deepEqual(await listPalettes(), []);
  assert.equal(panel.disposed, false);

  await panel.send({ ...request, bars: ['status', 'activity', 'status'] });
  const [preset] = await listPalettes();
  assert.deepEqual(preset.bars, ['activity', 'status']);
  assert.deepEqual((await readState()).bars, ['title']);
  assert.equal(ws.colors['titleBar.activeBackground'], '#112233');
  assert.equal(ws.colors['activityBar.background'], normalizedBackgrounds.activity);
  assert.equal(ws.colors['statusBar.background'], normalizedBackgrounds.status);
  await switchTheme(1);
  assert.equal(ws.colors['titleBar.activeBackground'], '#112233');
  assert.equal(ws.colors['statusBar.background'], normalizedBackgrounds.status);

  const preview = await openPreview();
  await preview.send({ type: 'ready' });
  const model = preview.posts.at(-1);
  assert.deepEqual(model.bars, ['activity', 'status']);
  const custom = model.options.find(item => item.id === preset.id);
  assert.deepEqual(custom.bars, ['activity', 'status']);
  assert.equal(custom.overrides['titleBar.activeBackground'], undefined);
  assert.equal(custom.overrides['statusBar.background'], normalizedBackgrounds.status);
  const builtIn = model.options.find(item => item.id === 'brick');
  assert.deepEqual(builtIn.bars, ['title']);
  assert.equal(builtIn.overrides['statusBar.background'], undefined);
  await preview.send({ type: 'apply', id: 'brick' });
  assert.equal(ws.colors['titleBar.activeBackground'], builtIn.swatches[0]);
  assert.equal(ws.colors['activityBar.background'], undefined);
  assert.equal(ws.colors['statusBar.background'], undefined);

  const other = harness({ global });
  other.activate();
  other.window.showQuickPick = async items => items.find(item => item.id === preset.id);
  await other.run('pickPalette');
  assert.equal(other.ws.colors['titleBar.activeBackground'], undefined);
  assert.equal(other.ws.colors['activityBar.background'], normalizedBackgrounds.activity);
  assert.equal(other.ws.colors['statusBar.background'], normalizedBackgrounds.status);
  assert.deepEqual(other.errors, []);
  assert.deepEqual(errors, []);
});

test('no active bars pauses coloring, and Select Bars can override the applied choice locally', async () => {
  const { activate, applyPalette, openPreview, run, listPalettes, ws, readState, window, errors } = harness();
  activate();
  await applyPalette();
  const panel = await openPreview();
  await panel.send({ type: 'apply', id: 'custom', backgrounds: customBackgrounds, foreground: '#fff', bars: [] });
  const [preset] = await listPalettes();
  assert.deepEqual(preset.bars, []);
  assert.deepEqual(ws.colors, { 'editor.background': '#010203' });

  window.showQuickPick = async items => {
    assert.ok(items.every(item => !item.picked));
    return items.filter(item => item.id === 'activity');
  };
  await run('selectBars');
  const state = await readState();
  assert.deepEqual(state.choice.bars, ['activity']);
  assert.deepEqual(state.bars, ['title']);
  assert.equal(ws.colors['activityBar.background'], normalizedBackgrounds.activity);
  assert.deepEqual((await listPalettes())[0].bars, []);
  window.showQuickPick = async items => items.find(item => item.id === preset.id);
  await run('pickPalette');
  assert.deepEqual(ws.colors, { 'editor.background': '#010203' });
  assert.deepEqual(errors, []);
});

test('a user-supplied palette name is saved and selectable in the preview', async () => {
  const { activate, openPreview, listPalettes, ws } = harness();
  activate();
  const panel = await openPreview();
  await panel.send({ type: 'apply', id: 'custom', name: ' Night Shift ', backgrounds: { ...customBackgrounds, title: '#123456' }, foreground: '#fff' });
  const [preset] = await listPalettes();
  assert.equal(preset.label, 'Night Shift');
  assert.equal(panel.posts.at(-1).options[0].id, preset.id);
  assert.equal(panel.disposed, false);
  await panel.send({ type: 'apply', id: preset.id });
  assert.equal(panel.disposed, true);
  assert.equal(ws.colors['titleBar.activeBackground'], '#123456');
});

test('a save completion is retried when the preview was hidden during the save', async () => {
  const { activate, openPreview, listPalettes, errors } = harness();
  activate();
  const panel = await openPreview();
  await panel.send({ type: 'ready' });
  const postMessage = panel.webview.postMessage;
  panel.webview.postMessage = async () => false;
  await panel.send({ type: 'apply', id: 'custom', backgrounds: customBackgrounds, foreground: '#fff' });
  assert.equal(panel.disposed, false);
  assert.equal(panel.posts.at(-1).type, 'preview');

  panel.webview.postMessage = postMessage;
  await panel.send({ type: 'ready' });
  const finished = panel.posts.at(-1);
  assert.equal(finished.type, 'saveFinished');
  assert.equal(finished.selected, (await listPalettes())[0].id);
  await panel.send({ type: 'ready' });
  assert.equal(panel.posts.at(-1).type, 'preview');
  assert.deepEqual(errors, []);
});

test('the host resends a custom save result until the webview acknowledges its ID', async () => {
  const { activate, openPreview, listPalettes } = harness({ autoAck: false });
  activate();
  const panel = await openPreview();
  const request = { type: 'apply', id: 'custom', backgrounds: customBackgrounds, foreground: '#fff' };
  await panel.send(request);
  const result = panel.posts.at(-1);
  assert.equal(result.type, 'saveFinished');
  assert.ok(result.resultId);

  await panel.send({ type: 'saveReceived', resultId: 'old-result' });
  await panel.send({ type: 'ready' });
  assert.equal(panel.posts.at(-1).resultId, result.resultId);
  await panel.send(request);
  assert.equal(panel.posts.at(-1).resultId, result.resultId);
  assert.equal((await listPalettes()).length, 1);
  await panel.send({ type: 'saveReceived', resultId: result.resultId });
  await panel.send({ type: 'ready' });
  assert.equal(panel.posts.at(-1).type, 'preview');
});

test('a saved palette can retry application after a settings failure without a second profile write', async () => {
  const { activate, openPreview, listPalettes, profile, ws, config } = harness();
  activate();
  const panel = await openPreview();
  const update = config.update;
  config.update = async () => { throw new Error('Settings are read-only'); };
  await panel.send({ type: 'apply', id: 'custom', name: 'Evening', backgrounds: customBackgrounds, foreground: '#fff' });
  const [palette] = await listPalettes();
  const result = panel.posts.at(-1);
  assert.equal(result.type, 'saveIncomplete');
  assert.equal(result.savedId, palette.id);
  assert.match(result.error, /Palette saved, but could not be applied.*Settings are read-only/);
  assert.equal(ws.colors, undefined);
  const history = () => fs.readdirSync(join(profile, 'palettes-v1')).sort();
  const revisions = history();
  await panel.send({ type: 'retryApply', id: palette.id });
  assert.equal(panel.posts.at(-1).type, 'saveIncomplete');
  assert.deepEqual(history(), revisions);

  config.update = update;
  await panel.send({ type: 'retryApply', id: palette.id });
  assert.equal(panel.posts.at(-1).type, 'saveFinished');
  assert.equal(panel.posts.at(-1).selected, palette.id);
  assert.equal(ws.colors['titleBar.activeBackground'], normalizedBackgrounds.title);
  assert.deepEqual(await listPalettes(), [palette]);
  assert.deepEqual(history(), revisions);
  assert.equal(panel.disposed, false);
});

test('concurrent hosts sharing a profile keep both palettes and choose distinct default names', async () => {
  const global = new Map();
  const first = harness({ global });
  const second = harness({ global });
  first.activate();
  second.activate();
  const [left, right] = await Promise.all([first.openPreview(), second.openPreview()]);
  const request = { type: 'apply', id: 'custom', backgrounds: customBackgrounds, foreground: '#fff' };
  await Promise.all([left.send(request), right.send({ ...request, foreground: '#ddd' })]);
  const palettes = await first.listPalettes();
  assert.deepEqual(palettes.map(palette => palette.label), ['Custom 1', 'Custom 2']);
  assert.deepEqual(palettes.map(palette => palette.foreground).sort(), ['#dddddd', '#ffffff']);
  assert.notEqual(left.posts.at(-1).selected, right.posts.at(-1).selected);
  assert.ok(left.posts.at(-1).type === 'saveFinished' && right.posts.at(-1).type === 'saveFinished');
  assert.equal(fs.readFileSync(join(first.profile, 'palettes-v1', '1.json'), 'utf8'), '');
});

test('startup rolls back an unfinished workspace write without undoing intervening manual changes', async () => {
  const { activate, openPreview, run, workspaceStore, ws } = harness();
  await workspaceStore.write({ state: { bars: ['title'], owned: {} }, pending: [
    { key: 'titleBar.activeBackground', before: '#112233', after: '#782b21' },
    { key: 'titleBar.activeForeground', after: '#ffffff' },
    { key: 'titleBar.inactiveBackground', after: '#333333' },
  ] });
  ws.colors = { 'titleBar.activeBackground': '#782b21', 'titleBar.activeForeground': '#abcdef', 'titleBar.inactiveBackground': '#333333', 'editor.background': '#dddddd' };
  const recovered = { 'titleBar.activeBackground': '#112233', 'titleBar.activeForeground': '#abcdef', 'editor.background': '#dddddd' };
  activate();
  await openPreview();
  assert.deepEqual(ws.colors, recovered);
  assert.equal((await workspaceStore.read()).pending, undefined);
  await run('reset');
  assert.deepEqual(ws.colors, recovered);
});

test('preview and application warn about theme-scoped values without changing them', async () => {
  const { activate, openPreview, warnings, ws } = harness();
  const scoped = { 'titleBar.activeBackground': '#224466', 'statusBar.background': 'default' };
  ws.colorTheme = 'Dark Sample';
  ws.colors = { '[Dark*][Light Sample]': scoped, '[Another Theme]': { 'titleBar.activeForeground': '#000000' } };
  activate();
  const panel = await openPreview();
  await panel.send({ type: 'ready' });
  assert.deepEqual(panel.posts.at(-1).themeOverrides, scoped);
  await panel.send({ type: 'apply', id: 'brick' });
  assert.match(warnings[0], /Theme-specific settings override some palette colors: Title Bar\./);
  assert.equal(ws.colors['titleBar.activeBackground'], paletteColors('brick', 'dark').background);
  assert.deepEqual(ws.colors['[Dark*][Light Sample]'], scoped);
});

test('editing a saved custom palette applies the changes and returns to the same list', async () => {
  const key = 'windowColor.customPalettes';
  const original = { id: 'custom-evening', label: 'Evening', background: '#123456', foreground: '#ffffff' };
  const other = { id: 'custom-dawn', label: 'Dawn', background: '#654321', foreground: '#ffffff' };
  const global = new Map([[key, [original, other]]]);
  const { activate, openPreview, ws, readState, listPalettes, errors } = harness({ global, initialState: {
    bars: ['title', 'activity', 'status'], owned: {},
  } });
  activate();
  const panel = await openPreview();
  const change = { type: 'apply', id: 'custom', editId: original.id, backgrounds: customBackgrounds, foreground: '#ddd', name: 'Evening' };

  await panel.send({ ...change, editId: 'brick' });
  assert.equal(panel.posts.at(-1).type, 'applyFailed');
  assert.match(panel.posts.at(-1).error, /no longer available/);
  await panel.send({ ...change, name: 'dawn' });
  assert.equal(panel.posts.at(-1).type, 'applyFailed');
  assert.match(panel.posts.at(-1).error, /already in use/);
  assert.deepEqual(await listPalettes(), [original, other]);
  assert.equal(ws.colors, undefined);
  assert.equal(panel.disposed, false);

  await panel.send(change);
  assert.equal(panel.disposed, false);
  assert.equal(panel.posts.at(-1).type, 'saveFinished');
  assert.equal(panel.posts.at(-1).selected, original.id);
  assert.deepEqual(await listPalettes(), [
    { id: original.id, label: original.label, backgrounds: normalizedBackgrounds, foreground: '#dddddd' },
    other,
  ]);
  assert.equal((await readState()).choice.id, original.id);
  assert.equal(ws.colors['titleBar.activeBackground'], normalizedBackgrounds.title);
  assert.equal(ws.colors['activityBar.background'], normalizedBackgrounds.activity);
  assert.equal(ws.colors['statusBar.background'], normalizedBackgrounds.status);
  assert.equal(ws.colors['statusBar.foreground'], '#dddddd');

  await panel.send({ ...change, name: ' Twilight ', sync: true, bars: ['activity'] });
  const updated = await listPalettes();
  const [edited, untouched] = updated;
  assert.equal(updated.length, 2);
  assert.equal(edited.id, original.id);
  assert.equal(edited.label, 'Twilight');
  assert.deepEqual(edited.bars, ['activity']);
  assert.deepEqual(untouched, other);
  const finished = panel.posts.at(-1);
  assert.equal(finished.type, 'saveFinished');
  assert.equal(finished.selected, original.id);
  assert.equal(finished.options[0].label, edited.label);
  assert.deepEqual(finished.options[0].bars, edited.bars);
  assert.equal(ws.colors['activityBar.background'], normalizedBackgrounds.title);
  assert.equal(ws.colors['titleBar.activeBackground'], undefined);
  assert.equal(ws.colors['statusBar.background'], undefined);
  assert.deepEqual(errors, []);
});

test('a saved single-color palette uses its original color for all three panels after upgrade', async () => {
  const legacy = { id: 'custom-legacy', label: 'Legacy', background: '#123456', foreground: '#ffffff' };
  const global = new Map([['windowColor.customPalettes', [legacy]]]);
  const { activate, openPreview, ws } = harness({ global, initialState: {
    bars: ['title', 'activity', 'status'], owned: {}, choice: { ...legacy, type: 'custom' },
  } });
  activate();
  const panel = await openPreview();
  await panel.send({ type: 'ready' });
  assert.deepEqual(panel.posts.at(-1).options[0].swatches, ['#123456', '#123456', '#123456']);
  assert.equal(panel.posts.at(-1).selected, legacy.id);
  await panel.send({ type: 'apply', id: legacy.id });
  assert.equal(ws.colors['titleBar.activeBackground'], legacy.background);
  assert.equal(ws.colors['activityBar.background'], legacy.background);
  assert.equal(ws.colors['statusBar.background'], legacy.background);
  assert.deepEqual(global.get('windowColor.customPalettes'), [legacy]);
});

test('applying a palette and changing theme leave manual search colors alone', async () => {
  const { activate, run, switchTheme, window, ws, errors, applyPalette } = harness();
  const original = {
    'titleBar.activeBackground': '#112233',
    'titleBar.border': '#333333',
    'commandCenter.background': '#222222',
  };
  ws.colors = { ...original };
  activate();
  await applyPalette();
  assert.equal(ws.colors['commandCenter.background'], original['commandCenter.background']);
  assert.notEqual(ws.colors['titleBar.activeBackground'], original['titleBar.activeBackground']);
  await switchTheme(1);
  assert.equal(ws.colors['commandCenter.background'], original['commandCenter.background']);

  window.showQuickPick = async () => [];
  await run('selectBars');
  assert.deepEqual(ws.colors, original);
  assert.deepEqual(errors, []);
});

test('palette preview follows the theme and does not write until Apply Palette', async () => {
  const { activate, openPreview, switchTheme, ws, errors } = harness();
  activate();
  const panel = await openPreview();
  await panel.send({ type: 'ready' });
  const dark = panel.posts.at(-1);
  assert.equal(dark.options.length, 24);
  assert.match(dark.options[0].swatches[0], /^#[a-f0-9]{6}$/);
  assert.match(panel.webview.html, /Apply Palette/);
  assert.doesNotMatch(panel.webview.html, /Search field color/);
  await panel.send({ type: 'apply', id: 'invalid-palette' });
  assert.equal(panel.posts.at(-1).type, 'applyFailed');
  assert.equal(ws.colors, undefined);

  await switchTheme(1);
  assert.notEqual(dark.options[0].swatches[0], panel.posts.at(-1).options[0].swatches[0]);
  assert.equal(ws.colors, undefined);
  await panel.send({ type: 'cancel' });
  assert.equal(panel.disposed, true);
  await panel.send({ type: 'apply', id: 'brick' });
  assert.equal(ws.colors, undefined);

  const next = await openPreview();
  await next.send({ type: 'ready' });
  const light = next.posts.at(-1);
  assert.notEqual(dark.options[0].swatches[0], light.options[0].swatches[0]);
  await next.send({ type: 'apply', id: light.options[1].id });
  assert.equal(ws.colors['titleBar.activeBackground'], light.options[1].swatches[0]);
  assert.equal(ws.colors['commandCenter.background'], undefined);
  assert.equal(next.disposed, true);
  assert.deepEqual(errors, []);
});

test('palette preview and application use only the selected bars', async () => {
  const { activate, run, window, ws, openPreview } = harness();
  activate();
  window.showQuickPick = async items => items.filter(item => item.id === 'status');
  await run('selectBars');
  const panel = await openPreview();
  await panel.send({ type: 'ready' });
  const model = panel.posts.at(-1);
  assert.deepEqual(Object.keys(model.options[0].overrides), ['statusBar.background', 'statusBar.inactiveBackground', 'statusBar.foreground', 'statusBar.border']);
  await panel.send({ type: 'apply', id: 'brick' });
  assert.equal(panel.disposed, true);
  assert.equal(ws.colors['statusBar.background'], model.options[0].swatches[0]);
  assert.equal(ws.colors['statusBar.inactiveBackground'], ws.colors['statusBar.background']);
  assert.equal(ws.colors['commandCenter.background'], undefined);
});

test('startup removes legacy search overrides without deleting manual values', async () => {
  const { activate, openPreview, ws, readState, errors } = harness({ initialState: {
    bars: ['title'], searchColor: '#444444', choice: { type: 'palette', id: 'brick' },
    owned: {
      'commandCenter.background': { applied: '#444444' },
      'commandCenter.activeBackground': { applied: '#444444', original: '#222222' },
      'commandCenter.foreground': { applied: '#ffffff', original: '#aaaaaa' },
    },
  } });
  ws.colors = {
    'commandCenter.background': '#444444',
    'commandCenter.activeBackground': '#444444',
    'commandCenter.foreground': '#abcdef',
  };
  activate();
  await openPreview();
  assert.equal(ws.colors['commandCenter.background'], undefined);
  assert.equal(ws.colors['commandCenter.activeBackground'], '#222222');
  assert.equal(ws.colors['commandCenter.foreground'], '#abcdef');
  assert.ok(ws.colors['titleBar.activeBackground']);
  assert.equal(Object.hasOwn(await readState(), 'searchColor'), false);
  assert.deepEqual(errors, []);
});

test('upgrading a border-only workspace switches to the colored title and restores its previous border', async () => {
  const { activate, run, switchTheme, window, ws, errors } = harness({ initialState: {
    bars: ['titleBorder'],
    choice: { type: 'palette', id: 'brick' },
    owned: { 'titleBar.border': { original: '#333333', applied: '#783528' } },
  } });
  ws.colors = { 'titleBar.border': '#783528' };
  activate();
  await switchTheme(1);
  assert.equal(ws.colors['titleBar.border'], '#333333');
  assert.ok(ws.colors['titleBar.activeBackground']);
  assert.equal(ws.colors['commandCenter.background'], undefined);
  window.showQuickPick = async items => {
    assert.deepEqual(items.map(item => item.id), ['title', 'activity', 'status']);
    assert.deepEqual(items.filter(item => item.picked).map(item => item.id), ['title']);
    return undefined;
  };
  await run('selectBars');
  await run('reset');
  assert.deepEqual(ws.colors, { 'titleBar.border': '#333333' });
  assert.deepEqual(errors, []);
});
