/* ⌘K Command Palette search & ranking engine (zero dependencies).
 * Dual-target: browser global + Node export.
 *
 * buildPaletteItems({ levels, tools, vault, done }) -> PaletteItem[]
 * filterPaletteItems(items, query, limit) -> PaletteItem[]
 */

function buildPaletteItems(ctx) {
  const levels = (ctx && ctx.levels) || [];
  const tools = (ctx && ctx.tools) || [];
  const vault = (ctx && ctx.vault) || {};
  const done = (ctx && ctx.done) || new Set();
  const items = [];

  // Quick workbench actions (prioritized when query matches or empty)
  items.push(
    { id: 'act:setup',    group: 'Actions',  icon: 'compass',   title: 'Open Start-from-Zero Setup',    subtitle: 'Step-by-step quickstart, SSH config & reset', keywords: 'setup start zero quickstart ssh fresh reset', action: { type: 'view', view: 'setup' } },
    { id: 'act:split',    group: 'Actions',  icon: 'columns',   title: 'Switch to Split Workbench',     subtitle: 'Guide + live terminal side-by-side (L0–12)', keywords: 'split pane layout workbench terminal', action: { type: 'pane', mode: 'split' } },
    { id: 'act:terminal', group: 'Actions',  icon: 'terminal',  title: 'Switch to Terminal Focus',      subtitle: 'Full-width in-browser terminal (L0–12)',     keywords: 'terminal cli shell full',              action: { type: 'pane', mode: 'terminal' } },
    { id: 'act:guide',    group: 'Actions',  icon: 'book',      title: 'Switch to Guide View',          subtitle: 'Walkthrough, hints, and notes only',         keywords: 'guide walkthrough hints notes',        action: { type: 'pane', mode: 'guide' } },
    { id: 'act:lab',      group: 'Actions',  icon: 'sparkles',  title: 'Launch Hands-On Drill Lab',     subtitle: 'Randomized timed terminal challenge (0–12)', keywords: 'drill lab practice random timer',      action: { type: 'drill', mode: 'lab' } },
    { id: 'act:cards',    group: 'Actions',  icon: 'layers',    title: 'Open Flashcard Drill',          subtitle: 'Active-recall cards across all 33 levels',   keywords: 'drill flashcards cards recall',        action: { type: 'drill', mode: 'cards' } },
    { id: 'act:vault',    group: 'Actions',  icon: 'key',       title: 'Open Password Vault',           subtitle: 'Real captured OverTheWire keyring & import', keywords: 'vault keyring password ssh notes',     action: { type: 'view', view: 'vault' } },
    { id: 'act:sidebar',  group: 'Actions',  icon: 'panelLeft', title: 'Toggle Sidebar / Focus Mode',   subtitle: 'Collapse or expand navigation ([)',           keywords: 'sidebar focus zen collapse hide',      action: { type: 'toggleSidebar' }, kbd: '[' },
    { id: 'act:theme',    group: 'Actions',  icon: 'sun',       title: 'Toggle Dark / Light Theme',     subtitle: 'Switch between obsidian dark and paper light', keywords: 'theme dark light color mode',        action: { type: 'toggleTheme' } },
    { id: 'act:fx',       group: 'Actions',  icon: 'zap',       title: 'Toggle Ambient FX & CRT',       subtitle: 'Enable or disable scanlines & node mesh',    keywords: 'fx crt scanlines mesh animation',      action: { type: 'toggleFx' } },
    { id: 'act:sfx',      group: 'Actions',  icon: 'volume',    title: 'Toggle Terminal Sound FX',      subtitle: 'Subtle synthesized clicks & capture chime',  keywords: 'sfx sound audio mute chime',           action: { type: 'toggleSfx' } },
    { id: 'act:resetfs',  group: 'Actions',  icon: 'rotateCcw', title: 'Reset Terminal Filesystem',     subtitle: 'Restore fresh VFS snapshot for active level', keywords: 'reset fs filesystem restore',         action: { type: 'resetFs' } }
  );

  // Bandit levels
  levels.forEach((l) => {
    const isDone = done instanceof Set ? done.has(l.to) : !!done[l.to];
    const hasPw = !!(vault && vault[l.to]);
    const badge = isDone ? 'cleared' : (l.from <= 12 ? 'playable' : 'guide');
    items.push({
      id: 'lvl:' + l.to,
      group: 'Levels',
      icon: l.from <= 12 ? 'terminal' : 'book',
      title: `Level ${l.from} → ${l.to}: ${l.t}`,
      subtitle: l.tags.join(' · ') + (hasPw ? ' · saved in vault' : ''),
      badge: badge,
      keywords: `l${l.from} l${l.to} bandit${l.from} bandit${l.to} ${l.t} ${l.tags.join(' ')} ${l.goal}`,
      action: { type: 'level', to: l.to },
    });
  });

  // Command reference tools
  tools.forEach((t, idx) => {
    items.push({
      id: 'tool:' + idx,
      group: 'Commands',
      icon: 'command',
      title: t.name,
      subtitle: t.desc,
      keywords: `${t.name} ${t.q || ''} ${t.desc} ${(t.flags || []).map((f) => f[0]).join(' ')}`,
      action: { type: 'tool', idx: idx },
    });
  });

  // Saved Vault entries (quick copy)
  Object.keys(vault || {}).forEach((k) => {
    const n = parseInt(k, 10);
    const val = String(vault[k] || '').trim();
    if (isNaN(n) || !val) return;
    items.push({
      id: 'vault:' + n,
      group: 'Vault',
      icon: 'key',
      title: `Copy bandit${n} password`,
      subtitle: 'Saved in local keyring — copies real password to clipboard',
      badge: 'vault',
      keywords: `vault password copy bandit${n} key ${n}`,
      action: { type: 'copyVault', level: n },
    });
  });

  return items;
}

function scoreItem(item, q) {
  const title = item.title.toLowerCase();
  const sub = (item.subtitle || '').toLowerCase();
  const kw = (item.keywords || '').toLowerCase();

  if (title === q) return 120;
  if (title.startsWith(q)) return 100;
  const tIdx = title.indexOf(q);
  if (tIdx !== -1) return 85 - Math.min(20, tIdx);
  if (kw.indexOf(q) !== -1) return 60;
  if (sub.indexOf(q) !== -1) return 45;

  // Multi-term AND match
  const terms = q.split(/\s+/).filter(Boolean);
  if (terms.length > 1) {
    const hay = title + ' ' + kw + ' ' + sub;
    if (terms.every((t) => hay.indexOf(t) !== -1)) return 55;
  }

  // Subsequence fuzzy match against title
  let ti = 0;
  for (let qi = 0; qi < q.length; qi++) {
    const found = title.indexOf(q[qi], ti);
    if (found === -1) return 0;
    ti = found + 1;
  }
  return 25;
}

function filterPaletteItems(items, query, limit) {
  const max = limit || 18;
  const q = String(query || '').trim().toLowerCase();
  if (!q) {
    // Show key actions first, then first few levels
    const actions = items.filter((i) => i.group === 'Actions').slice(0, 8);
    const levels = items.filter((i) => i.group === 'Levels').slice(0, 6);
    return actions.concat(levels).slice(0, max);
  }
  const scored = [];
  for (const item of items) {
    const s = scoreItem(item, q);
    if (s > 0) scored.push({ item, score: s });
  }
  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, max).map((x) => x.item);
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { buildPaletteItems, filterPaletteItems };
}
