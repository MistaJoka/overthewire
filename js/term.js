/* In-browser terminal UI for the Bandit walkthrough. Browser-only (DOM),
 * built on top of the already-tested Shell + vfs engine.
 *
 * Consumes globals defined by earlier <script> tags: Shell (js/shell.js),
 * vfsForLevel / FAKE_PW / nodeAt (js/vfs.js), store (js/app.js — but only
 * referenced at RUNTIME, inside methods, never at parse time, so load
 * order data->vfs->shell->term->app is safe).
 *
 * class Terminal(mountEl, level, opts)
 *   level: a LEVELS entry ({from, to, ...})
 *   opts:  { onCapture(toLevel), typed: bool, showBanner: bool }
 *
 * Public API: mount(), focus(), destroy().
 */

const TERM_HIST_KEY = 'bandit_termhist_v1';
const TERM_CLEAR_SENTINEL = '\x1b[CLEAR]';
const TERM_RESET_SENTINEL = '\x1b[RESET]';
const TERM_EXIT_SENTINEL = '\x1b[EXIT]';
const TERM_TYPE_DELAY_MS = 16;

class Terminal {
  constructor(mountEl, level, opts) {
    this.mountEl = mountEl;
    this.level = level;
    this.opts = opts || {};

    this.shell = new Shell(this.opts.fs ? this.opts.fs : vfsForLevel(level.from));
    this.lastOutput = '';
    this._activeBlock = null;
    this._activeBlockBody = null;

    this.mode = 'shell'; // 'boot' | 'shell' | 'password'
    this.line = '';
    this.sshTarget = null;
    this.sshHost = null;
    this.sshAttempts = 0;
    this._draft = '';

    this._typingActive = false;
    this._skipTyping = false;
    this._typeTimer = null;
    this._destroyed = false;

    this._histAll = {};
    this.history = [];
    this.histPos = 0;
    this._loadHistory();

    // DOM refs (populated in mount())
    this.root = null;
    this.scrollEl = null;
    this.inputLineEl = null;
    this.promptEl = null;
    this.typedEl = null;
    this.cursorEl = null;
    this.inputEl = null;
  }

  /* ------------------------------------------------------------------
   * Mount / lifecycle
   * ------------------------------------------------------------------ */
  mount() {
    if (!this.mountEl) return;
    this.mountEl.innerHTML = '';

    this.root = document.createElement('div');
    this.root.className = 'term';

    this.scrollEl = document.createElement('div');
    this.scrollEl.className = 'term-scroll';

    this.inputLineEl = document.createElement('div');
    this.inputLineEl.className = 'term-inputline';

    this.promptEl = document.createElement('span');
    this.promptEl.className = 'term-prompt';

    this.typedEl = document.createElement('span');
    this.typedEl.className = 'term-typed';

    this.cursorEl = document.createElement('span');
    this.cursorEl.className = 'term-cursor';

    this.inputEl = document.createElement('input');
    this.inputEl.type = 'text';
    this.inputEl.className = 'term-hidden-input';
    this.inputEl.setAttribute('autocomplete', 'off');
    this.inputEl.setAttribute('autocapitalize', 'off');
    this.inputEl.setAttribute('autocorrect', 'off');
    this.inputEl.setAttribute('spellcheck', 'false');
    this.inputEl.setAttribute('aria-label', 'terminal input');

    this.inputLineEl.appendChild(this.promptEl);
    this.inputLineEl.appendChild(this.typedEl);
    this.inputLineEl.appendChild(this.cursorEl);
    this.inputLineEl.appendChild(this.inputEl);

    this.root.appendChild(this.scrollEl);
    this.root.appendChild(this.inputLineEl);
    this.mountEl.appendChild(this.root);

    this._bindEvents();

    this.mode = 'boot';
    this._renderInputLine();

    if (this.opts.showBanner) {
      this._playBanner(() => {
        this.mode = 'shell';
        this._renderInputLine();
        this.focus();
      });
    } else {
      this.mode = 'shell';
      this._renderInputLine();
      this.focus();
    }
  }

  focus() {
    if (this.inputEl) this.inputEl.focus();
  }

  destroy() {
    this._destroyed = true;
    if (this._typeTimer) {
      clearTimeout(this._typeTimer);
      this._typeTimer = null;
    }
    if (this.inputEl) {
      this.inputEl.removeEventListener('input', this._onInputHandler);
      this.inputEl.removeEventListener('keydown', this._onKeydownHandler);
    }
    if (this.root) {
      this.root.removeEventListener('click', this._onClickHandler);
    }
    if (this.mountEl) this.mountEl.innerHTML = '';
    this.root = null;
    this.scrollEl = null;
    this.inputLineEl = null;
    this.promptEl = null;
    this.typedEl = null;
    this.cursorEl = null;
    this.inputEl = null;
  }

  /* ------------------------------------------------------------------
   * Event wiring
   * ------------------------------------------------------------------ */
  _bindEvents() {
    this._onInputHandler = () => this._onInput();
    this._onKeydownHandler = (e) => this._onKeydown(e);
    this._onClickHandler = () => this.focus();

    this.inputEl.addEventListener('input', this._onInputHandler);
    this.inputEl.addEventListener('keydown', this._onKeydownHandler);
    this.root.addEventListener('click', this._onClickHandler);
  }

  _onInput() {
    this.line = this.inputEl.value;
    this._renderInputLine();
    this._pingFX();
  }

  // Optional FX bonus (Task 10): a glow particle at the cursor's on-screen
  // position. Only ever reads the cursor element's bounding box — never the
  // typed value — so this is safe even in masked password mode. Guarded and
  // fully no-op if FX is absent/disabled/errors.
  _pingFX() {
    try {
      if (window.FX && FX.keystroke && this.cursorEl) {
        const r = this.cursorEl.getBoundingClientRect();
        FX.keystroke(r.left, r.top + r.height / 2);
      }
      if (window.FX && FX.sound) FX.sound('key');
    } catch (e) { /* cosmetic only */ }
  }

  _onKeydown(e) {
    // Any keypress fast-forwards an in-progress typed animation (output
    // or the opening banner) rather than acting on it.
    if (this._typingActive) {
      this._skipTyping = true;
      e.preventDefault();
      return;
    }

    if (this.mode === 'boot') return; // banner not typing yet/already done; nothing to do

    if (e.ctrlKey && (e.key === 'c' || e.key === 'C')) {
      e.preventDefault();
      this._handleCtrlC();
      return;
    }
    if (e.ctrlKey && (e.key === 'l' || e.key === 'L')) {
      e.preventDefault();
      this.clearScrollback();
      return;
    }
    if (e.key === 'Enter') {
      e.preventDefault();
      if (this.mode === 'password') this._submitPassword();
      else this._submitLine();
      return;
    }
    if (e.key === 'Tab') {
      e.preventDefault();
      if (this.mode === 'shell') this._handleTab();
      return;
    }
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (this.mode === 'shell') this._historyUp();
      return;
    }
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (this.mode === 'shell') this._historyDown();
      return;
    }
  }

  /* ------------------------------------------------------------------
   * Rendering helpers
   * ------------------------------------------------------------------ */
  _currentPromptText() {
    if (this.mode === 'password') return 'bandit' + this.sshTarget + '@' + (this.sshHost || 'localhost') + "'s password: ";
    if (this.mode === 'boot') return '';
    return 'bandit' + this.level.from + '@bandit:~$ ';
  }

  _renderInputLine() {
    if (!this.promptEl) return;
    this.promptEl.textContent = this._currentPromptText();
    if (this.mode === 'password' || this.mode === 'boot') {
      this.typedEl.textContent = '';
    } else {
      this.typedEl.textContent = this.line;
    }
    this.cursorEl.style.visibility = this.mode === 'boot' ? 'hidden' : 'visible';
  }

  _appendLine(text, cls) {
    if (!this.scrollEl) return;
    const div = document.createElement('div');
    div.className = 'term-line' + (cls ? ' ' + cls : '');
    div.textContent = text;
    if (this._activeBlockBody) {
      this._activeBlockBody.appendChild(div);
      if (this._activeBlock) {
        this._activeBlock._outLines.push(text);
        if (this._activeBlock._copyBtn) this._activeBlock._copyBtn.style.display = '';
      }
    } else {
      this.scrollEl.appendChild(div);
    }
    this._scrollToBottom();
  }

  _scrollToBottom() {
    if (this.scrollEl) this.scrollEl.scrollTop = this.scrollEl.scrollHeight;
  }

  clearScrollback() {
    this._activeBlock = null;
    this._activeBlockBody = null;
    if (this.scrollEl) this.scrollEl.innerHTML = '';
  }

  /* ------------------------------------------------------------------
   * Typed / instant output emission.
   * ------------------------------------------------------------------ */
  _prefersReducedMotion() {
    try {
      return !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
    } catch (e) {
      return false;
    }
  }

  _emit(text, cb, cls) {
    if (!text) {
      if (cb) cb();
      return;
    }
    let lines = text.split('\n');
    if (lines.length && lines[lines.length - 1] === '') lines.pop();

    if (this.opts.typed && !this._prefersReducedMotion()) {
      this._typeLines(lines, cb, cls);
    } else {
      lines.forEach((l) => this._appendLine(l, cls));
      if (cb) cb();
    }
  }

  _typeLines(lines, cb, cls) {
    let idx = 0;
    this._typingActive = true;
    this._skipTyping = false;
    const step = () => {
      if (this._destroyed) return;
      if (this._skipTyping) {
        for (; idx < lines.length; idx++) this._appendLine(lines[idx], cls);
        this._typingActive = false;
        this._typeTimer = null;
        if (cb) cb();
        return;
      }
      if (idx >= lines.length) {
        this._typingActive = false;
        this._typeTimer = null;
        if (cb) cb();
        return;
      }
      this._appendLine(lines[idx], cls);
      idx++;
      this._typeTimer = setTimeout(step, TERM_TYPE_DELAY_MS);
    };
    step();
  }

  /* ------------------------------------------------------------------
   * Opening banner.
   * ------------------------------------------------------------------ */
  _playBanner(done) {
    const text = [
      'Connecting to localhost (127.0.0.1) port 2220.',
      'SSH-2.0-OpenSSH_7.6p1 Ubuntu-4ubuntu0.3',
      'Welcome to Ubuntu 18.04.3 LTS (GNU/Linux 4.15.0-generic x86_64)',
      '',
      ' * OverTheWire Bandit -- https://overthewire.org/wargames/bandit',
      '',
    ].join('\n');
    this._emit(text, done);
  }

  /* ------------------------------------------------------------------
   * Command submission (Warp-style command blocks).
   * ------------------------------------------------------------------ */
  _startBlock(raw) {
    if (!this.scrollEl) return null;
    const block = document.createElement('div');
    block.className = 'term-block';
    block._outLines = [];

    const head = document.createElement('div');
    head.className = 'term-block-head';

    const cmdWrap = document.createElement('div');
    cmdWrap.className = 'term-block-cmd';
    const p = document.createElement('span');
    p.className = 'term-prompt';
    p.textContent = this._currentPromptText();
    cmdWrap.appendChild(p);
    cmdWrap.appendChild(document.createTextNode(raw));
    head.appendChild(cmdWrap);

    if (raw && raw.trim()) {
      const acts = document.createElement('div');
      acts.className = 'term-block-acts';

      const copyBtn = document.createElement('button');
      copyBtn.type = 'button';
      copyBtn.className = 'tb-act';
      copyBtn.textContent = 'copy';
      copyBtn.style.display = 'none';
      copyBtn.onclick = (e) => {
        e.stopPropagation();
        const txt = block._outLines.join('\n').trim();
        if (!txt) return;
        if (typeof copyText === 'function') copyText(txt, copyBtn, 'copy');
        else if (navigator.clipboard) navigator.clipboard.writeText(txt).catch(() => {});
      };
      block._copyBtn = copyBtn;

      const rerunBtn = document.createElement('button');
      rerunBtn.type = 'button';
      rerunBtn.className = 'tb-act';
      rerunBtn.textContent = 're-run';
      rerunBtn.onclick = (e) => {
        e.stopPropagation();
        this.insertCommand(raw, true);
      };

      acts.appendChild(copyBtn);
      acts.appendChild(rerunBtn);
      head.appendChild(acts);
    }

    const body = document.createElement('div');
    body.className = 'term-block-body';

    block.appendChild(head);
    block.appendChild(body);
    this.scrollEl.appendChild(block);
    this._activeBlock = block;
    this._activeBlockBody = body;
    this._scrollToBottom();
    return block;
  }

  _endBlock() {
    this._activeBlock = null;
    this._activeBlockBody = null;
  }

  _echoPromptLine(raw) {
    if (!this.scrollEl) return;
    const div = document.createElement('div');
    div.className = 'term-line';
    const p = document.createElement('span');
    p.className = 'term-prompt';
    p.textContent = this._currentPromptText();
    div.appendChild(p);
    div.appendChild(document.createTextNode(raw));
    if (this._activeBlockBody) this._activeBlockBody.appendChild(div);
    else this.scrollEl.appendChild(div);
    this._scrollToBottom();
  }

  _submitLine() {
    const raw = this.inputEl.value;
    this.inputEl.value = '';
    this.line = '';

    if (raw.trim() === '') {
      this._endBlock();
      this._echoPromptLine('');
      this._renderInputLine();
      return;
    }

    const block = this._startBlock(raw);
    this.history.push(raw);
    this._persistHistory();
    this.histPos = this.history.length;
    this._draft = '';

    const ssh = this._matchSSHTarget(raw);
    if (ssh) {
      this._beginSSH(ssh.n, ssh.host);
      this._renderInputLine();
      return;
    }

    const result = this.shell.run(raw);
    if (block && (result.code !== 0 || result.stderr)) block.classList.add('is-err');
    this._processResult(result, () => this._endBlock());
    this._renderInputLine();
  }

  _processResult(result, onDone) {
    let out = result.stdout || '';
    let didClear = false;
    let didReset = false;
    let didExit = false;
    if (out.indexOf(TERM_CLEAR_SENTINEL) !== -1) {
      didClear = true;
      out = out.split(TERM_CLEAR_SENTINEL).join('');
    }
    if (out.indexOf(TERM_RESET_SENTINEL) !== -1) {
      didReset = true;
      out = out.split(TERM_RESET_SENTINEL).join('');
    }
    if (out.indexOf(TERM_EXIT_SENTINEL) !== -1) {
      didExit = true;
      out = out.split(TERM_EXIT_SENTINEL).join('');
    }
    if (out.trim()) this.lastOutput = out.trim();

    const finish = () => {
      if (didReset) {
        this.resetFS();
        if (onDone) onDone();
        return;
      }
      if (didClear) this.clearScrollback();
      if (didExit) this._appendLine('logout');
      if (result.stderr) {
        try { if (window.FX && FX.sound) FX.sound('err'); } catch (e) {}
        this._emit(result.stderr, onDone, 'term-err');
        return;
      }
      if (onDone) onDone();
    };

    if (out) this._emit(out, finish);
    else finish();
  }

  resetFS() {
    if (this._destroyed) return;
    this.clearScrollback();
    const fresh = typeof this.opts.resetFactory === 'function'
      ? this.opts.resetFactory()
      : vfsForLevel(this.level.from);
    this.shell = new Shell(fresh);
    this.mode = 'shell';
    this.sshTarget = null;
    this.sshHost = null;
    this.sshAttempts = 0;
    this._appendLine('Filesystem snapshot restored for bandit' + this.level.from + '.', 'term-ok');
    this._renderInputLine();
    this.focus();
  }

  insertCommand(cmd, autoRun) {
    if (this._destroyed || !this.inputEl) return;
    if (this._typingActive) this._skipTyping = true;
    this.mode = 'shell';
    // If multi-line, join with ` && ` or run line by line
    const lines = String(cmd || '').split('\n').map((s) => s.trim()).filter(Boolean);
    if (!lines.length) return;
    if (autoRun) {
      lines.forEach((line) => {
        this.inputEl.value = line;
        this.line = line;
        this._submitLine();
      });
    } else {
      const joined = lines.join(' && ');
      this.inputEl.value = joined;
      this.line = joined;
      this._renderInputLine();
    }
    this.focus();
  }

  getLastOutput() {
    return this.lastOutput || '';
  }

  /* ------------------------------------------------------------------
   * Ctrl+C / Ctrl+L
   * ------------------------------------------------------------------ */
  _handleCtrlC() {
    const shownText = this.mode === 'password' ? '' : this.line;
    this._echoPromptLine(shownText + '^C');
    this.inputEl.value = '';
    this.line = '';
    this.histPos = this.history.length;
    this._draft = '';
    if (this.mode === 'password') {
      this.mode = 'shell';
      this.sshTarget = null;
      this.sshAttempts = 0;
    }
    this._renderInputLine();
  }

  /* ------------------------------------------------------------------
   * History (persisted under bandit_termhist_v1, keyed by level.to).
   * ------------------------------------------------------------------ */
  _loadHistory() {
    let all = {};
    try {
      const raw = typeof store !== 'undefined' ? store.get(TERM_HIST_KEY) : null;
      all = raw ? JSON.parse(raw) : {};
      if (!all || typeof all !== 'object') all = {};
    } catch (e) {
      all = {};
    }
    this._histAll = all;
    const arr = this._histAll[this.level.to];
    this.history = Array.isArray(arr) ? arr.slice() : [];
    this.histPos = this.history.length;
  }

  _persistHistory() {
    this._histAll[this.level.to] = this.history;
    try {
      if (typeof store !== 'undefined') store.set(TERM_HIST_KEY, JSON.stringify(this._histAll));
    } catch (e) {
      /* soft-fail, mirrors store's own try/catch contract */
    }
  }

  _historyUp() {
    if (!this.history.length) return;
    if (this.histPos === this.history.length) this._draft = this.inputEl.value;
    if (this.histPos > 0) {
      this.histPos--;
      this._setLine(this.history[this.histPos]);
    }
  }

  _historyDown() {
    if (!this.history.length) return;
    if (this.histPos < this.history.length - 1) {
      this.histPos++;
      this._setLine(this.history[this.histPos]);
    } else if (this.histPos === this.history.length - 1) {
      this.histPos++;
      this._setLine(this._draft || '');
    }
  }

  _setLine(v) {
    this.inputEl.value = v;
    this.line = v;
    this._renderInputLine();
  }

  /* ------------------------------------------------------------------
   * Tab completion: first word against command names (falling back to
   * path entries so a bare filename like "read<TAB>" still completes),
   * later words always against path entries in the shell's cwd.
   * ------------------------------------------------------------------ */
  _commandNames() {
    return this.shell && this.shell.cmds ? Object.keys(this.shell.cmds) : [];
  }

  _pathCandidates(partial) {
    const fs = this.shell.fs;
    const slashIdx = partial.lastIndexOf('/');
    const dirPart = slashIdx >= 0 ? (partial.slice(0, slashIdx) || '/') : '.';
    const base = slashIdx >= 0 ? partial.slice(slashIdx + 1) : partial;
    const dirNode = nodeAt(fs, dirPart);
    if (!dirNode || dirNode.type !== 'dir') return [];
    return Object.keys(dirNode.entries).filter((n) => n.startsWith(base));
  }

  _completeToken(partial, name) {
    const slashIdx = partial.lastIndexOf('/');
    const dirPrefix = slashIdx >= 0 ? partial.slice(0, slashIdx + 1) : '';
    const dirPart = slashIdx >= 0 ? (partial.slice(0, slashIdx) || '/') : '.';
    const dirNode = nodeAt(this.shell.fs, dirPart);
    const child = dirNode && dirNode.type === 'dir' ? dirNode.entries[name] : null;
    const suffix = child && child.type === 'dir' ? '/' : '';
    return dirPrefix + name + suffix;
  }

  _commonPrefix(names) {
    if (!names.length) return '';
    let prefix = names[0];
    for (let i = 1; i < names.length && prefix; i++) {
      let j = 0;
      while (j < prefix.length && j < names[i].length && prefix[j] === names[i][j]) j++;
      prefix = prefix.slice(0, j);
    }
    return prefix;
  }

  _handleTab() {
    const line = this.inputEl.value;
    const words = line.split(' ');
    const wordIdx = words.length - 1;
    const partial = words[wordIdx];

    let candidates;
    if (wordIdx === 0) {
      candidates = this._commandNames().filter((c) => c.startsWith(partial));
      if (!candidates.length) candidates = this._pathCandidates(partial);
    } else {
      candidates = this._pathCandidates(partial);
    }
    if (!candidates.length) return;

    if (candidates.length === 1) {
      words[wordIdx] = this._completeToken(partial, candidates[0]);
      const newLine = words.join(' ');
      this.inputEl.value = newLine;
      this.line = newLine;
      this._renderInputLine();
      return;
    }

    // Multiple matches: list them, then complete the common prefix (if any).
    this._appendLine(candidates.slice().sort().join('  '));
    const common = this._commonPrefix(candidates);
    if (common.length > partial.length) {
      const slashIdx = partial.lastIndexOf('/');
      const dirPrefix = slashIdx >= 0 ? partial.slice(0, slashIdx + 1) : '';
      words[wordIdx] = dirPrefix + common;
      const newLine = words.join(' ');
      this.inputEl.value = newLine;
      this.line = newLine;
    }
    this._renderInputLine();
  }

  /* ------------------------------------------------------------------
   * SSH advance flow.
   * ------------------------------------------------------------------ */
  _matchSSHTarget(raw) {
    // Accept both the terminal-native form (bandit{n}@localhost) AND the exact
    // command the guide shows a copy button for: `ssh -p 2220 bandit{n}@bandit.labs.overthewire.org`.
    // Extra tokens (-p 2220, -i key) are skipped — we scan for the bandit{n}@host token.
    const tokens = raw.trim().split(/\s+/).filter(Boolean);
    if (!tokens.length || tokens[0] !== 'ssh') return null;
    for (let i = 1; i < tokens.length; i++) {
      const m = /^bandit(\d+)@(localhost|bandit|bandit\.labs\.overthewire\.org)$/.exec(tokens[i]);
      if (m) return { n: parseInt(m[1], 10), host: m[2] };
    }
    return null;
  }

  _beginSSH(n, host) {
    this.mode = 'password';
    this.sshTarget = n;
    this.sshHost = host || 'localhost';
    this.sshAttempts = 0;
  }

  _echoMaskedLine() {
    if (!this.scrollEl) return;
    const div = document.createElement('div');
    div.className = 'term-line';
    const p = document.createElement('span');
    p.className = 'term-prompt';
    p.textContent = this._currentPromptText();
    div.appendChild(p);
    if (this._activeBlockBody) this._activeBlockBody.appendChild(div);
    else this.scrollEl.appendChild(div);
    this._scrollToBottom();
  }

  _submitPassword() {
    const pw = this.inputEl.value;
    this.inputEl.value = '';
    this.line = '';
    this._echoMaskedLine();
    this.sshAttempts++;

    const target = this.sshTarget;
    const expected = this.opts.expectedPw !== undefined ? this.opts.expectedPw : FAKE_PW[this.level.to];
    if (target === this.level.to && pw === expected) {
      if (this._activeBlock) {
        this._activeBlock.classList.remove('is-err');
        this._activeBlock.classList.add('is-ok');
      }
      this.mode = 'shell';
      this.sshTarget = null;
      this.sshAttempts = 0;
      try { if (window.FX && FX.sound) FX.sound('capture'); } catch (e) {}
      if (typeof this.opts.onCapture === 'function') this.opts.onCapture(target);
      this._printSSHSuccess(() => {
        this._endBlock();
        if (!this._destroyed && typeof this.opts.onCaptureComplete === 'function') {
          this.opts.onCaptureComplete(target);
        }
      });
    } else if (this.sshAttempts >= 3) {
      if (this._activeBlock) this._activeBlock.classList.add('is-err');
      try { if (window.FX && FX.sound) FX.sound('err'); } catch (e) {}
      this._appendLine('Too many authentication failures.', 'term-err');
      this._endBlock();
      this.mode = 'shell';
      this.sshTarget = null;
      this.sshAttempts = 0;
    } else {
      if (this._activeBlock) this._activeBlock.classList.add('is-err');
      try { if (window.FX && FX.sound) FX.sound('err'); } catch (e) {}
      this._appendLine('Permission denied, please try again.', 'term-err');
    }
    this._renderInputLine();
  }

  _printSSHSuccess(cb) {
    const text = [
      'Welcome to Ubuntu 18.04.3 LTS (GNU/Linux 4.15.0-generic x86_64)',
      '',
      ' * OverTheWire Bandit -- https://overthewire.org/wargames/bandit',
      '',
      'Last login: ' + new Date().toUTCString() + ' from bandit.labs.overthewire.org',
    ].join('\n');
    this._emit(text, cb, 'term-ok');
  }

  /* ------------------------------------------------------------------
   * Advance the SAME session to the next level in place (authentic
   * OverTheWire flow: no reconnect, no DOM teardown). Call only after
   * the SSH-success motd has finished typing (see onCaptureComplete).
   * Keeps existing scrollback; swaps the shell/vfs and prompt so the
   * user lands at the next level's prompt as the new user.
   * ------------------------------------------------------------------ */
  advanceTo(nextLevel) {
    if (this._destroyed || !nextLevel) return;
    this._appendLine('');
    this.level = nextLevel;
    this.shell = new Shell(vfsForLevel(nextLevel.from));
    this.mode = 'shell';
    this.sshTarget = null;
    this.sshHost = null;
    this.sshAttempts = 0;
    this._loadHistory();
    this._renderInputLine();
    this.focus();
  }
}

// Dual-target: the class references DOM only inside methods (never at load),
// so it can be required under Node to unit-test pure helpers like _matchSSHTarget.
if (typeof module !== 'undefined' && module.exports) {
  module.exports = { Terminal };
}
