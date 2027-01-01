/* ========================================================================
   RENDER LAYER — OTW Workbench (Sleek Linear/Geist Offline UI)
   ======================================================================== */
let done = new Set(), notes = {}, vault = {};
let activeGame = 'bandit', view = 'levels', query = '', selLevel = 1, selTool = 0;
let paneMode = 'guide', soonOpen = false;
let splitRatio = 48; // % width for left guide pane in split mode
let sideCollapsed = false;
let vaultQuery = '';
let noteTimer = null, revealAll = false;
let drillMode = 'cards'; // 'cards' | 'lab'
let drillCur = null, drillShown = false, drillLabLevel = 'random';
let drillLab = null, drillLabTimer = null, drillLabSolved = false;
let drillStats = { seen: 0, hit: 0, streak: 0, best: 0, labSolved: 0, bestTimeMs: null };
let vaultRevealed = {};
let activeTerm = null;

// ⌘K Command Palette state
let cmdkOpen = false, cmdkAll = [], cmdkFiltered = [], cmdkIdx = 0;

const KEY_PROGRESS = 'bandit_progress_v3';
const KEY_NOTES    = 'bandit_notes_v1';
const KEY_THEME    = 'bandit_theme_v1';
const KEY_DRILL    = 'bandit_drill_v1';
const KEY_VAULT    = 'otw_vault_v1';
const KEY_PANE     = 'bandit_pane_v1';
const KEY_SPLIT    = 'otw_split_ratio_v1';
const KEY_SIDE     = 'otw_side_collapsed_v1';

const TOOL_EXAMPLES = {
  'ls':                 { level: 4,  cmd: 'ls -la inhere/' },
  'cat':                { level: 1,  cmd: 'cat readme' },
  'file':               { level: 5,  cmd: 'file ./inhere/-file*' },
  'find':               { level: 6,  cmd: 'find inhere -type f -size 1033c ! -executable -readable' },
  'grep':               { level: 8,  cmd: 'grep millionth data.txt' },
  'sort / uniq':        { level: 9,  cmd: 'sort data.txt | uniq -u' },
  'strings':            { level: 10, cmd: "strings data.txt | grep '===='" },
  'base64':             { level: 11, cmd: 'base64 -d data.txt' },
  'tr':                 { level: 12, cmd: "cat data.txt | tr 'A-Za-z' 'N-ZA-Mn-za-m'" },
  'xxd':                { level: 13, cmd: 'head -n 5 data.txt' },
  'gzip / bzip2 / tar': { level: 13, cmd: 'mkdir /tmp/try && cp data.txt /tmp/try && cd /tmp/try && xxd -r data.txt > d && file d' },
  'redirection':        { level: 7,  cmd: 'find / -user bandit7 -group bandit6 -size 33c 2>/dev/null' },
};

function esc(s) {
  return String(s).replace(/[&<>"']/g, m => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));
}
function stripTags(s) { return String(s).replace(/<[^>]+>/g, ''); }
function cloneObj(o) { return JSON.parse(JSON.stringify(o)); }
function ic(name, sz, cls) { return typeof icon === 'function' ? icon(name, sz || 14, cls) : ''; }

function blob(l) {
  const ef = entryFor(l.from), et = entryFor(l.to);
  return stripTags([
    'Level ' + l.from + ' ' + l.to, l.t, l.tags.join(' '), l.goal, l.hint, l.source, l.concept, l.gotcha || '',
    l.solve.map(s => s.n + ' ' + (s.c || '')).join(' '), ef.cmd, ef.note, et.cmd, et.note
  ].join(' ')).toLowerCase();
}
function usedIn(t) {
  return LEVELS.filter(l => {
    const txt = [entryFor(l.from).cmd, entryFor(l.to).cmd, ...l.solve.map(s => s.c || '')].join('\n');
    return t.re.test(txt);
  }).map(l => l.to);
}

function cmdBoxHTML(cmd, canRun) {
  if (!cmd) return '';
  const runBtn = canRun ? `<button class="runcmd" data-run="${esc(cmd)}" title="Run in terminal">${ic('play', 11)}<span>run</span></button>` : '';
  return `<div class="cmdbox"><div class="cmdacts">${runBtn}<button class="copy" data-cmd="${esc(cmd)}">${ic('copy', 11)}<span>copy</span></button></div>${esc(cmd)}</div>`;
}
function stepHTML(s, canRun) {
  if (s.cap) return `<div class="cap">${s.cap}</div>`;
  return `<li><div class="snote">${s.n}</div>${cmdBoxHTML(s.c, canRun)}</li>`;
}
function phaseIconName(cls) {
  if (cls === 'connect') return 'terminal';
  if (cls === 'solve') return 'sparkles';
  if (cls === 'capture') return 'key';
  return 'arrowRight';
}
function phaseHTML(p, canRun) {
  let inner;
  if (p.cls === 'capture') inner = p.steps.map(s => stepHTML(s, false)).join('');
  else if (p.steps.length > 1) inner = `<ol class="steps">${p.steps.map(s => stepHTML(s, canRun)).join('')}</ol>`;
  else {
    const s = p.steps[0];
    inner = `<div class="single"><div class="snote">${s.n}</div>${cmdBoxHTML(s.c, canRun && p.cls !== 'connect')}</div>`;
  }
  return `<div class="phase ${p.cls}"><div class="plabel"><span class="dot">${ic(phaseIconName(p.cls), 11)}</span>${p.label}</div>${inner}</div>`;
}

/* ---- persistence ---- */
const store = {
  get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch (e) {} }
};

function syncChromeIcons() {
  const light = document.documentElement.getAttribute('data-theme') === 'light';
  const menuBtn = document.getElementById('menuBtn');
  if (menuBtn) menuBtn.innerHTML = ic('menu', 16);
  const sideBtn = document.getElementById('sideToggleBtn');
  if (sideBtn) {
    sideBtn.innerHTML = ic('panelLeft', 15);
    sideBtn.classList.toggle('on', sideCollapsed);
  }
  const setupBtn = document.getElementById('setupBtn');
  if (setupBtn) {
    setupBtn.innerHTML = ic('compass', 14) + '<span>Start from 0</span>';
    setupBtn.classList.toggle('on', view === 'setup');
  }
  const sIco = document.getElementById('searchIco');
  if (sIco) sIco.innerHTML = ic('search', 13);
  const csIco = document.getElementById('cmdkSearchIco');
  if (csIco) csIco.innerHTML = ic('search', 13);
  const cmIco = document.getElementById('cmdkModalIco');
  if (cmIco) cmIco.innerHTML = ic('search', 15);

  const tb = document.getElementById('themeBtn');
  if (tb) {
    tb.classList.toggle('on', light);
    tb.innerHTML = ic(light ? 'sun' : 'moon', 12) + '<span>' + (light ? 'light' : 'dark') + '</span>';
  }
  const sb = document.getElementById('spoilBtn');
  if (sb) {
    sb.classList.toggle('on', revealAll);
    sb.innerHTML = ic(revealAll ? 'eyeOff' : 'eye', 12) + '<span>' + (revealAll ? 'hide' : 'reveal') + '</span>';
  }
  const fb = document.getElementById('fxBtn');
  if (fb) fb.innerHTML = ic('zap', 12) + '<span>fx</span>';
  const xfb = document.getElementById('sfxBtn');
  if (xfb && !xfb.innerHTML) xfb.innerHTML = ic('volumeOff', 12) + '<span>sfx</span>';
}

function loadState() {
  const p = store.get(KEY_PROGRESS); if (p) { try { done = new Set(JSON.parse(p)); } catch (e) {} }
  const n = store.get(KEY_NOTES);    if (n) { try { notes = JSON.parse(n); } catch (e) {} }
  const v = store.get(KEY_VAULT);    if (v) { try { vault = JSON.parse(v) || {}; } catch (e) {} }
  const ds = store.get(KEY_DRILL);   if (ds) { try { Object.assign(drillStats, JSON.parse(ds)); } catch (e) {} }

  const pm = store.get(KEY_PANE);
  if (pm === 'guide' || pm === 'terminal' || pm === 'split') paneMode = pm;
  else paneMode = (window.innerWidth >= 1100) ? 'split' : 'guide';

  const sr = parseFloat(store.get(KEY_SPLIT));
  if (!isNaN(sr) && sr >= 30 && sr <= 70) splitRatio = sr;

  sideCollapsed = store.get(KEY_SIDE) === '1';
  document.body.classList.toggle('side-collapsed', sideCollapsed);

  if (store.get(KEY_THEME) === 'light') {
    document.documentElement.setAttribute('data-theme', 'light');
  }

  selLevel = firstUnsolved();
  syncChromeIcons();
  renderGameBar();
  renderSide();
  renderDetail();
  if (window.FX && FX.init) FX.init();
}

function saveProgress() { store.set(KEY_PROGRESS, JSON.stringify([...done])); }
function saveNotes() { clearTimeout(noteTimer); noteTimer = setTimeout(() => store.set(KEY_NOTES, JSON.stringify(notes)), 400); }
function saveVault() { store.set(KEY_VAULT, JSON.stringify(vault)); }
function saveDrillStats() { store.set(KEY_DRILL, JSON.stringify(drillStats)); }

/* ---- clipboard ---- */
function copyText(text, btn, origHTML) {
  const restore = () => {
    if (!btn) return;
    if (origHTML && origHTML.indexOf('<') !== -1) btn.innerHTML = origHTML;
    else btn.textContent = origHTML || 'copy';
  };
  const ok = () => {
    if (btn) {
      btn.innerHTML = ic('check', 11) + '<span>copied</span>';
      setTimeout(restore, 1200);
    }
  };
  const fail = () => {
    try {
      const ta = document.createElement('textarea');
      ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0';
      document.body.appendChild(ta); ta.focus(); ta.select();
      document.execCommand('copy'); document.body.removeChild(ta); ok();
    } catch (e) {
      if (btn) { btn.textContent = 'select'; setTimeout(restore, 1200); }
    }
  };
  if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(ok).catch(fail);
  else fail();
}
function firstUnsolved() { const l = LEVELS.find(l => !done.has(l.to)); return l ? l.to : 33; }

/* ---- filtered lists ---- */
function filteredLevels() { const q = query.toLowerCase(); return LEVELS.filter(l => !q || blob(l).includes(q)); }
function filteredTools() { const q = query.toLowerCase(); return TOOLS.filter(t => !q || (t.name + ' ' + t.desc + ' ' + t.flags.map(f => f.join(' ')).join(' ')).toLowerCase().includes(q)); }

/* ---- wargame switcher bar ---- */
function renderGameBar() {
  const bar = document.getElementById('gameBar');
  if (!bar || typeof WARGAMES === 'undefined') return;
  bar.innerHTML = WARGAMES.map(g => {
    const isOn = activeGame === g.id;
    const isPlanned = g.status !== 'active';
    return `<button class="gpill${isOn ? ' on' : ''}${isPlanned ? ' planned' : ''}" data-game="${esc(g.id)}" title="${esc(g.tagline)}">
      ${esc(g.name)}${isPlanned ? '<span class="gbadge">soon</span>' : ''}
    </button>`;
  }).join('');
  bar.querySelectorAll('.gpill').forEach(btn => btn.onclick = () => {
    activeGame = btn.dataset.game;
    renderGameBar();
    renderDetail();
    closeMobile();
  });
}

function plannedGameHTML(g) {
  const chips = (g.focus || []).map(f => `<span class="tag">${esc(f)}</span>`).join('');
  return `<div class="dwrap">
    <div class="dnav">
      <button class="dbtn" id="backBanditBtn">${ic('chevronLeft', 13)}<span>Back to Bandit</span></button>
      <span class="dcrumb">Wargame Roadmap</span>
    </div>
    <div class="soon-card">
      <div class="soon-badge">${ic('shield', 12)}<span>Planned · ${g.levels} levels</span></div>
      <h2>OverTheWire — ${esc(g.name)}</h2>
      <p>${esc(g.tagline)}</p>
      <div class="soon-chips">${chips}</div>
      <p>${esc(g.note || '')}</p>
      <div class="soon-acts">
        <button class="rbtn primary" id="returnBanditCta">${ic('chevronLeft', 13)}<span>Continue Bandit (${done.size}/33 cleared)</span></button>
        <a class="dbtn" style="text-decoration:none" href="https://overthewire.org/wargames/${esc(g.id)}/" target="_blank" rel="noopener">overthewire.org/${esc(g.id)} ↗</a>
      </div>
    </div>
  </div>`;
}

/* ---- sidebar ---- */
function renderSide() {
  const nl = document.getElementById('navlist');
  const nextId = firstUnsolved();
  const sWrap = document.getElementById('searchWrap');
  const sInp = document.getElementById('search');
  if (sWrap) sWrap.style.display = (view === 'drill' || view === 'vault' || view === 'setup') ? 'none' : '';
  if (sInp) sInp.placeholder = view === 'commands' ? 'Filter commands…' : 'Filter levels…';

  if (view === 'levels' || view === 'setup') {
    const ls = filteredLevels();
    nl.innerHTML = ls.length ? ls.map(l => {
      const d = done.has(l.to), act = l.to === selLevel, nx = l.to === nextId && !d;
      const hasVaultPw = !!vault[l.to];
      return `<button class="lrow${d ? ' done' : ''}${act ? ' active' : ''}${nx ? ' next' : ''}" data-id="${l.to}">
        <span class="ldot"></span><span class="lnum">${String(l.to).padStart(2, '0')}</span>
        <span class="ltxt">${esc(l.t)}</span>${nx ? '<span class="lnext">next</span>' : ''}${hasVaultPw ? `<span class="lkey" title="Password saved in Vault">${ic('key', 12)}</span>` : ''}</button>`;
    }).join('') : '<div class="nores">No matching levels</div>';
    nl.querySelectorAll('.lrow').forEach(b => b.onclick = () => {
      activeGame = 'bandit'; view = 'levels'; selLevel = +b.dataset.id;
      syncTabs(); syncChromeIcons(); renderGameBar(); renderSide(); renderDetail(); closeMobile();
    });
  } else if (view === 'drill') {
    nl.innerHTML = drillSideHTML();
  } else if (view === 'vault') {
    nl.innerHTML = vaultSideHTML();
    wireVaultSide(nl);
  } else {
    const ts = filteredTools();
    nl.innerHTML = ts.length ? ts.map(t => {
      const idx = TOOLS.indexOf(t), act = idx === selTool;
      return `<button class="lrow${act ? ' active' : ''}" data-idx="${idx}"><span class="ldot tool"></span><span class="ltxt">${esc(t.name)}</span></button>`;
    }).join('') : '<div class="nores">No matching commands</div>';
    nl.querySelectorAll('.lrow').forEach(b => b.onclick = () => {
      activeGame = 'bandit'; selTool = +b.dataset.idx;
      renderGameBar(); renderSide(); renderDetail(); closeMobile();
    });
  }
  document.getElementById('doneN').textContent = done.size;
  document.getElementById('barFill').style.width = (done.size / LEVELS.length * 100) + '%';
  const tp = document.getElementById('topProg');
  if (tp) tp.textContent = done.size + '/' + LEVELS.length;
}

/* ---- detail: level ---- */
function levelDetailHTML(l) {
  const isDone = done.has(l.to), idx = LEVELS.findIndex(x => x.to === l.to);
  const hasTerm = l.from <= 12;
  const phases = compose(l).map(p => phaseHTML(p, hasTerm)).join('');
  const openC = revealAll ? ' show' : '';
  const hintLbl = revealAll ? `${ic('chevronDown', 13)}<span>Hide hint</span>` : `${ic('chevronRight', 13)}<span>Hint</span>`;
  const walkLbl = revealAll ? `${ic('chevronDown', 13)}<span>Hide walkthrough</span>` : `${ic('chevronRight', 13)}<span>Reveal walkthrough</span>`;
  const script = l.solve.map(s => s.c).filter(Boolean).join('\n');

  const curMode = hasTerm ? paneMode : (soonOpen ? 'soon' : 'guide');
  const isSplit = hasTerm && curMode === 'split';
  const showGuide = curMode === 'guide' || isSplit;
  const showTerm = hasTerm && (curMode === 'terminal' || isSplit);
  const showSoon = !hasTerm && curMode === 'soon';

  const subtabsHTML = hasTerm
    ? `<div class="subtabs">
        <button class="subtab${curMode === 'guide' ? ' on' : ''}" data-sub="guide">${ic('book', 13)}<span>Guide</span></button>
        <button class="subtab${curMode === 'terminal' ? ' on' : ''}" data-sub="terminal">${ic('terminal', 13)}<span>Terminal</span></button>
        <button class="subtab${curMode === 'split' ? ' on' : ''}" data-sub="split">${ic('columns', 13)}<span>Split</span></button>
      </div>`
    : `<div class="subtabs">
        <button class="subtab${curMode === 'guide' ? ' on' : ''}" data-sub="guide">${ic('book', 13)}<span>Guide</span></button>
        <button class="subtab soon${showSoon ? ' on' : ''}" data-sub="soon">${ic('terminal', 13)}<span>Terminal · Planned</span></button>
      </div>`;

  const termPaneHTML = hasTerm
    ? `<div class="tpane${showTerm ? ' on' : ''}" data-pane="terminal">
        <div class="term-bar">
          <span class="term-led" title="Local session active"></span>
          <span class="tlabel" id="termUserLabel">bandit${l.from}@bandit</span>
          <button class="tbtn" id="tHelpBtn" title="List available commands">${ic('help', 12)}<span>help</span></button>
          <button class="tbtn" id="tResetBtn" title="Restore fresh filesystem">${ic('rotateCcw', 12)}<span>reset fs</span></button>
          <button class="tbtn" id="tClearBtn" title="Clear terminal screen">clear</button>
          <button class="tbtn" id="tCopyOutBtn" title="Copy last command output">${ic('copy', 12)}<span>out</span></button>
        </div>
        <div class="term-mount" id="termMount"></div>
      </div>`
    : soonPaneHTML(l, showSoon);

  const savedPw = vault[l.to] || '';
  const pwShown = !!vaultRevealed['inline-' + l.to];
  const sshNextCmd = entryFor(l.to).cmd;
  const splitStyle = isSplit ? ` style="--split-left:${splitRatio}%"` : '';

  const stepperHTML = `<div class="stepper">
    <span class="st-item"><span class="st-dot"></span>Connect</span>${ic('chevronRight', 11)}
    <span class="st-item solve"><span class="st-dot"></span>Solve</span>${ic('chevronRight', 11)}
    <span class="st-item capture"><span class="st-dot"></span>Capture</span>${ic('chevronRight', 11)}
    <span class="st-item advance"><span class="st-dot"></span>Advance</span>
  </div>`;

  return `<div class="dwrap${isSplit ? ' split-mode' : ''}"${splitStyle}>
    <div class="dnav">
      <button class="dbtn" id="prevBtn" ${idx === 0 ? 'disabled' : ''}>${ic('chevronLeft', 13)}<span>Prev</span></button>
      <span class="dcrumb">Level ${l.from} → ${l.to}</span>
      <button class="dbtn" id="nextBtn" ${idx === LEVELS.length - 1 ? 'disabled' : ''}><span>Next</span>${ic('chevronRight', 13)}</button>
    </div>
    ${subtabsHTML}
    <div class="workgrid" id="workgrid">
      <div class="gpane${showGuide ? ' on' : ''}" data-pane="guide">
        <div class="dhead${isDone ? ' done' : ''}">
          <h1 class="dh1"><span class="dhnum">${String(l.to).padStart(2, '0')}</span>${esc(l.t)}</h1>
          <label class="chk"><input type="checkbox" id="clrBox" ${isDone ? 'checked' : ''}> Cleared</label>
        </div>
        <div class="tags">${l.tags.map(t => `<span class="tag">${esc(t)}</span>`).join('')}</div>
        <div class="goal"><span class="lab">Objective</span>${esc(l.goal)}</div>
        <div class="reveals">
          <button class="rbtn" data-r="hint">${hintLbl}</button>
          <div class="panel${openC}" data-p="hint"><p class="hint">${l.hint}</p></div>
          <button class="rbtn" data-r="walk">${walkLbl}</button>
          <div class="panel${openC}" data-p="walk">${stepperHTML}${phases}
            <div class="concept"><span class="lab">How it works</span>${l.concept}</div>
            ${l.gotcha ? `<div class="gotcha"><span class="lab">Gotcha</span>${l.gotcha}</div>` : ''}
            <button class="copyall" data-cmd="${esc(script)}">${ic('copy', 12)}<span>Copy all commands</span></button>
          </div>
        </div>
        <div class="pw-inline${savedPw ? ' saved' : ''}" id="inlinePwBox">
          <span class="plab">${ic('key', 12)}<span>${savedPw ? 'Saved in Vault' : 'Real OTW Password'} · bandit${l.to}</span></span>
          <input class="pw-in" id="inlinePwInput" type="${pwShown ? 'text' : 'password'}" value="${esc(savedPw)}" placeholder="Paste captured real password for bandit${l.to}…">
          <button class="tbtn" id="inlinePwToggle">${ic(pwShown ? 'eyeOff' : 'eye', 12)}<span>${pwShown ? 'hide' : 'show'}</span></button>
          <button class="tbtn" id="inlinePwCopy">${ic('copy', 12)}<span>pw</span></button>
          <button class="tbtn" id="inlineSshCopy" data-cmd="${esc(sshNextCmd)}">${ic('terminal', 12)}<span>ssh</span></button>
        </div>
        <div class="notes-wrap">
          <div class="nlab">${ic('note', 12)}<span>Notes</span></div>
          <textarea class="notebox" id="noteBox" placeholder="Captured values, observations, commands…">${esc(notes[l.to] || '')}</textarea>
        </div>
        <div class="kbdhint">
          <span><span class="kbd">⌘K</span> palette</span>
          <span><span class="kbd">[</span> focus mode</span>
          <span><span class="kbd">←</span><span class="kbd">→</span> prev / next</span>
          ${isSplit ? '<span>drag divider to resize · double-click to reset</span>' : ''}
        </div>
      </div>
      ${hasTerm ? '<div class="split-handle" id="splitHandle" title="Drag to resize · double-click to reset"></div>' : ''}
      ${termPaneHTML}
    </div>
  </div>`;
}

function soonPaneHTML(l, show) {
  const b = typeof batchForLevel === 'function' ? batchForLevel(l.from) : null;
  const title = b ? b.title : 'Planned Terminal Emulation';
  const summary = b ? b.summary : 'In-browser emulation for levels 13–33 is queued for a future pass.';
  const cmds = b ? b.commands : l.tags;
  const sshCmd = entryFor(l.from).cmd;
  return `<div class="gpane${show ? ' on' : ''}" data-pane="soon">
    <div class="soon-card">
      <div class="soon-badge">${ic('terminal', 12)}<span>Roadmap · Levels ${b ? b.range[0] + '–' + b.range[1] : '13–33'}</span></div>
      <h2>${esc(title)}</h2>
      <p>${esc(summary)}</p>
      <div class="soon-chips">${cmds.map(c => `<span class="tag">${esc(c)}</span>`).join('')}</div>
      <p>Play Level ${l.from} → ${l.to} against the live OverTheWire server and store your captured password in the <strong>Vault</strong> tab.</p>
      <div class="soon-acts">
        <button class="rbtn primary" id="soonBackGuide">${ic('chevronLeft', 13)}<span>Back to guide</span></button>
        <button class="dbtn copy" data-cmd="${esc(sshCmd)}">${ic('copy', 12)}<span>Copy live SSH command</span></button>
      </div>
    </div>
  </div>`;
}

/* ---- detail: tool ---- */
function toolDetailHTML(t) {
  const lv = usedIn(t);
  const flags = t.flags.length ? `<div class="flagtable">${t.flags.map(f => `<div class="frow"><code>${esc(f[0])}</code><span>${esc(f[1])}</span></div>`).join('')}</div>` : '';
  const chips = lv.length > 15 ? '<span class="uchip" style="cursor:default">most levels — login flow</span>' : lv.map(n => `<span class="uchip" data-goto="${n}">${String(n).padStart(2, '0')}</span>`).join('');
  const ex = TOOL_EXAMPLES[t.name];
  const tryHTML = ex ? `<div class="try-box">
    <div class="usedlab">Try it live in Workbench (Level ${ex.level - 1} → ${ex.level})</div>
    <div class="cmdbox"><div class="cmdacts"><button class="runcmd" id="tryToolBtn" data-lvl="${ex.level}" data-cmd="${esc(ex.cmd)}">${ic('play', 11)}<span>try live</span></button><button class="copy" data-cmd="${esc(ex.cmd)}">${ic('copy', 11)}<span>copy</span></button></div>${esc(ex.cmd)}</div>
  </div>` : '';
  return `<div class="dwrap">
    <div class="dnav"><span class="dcrumb">Command Reference</span></div>
    <div class="dhead"><h1 class="dh1">${esc(t.name)}</h1></div>
    <div class="tdesc">${esc(t.desc)}</div>
    ${t.real ? `<div class="treal"><span class="lab">In the field</span>${t.real}</div>` : ''}
    ${flags}
    ${tryHTML}
    <div class="usedlab">Used in levels</div>
    <div class="usedchips">${chips || '<span class="uchip" style="cursor:default">—</span>'}</div>
  </div>`;
}

/* ---- start from zero setup view ---- */
function setupDetailHTML() {
  const ssh0 = 'ssh -p 2220 bandit0@bandit.labs.overthewire.org';
  const sshCfg = [
    'Host bandit*',
    '  HostName bandit.labs.overthewire.org',
    '  Port 2220',
    '  User %n',
  ].join('\n');
  const openLocal = 'open ~/overthewire/bandit-walkthrough.html';
  return `<div class="dwrap">
    <div class="dnav">
      <button class="dbtn" id="setupBackLevels">${ic('chevronLeft', 13)}<span>Back to Levels</span></button>
      <span class="dcrumb">Start From Zero · Quickstart</span>
    </div>
    <div class="dhead"><h1 class="dh1">${ic('compass', 24)}<span>Start From Zero</span></h1></div>
    <p class="tdesc">Everything you need to start Bandit cleanly from scratch—either offline right inside this browser or live against OverTheWire over SSH.</p>

    <div class="setup-grid">
      <div class="setup-card">
        <h3>${ic('terminal', 16)}<span>Option A · Practice Offline (L0–12)</span></h3>
        <p>No Terminal app, no SSH, no internet required. Uses a real in-browser shell and virtual filesystem with realistic fake passwords.</p>
        <button class="rbtn primary" id="startOfflineBtn">${ic('play', 12)}<span>Start Level 0 in Split Mode</span></button>
      </div>
      <div class="setup-card live">
        <h3>${ic('shield', 16)}<span>Option B · Play Live Server (L0–33)</span></h3>
        <p>Connect to OverTheWire from macOS Terminal, follow the guide side-by-side, and save each captured password into your local <strong>Vault</strong>.</p>
        <button class="rbtn" id="openVaultFromSetup">${ic('key', 12)}<span>Open Password Vault</span></button>
      </div>
    </div>

    <div class="setup-sec">
      <h2>${ic('terminal', 16)}<span>4-Step Live Setup (macOS Terminal)</span></h2>
      <ol class="steps">
        <li>
          <div class="snote">Open <strong>Terminal</strong> on your Mac (<code>⌘Space</code> → type <code>Terminal</code> → press Return).</div>
        </li>
        <li>
          <div class="snote">Connect to <strong>Level 0</strong> with SSH:</div>
          ${cmdBoxHTML(ssh0, false)}
        </li>
        <li>
          <div class="snote">If asked <code>Are you sure you want to continue connecting?</code>, type <code>yes</code> and press Return. When prompted for the password, type <code>bandit0</code> (nothing appears while typing) and press Return.</div>
        </li>
        <li>
          <div class="snote">Repeat the core loop on every level: <strong>Solve</strong> → copy the 32-char password → save it in the <strong>Vault</strong> tab → run <code>exit</code> → SSH into the next <code>banditN</code> user.</div>
        </li>
      </ol>
    </div>

    <div class="setup-sec">
      <h2>${ic('sparkles', 16)}<span>Optional Shortcuts (Saves Typing Every Time)</span></h2>
      <div class="snote">Add this block to <code>~/.ssh/config</code> once, and you can connect to any level by typing just <code>ssh bandit0</code>, <code>ssh bandit1</code>, etc.:</div>
      ${cmdBoxHTML(sshCfg, false)}
      <div class="snote" style="margin-top:14px">Re-open this workbench anytime from your Desktop via <strong>OTW Workbench.app</strong>, or from Terminal:</div>
      ${cmdBoxHTML(openLocal, false)}
    </div>

    <div class="setup-sec danger">
      <h2>${ic('rotateCcw', 16)}<span>Reset Back to Zero</span></h2>
      <p class="snote">Want a completely clean run? Pick how far back to reset:</p>
      <div class="reset-row">
        <button class="dbtn" id="resetProgressOnly">${ic('rotateCcw', 12)}<span>Reset Cleared Levels (keep Vault &amp; Notes)</span></button>
        <button class="dbtn" id="resetTermHistBtn">${ic('terminal', 12)}<span>Clear Terminal History</span></button>
        <button class="dbtn" id="resetFactoryBtn" style="color:var(--err);border-color:rgba(244,63,94,.45)">${ic('trash', 12)}<span>Full Reset to Zero (wipe all local data)</span></button>
      </div>
      <div class="lab-msg" id="setupResetMsg"></div>
    </div>
  </div>`;
}

function wireSetup(d) {
  const msg = d.querySelector('#setupResetMsg');
  d.querySelector('#setupBackLevels').onclick = () => setView('levels');
  d.querySelector('#startOfflineBtn').onclick = () => {
    selLevel = 1;
    paneMode = 'split';
    store.set(KEY_PANE, 'split');
    setView('levels');
  };
  d.querySelector('#openVaultFromSetup').onclick = () => setView('vault');
  d.querySelector('#resetProgressOnly').onclick = () => {
    if (!confirm('Reset all cleared levels back to 0/33? (Your Vault passwords and Notes will be kept.)')) return;
    done = new Set();
    saveProgress();
    selLevel = 1;
    renderSide();
    if (msg) { msg.className = 'lab-msg ok'; msg.textContent = 'Cleared levels reset to 0/33. Ready to start from Level 0.'; }
  };
  d.querySelector('#resetTermHistBtn').onclick = () => {
    if (!confirm('Clear saved terminal command history for all levels?')) return;
    store.set('bandit_termhist_v1', '{}');
    if (msg) { msg.className = 'lab-msg ok'; msg.textContent = 'Terminal command history cleared.'; }
  };
  d.querySelector('#resetFactoryBtn').onclick = () => {
    if (!confirm('Full reset to zero? This clears cleared-level marks, notes, drill stats, terminal history, and Vault passwords in this browser.')) return;
    done = new Set(); notes = {}; vault = {}; vaultRevealed = {};
    drillStats = { seen: 0, hit: 0, streak: 0, best: 0, labSolved: 0, bestTimeMs: null };
    saveProgress(); store.set(KEY_NOTES, '{}'); saveVault(); saveDrillStats();
    store.set('bandit_termhist_v1', '{}');
    selLevel = 1;
    renderSide();
    if (msg) { msg.className = 'lab-msg ok'; msg.textContent = 'Full reset complete — workbench is back at a clean Level 0 start.'; }
  };
}

/* ---- vault view ---- */
function vaultCount() {
  return Object.keys(vault).filter(k => +k >= 1 && +k <= 33 && String(vault[k] || '').trim()).length;
}
function vaultSideHTML() {
  const saved = vaultCount();
  return `<div class="drill-stats">
    <div class="dstat streak"><span>Passwords saved</span><b>${saved}/33</b></div>
    <div class="dstat"><span>Levels cleared</span><b>${done.size}/33</b></div>
    <button class="dbtn" id="vExportSideBtn" style="width:100%;justify-content:center;margin-bottom:8px">${ic('download', 13)}<span>Export JSON</span></button>
    <button class="dbtn" id="vClearSideBtn" style="width:100%;justify-content:center;color:var(--err)">${ic('trash', 13)}<span>Clear Vault</span></button>
  </div>`;
}
function wireVaultSide(nl) {
  const ex = nl.querySelector('#vExportSideBtn');
  if (ex) ex.onclick = downloadVaultJSON;
  const cl = nl.querySelector('#vClearSideBtn');
  if (cl) cl.onclick = () => {
    if (confirm('Clear all saved real passwords from this browser?')) {
      vault = {}; saveVault(); renderSide(); renderDetail();
    }
  };
}
function downloadVaultJSON() {
  const data = typeof exportVaultJSON === 'function' ? exportVaultJSON(vault) : JSON.stringify(vault, null, 2);
  try {
    const blobObj = new Blob([data], { type: 'application/json' });
    const url = URL.createObjectURL(blobObj);
    const a = document.createElement('a');
    a.href = url; a.download = 'otw-bandit-vault.json';
    document.body.appendChild(a); a.click(); document.body.removeChild(a);
    URL.revokeObjectURL(url);
  } catch (e) {
    copyText(data, null, '');
  }
}
function vaultRowsHTML() {
  const q = vaultQuery.trim().toLowerCase();
  const rows = [];
  for (let n = 0; n <= 33; n++) {
    const val = n === 0 ? (vault[0] || 'bandit0') : (vault[n] || '');
    const lv = LEVELS.find(x => x.to === n);
    const hay = `bandit${n} ${n} ${lv ? lv.t : ''} ${val ? 'saved' : 'empty'}`.toLowerCase();
    if (q && !hay.includes(q)) continue;
    const shown = !!vaultRevealed[n];
    const ssh = entryFor(n).cmd;
    rows.push(`<div class="vrow${val ? ' has-pw' : ''}" data-lvl="${n}">
      <span class="vlvl">bandit${n}</span>
      <span class="vstat">${val ? 'saved' : 'empty'}</span>
      <input class="vinput" type="${shown ? 'text' : 'password'}" data-vlvl="${n}" value="${esc(val)}" placeholder="${n === 0 ? 'bandit0' : 'Paste password for bandit' + n + '…'}">
      <button class="tbtn vtoggle" data-vlvl="${n}">${ic(shown ? 'eyeOff' : 'eye', 12)}</button>
      <button class="tbtn vcopy" data-vlvl="${n}">${ic('copy', 12)}<span>pw</span></button>
      <button class="tbtn copy" data-cmd="${esc(ssh)}">${ic('terminal', 12)}<span>ssh</span></button>
    </div>`);
  }
  return rows.length ? rows.join('') : '<div class="nores">No matching vault entries</div>';
}
function vaultDetailHTML() {
  return `<div class="vault-wrap">
    <div class="dnav"><span class="dcrumb">Password Vault · Session Keyring</span></div>
    <div class="dhead"><h1 class="dh1">Keyring</h1></div>
    <div class="vault-note">
      Store the <strong>real</strong> OverTheWire passwords you capture while playing live. Everything stays strictly local in <code>localStorage</code> and is separate from the in-browser training terminal's fake passwords.
    </div>
    <div class="vault-tools">
      <button class="rbtn" id="toggleImportBtn">${ic('upload', 13)}<span>Import notes / JSON</span></button>
      <button class="dbtn" id="vExportBtn">${ic('download', 13)}<span>Export JSON</span></button>
      <button class="dbtn" id="vToggleAllBtn">${ic('eye', 13)}<span>Toggle mask</span></button>
      <input class="vsearch" id="vSearchInput" type="text" value="${esc(vaultQuery)}" placeholder="Filter (e.g. saved, 12)…">
    </div>
    <div class="vimport" id="vImportBox">
      <div style="font-size:12.5px;color:var(--fg-2)">Paste your <code>notes.txt</code> (e.g. <code>bandit1: ...</code>, <code>to 2: ...</code>, <code>3: ...</code>) or an exported JSON backup:</div>
      <textarea id="vImportArea" placeholder="bandit1: ...\nto 2: ...\n3: ..."></textarea>
      <div>
        <button class="rbtn primary" id="vDoImportBtn">Import into Vault</button>
        <span class="vimport-status" id="vImportStatus"></span>
      </div>
    </div>
    <div class="vlist" id="vList">${vaultRowsHTML()}</div>
  </div>`;
}
function wireVaultRows(d) {
  d.querySelectorAll('.vinput').forEach(inp => {
    inp.oninput = () => {
      const n = +inp.dataset.vlvl;
      const val = inp.value.trim();
      if (val) vault[n] = val; else delete vault[n];
      saveVault();
      const row = inp.closest('.vrow');
      row.classList.toggle('has-pw', !!val);
      const st = row.querySelector('.vstat');
      if (st) st.textContent = val ? 'saved' : 'empty';
      renderSide();
    };
  });
  d.querySelectorAll('.vtoggle').forEach(btn => {
    btn.onclick = () => {
      const n = +btn.dataset.vlvl;
      vaultRevealed[n] = !vaultRevealed[n];
      const inp = d.querySelector(`.vinput[data-vlvl="${n}"]`);
      if (inp) inp.type = vaultRevealed[n] ? 'text' : 'password';
      btn.innerHTML = ic(vaultRevealed[n] ? 'eyeOff' : 'eye', 12);
    };
  });
  d.querySelectorAll('.vcopy').forEach(btn => {
    const orig = btn.innerHTML;
    btn.onclick = () => {
      const n = +btn.dataset.vlvl;
      const val = n === 0 ? (vault[0] || 'bandit0') : (vault[n] || '');
      if (val) copyText(val, btn, orig);
    };
  });
  d.querySelectorAll('.copy').forEach(cp => {
    const orig = cp.innerHTML;
    cp.onclick = () => copyText(cp.dataset.cmd, cp, orig);
  });
}
function wireVault(d) {
  const box = d.querySelector('#vImportBox');
  const area = d.querySelector('#vImportArea');
  const status = d.querySelector('#vImportStatus');
  d.querySelector('#toggleImportBtn').onclick = () => { box.classList.toggle('show'); if (box.classList.contains('show')) area.focus(); };
  d.querySelector('#vExportBtn').onclick = downloadVaultJSON;
  d.querySelector('#vToggleAllBtn').onclick = () => {
    const anyHidden = Array.from({ length: 34 }, (_, i) => i).some(i => !vaultRevealed[i]);
    for (let i = 0; i <= 33; i++) vaultRevealed[i] = anyHidden;
    renderDetail();
  };
  const vSearch = d.querySelector('#vSearchInput');
  if (vSearch) {
    vSearch.oninput = () => {
      vaultQuery = vSearch.value;
      const vl = d.querySelector('#vList');
      if (vl) { vl.innerHTML = vaultRowsHTML(); wireVaultRows(d); }
    };
  }
  area.oninput = () => {
    const parsed = typeof parseVaultNotes === 'function' ? parseVaultNotes(area.value) : {};
    const keys = Object.keys(parsed).sort((a, b) => +a - +b);
    status.textContent = keys.length ? `Detected ${keys.length} password(s): bandit ${keys.join(', ')}` : '';
  };
  d.querySelector('#vDoImportBtn').onclick = () => {
    const parsed = typeof parseVaultNotes === 'function' ? parseVaultNotes(area.value) : {};
    const keys = Object.keys(parsed);
    if (!keys.length) { status.textContent = 'No recognizable level passwords found'; return; }
    keys.forEach(k => { vault[+k] = parsed[k]; });
    saveVault();
    renderSide();
    renderDetail();
  };
  wireVaultRows(d);
}

/* ---- terminal lifecycle + progress capture ---- */
function teardownTerminal() {
  if (drillLabTimer) { clearInterval(drillLabTimer); drillLabTimer = null; }
  if (activeTerm) { activeTerm.destroy(); activeTerm = null; }
}
function addDone(to) { if (!done.has(to)) { done.add(to); saveProgress(); } renderSide(); }
function removeDone(to) { if (done.has(to)) { done.delete(to); saveProgress(); } renderSide(); }
function markSolved(to) {
  addDone(to);
  if (window.FX && FX.captureCascade) FX.captureCascade(to);
  if (to === selLevel) {
    const box = document.getElementById('clrBox'); if (box) box.checked = true;
    const dh = document.querySelector('#detail .dhead'); if (dh) dh.classList.add('done');
  }
}
function terminalCaptureComplete(to) {
  if (!activeTerm) return;
  const next = LEVELS.find(x => x.from === to);
  if (!next) return;
  if (next.from <= 12) {
    activeTerm.advanceTo(next);
    const lbl = document.getElementById('termUserLabel');
    if (lbl) lbl.textContent = 'bandit' + next.from + '@bandit';
  }
}

function mountLevelTerminal(d, l, shouldFocus) {
  if (!activeTerm) {
    const mountEl = d.querySelector('#termMount');
    if (!mountEl) return;
    activeTerm = new Terminal(mountEl, l, {
      typed: true, showBanner: true,
      onCapture: markSolved, onCaptureComplete: terminalCaptureComplete
    });
    activeTerm.mount();
    if (!shouldFocus && activeTerm.inputEl) activeTerm.inputEl.blur();
  }
  if (shouldFocus && activeTerm) activeTerm.focus();
}

/* ---- draggable split-pane divider ---- */
function wireSplitHandle(d) {
  const handle = d.querySelector('#splitHandle');
  const grid = d.querySelector('#workgrid');
  const wrap = d.querySelector('.dwrap');
  if (!handle || !grid || !wrap) return;

  handle.ondblclick = () => {
    splitRatio = 48;
    wrap.style.setProperty('--split-left', splitRatio + '%');
    store.set(KEY_SPLIT, String(splitRatio));
  };

  handle.onpointerdown = (e) => {
    e.preventDefault();
    handle.classList.add('dragging');
    document.body.style.cursor = 'col-resize';
    const rect = grid.getBoundingClientRect();

    const onMove = (ev) => {
      const pct = ((ev.clientX - rect.left) / rect.width) * 100;
      splitRatio = Math.max(30, Math.min(70, Math.round(pct * 10) / 10));
      wrap.style.setProperty('--split-left', splitRatio + '%');
    };
    const onUp = () => {
      handle.classList.remove('dragging');
      document.body.style.cursor = '';
      store.set(KEY_SPLIT, String(splitRatio));
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };
}

/* ---- render detail + wire ---- */
function setTopCrumb(html) {
  const mt = document.getElementById('mtitle');
  if (mt) mt.innerHTML = html;
}

function renderDetail(pendingCmd) {
  teardownTerminal();
  const d = document.getElementById('detail');

  if (activeGame !== 'bandit' && typeof WARGAMES !== 'undefined') {
    const g = WARGAMES.find(x => x.id === activeGame);
    if (g) {
      d.innerHTML = plannedGameHTML(g);
      const back = () => { activeGame = 'bandit'; renderGameBar(); renderDetail(); };
      const b1 = d.querySelector('#backBanditBtn'); if (b1) b1.onclick = back;
      const b2 = d.querySelector('#returnBanditCta'); if (b2) b2.onclick = back;
      setTopCrumb(`Roadmap / <strong>${esc(g.name)}</strong>`);
      d.scrollTop = 0;
      return;
    }
  }

  if (view === 'levels') {
    const l = LEVELS.find(x => x.to === selLevel) || LEVELS[0];
    d.innerHTML = levelDetailHTML(l);
    wireLevel(d, l, pendingCmd);
    setTopCrumb(`Bandit / <strong>Level ${l.from} → ${l.to}</strong> · ${esc(l.t)}`);
  } else if (view === 'drill') {
    if (drillMode === 'lab') {
      if (!drillLab) startNewDrillLab();
      d.innerHTML = drillLabHTML();
      wireDrillLab(d);
    } else {
      if (drillCur === null) drillCur = randomLevelTo(null);
      const l = LEVELS.find(x => x.to === drillCur) || LEVELS[0];
      d.innerHTML = drillDetailHTML(l);
      wireDrill(d, l);
    }
    setTopCrumb(`Drill / <strong>${drillMode === 'lab' ? 'Hands-On Lab' : 'Flashcards'}</strong>`);
  } else if (view === 'vault') {
    d.innerHTML = vaultDetailHTML();
    wireVault(d);
    setTopCrumb('Bandit / <strong>Password Vault</strong>');
  } else if (view === 'setup') {
    d.innerHTML = setupDetailHTML();
    wireSetup(d);
    setTopCrumb('Workbench / <strong>Start From Zero</strong>');
  } else {
    const t = TOOLS[selTool] || TOOLS[0];
    d.innerHTML = toolDetailHTML(t);
    wireTool(d);
    setTopCrumb(`Commands / <strong>${esc(t.name)}</strong>`);
  }
  d.scrollTop = 0;
  d.querySelectorAll('.copy,.copyall').forEach(cp => {
    const orig = cp.innerHTML;
    cp.onclick = () => copyText(cp.dataset.cmd, cp, orig);
  });
}

function wireLevel(d, l, pendingCmd) {
  const hasTerm = l.from <= 12;
  d.querySelector('#clrBox').onchange = e => {
    e.target.checked ? addDone(l.to) : removeDone(l.to);
    d.querySelector('.dhead').classList.toggle('done', e.target.checked);
  };
  const step = n => {
    const i = LEVELS.findIndex(x => x.to === selLevel) + n;
    if (i >= 0 && i < LEVELS.length) { selLevel = LEVELS[i].to; renderSide(); renderDetail(); }
  };
  d.querySelector('#prevBtn').onclick = () => step(-1);
  d.querySelector('#nextBtn').onclick = () => step(1);
  d.querySelectorAll('.rbtn[data-r]').forEach(btn => btn.onclick = () => {
    const r = btn.dataset.r, p = d.querySelector(`[data-p="${r}"]`), open = p.classList.toggle('show');
    btn.innerHTML = r === 'hint'
      ? (open ? `${ic('chevronDown', 13)}<span>Hide hint</span>` : `${ic('chevronRight', 13)}<span>Hint</span>`)
      : (open ? `${ic('chevronDown', 13)}<span>Hide walkthrough</span>` : `${ic('chevronRight', 13)}<span>Reveal walkthrough</span>`);
  });

  const pwIn = d.querySelector('#inlinePwInput');
  const pwToggle = d.querySelector('#inlinePwToggle');
  const pwCopy = d.querySelector('#inlinePwCopy');
  const sshCopy = d.querySelector('#inlineSshCopy');
  if (pwIn) {
    pwIn.oninput = () => {
      const val = pwIn.value.trim();
      if (val) vault[l.to] = val; else delete vault[l.to];
      const box = d.querySelector('#inlinePwBox');
      if (box) box.classList.toggle('saved', !!val);
      saveVault(); renderSide();
    };
  }
  if (pwToggle) {
    pwToggle.onclick = () => {
      const k = 'inline-' + l.to;
      vaultRevealed[k] = !vaultRevealed[k];
      if (pwIn) pwIn.type = vaultRevealed[k] ? 'text' : 'password';
      pwToggle.innerHTML = ic(vaultRevealed[k] ? 'eyeOff' : 'eye', 12) + '<span>' + (vaultRevealed[k] ? 'hide' : 'show') + '</span>';
    };
  }
  if (pwCopy) {
    const orig = pwCopy.innerHTML;
    pwCopy.onclick = () => { const v = (vault[l.to] || '').trim(); if (v) copyText(v, pwCopy, orig); };
  }
  if (sshCopy) {
    const orig = sshCopy.innerHTML;
    sshCopy.onclick = () => copyText(sshCopy.dataset.cmd, sshCopy, orig);
  }

  const ta = d.querySelector('#noteBox');
  if (ta) ta.oninput = () => { const v = ta.value; if (v.trim()) notes[l.to] = v; else delete notes[l.to]; saveNotes(); };

  const applySubMode = (sub, shouldFocus) => {
    if (hasTerm) {
      paneMode = sub;
      store.set(KEY_PANE, sub);
    } else {
      soonOpen = (sub === 'soon');
    }
    const wrap = d.querySelector('.dwrap');
    const isSplit = hasTerm && sub === 'split';
    if (wrap) {
      wrap.classList.toggle('split-mode', isSplit);
      if (isSplit) wrap.style.setProperty('--split-left', splitRatio + '%');
    }
    d.querySelectorAll('.subtab').forEach(b => b.classList.toggle('on', b.dataset.sub === sub));
    const gp = d.querySelector('[data-pane="guide"]');
    const tp = d.querySelector('[data-pane="terminal"]');
    const sp = d.querySelector('[data-pane="soon"]');
    if (gp) gp.classList.toggle('on', sub === 'guide' || isSplit);
    if (tp) tp.classList.toggle('on', hasTerm && (sub === 'terminal' || isSplit));
    if (sp) sp.classList.toggle('on', !hasTerm && sub === 'soon');

    if (hasTerm && (sub === 'terminal' || isSplit)) {
      mountLevelTerminal(d, l, shouldFocus);
    } else {
      teardownTerminal();
    }
  };

  d.querySelectorAll('.subtab').forEach(btn => btn.onclick = () => applySubMode(btn.dataset.sub, true));
  const soonBack = d.querySelector('#soonBackGuide');
  if (soonBack) soonBack.onclick = () => applySubMode('guide', false);

  wireSplitHandle(d);

  const helpBtn = d.querySelector('#tHelpBtn');
  if (helpBtn) helpBtn.onclick = () => { if (activeTerm) activeTerm.insertCommand('help', true); };
  const resetBtn = d.querySelector('#tResetBtn');
  if (resetBtn) resetBtn.onclick = () => { if (activeTerm) activeTerm.resetFS(); };
  const clearBtn = d.querySelector('#tClearBtn');
  if (clearBtn) clearBtn.onclick = () => { if (activeTerm) { activeTerm.clearScrollback(); activeTerm.focus(); } };
  const copyOutBtn = d.querySelector('#tCopyOutBtn');
  if (copyOutBtn) {
    const orig = copyOutBtn.innerHTML;
    copyOutBtn.onclick = () => {
      const txt = activeTerm ? activeTerm.getLastOutput() : '';
      if (txt) copyText(txt, copyOutBtn, orig);
    };
  }

  d.querySelectorAll('.runcmd[data-run]').forEach(btn => {
    btn.onclick = () => {
      if (!hasTerm) return;
      let cmd = (btn.dataset.run || '').replace(/^exit\s*\n/, '');
      if (paneMode === 'guide') applySubMode('split', true);
      else if (!activeTerm) mountLevelTerminal(d, l, true);
      if (activeTerm) activeTerm.insertCommand(cmd, true);
    };
  });

  if (hasTerm && (paneMode === 'terminal' || paneMode === 'split')) {
    mountLevelTerminal(d, l, !!pendingCmd);
    if (pendingCmd && activeTerm) {
      setTimeout(() => { if (activeTerm) activeTerm.insertCommand(pendingCmd, false); }, 50);
    }
  }
}

function wireTool(d) {
  d.querySelectorAll('.uchip[data-goto]').forEach(c => c.onclick = () => {
    view = 'levels'; selLevel = +c.dataset.goto; syncTabs();
    document.getElementById('search').value = ''; query = '';
    renderSide(); renderDetail();
  });
  const tryBtn = d.querySelector('#tryToolBtn');
  if (tryBtn) {
    tryBtn.onclick = () => {
      view = 'levels';
      selLevel = +tryBtn.dataset.lvl;
      paneMode = 'split';
      store.set(KEY_PANE, 'split');
      syncTabs();
      document.getElementById('search').value = ''; query = '';
      renderSide();
      renderDetail(tryBtn.dataset.cmd);
    };
  }
}

/* ---- drill / flashcards + hands-on terminal lab ---- */
function randomLevelTo(exclude) {
  let t; do { t = LEVELS[Math.floor(Math.random() * LEVELS.length)].to; } while (LEVELS.length > 1 && t === exclude);
  return t;
}
function drillSideHTML() {
  const acc = drillStats.seen ? Math.round(drillStats.hit / drillStats.seen * 100) : 0;
  const bestT = drillStats.bestTimeMs !== null ? formatTimer(drillStats.bestTimeMs) : '—';
  return `<div class="drill-stats">
    <div class="dstat streak"><span>Current streak</span><b>${drillStats.streak}</b></div>
    <div class="dstat"><span>Best streak</span><b>${drillStats.best}</b></div>
    <div class="dstat"><span>Flashcard accuracy</span><b>${acc}%</b></div>
    <div class="dstat"><span>Labs solved</span><b>${drillStats.labSolved || 0}</b></div>
    <div class="dstat"><span>Fastest lab</span><b>${bestT}</b></div>
  </div>`;
}
function drillModeBarHTML() {
  const levelOpts = ['<option value="random">Random (0–12)</option>'];
  for (let i = 0; i <= 12; i++) {
    const lv = LEVELS.find(x => x.from === i);
    const sel = String(drillLabLevel) === String(i) ? ' selected' : '';
    levelOpts.push(`<option value="${i}"${sel}>L${i} — ${esc(lv ? lv.t : '')}</option>`);
  }
  return `<div class="drill-mode">
    <div class="subtabs" style="margin-bottom:0">
      <button class="subtab${drillMode === 'cards' ? ' on' : ''}" data-dmode="cards">${ic('layers', 13)}<span>Flashcards (0–33)</span></button>
      <button class="subtab${drillMode === 'lab' ? ' on' : ''}" data-dmode="lab">${ic('terminal', 13)}<span>Hands-On Lab (0–12)</span></button>
    </div>
    ${drillMode === 'lab' ? `<select class="drill-sel" id="drillLvlSel" aria-label="Drill level">${levelOpts.join('')}</select>` : ''}
  </div>`;
}
function drillDetailHTML(l) {
  const solve = `<ol class="steps">${l.solve.map(s => stepHTML(s, false)).join('')}</ol>`;
  return `<div class="drill">
    <div class="drill-top">
      <span class="dcrumb">Drill · Active Recall</span>
      <button class="dbtn" id="skipCard" style="margin-left:auto"><span>Skip</span>${ic('chevronRight', 13)}</button>
    </div>
    ${drillModeBarHTML()}
    <div class="card">
      <div class="card-lvl">Bandit ${l.from} → ${l.to}</div>
      <div class="card-tags">${l.tags.map(t => `<span class="tag">${esc(t)}</span>`).join('')}</div>
      <div class="card-q">${esc(l.goal)}</div>
      <div class="card-hint">${l.hint}</div>
      ${drillShown ? '' : '<div class="prompt">Picture the command, then reveal</div>'}
      <div class="card-a${drillShown ? '' : ' hidden'}">
        <div class="plabel"><span class="dot">${ic('sparkles', 11)}</span>Solution</div>
        ${solve}
        <div class="concept"><span class="lab">How it works</span>${l.concept}</div>
      </div>
    </div>
    <div class="drill-btns">${drillShown
      ? '<button class="db-miss" data-act="miss">Missed it</button><button class="db-hit" data-act="hit">Nailed it</button>'
      : '<button class="db-reveal" data-act="reveal">Reveal solution</button>'}</div>
  </div>`;
}
function wireDrillModeBar(d) {
  d.querySelectorAll('[data-dmode]').forEach(btn => btn.onclick = () => {
    drillMode = btn.dataset.dmode;
    if (drillMode === 'lab' && !drillLab) startNewDrillLab();
    renderDetail();
  });
  const sel = d.querySelector('#drillLvlSel');
  if (sel) sel.onchange = () => {
    drillLabLevel = sel.value === 'random' ? 'random' : parseInt(sel.value, 10);
    startNewDrillLab();
    renderDetail();
  };
}
function wireDrill(d, l) {
  wireDrillModeBar(d);
  d.querySelector('#skipCard').onclick = () => { drillCur = randomLevelTo(drillCur); drillShown = false; renderDetail(); };
  d.querySelectorAll('[data-act]').forEach(b => b.onclick = () => {
    const a = b.dataset.act;
    if (a === 'reveal') { drillShown = true; renderDetail(); return; }
    drillStats.seen++;
    if (a === 'hit') { drillStats.hit++; drillStats.streak++; if (drillStats.streak > drillStats.best) drillStats.best = drillStats.streak; }
    else drillStats.streak = 0;
    saveDrillStats();
    drillCur = randomLevelTo(drillCur); drillShown = false;
    renderSide(); renderDetail();
  });
}

function startNewDrillLab() {
  const chosen = drillLabLevel === 'random' ? Math.floor(Math.random() * 13) : drillLabLevel;
  const gen = vfsForDrill(chosen);
  drillLab = {
    level: gen.level,
    flag: gen.flag,
    prompt: gen.prompt,
    hint: gen.hint,
    initialFs: cloneObj(gen.fs),
    startedAt: Date.now(),
    elapsedMs: 0,
  };
  drillLabSolved = false;
}

function drillLabHTML() {
  const lv = LEVELS.find(x => x.from === drillLab.level) || LEVELS[0];
  return `<div class="dwrap">
    <div class="drill-top">
      <span class="dcrumb">Drill · Hands-On Lab</span>
      <span class="lab-timer">${ic('clock', 12)}<span id="labTimer">00:00</span></span>
      <button class="dbtn" id="newLabBtn" style="margin-left:auto"><span>New randomized lab</span>${ic('chevronRight', 13)}</button>
    </div>
    ${drillModeBarHTML()}
    <div class="card">
      <div class="card-lvl">Randomized Lab · Bandit ${lv.from} → ${lv.to} (${esc(lv.t)})</div>
      <div class="card-tags">${lv.tags.map(t => `<span class="tag">${esc(t)}</span>`).join('')}</div>
      <div class="card-q">${esc(drillLab.prompt)}</div>
      <div style="margin-top:12px;display:flex;gap:8px;flex-wrap:wrap">
        <button class="rbtn" id="labHintBtn">${ic('chevronRight', 13)}<span>Hint</span></button>
        <button class="tbtn" id="labResetBtn">${ic('rotateCcw', 12)}<span>reset fs</span></button>
        <button class="tbtn" id="labRevealBtn">${ic('eye', 12)}<span>reveal flag</span></button>
      </div>
      <div class="panel" id="labHintPanel"><p class="hint" style="margin-top:8px">${esc(drillLab.hint)}</p></div>
      <div class="lab-term-wrap">
        <div class="term-mount" id="labTermMount"></div>
      </div>
      <div class="lab-submit">
        <input id="labFlagInput" type="text" placeholder="Paste captured 32-char flag here (or ssh bandit${lv.to}@localhost in terminal)…" autocomplete="off" spellcheck="false">
        <button class="rbtn primary" id="labSubmitBtn">Verify flag</button>
      </div>
      <div class="lab-msg" id="labMsg"></div>
    </div>
  </div>`;
}

function wireDrillLab(d) {
  wireDrillModeBar(d);
  const lv = LEVELS.find(x => x.from === drillLab.level) || LEVELS[0];
  const timerEl = d.querySelector('#labTimer');
  const msgEl = d.querySelector('#labMsg');
  const flagInput = d.querySelector('#labFlagInput');

  const updateTimer = () => {
    if (!drillLab || drillLabSolved) return;
    drillLab.elapsedMs = Date.now() - drillLab.startedAt;
    if (timerEl) timerEl.textContent = formatTimer(drillLab.elapsedMs);
  };
  updateTimer();
  drillLabTimer = setInterval(updateTimer, 500);

  const onLabWin = () => {
    if (drillLabSolved) return;
    drillLabSolved = true;
    drillLab.elapsedMs = Date.now() - drillLab.startedAt;
    if (drillLabTimer) { clearInterval(drillLabTimer); drillLabTimer = null; }
    if (timerEl) timerEl.textContent = formatTimer(drillLab.elapsedMs);
    drillStats.labSolved = (drillStats.labSolved || 0) + 1;
    drillStats.streak++;
    if (drillStats.streak > drillStats.best) drillStats.best = drillStats.streak;
    if (drillStats.bestTimeMs === null || drillLab.elapsedMs < drillStats.bestTimeMs) {
      drillStats.bestTimeMs = drillLab.elapsedMs;
    }
    saveDrillStats();
    renderSide();
    if (window.FX && FX.sound) FX.sound('capture');
    if (msgEl) {
      msgEl.className = 'lab-msg ok';
      msgEl.textContent = `Flag captured in ${formatTimer(drillLab.elapsedMs)} — ready for the next randomized lab.`;
    }
  };

  const mountEl = d.querySelector('#labTermMount');
  activeTerm = new Terminal(mountEl, lv, {
    fs: cloneObj(drillLab.initialFs),
    resetFactory: () => cloneObj(drillLab.initialFs),
    expectedPw: drillLab.flag,
    typed: false,
    showBanner: false,
    onCapture: onLabWin,
  });
  activeTerm.mount();

  d.querySelector('#newLabBtn').onclick = () => { startNewDrillLab(); renderDetail(); };
  d.querySelector('#labResetBtn').onclick = () => { if (activeTerm) activeTerm.resetFS(); };
  d.querySelector('#labHintBtn').onclick = e => {
    const p = d.querySelector('#labHintPanel');
    const open = p.classList.toggle('show');
    e.currentTarget.innerHTML = open ? `${ic('chevronDown', 13)}<span>Hide hint</span>` : `${ic('chevronRight', 13)}<span>Hint</span>`;
  };
  d.querySelector('#labRevealBtn').onclick = () => {
    if (msgEl) { msgEl.className = 'lab-msg'; msgEl.textContent = 'Flag: ' + drillLab.flag; }
  };

  const verify = () => {
    const guess = (flagInput.value || '').trim();
    if (!guess) return;
    if (guess === drillLab.flag) {
      onLabWin();
    } else {
      if (window.FX && FX.sound) FX.sound('err');
      if (msgEl) { msgEl.className = 'lab-msg err'; msgEl.textContent = 'Not quite — check the terminal output and try again.'; }
    }
  };
  d.querySelector('#labSubmitBtn').onclick = verify;
  flagInput.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); verify(); } };
}

/* ---- ⌘K Command Palette ---- */
function openCmdK() {
  if (typeof buildPaletteItems !== 'function') return;
  cmdkAll = buildPaletteItems({ levels: LEVELS, tools: TOOLS, vault: vault, done: done });
  cmdkOpen = true;
  cmdkIdx = 0;
  const bd = document.getElementById('cmdkBackdrop');
  const inp = document.getElementById('cmdkInput');
  if (bd) bd.classList.add('open');
  if (inp) { inp.value = ''; renderCmdK(''); setTimeout(() => inp.focus(), 10); }
}
function closeCmdK() {
  cmdkOpen = false;
  const bd = document.getElementById('cmdkBackdrop');
  if (bd) bd.classList.remove('open');
}
function renderCmdK(q) {
  cmdkFiltered = filterPaletteItems(cmdkAll, q, 18);
  if (cmdkIdx >= cmdkFiltered.length) cmdkIdx = Math.max(0, cmdkFiltered.length - 1);
  const list = document.getElementById('cmdkList');
  if (!list) return;
  if (!cmdkFiltered.length) {
    list.innerHTML = '<div class="cmdk-empty">No matching levels, commands, or actions</div>';
    return;
  }
  let html = '';
  let lastGroup = null;
  cmdkFiltered.forEach((item, idx) => {
    if (item.group !== lastGroup) {
      lastGroup = item.group;
      html += `<div class="cmdk-group">${esc(item.group)}</div>`;
    }
    const badgeHTML = item.badge ? `<span class="cmdk-badge ${esc(item.badge)}">${esc(item.badge)}</span>` : '';
    const kbdHTML = item.kbd ? `<span class="kbd">${esc(item.kbd)}</span>` : '';
    html += `<button class="cmdk-item${idx === cmdkIdx ? ' active' : ''}" data-cidx="${idx}">
      ${ic(item.icon || 'command', 14)}
      <div class="cmdk-text">
        <div class="cmdk-title">${esc(item.title)}</div>
        ${item.subtitle ? `<div class="cmdk-sub">${esc(item.subtitle)}</div>` : ''}
      </div>
      ${badgeHTML}${kbdHTML}
    </button>`;
  });
  list.innerHTML = html;
  list.querySelectorAll('.cmdk-item').forEach(btn => {
    btn.onmouseenter = () => {
      cmdkIdx = +btn.dataset.cidx;
      list.querySelectorAll('.cmdk-item').forEach((b, i) => b.classList.toggle('active', i === cmdkIdx));
    };
    btn.onclick = () => executeCmdKItem(cmdkFiltered[+btn.dataset.cidx]);
  });
}
function executeCmdKItem(item) {
  if (!item || !item.action) return;
  closeCmdK();
  const a = item.action;
  if (a.type === 'level') {
    activeGame = 'bandit'; view = 'levels'; selLevel = a.to;
    syncTabs(); renderGameBar(); renderSide(); renderDetail();
  } else if (a.type === 'tool') {
    activeGame = 'bandit'; view = 'commands'; selTool = a.idx;
    syncTabs(); renderGameBar(); renderSide(); renderDetail();
  } else if (a.type === 'view') {
    setView(a.view);
  } else if (a.type === 'pane') {
    activeGame = 'bandit'; view = 'levels'; paneMode = a.mode; store.set(KEY_PANE, a.mode);
    syncTabs(); renderGameBar(); renderSide(); renderDetail();
  } else if (a.type === 'drill') {
    drillMode = a.mode;
    if (a.mode === 'lab') startNewDrillLab();
    setView('drill');
  } else if (a.type === 'toggleSidebar') {
    toggleSidebar();
  } else if (a.type === 'toggleTheme') {
    document.getElementById('themeBtn').click();
  } else if (a.type === 'toggleFx') {
    document.getElementById('fxBtn').click();
  } else if (a.type === 'toggleSfx') {
    document.getElementById('sfxBtn').click();
  } else if (a.type === 'resetFs') {
    if (activeTerm) activeTerm.resetFS();
  } else if (a.type === 'copyVault') {
    const val = vault[a.level];
    if (val) copyText(val, null, '');
  }
}

/* ---- view + nav + focus mode ---- */
function toggleSidebar() {
  sideCollapsed = !sideCollapsed;
  document.body.classList.toggle('side-collapsed', sideCollapsed);
  store.set(KEY_SIDE, sideCollapsed ? '1' : '0');
  syncChromeIcons();
}
function syncTabs() { document.querySelectorAll('.stab').forEach(s => s.classList.toggle('on', s.dataset.v === view)); }
function setView(v) {
  activeGame = 'bandit';
  view = v;
  syncTabs();
  syncChromeIcons();
  renderGameBar();
  const s = document.getElementById('search');
  if (s) { s.value = ''; }
  query = '';
  renderSide(); renderDetail();
}
function closeMobile() { document.getElementById('side').classList.remove('open'); document.getElementById('scrim').classList.remove('show'); }

document.querySelectorAll('.stab').forEach(s => s.onclick = () => setView(s.dataset.v));
document.getElementById('search').addEventListener('input', e => { query = e.target.value; renderSide(); });
document.getElementById('resetBtn').onclick = () => {
  if (confirm('Clear all cleared-level marks? (Notes and Vault passwords are kept.)')) {
    done = new Set(); saveProgress(); renderSide(); renderDetail();
  }
};
document.getElementById('menuBtn').onclick = () => { document.getElementById('side').classList.toggle('open'); document.getElementById('scrim').classList.toggle('show'); };
document.getElementById('sideToggleBtn').onclick = toggleSidebar;
document.getElementById('setupBtn').onclick = () => setView(view === 'setup' ? 'levels' : 'setup');
document.getElementById('scrim').onclick = closeMobile;
document.getElementById('cmdkBtn').onclick = openCmdK;

const cmdkBackdrop = document.getElementById('cmdkBackdrop');
const cmdkInput = document.getElementById('cmdkInput');
if (cmdkBackdrop) cmdkBackdrop.onclick = (e) => { if (e.target === cmdkBackdrop) closeCmdK(); };
if (cmdkInput) {
  cmdkInput.oninput = () => { cmdkIdx = 0; renderCmdK(cmdkInput.value); };
  cmdkInput.onkeydown = (e) => {
    if (e.key === 'Escape') { e.preventDefault(); closeCmdK(); }
    else if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (cmdkFiltered.length) { cmdkIdx = (cmdkIdx + 1) % cmdkFiltered.length; renderCmdK(cmdkInput.value); }
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (cmdkFiltered.length) { cmdkIdx = (cmdkIdx - 1 + cmdkFiltered.length) % cmdkFiltered.length; renderCmdK(cmdkInput.value); }
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (cmdkFiltered[cmdkIdx]) executeCmdKItem(cmdkFiltered[cmdkIdx]);
    }
  };
}

document.getElementById('themeBtn').onclick = () => {
  const light = document.documentElement.getAttribute('data-theme') === 'light';
  if (light) document.documentElement.removeAttribute('data-theme');
  else document.documentElement.setAttribute('data-theme', 'light');
  store.set(KEY_THEME, light ? 'dark' : 'light');
  syncChromeIcons();
  if (window.FX && FX.onThemeChange) FX.onThemeChange();
};
document.getElementById('fxBtn').onclick = () => {
  if (window.FX && FX.setEnabled) FX.setEnabled(!FX.isEnabled());
};
const sfxBtn = document.getElementById('sfxBtn');
if (sfxBtn) {
  sfxBtn.onclick = () => {
    if (window.FX && FX.setSoundEnabled) FX.setSoundEnabled(!FX.isSoundEnabled());
  };
}
document.getElementById('spoilBtn').onclick = () => {
  revealAll = !revealAll;
  syncChromeIcons();
  if (view === 'levels') renderDetail();
};

document.addEventListener('keydown', e => {
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
    e.preventDefault();
    cmdkOpen ? closeCmdK() : openCmdK();
    return;
  }
  if (cmdkOpen) {
    if (e.key === 'Escape') { e.preventDefault(); closeCmdK(); }
    return;
  }
  const tag = (e.target.tagName || '').toLowerCase();
  if (tag === 'textarea' || tag === 'input' || tag === 'select') return;
  if (e.key === '[') { e.preventDefault(); toggleSidebar(); return; }
  if (activeGame !== 'bandit') return;
  if (view === 'levels') {
    if (e.key === 'ArrowLeft') { const i = LEVELS.findIndex(x => x.to === selLevel) - 1; if (i >= 0) { selLevel = LEVELS[i].to; renderSide(); renderDetail(); e.preventDefault(); } }
    else if (e.key === 'ArrowRight') { const i = LEVELS.findIndex(x => x.to === selLevel) + 1; if (i < LEVELS.length) { selLevel = LEVELS[i].to; renderSide(); renderDetail(); e.preventDefault(); } }
    else if (e.key === 'ArrowDown' || e.key === 'j') { const ls = filteredLevels(); const i = ls.findIndex(x => x.to === selLevel); if (i < ls.length - 1) { selLevel = ls[i + 1].to; renderSide(); renderDetail(); e.preventDefault(); } }
    else if (e.key === 'ArrowUp' || e.key === 'k') { const ls = filteredLevels(); const i = ls.findIndex(x => x.to === selLevel); if (i > 0) { selLevel = ls[i - 1].to; renderSide(); renderDetail(); e.preventDefault(); } }
  } else if (view === 'drill' && drillMode === 'cards') {
    if ((e.key === ' ' || e.key === 'Enter') && !drillShown) { drillShown = true; renderDetail(); e.preventDefault(); }
    else if (e.key === 'ArrowRight') { drillCur = randomLevelTo(drillCur); drillShown = false; renderDetail(); e.preventDefault(); }
  } else if (view === 'commands') {
    if (e.key === 'ArrowDown' || e.key === 'j') { const ts = filteredTools(); const i = ts.findIndex(t => TOOLS.indexOf(t) === selTool); if (i < ts.length - 1) { selTool = TOOLS.indexOf(ts[i + 1]); renderSide(); renderDetail(); e.preventDefault(); } }
    else if (e.key === 'ArrowUp' || e.key === 'k') { const ts = filteredTools(); const i = ts.findIndex(t => TOOLS.indexOf(t) === selTool); if (i > 0) { selTool = TOOLS.indexOf(ts[i - 1]); renderSide(); renderDetail(); e.preventDefault(); } }
  }
});

loadState();
