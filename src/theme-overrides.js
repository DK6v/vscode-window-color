'use strict';

const { BARS, colorOverrides } = require('./colors');

const tokens = Object.keys(colorOverrides({ background: '#000000', foreground: '#ffffff' }, BARS.map(({ id }) => id), 'dark'));

function matches(pattern, theme) {
  if (pattern === '*') return true;
  if (!theme) return false;
  const first = pattern.startsWith('*');
  const last = pattern.endsWith('*');
  if (first && last) return theme.includes(pattern.slice(1, -1));
  if (first) return theme.endsWith(pattern.slice(1));
  if (last) return theme.startsWith(pattern.slice(0, -1));
  return pattern === theme;
}

function themeOverrides(workspace, tone) {
  const config = workspace.getConfiguration('workbench');
  const window = workspace.getConfiguration('window');
  const auto = window.get('autoDetectColorScheme');
  const detectContrast = window.get('autoDetectHighContrast');
  const preferred = tone === 'highLight' && detectContrast ? 'preferredHighContrastLightColorTheme'
    : tone === 'highDark' && detectContrast ? 'preferredHighContrastColorTheme'
      : tone === 'light' && auto ? 'preferredLightColorTheme'
        : tone === 'dark' && auto ? 'preferredDarkColorTheme' : undefined;
  const theme = (preferred && config.get(preferred)) || config.get('colorTheme');
  const colors = config.get('colorCustomizations') ?? {};
  const effective = {};
  // VS Code applies matching theme blocks in settings order, after top-level colors.
  for (const [selector, scoped] of Object.entries(colors)) {
    if (!selector.startsWith('[') || !selector.endsWith(']') || !scoped || typeof scoped !== 'object'
      || ![...selector.matchAll(/\[(.+?)\]/g)].some(([, pattern]) => matches(pattern, theme))) continue;
    for (const key of tokens) {
      const value = scoped[key];
      if (typeof value === 'string' && value) effective[key] = value;
    }
  }
  return effective;
}

module.exports = { themeOverrides };
