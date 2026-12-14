'use strict';

(() => {
  const BARS = [
    { id: 'title', label: 'Title Bar' },
    { id: 'activity', label: 'Activity Bar' },
    { id: 'status', label: 'Status Bar' },
  ];

  function normalizeHex(text) {
    const value = /^#?([a-f\d]{6}|[a-f\d]{3})$/i.exec(text.trim())?.[1].toLowerCase();
    if (!value) return undefined;
    return `#${value.length === 3 ? [...value].map(c => c.repeat(2)).join('') : value}`;
  }

  function toHex(channels) {
    return `#${channels.map(n => Math.round(n).toString(16).padStart(2, '0')).join('')}`;
  }

  function rgb(hex) {
    return hex.slice(1).match(/../g).map(n => parseInt(n, 16));
  }

  function contrast(a, b) {
    function luminance(hex) {
      return rgb(hex).reduce((sum, n, index) => {
        const c = n / 255;
        return sum + [0.2126, 0.7152, 0.0722][index] * (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
      }, 0);
    }
    const x = luminance(a);
    const y = luminance(b);
    return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
  }

  function readableText(background) {
    return contrast(background, '#000000') >= contrast(background, '#ffffff') ? '#000000' : '#ffffff';
  }

  function mix(base, overlay, weight) {
    const target = rgb(overlay);
    return toHex(rgb(base).map((n, i) => n + (target[i] - n) * weight));
  }

  function barBackgrounds({ background, backgrounds }) {
    return backgrounds ?? { title: background, activity: background, status: background };
  }

  function colorOverrides(paint, bars, tone) {
    const { foreground } = paint;
    const { title, activity, status } = barBackgrounds(paint);
    const neutral = tone === 'light' || tone === 'highLight' ? '#eeeeee' : '#202020';
    const mutedBackground = mix(title, neutral, 0.45);
    const mutedText = (bg, weight) => {
      const text = mix(foreground, bg, weight);
      return contrast(text, bg) >= 4.5 ? text : readableText(bg);
    };
    return {
      ...(bars.includes('title') && {
        'titleBar.activeBackground': title,
        'titleBar.activeForeground': foreground,
        'titleBar.inactiveBackground': mutedBackground,
        'titleBar.inactiveForeground': mutedText(mutedBackground, 0.18),
      }),
      ...(bars.includes('activity') && {
        'activityBar.background': activity,
        'activityBar.foreground': foreground,
        'activityBar.inactiveForeground': mutedText(activity, 0.22),
        'activityBarTop.background': activity,
        'activityBarTop.foreground': foreground,
        'activityBarTop.inactiveForeground': mutedText(activity, 0.22),
      }),
      ...(bars.includes('status') && {
        'statusBar.background': status,
        'statusBar.inactiveBackground': status,
        'statusBar.foreground': foreground,
        'statusBar.border': status,
      }),
    };
  }

  function themeWarning(desired, themed) {
    const keys = Object.keys(desired).filter(key => Object.hasOwn(themed, key) && normalizeHex(themed[key]) !== desired[key]);
    const bars = BARS.filter(({ id }) => keys.some(key => key.startsWith(`${id}Bar`))).map(({ label }) => label);
    return bars.length ? `Theme-specific settings override some palette colors: ${bars.join(', ')}.` : '';
  }

  const utils = { BARS, normalizeHex, toHex, contrast, readableText, barBackgrounds, colorOverrides, themeWarning };
  if (typeof module === 'object') module.exports = utils;
  else globalThis.windowColorUtils = utils;
})();
