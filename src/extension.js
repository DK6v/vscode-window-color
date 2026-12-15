'use strict';

const { randomUUID } = require('node:crypto');
const { dirname, join } = require('node:path');
const vscode = require('vscode');
const { displayName } = require('../package.json');
const { BARS, PALETTES, paletteColors, readableText, barBackgrounds, colorOverrides, themeWarning } = require('./colors');
const { createPalettePreview } = require('./palette-preview');
const { createPaletteStore } = require('./palette-store');
const { createWorkspaceColors, createWorkspaceColorStore } = require('./workspace-colors');
const { themeOverrides } = require('./theme-overrides');

const CUSTOM_PALETTES = 'windowColor.customPalettes';
const PREVIOUS_EXTENSION_ID = 'dk6v.vscode-window-color';
const BUILTIN_PALETTES = Object.entries(PALETTES);
const PREVIEW_LABEL = 'Preview Colors';
const MANAGED_COLOR_KEYS = new Set(Object.keys(colorOverrides(
  { background: '#000000', foreground: '#ffffff' }, BARS.map(({ id }) => id), 'dark',
)));

function toneOf(theme = vscode.window.activeColorTheme) {
  switch (theme.kind) {
    case vscode.ColorThemeKind.Light: return 'light';
    case vscode.ColorThemeKind.HighContrastLight: return 'highLight';
    case vscode.ColorThemeKind.HighContrast: return 'highDark';
    default: return 'dark';
  }
}

function ensureWorkspace() {
  if (vscode.workspace.workspaceFile?.scheme === 'untitled') {
    throw new Error('Save this workspace before changing its colors.');
  }
  if (!vscode.workspace.workspaceFile && !vscode.workspace.workspaceFolders?.length) {
    throw new Error('Open a folder or workspace first.');
  }
}

function migrateBars(bars) {
  // Keep coloring the title bar for workspaces using the old border-only mode.
  return [...new Set(bars.map(id => id === 'titleBorder' ? 'title' : id))];
}

function swatchesFor(paint) {
  if (!paint.custom) return [paint.background];
  const backgrounds = barBackgrounds(paint);
  return BARS.map(({ id }) => backgrounds[id]);
}

function swatchIcon(color, foreground) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 16 16"><rect x="1.5" y="1.5" width="13" height="13" rx="3" fill="${color}" stroke="${foreground}" stroke-opacity=".4"/></svg>`;
  return vscode.Uri.parse(`data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}`);
}

function activate(context) {
  let writes = Promise.resolve();
  const report = error => vscode.window.showErrorMessage(`${displayName}: ${error?.message ?? error}`);
  const paletteStore = createPaletteStore(context.globalStorageUri.fsPath, () => context.globalState.get(CUSTOM_PALETTES, []));
  const workbench = () => vscode.workspace.getConfiguration('workbench');
  const storagePath = context.storageUri?.fsPath;
  const previousWorkspaceStore = createWorkspaceColorStore(storagePath && join(dirname(storagePath), PREVIOUS_EXTENSION_ID));
  const workspaceColors = createWorkspaceColors(createWorkspaceColorStore(storagePath),
    context.workspaceState.get('windowColor.state'),
    () => workbench().inspect('colorCustomizations')?.workspaceValue ?? {},
    colors => workbench().update('colorCustomizations', Object.keys(colors).length ? colors : undefined, vscode.ConfigurationTarget.Workspace),
  );
  const state = workspaceColors.read;
  const namesFor = saved => new Set([PREVIEW_LABEL, ...BUILTIN_PALETTES.map(([, [label]]) => label), ...saved.map(item => item.label)]
    .map(label => label.toLowerCase()));
  const defaultName = names => {
    let number = 1;
    while (names.has(`custom ${number}`)) number++;
    return `Custom ${number}`;
  };
  const paletteList = (tone, saved) => [
    ...saved.map(paint => ({ ...paint, custom: true })),
    ...BUILTIN_PALETTES.map(([id, [label]]) => ({ id, label, ...paletteColors(id, tone) })),
  ];
  async function previousOverrides(model) {
    if (model.previousIdColorsReset) return undefined;
    try {
      const record = await previousWorkspaceStore.read();
      if (!record) return undefined;
      const owned = record.state?.owned;
      if (!owned || typeof owned !== 'object' || Array.isArray(owned) || record.pending?.length) {
        throw new Error('Previous workspace colors are unavailable.');
      }
      // The old journal is read-only. Don't use it again after a user has reset these colors.
      model.previousIdColorsReset = true;
      return Object.fromEntries(Object.entries(owned)
        .filter(([key, value]) => MANAGED_COLOR_KEYS.has(key) && typeof value?.applied === 'string'));
    } catch {
      void vscode.window.showWarningMessage(`${displayName}: Could not restore colors from Window Color's workspace data. Use Reset Colors in the old extension to reset those colors.`);
      return undefined;
    }
  }
  const schedule = (patch, { automatic = false, tone, reset = false } = {}) => {
    const run = writes.then(async () => {
      await workspaceColors.recover();
      const prev = state();
      if (automatic && !prev.choice && !Object.keys(prev.owned).length && !Object.hasOwn(prev, 'searchColor')) return preview.refresh();
      ensureWorkspace();
      const model = { ...prev, ...patch };
      model.bars = migrateBars(model.bars);
      // reconcile() below also restores any retired overrides we still own.
      delete model.searchColor;
      const activeTone = tone ?? toneOf();
      const paint = model.choice?.type === 'palette'
        ? paletteColors(model.choice.id, activeTone)
        : model.choice;
      const desired = paint ? colorOverrides(paint, paint.bars ?? model.bars, activeTone) : {};
      const changed = reset
        ? await workspaceColors.reset(model, await previousOverrides(model))
        : await workspaceColors.apply(model, desired, !automatic);
      if (!automatic && paint) {
        const warning = themeWarning(desired, themeOverrides(vscode.workspace, activeTone));
        if (warning) void vscode.window.showWarningMessage(`${displayName}: ${warning}`);
      }
      await preview.refresh();
      return changed;
    });
    writes = run.catch(() => {});
    return run;
  };
  const applySaved = paint => schedule({ choice: {
    type: 'custom', id: paint.id, backgrounds: barBackgrounds(paint), foreground: paint.foreground,
    ...(paint.bars !== undefined && { bars: paint.bars }),
  } });
  const applyPalette = async id => {
    if (Object.hasOwn(PALETTES, id)) return schedule({ choice: { type: 'palette', id } });
    const custom = (await paletteStore.list()).find(item => item.id === id);
    if (!custom) throw new Error('This palette is not available.');
    return applySaved(custom);
  };
  async function applyCustom(palette) {
    try {
      await applySaved(palette);
      return { id: palette.id };
    } catch (error) {
      return { id: palette.id, error: `Palette saved, but could not be applied. ${error?.message ?? error}` };
    }
  }

  async function choosePalette() {
    ensureWorkspace();
    await writes;
    const current = state().choice?.id;
    const previewItem = { label: PREVIEW_LABEL, description: 'Open the palette preview' };
    const separator = label => ({ label, kind: vscode.QuickPickItemKind.Separator });
    const custom = [];
    const builtin = [];
    const saved = await paletteStore.list();
    for (const paint of paletteList(toneOf(), saved)) {
      const titleColor = barBackgrounds(paint).title;
      const item = {
        id: paint.id, label: paint.label, description: paint.id === current ? 'current' : undefined,
        iconPath: swatchIcon(titleColor, paint.foreground),
      };
      (paint.custom ? custom : builtin).push(item);
    }
    const pick = await vscode.window.showQuickPick([
      previewItem,
      ...(custom.length ? [separator('Custom Palettes'), ...custom] : []),
      separator('Built-in Palettes'), ...builtin,
    ], { placeHolder: 'Choose a color for this workspace', matchOnDescription: true });
    if (pick === previewItem) return preview.open();
    if (pick?.id) {
      await applyPalette(pick.id);
      preview.dispose();
    }
  }

  const preview = createPalettePreview(vscode, {
    extensionUri: context.extensionUri,
    onError: report,
    getModel: async () => {
      const saved = await paletteStore.list();
      const { choice, bars } = state();
      const tone = toneOf();
      const targets = migrateBars(bars);
      const current = choice?.type === 'palette' ? paletteColors(choice.id, tone) : choice;
      const backgrounds = barBackgrounds(current ?? { background: '#36558c' });
      const selected = choice?.type === 'custom' && !saved.some(palette => palette.id === choice.id)
        ? 'custom' : choice?.id;
      return {
        selected,
        tone,
        themeOverrides: themeOverrides(vscode.workspace, tone),
        custom: { backgrounds, foreground: current?.foreground ?? readableText(backgrounds.title), name: defaultName(namesFor(saved)) },
        bars: choice?.bars ?? targets,
        options: paletteList(tone, saved).map(colors => {
          const paletteBars = colors.bars ?? targets;
          return {
            id: colors.id, label: colors.label, custom: colors.custom === true,
            swatches: swatchesFor(colors), foreground: colors.foreground, bars: paletteBars,
            overrides: colorOverrides(colors, paletteBars, tone),
          };
        }),
      };
    },
    apply: applyPalette,
    deleteCustom: async id => {
      if (typeof id !== 'string') return false;
      const palette = (await paletteStore.list()).find(item => item.id === id);
      if (!palette) return false;
      const confirmation = await vscode.window.showWarningMessage(
        `Delete palette "${palette.label}"?`,
        { modal: true, detail: 'This removes it from your VS Code profile. Colors already applied to workspaces will stay unchanged.' },
        'Delete',
      );
      if (confirmation !== 'Delete') return false;
      return paletteStore.update(saved => {
        const next = saved.filter(item => item.id !== id);
        return next.length === saved.length ? { result: true } : { next, result: true };
      });
    },
    saveCustom: async ({ editId, name, backgrounds, foreground, bars }) => {
      ensureWorkspace();
      const result = await paletteStore.update(saved => {
        const original = typeof editId === 'string' ? saved.find(item => item.id === editId) : undefined;
        if (editId !== undefined && !original) return { result: { error: 'This saved custom palette is no longer available.' } };
        const names = namesFor(original ? saved.filter(item => item.id !== editId) : saved);
        const label = name || original?.label || defaultName(names);
        if (names.has(label.toLowerCase())) return { result: { error: 'That palette name is already in use.' } };
        const activeBars = bars ?? original?.bars;
        const palette = {
          id: original?.id ?? `custom-${randomUUID()}`, label, backgrounds, foreground,
          ...(activeBars !== undefined && { bars: activeBars }),
        };
        const next = original ? saved.map(item => item.id === editId ? palette : item) : [...saved, palette];
        return { next, result: { palette } };
      });
      return result.error ? result : applyCustom(result.palette);
    },
    retryCustom: async id => {
      const palette = (await paletteStore.list()).find(item => item.id === id);
      return palette ? applyCustom(palette) : { error: 'This saved custom palette is no longer available.' };
    },
  });

  const command = (id, handler) => vscode.commands.registerCommand(`windowColor.${id}`, async () => {
    try { await handler(); }
    catch (error) { void report(error); }
  });

  context.subscriptions.push(
    preview,
    command('pickPalette', choosePalette),
    command('selectBars', async () => {
      ensureWorkspace();
      await writes;
      const current = state();
      const selected = current.choice?.bars ?? migrateBars(current.bars);
      const picks = await vscode.window.showQuickPick(
        BARS.map(bar => ({ ...bar, picked: selected.includes(bar.id) })),
        { canPickMany: true, placeHolder: 'Select the bars to color; no selection pauses coloring' },
      );
      if (picks === undefined) return;
      await writes;
      const { choice } = state();
      const bars = picks.map(bar => bar.id);
      // Override the applied custom choice locally without changing the saved palette or workspace defaults.
      await schedule(choice?.bars === undefined ? { bars } : { choice: { ...choice, bars } });
    }),
    command('reset', async () => {
      const changed = await schedule({ choice: undefined }, { reset: true });
      vscode.window.showInformationMessage(`${displayName}: ${changed ? 'workspace colors reset.' : 'no unchanged palette colors to reset.'}`);
    }),
    vscode.window.onDidChangeActiveColorTheme(theme => schedule({}, { automatic: true, tone: toneOf(theme) }).catch(report)),
    vscode.workspace.onDidChangeConfiguration(event => {
      if (event.affectsConfiguration('workbench.colorCustomizations')) void preview.refresh();
    }),
  );

  void schedule({}, { automatic: true }).catch(report);
}

module.exports = { activate };
