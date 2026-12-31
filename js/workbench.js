/* OTW Workbench metadata, roadmap placeholders, and Password Vault helpers.
 * Dual-target: browser global + Node export (zero dependencies).
 */

const WARGAMES = [
  {
    id: 'bandit',
    name: 'Bandit',
    status: 'active',
    levels: 33,
    tagline: 'Linux CLI fundamentals, permissions, networking, cron, setuid, and git forensics.',
    focus: ['SSH & shell quoting', 'find / grep / pipes', 'compression & encoding', 'networking / SSL / nmap', 'cron / setuid / git'],
  },
  {
    id: 'leviathan',
    name: 'Leviathan',
    status: 'planned',
    levels: 7,
    tagline: 'Linux binary inspection, ltrace/strace, symlinks, and setuid privilege escalation — with no level hints.',
    focus: ['ltrace / strace', 'setuid binary analysis', 'symlink & race tricks', 'ELF inspection'],
    note: 'Planned next after Bandit: will reuse the split-pane terminal, vault keyring, and hands-on drills.',
  },
  {
    id: 'natas',
    name: 'Natas',
    status: 'planned',
    levels: 34,
    tagline: 'Server-side web security — HTTP headers, source review, SQLi, command injection, and PHP quirks.',
    focus: ['HTTP & cookies', 'source disclosure', 'command & SQL injection', 'session & crypto flaws'],
    note: 'Planned workbench module: HTTP request scratchpad + interactive payload decoder alongside guides.',
  },
  {
    id: 'krypton',
    name: 'Krypton',
    status: 'planned',
    levels: 7,
    tagline: 'Classical & modern cryptography — Caesar, substitution, Vigenère, frequency analysis, and stream ciphers.',
    focus: ['frequency analysis', 'ROT / substitution', 'Vigenère key recovery', 'XOR & PRNG weaknesses'],
    note: 'Planned workbench module: interactive cipher & frequency-analysis panel built right into the split pane.',
  },
];

const TERMINAL_BATCHES = [
  {
    id: 'batch-a',
    range: [13, 18],
    title: 'Batch A — Networking & Keys (Levels 13–18)',
    summary: 'Simulated localhost TCP/TLS listeners, SSH private-key auth, port scanning, and non-interactive SSH commands.',
    commands: ['ssh -i', 'chmod 600', 'nc', 'openssl s_client', 'nmap -sV', 'diff', 'ssh ... <cmd>'],
  },
  {
    id: 'batch-b',
    range: [19, 26],
    title: 'Batch B — Privesc, Cron & Pagers (Levels 19–26)',
    summary: 'Setuid helper execution, local listener handshakes, simulated cron tick + md5sum, 4-digit PIN loops, and pager→vim escape.',
    commands: ['./bandit20-do', './suconnect', 'md5sum', 'cron /var/spool', 'for loops', 'more → vim → :shell'],
  },
  {
    id: 'batch-c',
    range: [27, 33],
    title: 'Batch C — Git Forensics & Final Shell (Levels 27–33)',
    summary: 'In-browser git repo simulator (clone, history diffs, branches, tags, force-add + push hook) and the uppercase shell breakout.',
    commands: ['git clone', 'git log -p', 'git branch -a', 'git checkout', 'git tag / show', 'git add -f / push', '$0'],
  },
];

function batchForLevel(fromLevel) {
  return TERMINAL_BATCHES.find((b) => fromLevel >= b.range[0] && fromLevel <= b.range[1]) || null;
}

/* ---------------------------------------------------------------------
 * Parse pasted plain-text password notes OR JSON into { [levelNum]: pw }.
 * Recognizes formats like:
 *   passowrd to bandit1: ZjLjTmM6FvvyRnrb2rfNWOZOTa6ip5If
 *   to 2: 263JGJPfgU6LtdEvgfWU1XP5yac29mFx
 *   3: MNk8KNH3Usiio41PRUEoDFPqfxLPlSmx
 *   bandit12 = somePasswordHere
 *   {"1":"abc","2":"def"}
 * ------------------------------------------------------------------- */
function parseVaultNotes(text) {
  const out = {};
  if (!text || typeof text !== 'string') return out;
  const trimmed = text.trim();
  if (!trimmed) return out;

  if (trimmed[0] === '{') {
    try {
      const parsed = JSON.parse(trimmed);
      const src = (parsed && typeof parsed.bandit === 'object' && parsed.bandit) ? parsed.bandit : parsed;
      if (src && typeof src === 'object') {
        Object.keys(src).forEach((k) => {
          const num = parseInt(String(k).replace(/^bandit/i, ''), 10);
          const val = typeof src[k] === 'string' ? src[k].trim() : '';
          if (!isNaN(num) && num >= 0 && num <= 33 && val) out[num] = val;
        });
        return out;
      }
    } catch (e) { /* fall through to line parser */ }
  }

  const lines = trimmed.split(/\r?\n/);
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    // Match "(optional text) (bandit|to|level|lvl)? <0-33> (:|=) <token>"
    const m = /(?:^|\b(?:bandit|to|level|lvl)\s*)(\d{1,2})\s*[:=]\s*(\S+)/i.exec(line);
    if (!m) continue;
    const num = parseInt(m[1], 10);
    const val = m[2].trim();
    if (num >= 0 && num <= 33 && val.length >= 4) {
      out[num] = val;
    }
  }
  return out;
}

function exportVaultJSON(vault) {
  return JSON.stringify({
    format: 'otw-workbench-vault-v1',
    exportedAt: new Date().toISOString(),
    bandit: vault || {},
  }, null, 2);
}

function formatTimer(ms) {
  const totalSec = Math.max(0, Math.floor((ms || 0) / 1000));
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return String(mins).padStart(2, '0') + ':' + String(secs).padStart(2, '0');
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    WARGAMES,
    TERMINAL_BATCHES,
    batchForLevel,
    parseVaultNotes,
    exportVaultJSON,
    formatTimer,
  };
}
