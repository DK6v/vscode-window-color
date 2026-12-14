'use strict';

const { randomUUID } = require('node:crypto');
const { displayName } = require('../package.json');
const { BARS, barBackgrounds, normalizeHex } = require('./colors');

const colorField = (id, label) => `
  <div id="${id}-color-row" class="color-row">
    <label id="${id}-color-label" for="custom-${id}">${label}</label>
    <div class="color-control">
      <input id="${id}-picker" type="color" aria-label="${label} picker">
      <input id="custom-${id}" type="text" aria-label="${label} (HEX)" maxlength="7" spellcheck="false" autocomplete="off" aria-describedby="${id === 'title' ? 'sync-hint ' : id === 'foreground' ? 'contrast-warning ' : ''}custom-hint">
    </div>
  </div>`;
const secondaryFields = BARS.filter(({ id }) => id !== 'title').map(({ id, label }) => colorField(id, label)).join('');
const activeBarFields = BARS.map(({ id, label }) => `
              <label class="editor-check"><input id="active-${id}" type="checkbox"> ${label}</label>`).join('');

function readCustomDraft(message) {
  const hex = value => typeof value === 'string' ? normalizeHex(value) : undefined;
  const backgrounds = message.sync === true
    ? barBackgrounds({ background: hex(message.backgrounds?.title) })
    : Object.fromEntries(BARS.map(({ id }) => [id, hex(message.backgrounds?.[id])]));
  const foreground = hex(message.foreground);
  const name = typeof message.name === 'string' ? message.name.trim() : '';
  if (!Object.values(backgrounds).every(Boolean) || !foreground || name.length > 60 || /[\x00-\x1f]/.test(name)) {
    return { error: 'Check the HEX colors and palette name.' };
  }
  const draft = { backgrounds, foreground, name, editId: message.editId };
  if (message.bars !== undefined) {
    if (!Array.isArray(message.bars) || !message.bars.every(id => BARS.some(bar => bar.id === id))) {
      return { error: 'Choose valid bars for the palette.' };
    }
    draft.bars = BARS.filter(({ id }) => message.bars.includes(id)).map(({ id }) => id);
  }
  return { draft };
}

function createPalettePreview(vscode, { extensionUri, getModel, apply, deleteCustom, saveCustom, retryCustom, onError }) {
  let panel;
  let refreshVersion = 0;

  async function refresh() {
    const view = panel;
    if (!view) return;
    const version = ++refreshVersion;
    try {
      const model = await getModel();
      if (panel === view && refreshVersion === version) await view.webview.postMessage({ type: 'preview', ...model });
    } catch (error) { onError(error); }
  }

  function open() {
    if (panel) {
      panel.reveal();
      return refresh();
    }
    const media = vscode.Uri.joinPath(extensionUri, 'media');
    const view = vscode.window.createWebviewPanel('windowColor.palettePreview', `${displayName}: Preview`, vscode.ViewColumn.Active, {
      enableScripts: true, localResourceRoots: [media],
    });
    panel = view;
    let busy = false;
    let pendingResult;
    let retryId;
    async function postResult() {
      const result = pendingResult;
      ++refreshVersion;
      let model;
      try { model = await getModel(); }
      catch (error) { onError(error); }
      if (panel === view && pendingResult === result) await view.webview.postMessage({ ...model, ...result });
    }
    const messages = view.webview.onDidReceiveMessage(async message => {
      if (!message || panel !== view) return;
      if (message.type === 'ready') return pendingResult ? postResult().catch(onError) : refresh();
      if (message.type === 'saveReceived') {
        if (pendingResult?.resultId === message.resultId) pendingResult = undefined;
        return;
      }
      if (busy) return;
      if (message.type === 'cancel') return view.dispose();
      if (message.type === 'deletePalette') {
        busy = true;
        try {
          if (await deleteCustom(message.id) && panel === view) await refresh();
        } catch (error) {
          onError(error);
        } finally {
          busy = false;
          if (panel === view) await view.webview.postMessage({ type: 'deleteFinished' });
        }
        return;
      }
      const retry = message.type === 'retryApply';
      if (message.type !== 'apply' && !retry) return;
      if (retry || message.id === 'custom') {
        // postMessage(true) means sent, not received. Don't repeat an unacknowledged save.
        if (pendingResult) return postResult().catch(onError);
        busy = true;
        let result;
        try {
          if (retry) {
            result = retryId && message.id === retryId ? await retryCustom(retryId) : { error: 'There is no saved palette waiting to be applied.' };
          } else {
            const { draft, error } = readCustomDraft(message);
            result = error ? { error } : await saveCustom(draft);
          }
        } catch (error) {
          onError(error);
          result = { error: retry ? 'Could not apply the saved palette.' : 'Could not save the palette.' };
        }
        busy = false;
        retryId = result.error ? result.id ?? (retry ? retryId : undefined) : undefined;
        const outcome = result.error
          ? { type: result.id ? 'saveIncomplete' : 'applyFailed', savedId: result.id, error: result.error }
          : { type: 'saveFinished', selected: result.id };
        pendingResult = { ...outcome, resultId: randomUUID() };
        if (panel === view) await postResult().catch(onError);
        return;
      }
      busy = true;
      try {
        if (typeof message.id !== 'string' || !(await getModel()).options.some(option => option.id === message.id)) {
          busy = false;
          if (panel === view) await view.webview.postMessage({ type: 'applyFailed', error: 'This palette is not available.' });
          return;
        }
        if (panel !== view) return;
        await apply(message.id);
        if (panel === view) view.dispose();
      } catch (error) {
        busy = false;
        onError(error);
        if (panel === view) await view.webview.postMessage({ type: 'applyFailed' });
      }
    });
    view.onDidDispose(() => {
      messages.dispose();
      if (panel === view) panel = undefined;
    });

    const uri = file => view.webview.asWebviewUri(vscode.Uri.joinPath(media, file));
    const nonce = randomUUID();
    view.webview.html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${view.webview.cspSource}; script-src 'nonce-${nonce}'; form-action 'none';">
  <link rel="stylesheet" href="${uri('palette-preview.css')}">
  <title>${displayName}: Preview</title>
</head>
<body>
  <main>
    <h1>Palette Preview</h1>
    <section id="preview-view" aria-label="Palette preview">
      <section id="preview" aria-label="Window preview">
        <div id="title-bar" class="preview-bar">Workspace</div>
        <div class="window-body"><div id="activity-bar" class="preview-bar" aria-hidden="true">▤<br>⌕<br>⑂</div><div class="editor">Editor</div></div>
        <div id="status-bar" class="preview-bar"><span>⑂ main</span><span>Ln 1, Col 1</span></div>
      </section>
      <div class="preview-caption">
        <p id="selection" role="status"></p>
        <div id="preview-active-bars" class="preview-active-bars" hidden>
          <span class="muted">Active Bars:</span><span id="preview-bar-badges"></span>
        </div>
      </div>
      <p id="theme-warning" class="warning-message" role="status" hidden></p>
      <div id="palettes" class="card" aria-label="Palettes">
        <details id="preview-builtin" open>
          <summary id="preview-builtin-heading" class="builtin-heading">
            <h2>Built-in Palettes <span id="preview-builtin-count" class="muted"></span></h2>
          </summary>
          <div id="preview-builtin-list" class="palette-options"></div>
        </details>
        <section id="preview-custom-section" aria-labelledby="preview-custom-heading">
          <div class="section-header">
            <h2 id="preview-custom-heading">Custom Palettes</h2>
            <button id="add-palette" type="button" class="secondary" aria-controls="custom-colors" aria-expanded="false" disabled><span aria-hidden="true">+</span> Add Palette</button>
          </div>
          <p id="custom-empty" class="muted" hidden>No custom palettes yet.</p>
          <ul id="preview-custom-list" class="custom-palette-list"></ul>
        </section>
        <p id="palette-error" class="validation-message" role="status"></p>
      </div>
      <div id="palette-actions" class="actions">
        <button id="apply" type="button" disabled>Apply Palette</button>
        <button id="cancel" class="secondary" type="button">Cancel</button>
      </div>
      <form id="custom-colors" class="card" aria-labelledby="editor-heading" hidden novalidate>
        <h2 id="editor-heading">New Custom Palette</h2>
        <fieldset id="active-bars-fields" class="editor-fields" aria-describedby="active-bars-hint">
          <legend>Active Bars</legend>
          <div class="active-bar-options">${activeBarFields}
          </div>
          <p id="active-bars-hint" class="muted" role="status" hidden></p>
        </fieldset>
        <fieldset id="color-fields" class="editor-fields">
          <legend>Colors</legend>
          <label class="editor-check"><input id="sync-backgrounds" type="checkbox" aria-describedby="sync-hint" checked> Sync panel colors</label>
          <p id="sync-hint" class="muted" hidden></p>
          <div class="color-inputs">
            ${colorField('title', 'Shared Color')}
            ${secondaryFields}
            ${colorField('foreground', 'Text and icons')}
          </div>
          <p id="contrast-warning" class="warning-message" role="status" hidden></p>
        </fieldset>
        <div class="name-field">
          <label for="custom-name">Palette name <span class="muted">(optional)</span></label>
          <input id="custom-name" type="text" maxlength="60" placeholder="Custom 1" autocomplete="off" aria-describedby="custom-hint">
        </div>
        <p id="custom-hint" class="validation-message" role="status"></p>
        <div class="editor-actions">
          <button id="save-palette" type="submit" disabled>Save &amp; Apply</button>
          <button id="cancel-draft" class="secondary" type="button">Cancel</button>
        </div>
      </form>
    </section>
  </main>
  <script nonce="${nonce}" src="${uri('color-utils.js')}"></script>
  <script nonce="${nonce}" src="${uri('palette-preview.js')}"></script>
</body>
</html>`;
  }

  return { open, refresh, dispose: () => panel?.dispose() };
}

module.exports = { createPalettePreview };
