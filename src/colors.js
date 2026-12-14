'use strict';

const utils = require('../media/color-utils');
const { toHex, readableText } = utils;

// [label, hue, saturation]. Both theme variants are generated, not imported.
const PALETTES = Object.freeze({
  brick: ['Brick Dust', 7, 57],
  vermilion: ['Vermilion', 15, 81],
  marmalade: ['Marmalade', 27, 86],
  amber: ['Amber Glass', 40, 88],
  saffron: ['Saffron Thread', 51, 78],
  lichen: ['Glacier Lichen', 69, 39],
  pistachio: ['Pistachio', 85, 55],
  meadow: ['Rainy Meadow', 110, 39],
  fern: ['Fern Frond', 133, 58],
  mint: ['Mint Leaf', 151, 55],
  malachite: ['Malachite', 165, 73],
  lagoon: ['Tidal Lagoon', 182, 74],
  frost: ['Blue Frost', 197, 48],
  harbor: ['Harbor Blue', 212, 69],
  ultramarine: ['Ultramarine', 228, 78],
  ink: ['Squid Ink', 242, 36],
  wisteria: ['Wisteria', 263, 62],
  orchid: ['Wild Orchid', 281, 76],
  mulberry: ['Mulberry', 303, 54],
  bougainvillea: ['Bougainvillea', 325, 76],
  rhubarb: ['Rhubarb', 344, 60],
  berry: ['Goji Berry', 355, 81],
  graphite: ['Graphite', 218, 10],
  linen: ['Oat Linen', 38, 25],
});

function hsl(hue, saturation, lightness) {
  const l = lightness / 100;
  const amplitude = saturation / 100 * Math.min(l, 1 - l);
  return toHex([0, 8, 4].map(offset => {
    const k = (offset + hue / 30) % 12;
    return 255 * (l - amplitude * Math.max(-1, Math.min(k - 3, 9 - k, 1)));
  }));
}

function paletteColors(id, tone) {
  const [, hue, saturation] = PALETTES[id];
  const lightness = { light: 80, dark: 30, highLight: 88, highDark: 20 }[tone];
  const background = hsl(hue, saturation, lightness);
  return { background, foreground: readableText(background) };
}

module.exports = { ...utils, PALETTES, paletteColors };
