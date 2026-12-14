'use strict';

// Track pre-existing values per token, not the entire settings object.
function reconcile(current, prior, desired, explicit = false) {
  const next = { ...current };
  const owned = {};
  const keys = new Set([...Object.keys(prior), ...Object.keys(desired)]);

  for (const key of keys) {
    const old = prior[key];
    const unchanged = old && current[key] === old.applied;
    if (!Object.hasOwn(desired, key)) {
      if (unchanged) {
        if (Object.hasOwn(old, 'original')) next[key] = old.original;
        else delete next[key];
      }
    } else if (!old || unchanged || explicit) {
      const backup = unchanged
        ? (Object.hasOwn(old, 'original') ? { original: old.original } : {})
        : (Object.hasOwn(current, key) ? { original: current[key] } : {});
      owned[key] = { ...backup, applied: desired[key] };
      next[key] = desired[key];
    } else {
      // A user edit survives automatic theme changes and resetting colors.
      owned[key] = old;
    }
  }

  return { next, owned };
}

module.exports = { reconcile };
