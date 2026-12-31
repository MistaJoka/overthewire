/* Shell tokenizer + pipeline/redirect parser for the in-browser Bandit terminal.
 * Dual-target: browser global + Node export.
 *
 * Task 4 scope: parsing ONLY. No command execution — that is Task 5.
 */
const V = (typeof require !== 'undefined') ? require('./vfs.js') : window;

/* ---------------------------------------------------------------------
 * Multi-char operators recognized as standalone tokens when unquoted.
 * Longest-match-first order matters: scan '2>/dev/null', '>>', '&&'
 * before the single-char '>' and '|'.
 * ------------------------------------------------------------------- */
const OPERATORS = ['2>/dev/null', '>>', '&&', '>', '<', '|', ';'];

/* ---------------------------------------------------------------------
 * _tokenizeRaw(line): character-scan state machine.
 * Returns { tokens, quoted } where `quoted[i]` is true iff token i came
 * from a quoted (single or double) region (used later to protect it
 * from glob expansion). A token built partially from quoted material
 * (e.g. mixed quoted/unquoted concatenation) is still marked quoted so
 * expandGlobs leaves it alone -- this matches the tests' needs and errs
 * on the side of NOT expanding when any quoting was involved.
 * ------------------------------------------------------------------- */
function _tokenizeRaw(line) {
  const tokens = [];
  const quoted = [];

  let cur = '';
  let curQuoted = false;
  let hasCur = false; // true once we've started building a token (even empty, e.g. "")
  let state = 'unquoted'; // 'unquoted' | 'single' | 'double'

  function flush() {
    if (hasCur) {
      tokens.push(cur);
      quoted.push(curQuoted);
    }
    cur = '';
    curQuoted = false;
    hasCur = false;
  }

  let i = 0;
  const n = line.length;
  while (i < n) {
    const c = line[i];

    if (state === 'single') {
      if (c === "'") {
        state = 'unquoted';
        i++;
      } else {
        cur += c;
        hasCur = true;
        curQuoted = true;
        i++;
      }
      continue;
    }

    if (state === 'double') {
      if (c === '"') {
        state = 'unquoted';
        i++;
      } else if (c === '\\' && i + 1 < n && (line[i + 1] === '"' || line[i + 1] === '\\' || line[i + 1] === '$')) {
        cur += line[i + 1];
        hasCur = true;
        curQuoted = true;
        i += 2;
      } else {
        cur += c;
        hasCur = true;
        curQuoted = true;
        i++;
      }
      continue;
    }

    // state === 'unquoted'
    if (c === ' ' || c === '\t') {
      flush();
      i++;
      continue;
    }

    if (c === "'") {
      state = 'single';
      hasCur = true;
      i++;
      continue;
    }

    if (c === '"') {
      state = 'double';
      hasCur = true;
      i++;
      continue;
    }

    if (c === '\\' && i + 1 < n) {
      // A backslash-escaped char is literal -- mark the token "quoted" so
      // e.g. a hand-escaped '\*' isn't later treated as a glob metachar.
      cur += line[i + 1];
      hasCur = true;
      curQuoted = true;
      i += 2;
      continue;
    }

    // Try multi-char operators first (scanning longest-first: '2>/dev/null',
    // '>>', '&&' before the single-char '>'/'|'). Matches even mid-word (real
    // bash splits "ls>out" into "ls", ">", "out" with no whitespace needed);
    // flush whatever token was being built first so the operator stands alone.
    {
      let matchedOp = null;
      for (const op of OPERATORS) {
        if (line.startsWith(op, i)) { matchedOp = op; break; }
      }
      if (matchedOp) {
        flush();
        tokens.push(matchedOp);
        quoted.push(false);
        i += matchedOp.length;
        continue;
      }
    }

    cur += c;
    hasCur = true;
    i++;
  }

  flush();
  return { tokens, quoted };
}

/* ---------------------------------------------------------------------
 * Glob helpers.
 * ------------------------------------------------------------------- */
function _globToRegExp(glob) {
  let src = '^';
  for (const ch of glob) {
    if (ch === '*') src += '.*';
    else if (ch === '?') src += '.';
    else src += ch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }
  src += '$';
  return new RegExp(src);
}

function _isGlobToken(tok) {
  return tok.indexOf('*') !== -1 || tok.indexOf('?') !== -1;
}

/* ---------------------------------------------------------------------
 * tr SET1 SET2 helper: expand ranges like "A-Z" into an explicit char list.
 * ------------------------------------------------------------------- */
function _expandTrSet(spec) {
  const out = [];
  for (let i = 0; i < spec.length; i++) {
    if (spec[i + 1] === '-' && spec[i + 2] !== undefined) {
      const start = spec.charCodeAt(i);
      const end = spec.charCodeAt(i + 2);
      for (let c = start; c <= end; c++) out.push(String.fromCharCode(c));
      i += 2;
    } else {
      out.push(spec[i]);
    }
  }
  return out;
}

/* ---------------------------------------------------------------------
 * Flag/positional splitter shared by most commands: any token starting
 * with '-' (and longer than just '-') has its letters added individually
 * to a Set; everything else is a positional arg.
 * ------------------------------------------------------------------- */
function _splitFlags(args) {
  const flags = new Set();
  const rest = [];
  for (const a of args) {
    if (a.length > 1 && a[0] === '-') {
      for (const ch of a.slice(1)) flags.add(ch);
    } else {
      rest.push(a);
    }
  }
  return { flags, rest };
}

/* ---------------------------------------------------------------------
 * Shell
 * ------------------------------------------------------------------- */
class Shell {
  constructor(fs) {
    this.fs = fs;
    this.cmds = {
      ls: (a, s) => this._ls(a, s),
      cd: (a) => this._cd(a),
      pwd: () => this._pwd(),
      cat: (a, s) => this._cat(a, s),
      file: (a) => this._file(a),
      find: (a) => this._find(a),
      grep: (a, s) => this._grep(a, s),
      sort: (a, s) => this._sort(a, s),
      uniq: (a, s) => this._uniq(a, s),
      strings: (a, s) => this._strings(a, s),
      base64: (a, s) => this._base64(a, s),
      tr: (a, s) => this._tr(a, s),
      xxd: (a, s) => this._xxd(a, s),
      gzip: (a) => this._gzip(a),
      gunzip: (a) => this._gunzip(a),
      bzip2: (a) => this._bzip2(a),
      bunzip2: (a) => this._bunzip2(a),
      tar: (a) => this._tar(a),
      head: (a, s) => this._head(a, s),
      tail: (a, s) => this._tail(a, s),
      wc: (a, s) => this._wc(a, s),
      cut: (a, s) => this._cut(a, s),
      mkdir: (a) => this._mkdir(a),
      cp: (a) => this._cp(a),
      mv: (a) => this._mv(a),
      echo: (a) => this._echo(a),
      whoami: () => this._whoami(),
      hostname: () => this._hostname(),
      help: () => this._help(),
      man: (a) => this._man(a),
      clear: () => ({ stdout: '\x1b[CLEAR]', stderr: '', code: 0 }),
      reset: () => ({ stdout: '\x1b[RESET]', stderr: '', code: 0 }),
      exit: () => ({ stdout: '\x1b[EXIT]', stderr: '', code: 0 }),
    };
  }

  /* -------------------------------------------------------------------
   * Execution entry points (Task 5).
   * ------------------------------------------------------------------- */

  // run(line): parse -> execute each ; / && sequence -> thread pipes -> apply
  // input/output redirects -> accumulate. '&&' skips when prior exit code is
  // non-zero; ';' runs unconditionally.
  run(line) {
    const sequences = this.parse(line);
    let stdout = '';
    let stderr = '';
    let code = 0;

    for (let sIdx = 0; sIdx < sequences.length; sIdx++) {
      const seq = sequences[sIdx];
      if (sIdx > 0 && seq.cond === '&&' && code !== 0) continue;

      const pipeline = seq.pipeline.filter((c) => c.argv.length > 0);
      if (pipeline.length === 0) continue;

      let stdin = '';
      let result = { stdout: '', stderr: '', code: 0 };

      for (const cmd of pipeline) {
        if (cmd.inputPath) {
          const inRes = this._readInputRedirect(cmd.inputPath);
          if (inRes.err) {
            result = { stdout: '', stderr: cmd.stderrToNull ? '' : inRes.err, code: 1 };
            stdin = '';
            stderr += result.stderr;
            continue;
          }
          stdin = inRes.content;
        }
        result = this.exec1(cmd, stdin);
        stdin = result.stdout;
        // In real bash each stage writes its own stderr to the terminal's
        // fd 2 independently of the pipe, so accumulate EVERY stage's
        // stderr here -- not just the last command's. exec1 has already
        // applied per-command `2>/dev/null` suppression.
        stderr += result.stderr;
      }

      const lastCmd = pipeline[pipeline.length - 1];
      if (lastCmd && lastCmd.redirect && lastCmd.redirect.op && lastCmd.redirect.path) {
        this._writeRedirect(lastCmd.redirect, result);
      } else {
        stdout += result.stdout;
      }

      // Exit code is the LAST stage's code (bash semantics, no pipefail).
      code = result.code;
    }

    return { stdout, stderr, code };
  }

  _readInputRedirect(path) {
    const node = V.nodeAt(this.fs, path);
    if (!node) return { err: 'bash: ' + path + ': No such file or directory\n' };
    if (node.type === 'dir') return { err: 'bash: ' + path + ': Is a directory\n' };
    if (!this._isReadable(node)) return { err: 'bash: ' + path + ': Permission denied\n' };
    return { content: node.content };
  }

  // exec1(cmd, stdin): dispatch a single parsed command through the
  // command table. Unknown commands mirror bash's 127/"command not found".
  exec1(cmd, stdin) {
    const name = cmd.argv[0];
    const fn = name !== undefined ? this.cmds[name] : undefined;
    if (!fn) {
      return { stdout: '', stderr: 'bash: ' + name + ': command not found\n', code: 127 };
    }
    const args = cmd.argv.slice(1);
    let result = fn(args, stdin);
    if (cmd.stderrToNull) result = { stdout: result.stdout, stderr: '', code: result.code };
    return result;
  }

  // `result` is the executed command's { stdout, stderr, code, nodeOverride? }.
  // Most commands only carry plain text in stdout, written as a fresh file
  // node. A handful of Task 6 transforms (xxd -r) need to hand a fully-built
  // node -- carrying non-text metadata like `encoding`/`layers` -- straight
  // through the redirect instead of round-tripping it through a string.
  _writeRedirect(redirect, result) {
    const abs = V.resolvePath(this.fs, redirect.path);
    const { parent, name } = V.parentAndName(this.fs, abs);
    if (!parent || parent.type !== 'dir') return;
    if (result.nodeOverride) {
      parent.entries[name] = result.nodeOverride;
      return;
    }
    const content = result.stdout;
    const existing = parent.entries[name];
    if (redirect.op === '>>' && existing && existing.type === 'file') {
      existing.content += content;
      existing.size = existing.content.length;
    } else {
      parent.entries[name] = V.file(content, { owner: this.fs.user, group: this.fs.user });
    }
  }

  /* -------------------------------------------------------------------
   * Permission model helpers (shared by cat/find).
   * ------------------------------------------------------------------- */
  _isReadable(node) {
    const user = this.fs.user;
    return node.owner === user || !!(node.mode & 0o004);
  }

  _isExecutable(node) {
    const user = this.fs.user;
    return node.owner === user ? !!(node.mode & 0o100) : !!(node.mode & 0o001);
  }

  /* -------------------------------------------------------------------
   * Commands.
   * ------------------------------------------------------------------- */

  _ls(args) {
    const { flags, rest } = _splitFlags(args);
    const path = rest.length ? rest[0] : '.';
    const node = V.nodeAt(this.fs, path);
    if (!node) {
      return { stdout: '', stderr: "ls: cannot access '" + path + "': No such file or directory\n", code: 2 };
    }
    if (node.type === 'file') {
      return { stdout: path + '\n', stderr: '', code: 0 };
    }
    let names = Object.keys(node.entries);
    if (!flags.has('a')) names = names.filter((n) => n[0] !== '.');
    else names = names.concat(['.', '..']);
    names.sort();
    if (flags.has('l')) {
      // `.` stats as this dir; `..` stats as the parent (matches real ls -la).
      const absDir = V.resolvePath(this.fs, path);
      const parentNode = V.nodeAt(this.fs, absDir + '/..') || node;
      const statOf = (name) => (name === '.' ? node : name === '..' ? parentNode : node.entries[name]);
      const lines = names.map((name) => this._lsLongLine(statOf(name), name, flags.has('h')));
      return { stdout: lines.join('\n') + (lines.length ? '\n' : ''), stderr: '', code: 0 };
    }
    return { stdout: names.join('\n') + (names.length ? '\n' : ''), stderr: '', code: 0 };
  }

  _lsLongLine(n, name, human) {
    const modeStr = (n.type === 'dir' ? 'd' : '-') + this._rwxString(n.mode);
    const rawSize = n.type === 'file' ? (n.size !== undefined ? n.size : n.content.length) : 4096;
    const size = human ? this._humanSize(rawSize) : String(rawSize);
    return modeStr + ' 1 ' + n.owner + ' ' + n.group + ' ' + size + ' ' + name;
  }

  _rwxString(mode) {
    const bits = [(mode >> 6) & 7, (mode >> 3) & 7, mode & 7];
    return bits.map((b) => (b & 4 ? 'r' : '-') + (b & 2 ? 'w' : '-') + (b & 1 ? 'x' : '-')).join('');
  }

  _humanSize(n) {
    if (n < 1024) return String(n);
    if (n < 1024 * 1024) return (n / 1024).toFixed(1) + 'K';
    return (n / 1024 / 1024).toFixed(1) + 'M';
  }

  _cd(args) {
    const p = args[0] || this.fs.home;
    const node = V.nodeAt(this.fs, p);
    if (!node || node.type !== 'dir') {
      return { stdout: '', stderr: 'bash: cd: ' + p + ': No such file or directory\n', code: 1 };
    }
    this.fs.cwd = V.resolvePath(this.fs, p);
    return { stdout: '', stderr: '', code: 0 };
  }

  _pwd() {
    return { stdout: this.fs.cwd + '\n', stderr: '', code: 0 };
  }

  _cat(args, stdin) {
    if (args.length === 0) {
      return { stdout: stdin, stderr: '', code: 0 };
    }
    let out = '';
    let err = '';
    let code = 0;
    for (const p of args) {
      const node = V.nodeAt(this.fs, p);
      if (!node) {
        err += 'cat: ' + p + ': No such file or directory\n';
        code = 1;
        continue;
      }
      if (node.type === 'dir') {
        err += 'cat: ' + p + ': Is a directory\n';
        code = 1;
        continue;
      }
      if (!this._isReadable(node)) {
        err += 'cat: ' + p + ': Permission denied\n';
        code = 1;
        continue;
      }
      out += node.content;
    }
    return { stdout: out, stderr: err, code };
  }

  _file(args) {
    if (!args.length) return { stdout: '', stderr: 'file: missing operand\n', code: 1 };
    let out = '';
    let err = '';
    let code = 0;
    for (const p of args) {
      const node = V.nodeAt(this.fs, p);
      if (!node) {
        err += p + ': cannot open (No such file or directory)\n';
        code = 1;
        continue;
      }
      if (node.type === 'dir') {
        out += p + ': directory\n';
        continue;
      }
      out += p + ': ' + this._classify(node) + '\n';
    }
    return { stdout: out, stderr: err, code };
  }

  _classify(node) {
    const content = node.content || '';
    const printable = /^[\x09\x0a\x0d\x20-\x7e]*$/.test(content);
    if (printable) return 'ASCII text';
    if (node.encoding === 'gzip') return 'gzip compressed data';
    if (node.encoding === 'bzip2') return 'bzip2 compressed data';
    if (node.encoding === 'tar') return 'POSIX tar archive';
    if (content.charCodeAt(0) === 0x1f && content.charCodeAt(1) === 0x8b) return 'gzip compressed data';
    if (content.slice(0, 3) === 'BZh') return 'bzip2 compressed data';
    return 'data';
  }

  _find(args) {
    let i = 0;
    let startPath = '.';
    if (args.length && args[0] !== '!' && args[0][0] !== '-') {
      startPath = args[0];
      i = 1;
    }

    const tests = [];
    let negateNext = false;
    for (; i < args.length; i++) {
      const a = args[i];
      if (a === '!') {
        negateNext = true;
        continue;
      }
      let pred = null;
      if (a === '-type') {
        const v = args[++i];
        pred = (node) => (v === 'f' ? node.type === 'file' : node.type === 'dir');
      } else if (a === '-name') {
        const v = args[++i];
        const re = _globToRegExp(v);
        pred = (node, name) => re.test(name);
      } else if (a === '-size') {
        const v = args[++i];
        const n = parseInt(v, 10);
        pred = (node) => node.type === 'file' && node.size === n;
      } else if (a === '-user') {
        const v = args[++i];
        pred = (node) => node.owner === v;
      } else if (a === '-group') {
        const v = args[++i];
        pred = (node) => node.group === v;
      } else if (a === '-readable') {
        pred = (node) => this._isReadable(node);
      } else if (a === '-executable') {
        pred = (node) => this._isExecutable(node);
      } else {
        continue; // unrecognized test: ignore rather than crash
      }
      if (negateNext) {
        const inner = pred;
        pred = (node, name) => !inner(node, name);
        negateNext = false;
      }
      tests.push(pred);
    }

    const startNode = V.nodeAt(this.fs, startPath);
    if (!startNode) {
      return { stdout: '', stderr: "find: '" + startPath + "': No such file or directory\n", code: 1 };
    }
    const startAbs = V.resolvePath(this.fs, startPath);

    const results = [];
    const errors = [];
    const walk = (node, abs) => {
      const name = abs === '/' ? '/' : abs.split('/').filter(Boolean).pop();
      if (tests.every((t) => t(node, name))) results.push(abs);
      if (node.type === 'dir') {
        if (!this._isReadable(node)) {
          errors.push("find: '" + abs + "': Permission denied\n");
          return;
        }
        const names = Object.keys(node.entries).sort();
        for (const n of names) {
          walk(node.entries[n], abs === '/' ? '/' + n : abs + '/' + n);
        }
      }
    };
    walk(startNode, startAbs);

    return { stdout: results.join('\n') + (results.length ? '\n' : ''), stderr: errors.join(''), code: 0 };
  }

  _grep(args, stdin) {
    const { flags, rest } = _splitFlags(args);
    const pattern = rest.shift();
    if (pattern === undefined) return { stdout: '', stderr: 'grep: missing pattern\n', code: 2 };

    let text;
    let err = '';
    let hadError = false;
    if (rest.length) {
      let combined = '';
      for (const p of rest) {
        const node = V.nodeAt(this.fs, p);
        if (!node) {
          err += 'grep: ' + p + ': No such file or directory\n';
          hadError = true;
          continue;
        }
        if (node.type === 'dir') {
          err += 'grep: ' + p + ': Is a directory\n';
          hadError = true;
          continue;
        }
        combined += node.content;
      }
      text = combined;
    } else {
      text = stdin;
    }

    const flagsStr = flags.has('i') ? 'i' : '';
    let re;
    try {
      re = new RegExp(pattern, flagsStr);
    } catch (e) {
      re = new RegExp(pattern.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), flagsStr);
    }

    let lines = text.split('\n');
    if (lines.length && lines[lines.length - 1] === '') lines.pop();
    const matched = lines.filter((l) => re.test(l));
    const out = matched.length ? matched.join('\n') + '\n' : '';
    const code = hadError ? 2 : (matched.length ? 0 : 1);
    return { stdout: out, stderr: err, code };
  }

  _sort(args, stdin) {
    const { flags, rest } = _splitFlags(args);
    let text;
    if (rest.length) {
      let combined = '';
      for (const p of rest) {
        const node = V.nodeAt(this.fs, p);
        if (!node) return { stdout: '', stderr: 'sort: cannot read: ' + p + ': No such file or directory\n', code: 2 };
        combined += node.content;
      }
      text = combined;
    } else {
      text = stdin;
    }
    let lines = text.split('\n');
    if (lines.length && lines[lines.length - 1] === '') lines.pop();
    if (flags.has('n')) lines.sort((a, b) => parseFloat(a) - parseFloat(b));
    else lines.sort();
    if (flags.has('r')) lines.reverse();
    return { stdout: lines.length ? lines.join('\n') + '\n' : '', stderr: '', code: 0 };
  }

  _uniq(args, stdin) {
    const { flags, rest } = _splitFlags(args);
    let text;
    if (rest.length) {
      const node = V.nodeAt(this.fs, rest[0]);
      if (!node) return { stdout: '', stderr: 'uniq: ' + rest[0] + ': No such file or directory\n', code: 1 };
      text = node.content;
    } else {
      text = stdin;
    }
    let lines = text.split('\n');
    if (lines.length && lines[lines.length - 1] === '') lines.pop();

    const groups = [];
    for (const l of lines) {
      if (groups.length && groups[groups.length - 1].line === l) groups[groups.length - 1].count++;
      else groups.push({ line: l, count: 1 });
    }

    let outGroups = groups;
    if (flags.has('u')) outGroups = groups.filter((g) => g.count === 1);
    else if (flags.has('d')) outGroups = groups.filter((g) => g.count > 1);

    const lines2 = outGroups.map((g) => (flags.has('c') ? String(g.count).padStart(7) + ' ' + g.line : g.line));
    return { stdout: lines2.length ? lines2.join('\n') + '\n' : '', stderr: '', code: 0 };
  }

  _strings(args, stdin) {
    let text;
    if (args.length) {
      const node = V.nodeAt(this.fs, args[0]);
      if (!node) return { stdout: '', stderr: 'strings: ' + args[0] + ': No such file or directory\n', code: 1 };
      text = node.content;
    } else {
      text = stdin;
    }
    const lines = [];
    let cur = '';
    for (let i = 0; i < text.length; i++) {
      const code = text.charCodeAt(i);
      if (code >= 0x20 && code <= 0x7e) {
        cur += text[i];
      } else {
        if (cur.length >= 4) lines.push(cur);
        cur = '';
      }
    }
    if (cur.length >= 4) lines.push(cur);
    return { stdout: lines.length ? lines.join('\n') + '\n' : '', stderr: '', code: 0 };
  }

  _base64(args, stdin) {
    const { flags, rest } = _splitFlags(args);
    let text;
    if (rest.length) {
      const node = V.nodeAt(this.fs, rest[0]);
      if (!node) return { stdout: '', stderr: 'base64: ' + rest[0] + ': No such file or directory\n', code: 1 };
      text = node.content;
    } else {
      text = stdin;
    }
    const out = flags.has('d') ? V.b64decode(text) : V.b64encode(text);
    return { stdout: out, stderr: '', code: 0 };
  }

  _tr(args, stdin) {
    if (args.length < 2) return { stdout: '', stderr: 'tr: missing operand\n', code: 1 };
    const set1 = _expandTrSet(args[0]);
    const set2 = _expandTrSet(args[1]);
    const map = {};
    for (let i = 0; i < set1.length; i++) {
      map[set1[i]] = set2[i] !== undefined ? set2[i] : set2[set2.length - 1];
    }
    let out = '';
    for (const ch of stdin) out += map[ch] !== undefined ? map[ch] : ch;
    return { stdout: out, stderr: '', code: 0 };
  }

  _xxd(args, stdin) {
    const { flags, rest } = _splitFlags(args);
    if (flags.has('r')) {
      if (!rest.length) return { stdout: '', stderr: 'xxd: missing operand\n', code: 1 };
      const p = rest[0];
      const node = V.nodeAt(this.fs, p);
      if (!node) return { stdout: '', stderr: 'xxd: ' + p + ': No such file or directory\n', code: 1 };
      if (node.encoding !== 'hex' || !Array.isArray(node.layers) || node.layers.length === 0) {
        return { stdout: '', stderr: "xxd: -r: '" + p + "' is not a recognized hex dump\n", code: 1 };
      }
      // Reversing the hexdump reveals the compression onion's first layer:
      // promote layers[0] into the node's live encoding, demote the rest
      // into `layers`. Handed back as nodeOverride so a `> data` redirect
      // writes the fully-typed node (not just a text blob).
      const built = this._popLayer(node.layers[0], node.layers.slice(1));
      return { stdout: '', stderr: '', code: 0, nodeOverride: built };
    }
    let text;
    if (rest.length) {
      const node = V.nodeAt(this.fs, rest[0]);
      if (!node) return { stdout: '', stderr: 'xxd: ' + rest[0] + ': No such file or directory\n', code: 1 };
      text = node.content;
    } else {
      text = stdin;
    }
    const bytes = [];
    for (let i = 0; i < text.length; i++) bytes.push(text.charCodeAt(i) & 0xff);
    const lines = [];
    for (let i = 0; i < bytes.length; i += 16) {
      const chunk = bytes.slice(i, i + 16);
      const offset = i.toString(16).padStart(8, '0');
      const hexGroups = [];
      for (let j = 0; j < chunk.length; j += 2) {
        const a = chunk[j].toString(16).padStart(2, '0');
        const b = chunk[j + 1] !== undefined ? chunk[j + 1].toString(16).padStart(2, '0') : '';
        hexGroups.push(a + b);
      }
      const hexPart = hexGroups.join(' ').padEnd(39, ' ');
      const asciiPart = chunk.map((b) => (b >= 0x20 && b <= 0x7e ? String.fromCharCode(b) : '.')).join('');
      lines.push(offset + ': ' + hexPart + '  ' + asciiPart);
    }
    return { stdout: lines.join('\n') + (lines.length ? '\n' : ''), stderr: '', code: 0 };
  }

  /* -------------------------------------------------------------------
   * Level-12 decompression onion (Task 6).
   *
   * The level-12 vfs node (js/vfs.js) is `{encoding:'hex', layers:[...]}`
   * where each layers[i] is `{step, encoding, note, content?}` -- a queue
   * of what's revealed by successively peeling the compression stack.
   * The LIVE node, once unwrapped, mirrors _classify()'s existing
   * expectations directly: `node.encoding` holds the CURRENT top type
   * ('gzip' | 'bzip2' | 'tar'), and `node.layers` holds what's still
   * queued up behind it. Content is a non-printable placeholder blob so
   * _classify's ASCII sniff doesn't short-circuit before the encoding
   * check. Popping the last real layer (the trailing {encoding:'ascii',
   * content} entry) yields a plain text node -- no encoding, no layers.
   * ------------------------------------------------------------------- */
  _popLayer(entry, rest) {
    if (entry.encoding === 'ascii') {
      return V.file(entry.content, { owner: this.fs.user, group: this.fs.user });
    }
    const placeholder = '\x00\x01\x02' + entry.encoding + '-blob\x03';
    return V.file(placeholder, {
      owner: this.fs.user,
      group: this.fs.user,
      encoding: entry.encoding,
      layers: rest,
    });
  }

  // Peel the CURRENT top layer off an already-unwrapped node (used by
  // gunzip/bunzip2/tar-xf once the required type has been checked).
  _popTop(node) {
    const layers = Array.isArray(node.layers) ? node.layers : [];
    const next = layers[0];
    const rest = layers.slice(1);
    if (!next) return V.file('', { owner: this.fs.user, group: this.fs.user });
    return this._popLayer(next, rest);
  }

  // Shared by gzip -d/gunzip and bzip2 -d/bunzip2: require the node's
  // current top layer match `requiredType`, else error like coreutils
  // ("gzip: <f>: not in gzip format", exit 1). On success, pop the layer
  // and write the result back, stripping `stripExt` from the filename
  // (mirroring the real mv-to-.gz-then-decompress dance).
  _decompressCmd(label, requiredType, stripExt, args) {
    if (!args.length) return { stdout: '', stderr: label + ': missing operand\n', code: 1 };
    const p = args[0];
    const abs = V.resolvePath(this.fs, p);
    const node = V.nodeAt(this.fs, abs);
    if (!node) return { stdout: '', stderr: label + ": can't stat " + p + ": No such file or directory\n", code: 1 };
    if (node.encoding !== requiredType) {
      return { stdout: '', stderr: label + ': ' + p + ': not in ' + requiredType + ' format\n', code: 1 };
    }
    const newNode = this._popTop(node);
    const outAbs = stripExt ? abs.replace(stripExt, '') : abs;
    const { parent: srcParent, name: srcName } = V.parentAndName(this.fs, abs);
    if (outAbs === abs) {
      if (srcParent) srcParent.entries[srcName] = newNode;
    } else {
      if (srcParent) delete srcParent.entries[srcName];
      const { parent: dstParent, name: dstName } = V.parentAndName(this.fs, outAbs);
      if (dstParent) dstParent.entries[dstName] = newNode;
    }
    return { stdout: '', stderr: '', code: 0 };
  }

  _gzip(args) {
    const { flags, rest } = _splitFlags(args);
    if (flags.has('d')) return this._decompressCmd('gzip', 'gzip', /\.gz$/, rest);
    return { stdout: '', stderr: 'gzip: compression not supported in this simulator\n', code: 1 };
  }

  _gunzip(args) {
    return this._decompressCmd('gzip', 'gzip', /\.gz$/, args);
  }

  _bzip2(args) {
    const { flags, rest } = _splitFlags(args);
    if (flags.has('d')) return this._decompressCmd('bzip2', 'bzip2', /\.bz2$/, rest);
    return { stdout: '', stderr: 'bzip2: compression not supported in this simulator\n', code: 1 };
  }

  _bunzip2(args) {
    return this._decompressCmd('bzip2', 'bzip2', /\.bz2$/, args);
  }

  // Old-style `tar xf <f>` / `tar tf <f>` (mode letters glommed together,
  // no leading dash required -- also accepts `-xf`/`-tf`). `x` extracts
  // (pops the tar layer, drops the `.tar` extension); `t` only lists the
  // archived member's synthetic name, without mutating the node.
  _tar(args) {
    if (args.length < 2) return { stdout: '', stderr: 'tar: missing operand\n', code: 1 };
    let mode = args[0];
    if (mode[0] === '-') mode = mode.slice(1);
    const p = args[1];
    const abs = V.resolvePath(this.fs, p);
    const node = V.nodeAt(this.fs, abs);
    if (!node) return { stdout: '', stderr: 'tar: ' + p + ": Cannot open: No such file or directory\n", code: 1 };
    if (node.encoding !== 'tar') {
      return { stdout: '', stderr: 'tar: ' + p + ': not in tar format\n', code: 1 };
    }
    const layers = Array.isArray(node.layers) ? node.layers : [];
    const memberName = this._tarMemberName(layers[0]);

    if (mode.indexOf('t') !== -1) {
      return { stdout: memberName + '\n', stderr: '', code: 0 };
    }

    const newNode = this._popTop(node);
    const outAbs = abs.replace(/\.tar$/, '');
    const { parent: srcParent, name: srcName } = V.parentAndName(this.fs, abs);
    if (outAbs === abs) {
      if (srcParent) srcParent.entries[srcName] = newNode;
    } else {
      if (srcParent) delete srcParent.entries[srcName];
      const { parent: dstParent, name: dstName } = V.parentAndName(this.fs, outAbs);
      if (dstParent) dstParent.entries[dstName] = newNode;
    }
    return { stdout: '', stderr: '', code: 0 };
  }

  _tarMemberName(nextEntry) {
    if (!nextEntry) return 'data';
    const ext = { gzip: '.gz', bzip2: '.bz2', tar: '.tar', ascii: '' }[nextEntry.encoding] || '';
    return 'data' + ext;
  }

  _head(args, stdin) {
    let n = 10;
    const files = [];
    for (let i = 0; i < args.length; i++) {
      if (args[i] === '-n') n = parseInt(args[++i], 10);
      else if (/^-\d+$/.test(args[i])) n = -parseInt(args[i], 10);
      else files.push(args[i]);
    }
    let text;
    if (files.length) {
      const node = V.nodeAt(this.fs, files[0]);
      if (!node) return { stdout: '', stderr: "head: cannot open '" + files[0] + "' for reading: No such file or directory\n", code: 1 };
      text = node.content;
    } else {
      text = stdin;
    }
    let lines = text.split('\n');
    if (lines.length && lines[lines.length - 1] === '') lines.pop();
    const sel = lines.slice(0, n);
    return { stdout: sel.length ? sel.join('\n') + '\n' : '', stderr: '', code: 0 };
  }

  _tail(args, stdin) {
    let n = 10;
    const files = [];
    for (let i = 0; i < args.length; i++) {
      if (args[i] === '-n') n = parseInt(args[++i], 10);
      else files.push(args[i]);
    }
    let text;
    if (files.length) {
      const node = V.nodeAt(this.fs, files[0]);
      if (!node) return { stdout: '', stderr: "tail: cannot open '" + files[0] + "' for reading: No such file or directory\n", code: 1 };
      text = node.content;
    } else {
      text = stdin;
    }
    let lines = text.split('\n');
    if (lines.length && lines[lines.length - 1] === '') lines.pop();
    const sel = n > 0 ? lines.slice(-n) : lines.slice(0);
    return { stdout: sel.length ? sel.join('\n') + '\n' : '', stderr: '', code: 0 };
  }

  _wc(args, stdin) {
    const { flags, rest } = _splitFlags(args);
    let text;
    if (rest.length) {
      const node = V.nodeAt(this.fs, rest[0]);
      if (!node) return { stdout: '', stderr: 'wc: ' + rest[0] + ': No such file or directory\n', code: 1 };
      text = node.content;
    } else {
      text = stdin;
    }
    const lineCount = (text.match(/\n/g) || []).length;
    const byteCount = text.length;
    const suffix = rest.length ? ' ' + rest[0] : '';
    if (flags.has('l') && !flags.has('c')) return { stdout: lineCount + suffix + '\n', stderr: '', code: 0 };
    if (flags.has('c') && !flags.has('l')) return { stdout: byteCount + suffix + '\n', stderr: '', code: 0 };
    return { stdout: lineCount + ' ' + byteCount + suffix + '\n', stderr: '', code: 0 };
  }

  _cut(args, stdin) {
    let delim = '\t';
    let fieldSpec = null;
    const files = [];
    for (let i = 0; i < args.length; i++) {
      const a = args[i];
      if (a === '-d' && i + 1 < args.length) { delim = args[++i]; }
      else if (a.startsWith('-d') && a.length > 2) { delim = a.slice(2); }
      else if (a === '-f' && i + 1 < args.length) { fieldSpec = args[++i]; }
      else if (a.startsWith('-f') && a.length > 2) { fieldSpec = a.slice(2); }
      else { files.push(a); }
    }
    if (!fieldSpec) {
      return { stdout: '', stderr: 'cut: you must specify a list of fields (-f)\n', code: 1 };
    }
    const indices = new Set();
    for (const part of fieldSpec.split(',')) {
      const m = /^(\d+)-(\d+)$/.exec(part);
      if (m) {
        const start = parseInt(m[1], 10), end = parseInt(m[2], 10);
        for (let k = start; k <= end; k++) if (k >= 1) indices.add(k - 1);
      } else {
        const n = parseInt(part, 10);
        if (!isNaN(n) && n >= 1) indices.add(n - 1);
      }
    }
    const sortedIdx = Array.from(indices).sort((a, b) => a - b);

    let text = '';
    if (files.length) {
      const node = V.nodeAt(this.fs, files[0]);
      if (!node) return { stdout: '', stderr: 'cut: ' + files[0] + ': No such file or directory\n', code: 1 };
      if (node.type === 'dir') return { stdout: '', stderr: 'cut: ' + files[0] + ': Is a directory\n', code: 1 };
      if (!this._isReadable(node)) return { stdout: '', stderr: 'cut: ' + files[0] + ': Permission denied\n', code: 1 };
      text = node.content;
    } else {
      text = stdin;
    }

    const lines = text.split('\n');
    if (lines.length && lines[lines.length - 1] === '') lines.pop();
    const out = lines.map((line) => {
      if (line.indexOf(delim) === -1) return line;
      const parts = line.split(delim);
      return sortedIdx.map((idx) => (idx < parts.length ? parts[idx] : '')).join(delim);
    });
    return { stdout: out.length ? out.join('\n') + '\n' : '', stderr: '', code: 0 };
  }

  _help() {
    const out = [
      'OTW Workbench shell — built-in commands:',
      '  navigation : ls (-l -a -h), cd, pwd, find, file',
      '  reading    : cat, head, tail, wc, strings, grep (-i -v)',
      '  transforms : sort (-n -r), uniq (-u -c -d), cut (-d -f), tr, base64 (-d)',
      '  archives   : xxd (-r), gzip/gunzip, bzip2/bunzip2, tar (xf/tf)',
      '  files      : mkdir (-p), cp, mv, echo',
      '  session    : ssh bandit<N>@localhost, man <cmd>, reset, clear, whoami, exit',
      '',
      'Operators: | (pipe)  > / >> (write/append)  < (stdin)  2>/dev/null  &&  ;',
      'Tip: run `man <cmd>` for flags, or `reset` to restore a fresh level filesystem.',
    ];
    return { stdout: out.join('\n') + '\n', stderr: '', code: 0 };
  }

  _man(args) {
    if (!args.length) {
      return { stdout: '', stderr: 'What manual page do you want?\nFor example, try \'man find\'.\n', code: 1 };
    }
    const q = args[0].toLowerCase();
    const builtins = {
      ls: { desc: 'List directory contents.', flags: [['-a', 'include hidden dotfiles'], ['-l', 'long format with perms, owner, size'], ['-h', 'human-readable sizes']] },
      cd: { desc: 'Change the current working directory (defaults to home).', flags: [['..', 'move up to parent directory'], ['~', 'home directory']] },
      pwd: { desc: 'Print the absolute path of the current working directory.', flags: [] },
      cat: { desc: 'Print file contents (or stdin) to standard output.', flags: [['./-', 'read a file literally named "-"']] },
      file: { desc: 'Determine file type from content / magic bytes.', flags: [] },
      find: { desc: 'Recursively search for files matching criteria.', flags: [['-type f|d', 'regular file or directory'], ['-name PAT', 'filename glob match'], ['-size Nc', 'exact size in bytes'], ['-user U / -group G', 'match owner/group'], ['-readable / -executable', 'permission checks'], ['!', 'negate next predicate']] },
      grep: { desc: 'Print lines matching a pattern.', flags: [['-i', 'case-insensitive match'], ['-v', 'invert match (exclude matching lines)']] },
      sort: { desc: 'Sort lines of text.', flags: [['-n', 'numeric sort'], ['-r', 'reverse order']] },
      uniq: { desc: 'Filter adjacent matching lines (usually after sort).', flags: [['-u', 'only unique (non-repeated) lines'], ['-c', 'prefix with occurrence count'], ['-d', 'only duplicate lines']] },
      cut: { desc: 'Extract selected fields from each line.', flags: [['-d DELIM', 'field delimiter (default tab)'], ['-f LIST', 'fields to print, e.g. -f2 or -f1,3 or -f2-4']] },
      strings: { desc: 'Print sequences of printable characters in binary files.', flags: [] },
      base64: { desc: 'Encode or decode Base64 data.', flags: [['-d', 'decode Base64 back to text']] },
      tr: { desc: 'Translate or delete characters from stdin.', flags: [["'A-Za-z' 'N-ZA-Mn-za-m'", 'ROT13 character substitution'], ['-d SET', 'delete characters in SET']] },
      xxd: { desc: 'Make a hexdump or reverse one back to binary.', flags: [['-r', 'reverse hexdump into binary']] },
      gzip: { desc: 'Compress or decompress .gz files.', flags: [['-d', 'decompress (same as gunzip)']] },
      gunzip: { desc: 'Decompress .gz files.', flags: [] },
      bzip2: { desc: 'Compress or decompress .bz2 files.', flags: [['-d', 'decompress (same as bunzip2)']] },
      bunzip2: { desc: 'Decompress .bz2 files.', flags: [] },
      tar: { desc: 'List or extract tar archives.', flags: [['tf FILE', 'list archive members'], ['xf FILE', 'extract archive']] },
      head: { desc: 'Output the first lines of a file or stdin.', flags: [['-n N', 'print first N lines (default 10)']] },
      tail: { desc: 'Output the last lines of a file or stdin.', flags: [['-n N', 'print last N lines (default 10)']] },
      wc: { desc: 'Count lines and bytes.', flags: [['-l', 'line count only'], ['-c', 'byte count only']] },
      mkdir: { desc: 'Create directories.', flags: [['-p', 'create parent directories as needed']] },
      cp: { desc: 'Copy a file or directory.', flags: [] },
      mv: { desc: 'Move or rename a file or directory.', flags: [] },
      echo: { desc: 'Print arguments to standard output.', flags: [] },
      ssh: { desc: 'Connect to the next Bandit level with the captured password.', flags: [['banditN@localhost', 'advance to level N in this terminal'], ['-p 2220', 'real OverTheWire port (accepted here too)']] },
      reset: { desc: 'Clear scrollback and restore a fresh filesystem snapshot for this level.', flags: [] },
      clear: { desc: 'Clear terminal scrollback (keeps filesystem changes).', flags: [] },
      help: { desc: 'List available commands and shell operators.', flags: [] },
      man: { desc: 'Show concise usage and flags for a command.', flags: [] },
    };

    // Pull enriched info from browser TOOLS global when available.
    let toolMatch = null;
    try {
      if (typeof TOOLS !== 'undefined' && Array.isArray(TOOLS)) {
        toolMatch = TOOLS.find((t) => t.name.toLowerCase() === q || t.q === q || (t.re && t.re.test(q)));
      }
    } catch (e) {}

    const b = builtins[q];
    if (!b && !toolMatch) {
      return { stdout: '', stderr: 'No manual entry for ' + args[0] + '\n', code: 1 };
    }
    const clean = (s) => String(s || '').replace(/<[^>]+>/g, '').replace(/&gt;/g, '>').replace(/&lt;/g, '<').replace(/&amp;/g, '&');
    const desc = b ? b.desc : clean(toolMatch.desc);
    const flags = (b && b.flags.length) ? b.flags : (toolMatch && toolMatch.flags ? toolMatch.flags : []);
    const lines = [q.toUpperCase() + '(1) — OTW Workbench Manual', '', 'DESCRIPTION', '  ' + desc];
    if (flags.length) {
      lines.push('', 'OPTIONS');
      flags.forEach((f) => lines.push('  ' + f[0].padEnd(22) + clean(f[1])));
    }
    if (toolMatch && toolMatch.real) {
      lines.push('', 'IN THE FIELD', '  ' + clean(toolMatch.real));
    }
    return { stdout: lines.join('\n') + '\n', stderr: '', code: 0 };
  }

  _mkdir(args) {
    const { flags, rest } = _splitFlags(args);
    let err = '';
    let code = 0;
    for (const p of rest) {
      const abs = V.resolvePath(this.fs, p);
      const existing = V.nodeAt(this.fs, abs);
      if (existing) {
        err += "mkdir: cannot create directory '" + p + "': File exists\n";
        code = 1;
        continue;
      }
      const { parent, name } = V.parentAndName(this.fs, abs);
      if (!parent) {
        if (flags.has('p')) {
          this._mkdirp(abs);
          continue;
        }
        err += "mkdir: cannot create directory '" + p + "': No such file or directory\n";
        code = 1;
        continue;
      }
      parent.entries[name] = V.dir({}, { owner: this.fs.user, group: this.fs.user });
    }
    return { stdout: '', stderr: err, code };
  }

  _mkdirp(abs) {
    const parts = abs.split('/').filter(Boolean);
    let cur = this.fs.tree;
    for (const part of parts) {
      if (!cur.entries[part]) cur.entries[part] = V.dir({}, { owner: this.fs.user, group: this.fs.user });
      cur = cur.entries[part];
    }
  }

  _cp(args) {
    if (args.length < 2) return { stdout: '', stderr: 'cp: missing file operand\n', code: 1 };
    const src = args[0];
    const dst = args[1];
    const node = V.nodeAt(this.fs, src);
    if (!node) return { stdout: '', stderr: "cp: cannot stat '" + src + "': No such file or directory\n", code: 1 };

    let dstAbs = V.resolvePath(this.fs, dst);
    const dstNode = V.nodeAt(this.fs, dstAbs);
    if (dstNode && dstNode.type === 'dir') {
      const base = src.split('/').filter(Boolean).pop();
      dstAbs = (dstAbs === '/' ? '' : dstAbs) + '/' + base;
    }
    const { parent, name } = V.parentAndName(this.fs, dstAbs);
    if (!parent) return { stdout: '', stderr: "cp: cannot create '" + dst + "': No such file or directory\n", code: 1 };
    parent.entries[name] = JSON.parse(JSON.stringify(node));
    return { stdout: '', stderr: '', code: 0 };
  }

  _mv(args) {
    const r = this._cp(args);
    if (r.code !== 0) return r;
    const src = args[0];
    const { parent, name } = V.parentAndName(this.fs, V.resolvePath(this.fs, src));
    if (parent) delete parent.entries[name];
    return { stdout: '', stderr: '', code: 0 };
  }

  _echo(args) {
    return { stdout: args.join(' ') + '\n', stderr: '', code: 0 };
  }

  _whoami() {
    return { stdout: this.fs.user + '\n', stderr: '', code: 0 };
  }

  _hostname() {
    return { stdout: 'bandit\n', stderr: '', code: 0 };
  }

  // Public: returns just the token array (tests assert on this directly).
  tokenize(line) {
    return _tokenizeRaw(line).tokens;
  }

  // Internal: tokens + parallel quoted-flag array, used by parse().
  _tokenizeWithQuotes(line) {
    return _tokenizeRaw(line);
  }

  expandGlobs(tokens, quoted) {
    quoted = quoted || tokens.map(() => false);

    return tokens.map((tok, idx) => {
      if (quoted[idx]) return tok;
      if (!_isGlobToken(tok)) return tok;

      // Support a path prefix before the glob (e.g. "./inhere/-file*" or
      // "/var/log/*"): match the glob against the NAMED directory's entries,
      // not always the shell's cwd, then re-prepend that same prefix to
      // each match so results still resolve from wherever the caller is.
      const slashIdx = tok.lastIndexOf('/');
      const dirPart = slashIdx >= 0 ? tok.slice(0, slashIdx) : null;
      const basePart = slashIdx >= 0 ? tok.slice(slashIdx + 1) : tok;
      if (!_isGlobToken(basePart)) return tok; // glob chars only in the dir part -- leave literal

      const dirNode = V.nodeAt(this.fs, dirPart !== null ? (dirPart || '/') : this.fs.cwd);
      const names = (dirNode && dirNode.type === 'dir') ? Object.keys(dirNode.entries) : [];

      const re = _globToRegExp(basePart);
      const leadingDotGlob = basePart[0] === '*'; // bash: leading * shouldn't match a leading dot
      const matches = names.filter((name) => {
        if (leadingDotGlob && name[0] === '.') return false;
        return re.test(name);
      }).sort();

      if (matches.length === 0) return tok;
      const prefix = dirPart !== null ? dirPart + '/' : '';
      return matches.map((m) => prefix + m); // caller flattens
    }).reduce((acc, item) => {
      if (Array.isArray(item)) acc.push(...item);
      else acc.push(item);
      return acc;
    }, []);
  }

  parse(line) {
    const { tokens, quoted } = this._tokenizeWithQuotes(line);
    // NOTE: globs are expanded across the WHOLE token stream before splitting
    // on ;/&&/|/redirects.
    const expanded = this.expandGlobs(tokens, quoted);

    const sequences = [];
    const semiGroups = _splitOn(expanded, ';');
    for (const semiTokens of semiGroups) {
      if (semiTokens.length === 0) continue;
      const andGroups = _splitOn(semiTokens, '&&');
      andGroups.forEach((seqTokens, idx) => {
        if (seqTokens.length === 0) return;
        const pipeline = _splitOn(seqTokens, '|').map((cmdTokens) => _parseCommand(cmdTokens));
        sequences.push({ pipeline, cond: idx === 0 ? ';' : '&&' });
      });
    }

    return sequences;
  }
}

function _splitOn(tokens, sep) {
  const groups = [[]];
  for (const tok of tokens) {
    if (tok === sep) groups.push([]);
    else groups[groups.length - 1].push(tok);
  }
  return groups;
}

function _parseCommand(tokens) {
  const argv = [];
  const redirect = { op: null, path: null };
  let inputPath = null;
  let stderrToNull = false;

  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i];
    if (tok === '2>/dev/null') {
      stderrToNull = true;
    } else if (tok === '>' || tok === '>>') {
      redirect.op = tok;
      i++;
      redirect.path = tokens[i] !== undefined ? tokens[i] : null;
    } else if (tok === '<') {
      i++;
      inputPath = tokens[i] !== undefined ? tokens[i] : null;
    } else {
      argv.push(tok);
    }
  }

  return { argv, redirect, inputPath, stderrToNull };
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { Shell };
}
