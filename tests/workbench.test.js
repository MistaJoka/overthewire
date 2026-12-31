'use strict';
const { test } = require('node:test');
const assert = require('node:assert');
const { vfsForLevel, vfsForDrill } = require('../js/vfs.js');
const { Shell } = require('../js/shell.js');
const {
  WARGAMES,
  TERMINAL_BATCHES,
  batchForLevel,
  parseVaultNotes,
  exportVaultJSON,
  formatTimer,
} = require('../js/workbench.js');
const { LEVELS, TOOLS } = require('../js/data.js');
const { ICON_PATHS, icon } = require('../js/icons.js');
const { buildPaletteItems, filterPaletteItems } = require('../js/palette.js');

function sh(n) { return new Shell(vfsForLevel(n)); }

/* ---------- Shell QoL ---------- */
test('shell: semicolon ; runs next command even when previous fails', () => {
  const r = sh(0).run('cat nonexistent; echo still_here');
  assert.strictEqual(r.code, 0);
  assert.match(r.stderr, /No such file or directory/);
  assert.strictEqual(r.stdout, 'still_here\n');
});

test('shell: mixed && and ; short-circuits && but still runs after ;', () => {
  const r = sh(0).run('cat missing && echo skipped; echo ran');
  assert.strictEqual(r.stdout, 'ran\n');
  assert.strictEqual(r.code, 0);
});

test('shell: input redirection < feeds file into stdin', () => {
  const r = sh(10).run('base64 -d < data.txt');
  assert.strictEqual(r.code, 0);
  assert.match(r.stdout, /[A-Za-z0-9]{32}/);
});

test('shell: input redirection < on missing file reports bash error', () => {
  const r = sh(0).run('cat < does_not_exist');
  assert.strictEqual(r.code, 1);
  assert.match(r.stderr, /bash: does_not_exist: No such file or directory/);
});

test('shell: cut extracts tab-delimited and custom-delimited fields', () => {
  const r1 = sh(7).run('grep millionth data.txt | cut -f2');
  assert.strictEqual(r1.code, 0);
  assert.match(r1.stdout.trim(), /^[A-Za-z0-9]{32}$/);

  const r2 = sh(0).run('echo "a:b:c:d" | cut -d: -f1,3');
  assert.strictEqual(r2.stdout, 'a:c\n');
});

test('shell: help and man return useful documentation', () => {
  const h = sh(0).run('help');
  assert.strictEqual(h.code, 0);
  assert.match(h.stdout, /OTW Workbench shell/);

  const m = sh(0).run('man find');
  assert.strictEqual(m.code, 0);
  assert.match(m.stdout, /FIND\(1\)/);
  assert.match(m.stdout, /-size/);

  const bad = sh(0).run('man totallyfakecommand');
  assert.strictEqual(bad.code, 1);
  assert.match(bad.stderr, /No manual entry/);
});

test('shell: reset emits RESET sentinel', () => {
  const r = sh(0).run('reset');
  assert.strictEqual(r.stdout, '\x1b[RESET]');
  assert.strictEqual(r.code, 0);
});

/* ---------- Randomized Drill VFS ---------- */
test('drill VFS: levels 0-12 each produce a fresh 32-char flag and solvable filesystem', () => {
  const flags = new Set();
  for (let n = 0; n <= 12; n++) {
    const d = vfsForDrill(n);
    assert.strictEqual(d.level, n);
    assert.match(d.flag, /^[A-Za-z0-9]{32}$/);
    assert.ok(d.prompt.length > 10);
    assert.ok(d.hint.length > 5);
    flags.add(d.flag);

    const s = new Shell(d.fs);
    if (n === 1) {
      assert.ok(s.run('cat ./-').stdout.includes(d.flag));
    } else if (n === 4) {
      const files = s.run('file ./inhere/-file*').stdout.split('\n');
      const asciiLine = files.find((ln) => ln.includes('ASCII text'));
      assert.ok(asciiLine);
      const path = asciiLine.split(':')[0];
      assert.ok(s.run('cat ' + path).stdout.includes(d.flag));
    } else if (n === 5) {
      const found = s.run('find inhere -type f -size 1033c ! -executable -readable').stdout.trim();
      assert.ok(found);
      assert.ok(s.run('cat ' + found).stdout.includes(d.flag));
    } else if (n === 6) {
      const found = s.run('find / -user bandit7 -group bandit6 -size 33c 2>/dev/null').stdout.trim();
      assert.ok(found);
      assert.ok(s.run('cat ' + found).stdout.includes(d.flag));
    } else if (n === 8) {
      assert.ok(s.run('sort data.txt | uniq -u').stdout.includes(d.flag));
    } else if (n === 9) {
      assert.ok(s.run('strings data.txt | grep "===="').stdout.includes(d.flag));
    } else if (n === 10) {
      assert.ok(s.run('base64 -d data.txt').stdout.includes(d.flag));
    } else if (n === 11) {
      assert.ok(s.run("cat data.txt | tr 'A-Za-z' 'N-ZA-Mn-za-m'").stdout.includes(d.flag));
    } else if (n === 12) {
      s.run('mkdir /tmp/d && cp data.txt /tmp/d && cd /tmp/d');
      s.run('xxd -r data.txt > d');
      s.run('mv d d.gz && gunzip d.gz');
      s.run('mv d d.bz2 && bunzip2 d.bz2');
      s.run('mv d d.tar && tar xf d.tar');
      assert.ok(s.run('cat d').stdout.includes(d.flag));
    }
  }
  assert.strictEqual(flags.size, 13, 'each drill round should generate a distinct random flag');
});

/* ---------- Workbench metadata & Vault parser ---------- */
test('workbench: wargame placeholders and terminal batches cover levels 13-33', () => {
  assert.strictEqual(WARGAMES[0].id, 'bandit');
  assert.strictEqual(WARGAMES[0].status, 'active');
  assert.ok(WARGAMES.filter((g) => g.status === 'planned').length >= 3);

  assert.strictEqual(TERMINAL_BATCHES.length, 3);
  assert.strictEqual(batchForLevel(13).id, 'batch-a');
  assert.strictEqual(batchForLevel(22).id, 'batch-b');
  assert.strictEqual(batchForLevel(31).id, 'batch-c');
  assert.strictEqual(batchForLevel(5), null);
});

test('vault parser: imports plain-text notes and JSON exports cleanly', () => {
  const sample = `
saving notes from my levels of over the wire.
passowrd to bandit1: ZjLjTmM6FvvyRnrb2rfNWOZOTa6ip5If
to 2: 263JGJPfgU6LtdEvgfWU1XP5yac29mFx
3: MNk8KNH3Usiio41PRUEoDFPqfxLPlSmx
bandit4 = 2WmrDFRmJIq3IPxneAaMGhap0pFhF3NJ
  `;
  const parsed = parseVaultNotes(sample);
  assert.strictEqual(parsed[1], 'ZjLjTmM6FvvyRnrb2rfNWOZOTa6ip5If');
  assert.strictEqual(parsed[2], '263JGJPfgU6LtdEvgfWU1XP5yac29mFx');
  assert.strictEqual(parsed[3], 'MNk8KNH3Usiio41PRUEoDFPqfxLPlSmx');
  assert.strictEqual(parsed[4], '2WmrDFRmJIq3IPxneAaMGhap0pFhF3NJ');

  const json = exportVaultJSON(parsed);
  const roundtrip = parseVaultNotes(json);
  assert.deepStrictEqual(roundtrip, parsed);
});

test('formatTimer formats mm:ss', () => {
  assert.strictEqual(formatTimer(0), '00:00');
  assert.strictEqual(formatTimer(65000), '01:05');
});

/* ---------- Inline SVG Icons & ⌘K Command Palette ---------- */
test('icons: registry renders clean inline SVGs', () => {
  assert.ok(Object.keys(ICON_PATHS).length >= 25);
  const svg = icon('terminal', 16, 'test-cls');
  assert.match(svg, /^<svg class="ico test-cls" width="16" height="16"/);
  assert.match(svg, /polyline/);
});

test('palette: builds actions, levels, commands, and saved vault entries', () => {
  const items = buildPaletteItems({
    levels: LEVELS,
    tools: TOOLS,
    vault: { 1: 'secretPwForLevel1', 4: 'secretPwForLevel4' },
    done: new Set([1, 2]),
  });
  assert.ok(items.some((i) => i.group === 'Actions' && i.action.type === 'toggleSidebar'));
  assert.ok(items.some((i) => i.id === 'lvl:1' && i.badge === 'cleared'));
  assert.ok(items.some((i) => i.id === 'vault:1' && i.action.type === 'copyVault'));

  // Empty query returns prioritized defaults
  const def = filterPaletteItems(items, '');
  assert.ok(def.length > 0 && def[0].group === 'Actions');

  // Targeted query ranks exact matches high
  const rot = filterPaletteItems(items, 'rot13');
  assert.ok(rot.length > 0);
  assert.strictEqual(rot[0].action.type, 'level');
  assert.strictEqual(rot[0].action.to, 12);

  // Vault quick-copy query
  const vq = filterPaletteItems(items, 'copy bandit4');
  assert.ok(vq.some((i) => i.id === 'vault:4'));

  // Action query
  const sq = filterPaletteItems(items, 'focus');
  assert.ok(sq.some((i) => i.action.type === 'toggleSidebar'));
});
