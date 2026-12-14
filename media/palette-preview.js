'use strict';

(() => {
  const vscode = acquireVsCodeApi();
  const { BARS, normalizeHex: readHex, contrast, barBackgrounds, colorOverrides, themeWarning } = globalThis.windowColorUtils;
  const el = id => document.getElementById(id);
  const palettes = el('palettes');
  const builtinSection = el('preview-builtin');
  const builtinHeading = el('preview-builtin-heading');
  const builtinList = el('preview-builtin-list');
  const apply = el('apply');
  const add = el('add-palette');
  const editor = el('custom-colors');
  const save = el('save-palette');
  const editButtons = new Map();
  const barNames = Object.fromEntries(BARS.map(({ id, label }) => [id, label]));
  const barIds = Object.keys(barNames);
  const barChecks = Object.fromEntries(barIds.map(id => [id, el(`active-${id}`)]));
  const backgroundInputs = Object.fromEntries(barIds.map(id => [id, el(`custom-${id}`)]));
  const backgroundPickers = Object.fromEntries(barIds.map(id => [id, el(`${id}-picker`)]));
  const foregroundInput = el('custom-foreground');
  const sync = el('sync-backgrounds');
  const nameInput = el('custom-name');
  const foregroundPicker = el('foreground-picker');
  const saved = vscode.getState();
  builtinSection.open = saved?.builtinOpen !== false;
  let options = [];
  let bars = [];
  let tone = 'dark';
  let themed = {};
  let selected = saved?.selected;
  let defaults;
  let editing = false;
  let editId;
  let retryId;
  let lastResultId = saved?.lastResultId;
  let busy = false;
  let editorError = '';

  function setBusy(value) {
    busy = value;
    if (busy) apply.disabled = add.disabled = save.disabled = true;
    el('cancel').disabled = el('cancel-draft').disabled = busy;
    el('active-bars-fields').disabled = el('color-fields').disabled = nameInput.disabled = busy;
  }

  function swatchGroup(option) {
    const swatches = document.createElement('span');
    swatches.className = 'swatches';
    swatches.setAttribute('aria-hidden', 'true');
    for (const [index, color] of option.swatches.entries()) {
      const swatch = document.createElement('span');
      swatch.className = 'swatch';
      swatch.style.backgroundColor = color;
      const label = option.custom ? barNames[barIds[index]] : 'Title Color';
      swatch.title = `${label} · ${color.toUpperCase()}`;
      swatches.append(swatch);
    }
    return swatches;
  }

  function barBadges(activeBars, showAll = false) {
    const group = document.createElement('span');
    group.className = 'bar-badges';
    const appendBadge = (label, variant) => {
      const badge = document.createElement('span');
      badge.className = variant ? `bar-badge bar-badge--${variant}` : 'bar-badge';
      badge.textContent = label;
      group.append(badge);
    };
    for (const id of barIds) {
      const active = activeBars.includes(id);
      if (showAll || active) appendBadge(barNames[id], active ? undefined : 'inactive');
    }
    if (!group.children.length) appendBadge('No active bars', 'empty');
    return group;
  }

  function paletteAction(className, title, onClick) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = className;
    button.title = title;
    button.setAttribute('aria-label', title);
    button.addEventListener('click', onClick);
    return button;
  }

  function pencilIcon() {
    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('viewBox', '0 0 16 16');
    svg.setAttribute('width', '14');
    svg.setAttribute('height', '14');
    svg.setAttribute('aria-hidden', 'true');
    const path = document.createElementNS(ns, 'path');
    path.setAttribute('d', 'M3 10.5 10.6 2.9a1.4 1.4 0 0 1 2 0l.5.5a1.4 1.4 0 0 1 0 2L5.5 13H3z M9.5 4l2.5 2.5');
    path.setAttribute('fill', 'none');
    path.setAttribute('stroke', 'currentColor');
    path.setAttribute('stroke-linejoin', 'round');
    path.setAttribute('stroke-width', '1.25');
    svg.append(path);
    return svg;
  }

  function syncChoice(radio, available) {
    radio.disabled = !available;
    radio.checked = available && radio.value === selected;
  }

  function renderPalettes() {
    const focused = document.activeElement;
    const hadFocus = focused !== add && focused !== builtinHeading && palettes.contains(focused);
    const custom = [];
    const builtin = [];
    let checkedRadio;
    editButtons.clear();
    for (const option of options) {
      const label = document.createElement('label');
      label.className = option.custom ? 'palette-choice custom-palette-choice' : 'palette-choice builtin-palette-choice';
      const radio = document.createElement('input');
      radio.type = 'radio';
      radio.name = 'palette';
      radio.value = option.id;
      syncChoice(radio, option.custom || builtinSection.open);
      if (radio.checked) checkedRadio = radio;
      const name = document.createElement('span');
      name.className = 'palette-name';
      name.textContent = option.label;
      const colors = swatchGroup(option);
      if (option.custom) {
        const row = document.createElement('li');
        row.className = 'custom-palette-row';
        name.title = option.label;
        const activeBars = option.bars ?? bars;
        const badges = barBadges(activeBars, true);
        const activeLabels = barIds.filter(id => activeBars.includes(id)).map(id => barNames[id]);
        radio.setAttribute('aria-label', `${option.label}, ${activeLabels.length ? `active bars: ${activeLabels.join(', ')}` : 'no active bars'}`);
        badges.setAttribute('aria-hidden', 'true');
        const summary = document.createElement('span');
        summary.className = 'palette-summary';
        summary.append(name, badges);
        label.append(radio, colors, summary);
        const actions = document.createElement('div');
        actions.className = 'palette-row-actions';
        const edit = paletteAction('edit-palette', `Edit palette ${option.label}`, () => openDraft(option, true));
        edit.append(pencilIcon());
        editButtons.set(option.id, edit);
        const remove = paletteAction('delete-palette', `Delete palette ${option.label}`, () => {
          if (busy) return;
          setBusy(true);
          vscode.postMessage({ type: 'deletePalette', id: option.id });
        });
        remove.textContent = '×';
        actions.append(edit, remove);
        row.append(label, actions);
        custom.push(row);
      } else {
        label.append(radio, colors, name);
        builtin.push(label);
      }
    }
    el('preview-custom-list').replaceChildren(...custom);
    builtinList.replaceChildren(...builtin);
    el('preview-builtin-count').textContent = `(${builtin.length})`;
    el('custom-empty').hidden = custom.length > 0;
    if (hadFocus) (checkedRadio ?? (builtinSection.open ? add : builtinHeading)).focus();
    return checkedRadio;
  }

  function backgroundValues(read = value => value) {
    return Object.fromEntries(barIds.map(id => [id, read(backgroundInputs[id].value)]));
  }

  function draftBars() {
    return barIds.filter(id => barChecks[id].checked);
  }

  function storeState() {
    if (!defaults) return;
    const state = { selected, builtinOpen: builtinSection.open, ...(lastResultId && { lastResultId }) };
    if (editing) {
      state.draft = { editId, retryId, error: editorError, bars: draftBars(), backgrounds: backgroundValues(), sync: sync.checked, foreground: foregroundInput.value, name: nameInput.value };
    }
    vscode.setState(state);
  }

  function customColors() {
    const backgrounds = sync.checked
      ? { title: readHex(backgroundInputs.title.value) }
      : backgroundValues(readHex);
    return { backgrounds, foreground: readHex(foregroundInput.value), sync: sync.checked };
  }

  function updateSyncFields() {
    const label = sync.checked ? 'Shared Color' : barNames.title;
    el('title-color-label').textContent = label;
    backgroundInputs.title.setAttribute('aria-label', `${label} (HEX)`);
    backgroundPickers.title.setAttribute('aria-label', `${label} picker`);
    for (const id of barIds.slice(1)) {
      el(`${id}-color-row`).hidden = sync.checked;
      backgroundInputs[id].disabled = backgroundPickers[id].disabled = sync.checked;
    }
  }

  function updateColorHints(activeBars) {
    const activeHint = el('active-bars-hint');
    const syncHint = el('sync-hint');
    activeHint.hidden = activeBars.length > 0;
    activeHint.textContent = activeHint.hidden ? '' : 'No active bars.';
    syncHint.hidden = !sync.checked || !activeBars.length;
    syncHint.textContent = syncHint.hidden ? '' : `Applies to: ${activeBars.map(id => barNames[id]).join(', ')}`;
  }

  function loadDraft(draft = {}) {
    const activeBars = draft.bars ?? bars;
    for (const id of barIds) {
      const fallback = defaults.backgrounds[id];
      backgroundInputs[id].value = draft.backgrounds?.[id] ?? fallback;
      backgroundPickers[id].value = readHex(backgroundInputs[id].value) ?? fallback;
      barChecks[id].checked = activeBars.includes(id);
    }
    foregroundInput.value = draft.foreground ?? defaults.foreground;
    foregroundPicker.value = readHex(foregroundInput.value) ?? defaults.foreground;
    nameInput.value = draft.name ?? '';
    sync.checked = draft.sync ?? true;
    retryId = draft.retryId;
    editorError = draft.error ?? '';
    updateSyncFields();
  }

  function showEditor(value) {
    editing = value;
    palettes.hidden = el('palette-actions').hidden = editing;
    editor.hidden = !editing;
    el('editor-heading').textContent = editId ? 'Edit Custom Palette' : 'New Custom Palette';
    add.setAttribute('aria-expanded', String(editing));
  }

  function loadOption(option, editExisting) {
    editId = editExisting ? option.id : undefined;
    const backgrounds = option && Object.fromEntries(barIds.map((id, index) => [id, option.swatches[index] ?? option.swatches[0]]));
    loadDraft({
      backgrounds,
      bars: option?.bars,
      foreground: option?.foreground,
      name: editExisting ? option.label : '',
      sync: !editExisting || Object.values(backgrounds).every(color => color === backgrounds.title),
    });
  }

  function openDraft(option, editExisting = false) {
    if (busy || !defaults || editing) return;
    loadOption(option, editExisting);
    showEditor(true);
    paint();
    window.scrollTo(0, 0);
    backgroundInputs.title.focus();
    backgroundInputs.title.select();
  }

  function showWarning(id, message) {
    const item = el(id);
    item.hidden = !message;
    if (item.textContent !== message) item.textContent = message;
  }

  function paint() {
    if (!defaults) return;
    const option = options.find(item => item.id === selected);
    const colors = editing ? customColors() : selected === 'custom' ? defaults : undefined;
    const activeBars = editing ? draftBars() : option?.bars ?? bars;
    const valid = !editing || Boolean(colors.foreground && Object.values(colors.backgrounds).every(Boolean));
    const paintColors = colors?.sync ? { background: colors.backgrounds.title, foreground: colors.foreground } : colors;
    const desired = valid && paintColors ? colorOverrides(paintColors, activeBars, tone) : editing ? {} : option?.overrides ?? {};
    showWarning('theme-warning', themeWarning(desired, themed));
    apply.disabled = busy || editing || !option;
    add.disabled = busy;
    save.disabled = busy || !editing || !valid;
    save.textContent = busy && editing ? (retryId ? 'Applying…' : 'Saving…') : retryId ? 'Retry Apply' : 'Save & Apply';
    if (editing) {
      nameInput.placeholder = options.find(item => item.id === editId)?.label ?? defaults.name;
      updateColorHints(activeBars);
      for (const id of barIds) {
        const visible = id === 'title' || !sync.checked;
        backgroundInputs[id].setAttribute('aria-invalid', String(visible && !colors.backgrounds[id]));
        if (colors.backgrounds[id]) backgroundPickers[id].value = colors.backgrounds[id];
      }
      foregroundInput.setAttribute('aria-invalid', String(!colors.foreground));
      if (colors.foreground) foregroundPicker.value = colors.foreground;
      const backgrounds = barBackgrounds(paintColors);
      const lowContrast = activeBars.filter(id => colors.foreground && backgrounds[id] && contrast(colors.foreground, backgrounds[id]) < 4.5);
      showWarning('contrast-warning', lowContrast.length ? `Low contrast for text and icons: ${lowContrast.map(id => barNames[id]).join(', ')}.` : '');
      el('custom-hint').textContent = editorError || (valid ? '' : 'Enter a 3- or 6-digit HEX color in each visible color field.');
      el('selection').textContent = `Draft · ${nameInput.value.trim() || nameInput.placeholder}`;
    } else {
      el('selection').textContent = option?.label ?? (colors ? 'Current workspace colors' : '');
    }
    storeState();
    const showBadges = editing || option?.custom || selected === 'custom';
    el('preview-active-bars').hidden = !showBadges;
    el('preview-bar-badges').replaceChildren(...(showBadges ? [barBadges(activeBars)] : []));
    for (const [bar, background, foreground] of [
      ['title', 'titleBar.activeBackground', 'titleBar.activeForeground'],
      ['activity', 'activityBar.background', 'activityBar.foreground'],
      ['status', 'statusBar.background', 'statusBar.foreground'],
    ]) {
      const item = el(`${bar}-bar`);
      const active = activeBars.includes(bar);
      const source = colors?.sync ? 'title' : bar;
      // Pickers keep the last valid draft colors while a HEX field is being edited.
      const backgroundColor = editing ? backgroundPickers[source].value : colors?.backgrounds[source] ?? option?.overrides[background];
      const textColor = editing ? foregroundPicker.value : colors?.foreground ?? option?.overrides[foreground];
      item.dataset.colored = String(active);
      item.style.backgroundColor = active ? backgroundColor ?? '' : '';
      item.style.color = active ? textColor ?? '' : '';
    }
  }

  window.addEventListener('message', ({ data }) => {
    const type = data?.type;
    if (!['preview', 'saveFinished', 'saveIncomplete', 'applyFailed', 'deleteFinished'].includes(type)) return;
    const replayed = data.resultId && data.resultId === lastResultId;
    const finished = !replayed && type === 'saveFinished';
    const hasModel = Array.isArray(data.options);
    if (hasModel) {
      const first = !defaults;
      defaults = data.custom;
      options = data.options;
      bars = data.bars;
      tone = data.tone ?? 'dark';
      themed = data.themeOverrides ?? {};
      if (first && !finished) {
        if (saved?.draft) {
          editId = saved.draft.editId;
          loadDraft(saved.draft);
        }
        showEditor(Boolean(saved?.draft));
      }
    }
    if (!defaults) return;
    if (finished) {
      selected = data.selected;
      editId = retryId = undefined;
      editorError = '';
      el('custom-hint').textContent = '';
      el('palette-error').textContent = '';
      showEditor(false);
      setBusy(false);
    } else if (!replayed && type === 'saveIncomplete') {
      const palette = options.find(option => option.id === data.savedId);
      if (!editing && palette) loadOption(palette, true);
      editId = retryId = data.savedId;
      editorError = data.error;
      showEditor(true);
      setBusy(false);
    } else if (!replayed && (type === 'applyFailed' || type === 'deleteFinished')) {
      setBusy(false);
      if (type === 'applyFailed') {
        if (editing) editorError = data.error || 'Could not save the palette.';
        else el('palette-error').textContent = data.error || 'Could not apply the palette.';
      }
    }
    let checkedRadio;
    if (hasModel || finished) {
      if (hasModel) {
        selected = [selected, data.selected, options[0]?.id]
          .find(id => id === 'custom' ? data.selected === 'custom' : options.some(option => option.id === id));
      }
      checkedRadio = renderPalettes();
    }
    if (data.resultId) lastResultId = data.resultId;
    paint();
    if (finished) (checkedRadio ?? add).focus();
    if (data.resultId) {
      // Acknowledge only after the resulting UI state is persisted for a recreated view.
      vscode.postMessage({ type: 'saveReceived', resultId: data.resultId });
      if (!hasModel) vscode.postMessage({ type: 'ready' });
    }
  });

  builtinSection.addEventListener('toggle', () => {
    // Don't leave a hidden radio checked: keyboard users still need to reach the visible choices.
    for (const label of builtinList.children) syncChoice(label.children[0], builtinSection.open);
    storeState();
  });
  palettes.addEventListener('change', ({ target }) => {
    selected = target.value;
    el('palette-error').textContent = '';
    paint();
  });
  add.addEventListener('click', () => openDraft(options.find(item => item.id === selected)));
  el('cancel-draft').addEventListener('click', () => {
    if (busy || !editing) return;
    const returnFocus = editButtons.get(editId) ?? add;
    editId = retryId = undefined;
    showEditor(false);
    paint();
    returnFocus.focus();
  });
  const editDraft = () => { retryId = undefined; editorError = ''; paint(); };
  sync.addEventListener('change', () => { updateSyncFields(); editDraft(); });
  for (const id of barIds) {
    barChecks[id].addEventListener('change', editDraft);
    backgroundInputs[id].addEventListener('input', editDraft);
    backgroundPickers[id].addEventListener('input', () => { backgroundInputs[id].value = backgroundPickers[id].value; editDraft(); });
  }
  foregroundInput.addEventListener('input', editDraft);
  nameInput.addEventListener('input', editDraft);
  foregroundPicker.addEventListener('input', () => { foregroundInput.value = foregroundPicker.value; editDraft(); });
  editor.addEventListener('submit', event => {
    event.preventDefault();
    if (busy || !editing || save.disabled) return;
    setBusy(true);
    paint();
    vscode.postMessage(retryId ? { type: 'retryApply', id: retryId }
      : { type: 'apply', id: 'custom', ...(editId && { editId }), ...customColors(), bars: draftBars(), name: nameInput.value });
  });
  apply.addEventListener('click', () => {
    if (busy || editing || apply.disabled) return;
    el('palette-error').textContent = '';
    setBusy(true);
    vscode.postMessage({ type: 'apply', id: selected });
  });
  el('cancel').addEventListener('click', () => vscode.postMessage({ type: 'cancel' }));
  vscode.postMessage({ type: 'ready' });
})();
