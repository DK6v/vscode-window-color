'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const { test } = require('node:test');
const vm = require('node:vm');

function previewModel(options, overrides) {
  return {
    type: 'preview', bars: ['title', 'activity', 'status'],
    custom: { backgrounds: { title: '#123456', activity: '#334455', status: '#778899' }, foreground: '#ffffff', name: 'Custom 1' },
    options, ...overrides,
  };
}

function loadPanel(options, state, initialModel) {
  const posts = [];
  const events = new Map();
  const elements = new Map();
  let focused;
  const element = tagName => ({
    tagName, value: '', style: {}, dataset: {}, attributes: {}, children: [],
    addEventListener(type, listener) { this[type] = listener; },
    setAttribute(name, value) { this.attributes[name] = value; },
    replaceChildren(...children) { this.children = children; },
    append(...children) { this.children.push(...children); },
    contains() { return false; },
    focus() { focused = this; },
    select() { this.textSelected = true; },
  });
  const get = id => {
    if (!elements.has(id)) elements.set(id, element());
    return elements.get(id);
  };
  vm.runInNewContext(fs.readFileSync(require.resolve('../media/palette-preview.js'), 'utf8'), {
    windowColorUtils: require('../media/color-utils'),
    acquireVsCodeApi: () => ({ getState: () => state, setState: value => { state = value; }, postMessage: message => posts.push(message) }),
    document: { getElementById: get, createElement: element, createElementNS: (_ns, tagName) => element(tagName), get activeElement() { return focused; } },
    window: { addEventListener: (type, listener) => events.set(type, listener), scrollTo() {} },
  });
  const receive = data => events.get('message')({ data });
  const show = (options, overrides) => receive(previewModel(options, overrides));
  const submit = () => {
    let prevented = false;
    get('custom-colors').submit({ preventDefault: () => { prevented = true; } });
    assert.equal(prevented, true);
  };
  show(options, initialModel);
  return { get, posts, receive, show, submit, focused: () => focused, state: () => state };
}

const brick = { id: 'brick', label: 'Brick', swatches: ['#782b21'], foreground: '#ffffff', overrides: { 'titleBar.activeBackground': '#782b21' } };
const custom = { id: 'custom-first', label: 'Custom 1', custom: true, swatches: ['#112233', '#223344', '#334455'], foreground: '#aaaaaa', overrides: {} };

test('custom rows put three color swatches before the palette name and bar badges', () => {
  const { get, posts } = loadPanel([custom, brick]);
  assert.equal(get('custom-empty').hidden, true);
  const [customRow] = get('preview-custom-list').children;
  const [builtinRow] = get('preview-builtin-list').children;
  const [label] = customRow.children;
  const [radio, group, summary] = label.children;
  const [name, badges] = summary.children;
  const [builtinRadio, builtinGroup] = builtinRow.children;
  assert.equal(customRow.tagName, 'li');
  assert.equal(radio.type, 'radio');
  assert.equal(radio.name, 'palette');
  assert.equal(radio.value, custom.id);
  assert.match(label.className, /\bpalette-choice\b/);
  assert.match(builtinRow.className, /\bpalette-choice\b/);
  assert.equal(group.className, 'swatches');
  assert.equal(name.textContent, custom.label);
  assert.deepEqual(badges.children.map(badge => badge.textContent), ['Title Bar', 'Activity Bar', 'Status Bar']);
  assert.deepEqual(group.children.map(swatch => swatch.style.backgroundColor), custom.swatches);
  assert.deepEqual(group.children.map(swatch => swatch.title), ['Title Bar · #112233', 'Activity Bar · #223344', 'Status Bar · #334455']);
  assert.equal(builtinRadio.type, 'radio');
  assert.equal(builtinRadio.name, radio.name);
  assert.equal(builtinRadio.value, brick.id);
  assert.equal(builtinRow.children.length, 3);
  assert.equal(builtinGroup.className, group.className);
  assert.equal(builtinGroup.children.length, 1);
  assert.equal(builtinGroup.children[0].className, 'swatch');
  assert.equal(builtinGroup.children[0].title, 'Title Color · #782B21');
  assert.ok(group.children.every(swatch => swatch.className === 'swatch'));
  assert.equal(get('selection').textContent, custom.label);
  get('palettes').change({ target: builtinRadio });
  assert.equal(get('selection').textContent, brick.label);
  assert.deepEqual(posts.map(message => message.type), ['ready']);

  get('cancel').click();
  assert.deepEqual(posts.map(message => message.type), ['ready', 'cancel']);
});

test('collapsing the built-in list retains the previewed palette and restores the disclosure state', () => {
  const options = [brick, custom];
  const { get, posts, show, state } = loadPanel(options);
  const details = get('preview-builtin');
  const choice = pane => pane('preview-builtin-list').children[0].children[0];
  assert.equal(details.open, true);
  assert.equal(get('preview-builtin-count').textContent, '(1)');
  assert.equal(choice(get).checked, true);

  details.open = false;
  details.toggle();
  assert.equal(state().builtinOpen, false);
  show(options);
  assert.equal(details.open, false);
  assert.equal(choice(get).disabled, true);
  assert.equal(choice(get).checked, false);
  assert.equal(state().selected, brick.id);
  assert.equal(get('selection').textContent, brick.label);
  assert.equal(get('apply').disabled, false);
  assert.equal(get('preview-custom-list').children[0].children[0].children[0].disabled, false);
  assert.deepEqual(posts.map(message => message.type), ['ready']);

  const restored = loadPanel(options, state());
  const disclosure = restored.get('preview-builtin');
  assert.equal(disclosure.open, false);
  assert.equal(choice(restored.get).disabled, true);
  disclosure.open = true;
  disclosure.toggle();
  assert.equal(choice(restored.get).disabled, false);
  assert.equal(choice(restored.get).checked, true);
  assert.equal(restored.state().builtinOpen, true);
});

test('custom rows show every bar, highlighting saved active bars while the window badges follow the draft', () => {
  const preset = { ...custom, bars: ['status', 'title'] };
  const { get, posts, show } = loadPanel([preset, brick]);
  const labels = badges => badges.map(badge => badge.textContent);
  const rowChoice = () => get('preview-custom-list').children[0].children[0];
  const rowBadges = () => rowChoice().children[2].children[1].children;
  const activeLabels = () => labels(rowBadges().filter(badge => badge.className === 'bar-badge'));
  const windowBadges = () => labels(get('preview-bar-badges').children[0].children);
  const windowSummary = get('preview-active-bars');
  const allLabels = ['Title Bar', 'Activity Bar', 'Status Bar'];

  assert.deepEqual(labels(rowBadges()), allLabels);
  assert.deepEqual(activeLabels(), ['Title Bar', 'Status Bar']);
  assert.equal(rowBadges()[1].className, 'bar-badge bar-badge--inactive');
  assert.equal(rowChoice().children[0].attributes['aria-label'], 'Custom 1, active bars: Title Bar, Status Bar');
  assert.equal(windowSummary.hidden, false);
  assert.deepEqual(windowBadges(), ['Title Bar', 'Status Bar']);

  get('palettes').change({ target: { value: brick.id } });
  assert.equal(windowSummary.hidden, true);
  const [edit] = get('preview-custom-list').children[0].children[1].children;
  edit.click();
  assert.deepEqual(windowBadges(), ['Title Bar', 'Status Bar']);
  get('active-title').checked = false;
  get('active-title').change();
  assert.deepEqual(windowBadges(), ['Status Bar']);
  get('active-status').checked = false;
  get('active-status').change();
  assert.deepEqual(windowBadges(), ['No active bars']);
  assert.deepEqual(labels(rowBadges()), allLabels);
  assert.deepEqual(activeLabels(), ['Title Bar', 'Status Bar']);
  assert.deepEqual(posts.map(message => message.type), ['ready']);

  get('cancel-draft').click();
  assert.equal(windowSummary.hidden, true);
  show([{ ...preset, bars: [] }, brick]);
  get('palettes').change({ target: { value: preset.id } });
  assert.deepEqual(labels(rowBadges()), allLabels);
  assert.ok(rowBadges().every(badge => badge.className === 'bar-badge bar-badge--inactive'));
  assert.equal(rowChoice().children[0].attributes['aria-label'], 'Custom 1, no active bars');
  assert.deepEqual(windowBadges(), ['No active bars']);

  show([custom, brick], { bars: ['activity'] });
  assert.deepEqual(labels(rowBadges()), allLabels);
  assert.deepEqual(activeLabels(), ['Activity Bar']);
});

test('Delete on a custom row requests removal only and waits for the result before allowing another action', () => {
  const { get, posts, receive, show } = loadPanel([custom, brick]);
  const list = get('preview-custom-list');
  const [row] = list.children;
  const [label, actions] = row.children;
  const [, remove] = actions.children;
  assert.equal(label.tagName, 'label');
  assert.equal(remove.tagName, 'button');
  assert.equal(remove.type, 'button');
  assert.equal(remove.className, 'delete-palette');
  assert.equal(remove.textContent, '×');
  assert.equal(remove.title, 'Delete palette Custom 1');
  assert.equal(remove.attributes['aria-label'], 'Delete palette Custom 1');

  remove.click();
  remove.click();
  const apply = get('apply');
  assert.equal(apply.disabled, true);
  apply.click();
  assert.deepEqual(posts.map(message => message.type), ['ready', 'deletePalette']);
  assert.equal(posts.at(-1).id, custom.id);

  receive({ type: 'deleteFinished' });
  assert.equal(apply.disabled, false);
  assert.equal(list.children[0], row);

  remove.click();
  show([brick]);
  receive({ type: 'deleteFinished' });
  assert.equal(list.children.length, 0);
  assert.equal(get('custom-empty').hidden, false);
  assert.equal(get('add-palette').disabled, false);
  assert.equal(apply.disabled, false);
});

test('Edit loads the saved palette and returns to its updated row after saving', () => {
  const preset = { ...custom, bars: ['activity', 'status'] };
  const { get, focused, posts, state } = loadPanel([brick, preset]);
  const [row] = get('preview-custom-list').children;
  const [edit] = row.children[1].children;
  assert.equal(edit.tagName, 'button');
  assert.equal(edit.type, 'button');
  assert.equal(edit.attributes['aria-label'], 'Edit palette Custom 1');
  assert.equal(edit.children[0].tagName, 'svg');

  edit.click();
  assert.equal(get('editor-heading').textContent, 'Edit Custom Palette');
  assert.equal(get('custom-colors').hidden, false);
  const title = get('custom-title');
  assert.equal(focused(), title);
  assert.equal(title.value, custom.swatches[0]);
  assert.equal(get('custom-activity').value, custom.swatches[1]);
  assert.equal(get('custom-status').value, custom.swatches[2]);
  assert.equal(get('custom-foreground').value, custom.foreground);
  assert.equal(get('custom-name').value, custom.label);
  assert.equal(get('sync-backgrounds').checked, false);
  assert.equal(get('status-color-row').hidden, false);
  assert.equal(get('active-title').checked, false);
  assert.equal(get('active-activity').checked, true);
  assert.equal(get('active-status').checked, true);
  assert.equal(get('title-bar').style.backgroundColor, '');
  title.value = '#abc';
  title.input();
  get('cancel-draft').click();
  assert.equal(get('custom-colors').hidden, true);
  assert.equal(get('title-bar').style.backgroundColor, brick.swatches[0]);
  assert.equal(focused(), edit);
  assert.deepEqual(posts.map(message => message.type), ['ready']);

  edit.click();
  assert.equal(title.value, custom.swatches[0]);
  title.value = '#afd';
  title.input();
  const restored = loadPanel([brick, preset], state());
  assert.equal(restored.get('editor-heading').textContent, 'Edit Custom Palette');
  const renamed = { ...preset, label: 'Evening', swatches: ['#aaffdd', ...custom.swatches.slice(1)] };
  restored.get('custom-name').value = renamed.label;
  restored.get('custom-name').input();
  restored.submit();
  assert.deepEqual(JSON.parse(JSON.stringify(restored.posts.at(-1))), {
    type: 'apply', id: 'custom', editId: custom.id, name: renamed.label, sync: false, bars: preset.bars,
    backgrounds: { title: '#aaffdd', activity: custom.swatches[1], status: custom.swatches[2] }, foreground: custom.foreground,
  });
  restored.receive(previewModel([brick, renamed], { type: 'saveFinished', selected: renamed.id }));
  assert.equal(restored.get('custom-colors').hidden, true);
  assert.equal(restored.get('palettes').hidden, false);
  const rows = restored.get('preview-custom-list').children;
  assert.equal(rows.length, 1);
  const [radio, , summary] = rows[0].children[0].children;
  assert.equal(radio.value, custom.id);
  assert.equal(radio.checked, true);
  assert.equal(summary.children[0].textContent, renamed.label);
  assert.equal(restored.state().draft, undefined);
});

test('Add Palette is available with no saved palettes, starts from the selection and cancels without saving', () => {
  const { get, posts, focused, state } = loadPanel([brick]);
  const add = get('add-palette');
  const editor = get('custom-colors');
  const title = get('custom-title');
  assert.equal(get('custom-empty').hidden, false);
  assert.equal(add.disabled, false);
  assert.equal(editor.hidden, true);

  add.click();
  assert.equal(editor.hidden, false);
  assert.equal(get('palettes').hidden, true);
  assert.equal(get('palette-actions').hidden, true);
  assert.equal(focused(), title);
  assert.equal(title.textSelected, true);
  assert.equal(title.value, brick.swatches[0]);
  title.value = '#abc';
  title.input();
  assert.equal(get('title-bar').style.backgroundColor, '#aabbcc');
  assert.equal(state().draft.backgrounds.title, '#abc');

  get('cancel-draft').click();
  assert.equal(editor.hidden, true);
  assert.equal(get('palettes').hidden, false);
  assert.equal(get('palette-actions').hidden, false);
  assert.equal(get('title-bar').style.backgroundColor, brick.swatches[0]);
  assert.equal(focused(), add);
  assert.equal(state().draft, undefined);
  add.click();
  assert.equal(title.value, brick.swatches[0]);
  assert.deepEqual(posts.map(message => message.type), ['ready']);
});

test('saving a new palette returns to the list with the saved row selected and focused', () => {
  const base = { ...brick, bars: ['title'] };
  const preset = { ...custom, bars: base.bars, swatches: Array(3).fill('#112233'), foreground: base.foreground, overrides: { 'titleBar.activeBackground': '#112233' } };
  const { get, posts, receive, show, submit, focused, state } = loadPanel([base]);
  get('preview-builtin').open = false;
  get('preview-builtin').toggle();
  get('add-palette').click();
  const title = get('custom-title');
  title.value = preset.swatches[0];
  title.input();
  submit();
  assert.equal(get('save-palette').textContent, 'Saving…');

  show([preset, base], { selected: preset.id });
  // The theme/workspace refresh during application is not a completion.
  assert.equal(get('custom-colors').hidden, false);
  assert.equal(get('palettes').hidden, true);
  assert.equal(get('save-palette').disabled, true);
  assert.equal(state().selected, base.id);
  assert.equal(state().draft.backgrounds.title, preset.swatches[0]);
  submit();
  assert.deepEqual(posts.map(message => message.type), ['ready', 'apply']);

  receive(previewModel([preset, base], { type: 'saveFinished', selected: preset.id }));
  const [radio] = get('preview-custom-list').children[0].children[0].children;
  assert.equal(get('custom-colors').hidden, true);
  assert.equal(get('palettes').hidden, false);
  assert.equal(get('palette-actions').hidden, false);
  assert.equal(get('add-palette').disabled, false);
  assert.equal(get('apply').disabled, false);
  assert.equal(get('save-palette').textContent, 'Save & Apply');
  assert.equal(get('title-bar').style.backgroundColor, preset.swatches[0]);
  assert.equal(radio.checked, true);
  assert.equal(focused(), radio);
  assert.equal(state().selected, preset.id);
  assert.equal(get('preview-builtin').open, false);
  assert.equal(state().builtinOpen, false);
  assert.equal(state().draft, undefined);
});

test('a partial save is acknowledged after storing the draft and can retry just the application', () => {
  const panel = loadPanel([brick]);
  panel.get('add-palette').click();
  panel.get('custom-name').value = custom.label;
  panel.submit();
  panel.receive(previewModel([custom, brick], { type: 'saveIncomplete', savedId: custom.id, resultId: 'partial', error: 'Palette saved, but could not be applied.' }));
  assert.equal(panel.get('custom-colors').hidden, false);
  assert.equal(panel.get('save-palette').textContent, 'Retry Apply');
  assert.equal(panel.get('custom-hint').textContent, 'Palette saved, but could not be applied.');
  assert.equal(panel.state().draft.editId, custom.id);
  assert.equal(panel.state().lastResultId, 'partial');
  assert.equal(panel.posts.at(-1).type, 'saveReceived');

  const reloaded = loadPanel([custom, brick], panel.state());
  reloaded.submit();
  assert.deepEqual(JSON.parse(JSON.stringify(reloaded.posts.at(-1))), { type: 'retryApply', id: custom.id });
  assert.equal(reloaded.get('save-palette').textContent, 'Applying…');
  reloaded.receive(previewModel([custom, brick], { type: 'saveFinished', selected: custom.id, resultId: 'success' }));
  assert.equal(reloaded.get('palettes').hidden, false);
  assert.equal(reloaded.state().selected, custom.id);
  assert.equal(reloaded.state().draft, undefined);
  assert.equal(reloaded.posts.at(-1).resultId, 'success');

  panel.get('custom-name').value = 'Renamed';
  panel.get('custom-name').input();
  assert.equal(panel.get('save-palette').textContent, 'Save & Apply');
  panel.submit();
  assert.equal(panel.posts.at(-1).editId, custom.id);
  assert.equal(panel.posts.at(-1).name, 'Renamed');
});

test('a replayed successful save is acknowledged without discarding a newer draft', () => {
  const first = loadPanel([brick]);
  const outcome = { type: 'saveFinished', selected: custom.id, resultId: 'completed' };
  first.receive(previewModel([custom, brick], outcome));
  first.get('add-palette').click();
  first.get('custom-name').value = 'Next palette';
  first.get('custom-name').input();
  const reopened = loadPanel([custom, brick], first.state(), outcome);
  assert.equal(reopened.get('custom-colors').hidden, false);
  assert.equal(reopened.get('custom-name').value, 'Next palette');
  assert.equal(reopened.state().draft.name, 'Next palette');
  assert.equal(reopened.posts.at(-1).type, 'saveReceived');
  assert.equal(reopened.posts.at(-1).resultId, outcome.resultId);
});

test('theme conflicts and low contrast are visible without blocking a valid draft', () => {
  const { get } = loadPanel([{ ...brick, bars: ['title'] }], undefined, { themeOverrides: { 'titleBar.activeBackground': '#444444' } });
  assert.match(get('theme-warning').textContent, /Theme-specific settings.*Title Bar/);
  get('add-palette').click();
  get('custom-foreground').value = brick.swatches[0];
  get('custom-foreground').input();
  assert.equal(get('contrast-warning').textContent, 'Low contrast for text and icons: Title Bar.');
  assert.equal(get('save-palette').disabled, false);
  get('active-title').checked = false;
  get('active-title').change();
  assert.equal(get('contrast-warning').hidden, true);
  assert.equal(get('theme-warning').hidden, true);
});

test('Active Bars updates only the selected panels in the draft preview, independently of Sync', () => {
  const { get, posts, submit } = loadPanel([{ ...brick, bars: ['activity'] }]);
  get('add-palette').click();
  const title = get('custom-title');
  const activity = get('active-activity');
  const status = get('active-status');
  assert.equal(get('active-title').checked, false);
  assert.equal(activity.checked, true);
  assert.equal(status.checked, false);
  assert.equal(get('active-bars-hint').hidden, true);
  assert.equal(get('sync-hint').textContent, 'Applies to: Activity Bar');

  title.value = '#abc';
  title.input();
  assert.equal(get('title-bar').style.backgroundColor, '');
  assert.equal(get('activity-bar').style.backgroundColor, '#aabbcc');
  assert.equal(get('status-bar').style.backgroundColor, '');
  status.checked = true;
  status.change();
  assert.equal(get('status-bar').style.backgroundColor, '#aabbcc');
  assert.equal(get('status-bar').dataset.colored, 'true');
  assert.equal(get('activity-color-row').hidden, true);
  assert.equal(get('sync-hint').textContent, 'Applies to: Activity Bar, Status Bar');

  activity.checked = status.checked = false;
  status.change();
  assert.equal(get('activity-bar').style.backgroundColor, '');
  assert.equal(get('status-bar').style.backgroundColor, '');
  assert.equal(get('status-bar').dataset.colored, 'false');
  assert.equal(get('active-bars-hint').hidden, false);
  assert.equal(get('active-bars-hint').textContent, 'No active bars.');
  assert.equal(get('sync-hint').hidden, true);
  assert.equal(get('sync-hint').textContent, '');
  assert.deepEqual(posts.map(message => message.type), ['ready']);
  submit();
  assert.deepEqual(JSON.parse(JSON.stringify(posts.at(-1).bars)), []);
});

test('Active Bars keeps updating the preview while a HEX field is incomplete', () => {
  const { get, posts } = loadPanel([{ ...brick, bars: ['title'] }]);
  get('add-palette').click();
  const title = get('custom-title');
  const titleBar = get('title-bar');
  const toggle = get('active-title');
  title.value = '#12';
  title.input();
  assert.equal(get('save-palette').disabled, true);
  assert.equal(titleBar.style.backgroundColor, brick.swatches[0]);

  toggle.checked = false;
  toggle.change();
  assert.equal(titleBar.dataset.colored, 'false');
  assert.equal(titleBar.style.backgroundColor, '');
  toggle.checked = true;
  toggle.change();
  assert.equal(titleBar.dataset.colored, 'true');
  assert.equal(titleBar.style.backgroundColor, brick.swatches[0]);
  assert.equal(get('save-palette').disabled, true);
  assert.deepEqual(posts.map(message => message.type), ['ready']);
});

test('a synced draft labels the shared color and shows which checked bars it applies to', () => {
  const preset = { ...custom, swatches: Array(3).fill('#267920'), bars: ['status'] };
  const { get } = loadPanel([preset]);
  const [edit] = get('preview-custom-list').children[0].children[1].children;
  edit.click();
  const label = get('title-color-label');
  const title = get('custom-title');
  const picker = get('title-picker');
  const hint = get('sync-hint');
  const sync = get('sync-backgrounds');
  assert.equal(label.textContent, 'Shared Color');
  assert.equal(title.attributes['aria-label'], 'Shared Color (HEX)');
  assert.equal(picker.attributes['aria-label'], 'Shared Color picker');
  assert.equal(hint.textContent, 'Applies to: Status Bar');

  sync.checked = false;
  sync.change();
  assert.equal(label.textContent, 'Title Bar');
  assert.equal(title.attributes['aria-label'], 'Title Bar (HEX)');
  assert.equal(picker.attributes['aria-label'], 'Title Bar picker');
  assert.equal(hint.hidden, true);
  assert.equal(get('status-color-row').hidden, false);
  assert.equal(get('active-title').checked, false);
  assert.equal(get('active-status').checked, true);

  sync.checked = true;
  sync.change();
  assert.equal(label.textContent, 'Shared Color');
  assert.equal(hint.hidden, false);
  assert.equal(hint.textContent, 'Applies to: Status Bar');
  assert.equal(title.value, preset.swatches[0]);
});

test('Sync starts on, previews the shared color on all three panels, and saves only that background', () => {
  const { get, posts, submit } = loadPanel([brick]);
  get('add-palette').click();
  const sync = get('sync-backgrounds');
  assert.equal(sync.checked, true);
  assert.equal(get('activity-color-row').hidden, true);
  assert.equal(get('status-color-row').hidden, true);
  assert.equal(get('sync-hint').hidden, false);
  assert.equal(get('sync-hint').textContent, 'Applies to: Title Bar, Activity Bar, Status Bar');
  const title = get('custom-title');
  title.value = '#abc';
  title.input();
  for (const id of ['title', 'activity', 'status']) assert.equal(get(`${id}-bar`).style.backgroundColor, '#aabbcc');
  assert.deepEqual(posts.map(message => message.type), ['ready']);
  submit();
  assert.deepEqual(JSON.parse(JSON.stringify(posts.at(-1))), {
    type: 'apply', id: 'custom', backgrounds: { title: '#aabbcc' }, foreground: '#ffffff', sync: true, bars: ['title', 'activity', 'status'], name: '',
  });
});

test('turning off Sync restores the independent Activity Bar and Status Bar drafts', () => {
  const { get, posts, submit } = loadPanel([custom, brick]);
  get('add-palette').click();
  const sync = get('sync-backgrounds');
  const title = get('custom-title');
  const activity = get('custom-activity');
  const status = get('custom-status');
  assert.equal(activity.value, custom.swatches[1]);
  sync.checked = false;
  sync.change();
  activity.value = '#345';
  activity.input();
  sync.checked = true;
  sync.change();
  assert.equal(activity.disabled, true);
  assert.equal(status.disabled, true);
  title.value = '#abc';
  title.input();
  assert.equal(get('activity-bar').style.backgroundColor, '#aabbcc');
  assert.equal(status.value, custom.swatches[2]);
  assert.deepEqual(posts.map(message => message.type), ['ready']);

  sync.checked = false;
  sync.change();
  assert.equal(get('activity-color-row').hidden, false);
  assert.equal(get('status-color-row').hidden, false);
  assert.equal(status.disabled, false);
  assert.equal(get('activity-bar').style.backgroundColor, '#334455');
  status.value = '#446688';
  status.input();
  assert.equal(activity.value, '#345');
  submit();
  assert.deepEqual(JSON.parse(JSON.stringify(posts.at(-1))), {
    type: 'apply', id: 'custom', backgrounds: { title: '#aabbcc', activity: '#334455', status: '#446688' }, foreground: custom.foreground, sync: false, bars: ['title', 'activity', 'status'], name: '',
  });
});

test('invalid HEX blocks saving, and a save error keeps the editor and its draft open', () => {
  const { get, posts, receive, show, submit } = loadPanel([brick]);
  get('add-palette').click();
  const title = get('custom-title');
  const save = get('save-palette');
  title.value = 'invalid';
  title.input();
  assert.equal(title.attributes['aria-invalid'], 'true');
  assert.equal(save.disabled, true);
  submit();
  assert.equal(posts.length, 1);

  title.value = '#abc';
  title.input();
  const name = get('custom-name');
  name.value = 'Brick';
  name.input();
  submit();
  assert.equal(save.disabled, true);
  assert.equal(get('color-fields').disabled, true);
  assert.equal(name.disabled, true);
  receive({ type: 'applyFailed', error: 'That palette name is already in use.' });
  show([brick]);
  assert.equal(get('custom-colors').hidden, false);
  assert.equal(title.value, '#abc');
  assert.equal(name.value, 'Brick');
  assert.equal(save.disabled, false);
  assert.equal(get('color-fields').disabled, false);
  assert.equal(name.disabled, false);
  assert.equal(get('cancel-draft').disabled, false);
  assert.match(get('custom-hint').textContent, /already in use/);
  name.value = 'Night';
  name.input();
  assert.equal(get('custom-hint').textContent, '');
  submit();
  assert.deepEqual(posts.map(message => message.type), ['ready', 'apply', 'apply']);
  assert.equal(posts.at(-1).name, 'Night');
});

test('a draft survives recreation of a hidden webview unless the save completed', () => {
  const first = loadPanel([brick]);
  first.get('add-palette').click();
  first.get('custom-title').value = '#abc';
  first.get('custom-title').input();
  first.get('sync-backgrounds').checked = false;
  first.get('sync-backgrounds').change();
  const { get, posts } = loadPanel([brick], first.state());
  assert.equal(get('custom-colors').hidden, false);
  assert.equal(get('custom-title').value, '#abc');
  assert.equal(get('sync-backgrounds').checked, false);
  assert.equal(get('activity-color-row').hidden, false);
  assert.deepEqual(posts.map(message => message.type), ['ready']);

  const completed = loadPanel([brick, custom], first.state(), { type: 'saveFinished', selected: custom.id });
  assert.equal(completed.get('custom-colors').hidden, true);
  assert.equal(completed.get('palettes').hidden, false);
  assert.equal(completed.state().selected, custom.id);
  assert.equal(completed.state().draft, undefined);
});
