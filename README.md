# OTW Workbench — OverTheWire Bandit

An offline, zero-dependency interactive workbench for the [OverTheWire **Bandit**](https://overthewire.org/wargames/bandit/) wargame — combining guides for all 33 level transitions, a **playable in-browser terminal** (levels 0–12), a local **Password Vault**, a randomized **Hands-On Drill Lab**, and a `⌘K` Command Palette.

---

## Start From Zero (Quickstart)

### 1. Open the Workbench
- **Desktop shortcut (macOS):** Double-click **OTW Workbench.app** on your Desktop, or
- **From Terminal:**
  ```sh
  open ~/overthewire/bandit-walkthrough.html
  ```
- **Optional local server:**
  ```sh
  cd ~/overthewire && python3 -m http.server 8765
  # visit http://localhost:8765/bandit-walkthrough.html
  ```
Everything runs 100% offline with zero build step and zero dependencies.

### 2. Choose How to Play
- **Option A — Practice Offline (Levels 0–12):**
  Click **Split** on Level 0 → 1 to use the built-in shell + virtual filesystem right beside the guide. No Terminal app or internet required.
- **Option B — Play Live on OverTheWire (Levels 0–33):**
  1. Open **Terminal** (`⌘Space` → `Terminal`).
  2. Connect to Level 0:
     ```sh
     ssh -p 2220 bandit0@bandit.labs.overthewire.org
     ```
  3. Type `yes` if prompted about host authenticity, then enter password `bandit0` (typing stays invisible).
  4. Solve the level, paste your captured 32-character password into the **Vault** tab (or inline password box), run `exit`, and SSH into the next `banditN` user.

*(Tip: add `Host bandit*` / `HostName bandit.labs.overthewire.org` / `Port 2220` / `User %n` to `~/.ssh/config` so you can type `ssh bandit0`, `ssh bandit1`, etc.)*

### 3. Reset Back to Zero Anytime
Click **Start from 0** in the top bar (or press `⌘K` → *Open Start-from-Zero Setup*) to:
- **Reset Cleared Levels** (keeps Vault passwords & notes),
- **Clear Terminal History**, or
- **Full Reset to Zero** (wipes all local browser state).

---

## What's Inside

- **Guide (Levels 0–33):** Objective, progressive hints, walkthrough phases (`Connect → Solve → Capture → Advance`), concepts, gotchas, inline real-password capture, and persistent per-level notes.
- **Split Workbench + Playable Terminal (Levels 0–12):** Draggable split-pane divider, collapsible sidebar (`[`), Warp-style command blocks (hover to copy output or re-run), pipes (`|`), redirection (`>`, `>>`, `<`, `2>/dev/null`), chaining (`&&`, `;`), globs, `cut`, `help`, `man`, real `reset`, and authentic `ssh banditN@localhost` advance flow.
- **Password Vault:** Local-only `localStorage` keyring for real OverTheWire passwords with mask/reveal, copy-pw, copy-SSH, plain-text notes import, and JSON export/import.
- **Drill Mode:** Active-recall flashcards (0–33) plus a timed, randomized **Hands-On Lab** (0–12) that generates fresh trap filenames and flags every round.
- **Command Palette (`⌘K`) & Opt-in FX/SFX:** Instant jump to levels, commands, vault entries, and actions; optional CRT/node-mesh FX and Web Audio SFX.
- **Roadmap Placeholders:** Planned tabs for Levels 13–33 emulation batches and future wargames (Leviathan, Natas, Krypton).

> **Note on passwords:** The in-browser training terminal uses **realistic fake passwords**, separate from your local **Vault** where you save real OverTheWire passwords.

---

## Project Layout

```
bandit-walkthrough.html   markup + layered high-contrast CSS tokens
index.html                landing redirect
js/icons.js               unified Lucide-style inline SVG icons
js/data.js                level + command-reference content
js/workbench.js           wargame/batch roadmap metadata + vault parsers
js/palette.js             ⌘K command palette search & ranking
js/vfs.js                 per-level VFS (0–12) + randomized drill generator
js/shell.js               tokenizer, pipes/quotes/globs/redirection, commands
js/term.js                terminal UI + Warp-style command blocks + ssh advance
js/fx.js                  opt-in CRT/node-mesh FX + Web Audio SFX
js/app.js                 workbench UI, split pane, setup guide, vault, drill
tests/                    Node test suite (node:test, zero deps)
```

## Tests

```sh
bash tests/run.sh
```
