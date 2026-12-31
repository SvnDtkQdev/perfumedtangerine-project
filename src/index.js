#!/usr/bin/env node

const chalk = require('chalk');
const inquirer = require('inquirer');
const figlet = require('figlet');
const gradient = require('gradient-string');
const boxen = require('boxen');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { spawn, spawnSync } = require('child_process');

// ============================================
// CONFIGURATION & CONSTANTS
// ============================================

const APP_DIR = path.join(__dirname, '..');
const SRC_DIR = __dirname;
const APP_VERSION = '13.0.9';
const APP_AUTHOR = 'Svn DtkQdev';
// Exact character range allowed as main-menu [marker] after returning to the main menu:
// !@#$%^&*()`~13690 -=_+[]{}\|;:'",.<>/?
const MARKER_POOL = [..."!@#$%^&*()`~13690-=_+[]{}\\|;:'\",.<>/?"];

const MENU_OPTIONS = [
  { id: 1,  label: 'select NTFS volume',      desc: 'Select NTFS volume(s) for operations (multiple volumes supported)' },
  { id: 2,  label: 'auto-fix',                desc: 'Run safe automatic NTFS fixes on selected volume(s)' },
  { id: 3,  label: 'check filesystem integrity', desc: 'Check NTFS structure/metadata (read-only diagnostics)' },
  { id: 4,  label: 'check mounting errors',   desc: 'Diagnose mounting and NTFS-related errors (shows list on first run)' },
  { id: 5,  label: 'fix read-only mount',     desc: 'Clear dirty/hibernation flags and diagnose read-only mount causes' },
  { id: 6,  label: 'bad blocks fix',          desc: 'Scan for bad blocks and report/guide repair actions' },
  { id: 7,  label: 'repair MFT',              desc: 'Run MFT-related diagnostics and best-effort repair steps' },
  { id: 8,  label: 'rebuild $Bitmap',         desc: 'Clear bad sector list / bitmap-related fix attempts' },
  { id: 9,  label: 'fix $LogFile',            desc: 'Fix journal/log-related issues (dirty log recovery attempts)' },
  { id: 10, label: 'clear dirty flag',        desc: 'Clear NTFS dirty flag (common fix for mount refusal/read-only)' },
  { id: 11, label: 'informations',            desc: 'Display app, system, dependencies, and selected volume information' },
  { id: 12, label: 'system dependencies',     desc: 'Install/verify/troubleshoot local deps (ntfs-3g, ntfsfix, badblocks)' },
  { id: 13, label: 'help & usage',            desc: 'Show help, safety notes, and keyboard shortcuts' },
  { id: 14, label: 'advanced options',        desc: 'Advanced diagnostics and guided repair utilities' },
  { id: 15, label: 'chkdsk NTFS fix - beta',  desc: 'Full Linux chkdsk-style kit: multi-pass fix, dirty/hiber clear, mount verify' },
  { id: 16, label: 'dd fix bad blocks',       desc: 'Guided low-level block overwrite for specific bad sectors (DANGEROUS)' },
  { id: 17, label: 'force mount',             desc: 'FORCE mount NTFS (data loss assumed; overwrites / aggressive force)' },
];

const STATUS_BAR_LENGTH = 60;
const KEY_IMAGE_PATH = path.join(SRC_DIR, 'redkeys.png');
const DEPS_DIR = path.join(APP_DIR, 'deps');
const DEPS_BIN_DIR = path.join(DEPS_DIR, 'usr', 'bin');
const DEPS_ENV_SCRIPT = path.join(DEPS_DIR, 'env.sh');

// Key image geometry. The source image (redkeys.png) is 2:1. A terminal cell is about
// twice as tall as it is wide, so 70 columns x 18 rows is shown as a ~2:1 picture
// ("70x35" in half-block pixels). It is scaled down automatically on small terminals.
const KEY_IMG_COLS = 70;
const KEY_IMG_ROWS = 18;
const KEY_IMG_MIN_ROWS = 8;        // below this the image is hidden instead of drawn tiny
const KEY_IMG_ROWS_RESERVED = 30;  // rows needed by title + info lines + the 18-row menu

// ============================================
// STATE MANAGEMENT (resets on restart)
// ============================================

let sessionState = {
  selectedOption: null,
  optionStatus: {},      // { [id]: { done, marker, color } }
  initialMarkers: {},    // { [id]: markerChar }
  selectedVolumes: [],
  selectedVolumeDetails: {}, // path -> { path, size, model, label, diskModel, diskSize, vendor }
  sessionCount: 0,
  lastCompletedOption: null,
  mountingErrorsOutput: '',
  showMountingErrors: false, // persistent in menu after first run until re-run refreshes
};

// ---------------------------------------------------------------------------
// Key image (static-chafa)
//
// BUG THAT USED TO MAKE THE APP EXIT SILENTLY ~2 SECONDS AFTER START:
// `new Chafa()` without arguments, on a TTY, starts an asynchronous terminal probe: it
// takes over stdin for ~300 ms (raw mode + escape-sequence queries) and, when it ends,
// calls stdin.pause(). If that happens after inquirer has opened the main-menu prompt,
// stdin is left paused, the Node event loop becomes empty and the process quits with
// exit code 0 and no message. The probe is skipped ONLY when pixelMode, cellW and cellH
// are ALL passed explicitly, so we always pass all three.
// pixelMode SYMBOLS additionally forces plain text blocks; otherwise the library
// auto-selects kitty/sixel/iTerm2 graphics on kitty, Konsole, WezTerm, Ghostty, ...
// which would corrupt the text layout of the menus.
// ---------------------------------------------------------------------------
let chafaLib = null;
let chafaLoadError = null;
try {
  chafaLib = require('static-chafa');
} catch (e) {
  chafaLoadError = e; // e.g. no prebuilt binary for this platform: run without the image
}

let chafaInstance = null;
function getChafa() {
  if (chafaInstance || !chafaLib) return chafaInstance;
  try {
    const { Chafa, PixelMode, ColorSpace, DitherMode, CanvasMode, ColorExtractor } = chafaLib;
    // Quality-first config: same cell geometry (KEY_IMG_COLS x KEY_IMG_ROWS) keeps
    // proportions/aspect ratio identical to the main menu layout. workFactor=1,
    // diffusion dither, DIN99d color space and preprocessing maximize color depth.
    chafaInstance = new Chafa({
      termW: KEY_IMG_COLS,
      termH: KEY_IMG_ROWS,
      pixelMode: PixelMode.SYMBOLS, // text only (avoids kitty/sixel layout corruption)
      cellW: 8,                     // explicit => no terminal probe / stdin pause
      cellH: 16,
      canvasMode: CanvasMode.TRUECOLOR,
      symbols: 'all',
      fillSymbols: 'block+solid+space',
      colorSpace: ColorSpace.DIN99D,
      colorExtractor: ColorExtractor.MEDIAN,
      ditherMode: DitherMode.DIFFUSION,
      workFactor: 1.0,
      preprocessing: 1,
      fgOnly: 0,
      tuned: 0,
    });
  } catch (e) {
    chafaLoadError = e;
    chafaInstance = null;
  }
  return chafaInstance;
}

const keyImageCache = new Map();
let titleCache = null;

function getTitleText() {
  if (titleCache === null) {
    try {
      titleCache = figlet.textSync('NTFS-REPAIR', { font: 'Small', horizontalLayout: 'fitted' });
    } catch (_) {
      titleCache = 'NTFS-REPAIR';
    }
  }
  return titleCache;
}

// ============================================
// COLOR HELPERS
// ============================================

const colors = {
  keyRed: chalk.hex('#FF0000'),
  keyOrange: chalk.hex('#FF8C00'),
  arrowGreen: chalk.hex('#00FF00'),
  dashYellow: chalk.hex('#FFFF00'),
  dashOrange: chalk.hex('#FF8C00'),
  hashGray: chalk.hex('#808080'),
  bracketWhite: chalk.hex('#FFFFFF'),
  bracketYellow: chalk.hex('#FFFF00'),
  starCyan: chalk.hex('#00FFFF'),
  optionLabel: chalk.hex('#FFFFFF'),
  optionDesc: chalk.hex('#888888'),
  optionNumber: chalk.hex('#00FFFF'),
  selectedOption: chalk.hex('#FFD700'),
  completedOption: chalk.hex('#00FF00'),
  title: gradient(['#FF0000', '#FF8C00', '#FFFF00']),
  subtitle: chalk.hex('#888888'),
  border: chalk.hex('#444444'),
  warning: chalk.hex('#FFAA00'),
  danger: chalk.hex('#FF4444'),
  success: chalk.hex('#00FF00'),
  info: chalk.hex('#00FFFF'),
  volumeSelected: chalk.hex('#00FF00'),
  volumeUnselected: chalk.hex('#888888'),
  dim: chalk.hex('#666666'),
};

const markerColors = [
  chalk.hex('#FF0000'),   // Red
  chalk.hex('#FF8C00'),   // Orange
  chalk.hex('#FFFF00'),   // Yellow
  chalk.hex('#00FF00'),   // Green
  chalk.hex('#00FFFF'),   // Cyan
  chalk.hex('#0088FF'),   // Blue-ish
  chalk.hex('#FF00FF'),   // Magenta
  chalk.hex('#FFFFFF'),   // White
  chalk.hex('#FF6B6B'),   // Light red
  chalk.hex('#B388FF'),   // Purple
  chalk.hex('#00FF7F'),   // SpringGreen
  chalk.hex('#FF1493'),   // DeepPink
  chalk.hex('#1E90FF'),   // DodgerBlue
  chalk.hex('#FFD700'),   // Gold
  chalk.hex('#ADFF2F'),   // GreenYellow
];

function getRandomMarker(exclude) {
  const pool = exclude ? MARKER_POOL.filter(ch => ch !== exclude) : MARKER_POOL;
  return pool[Math.floor(Math.random() * pool.length)];
}

function getRandomMarkerColor(excludeFn) {
  const pool = excludeFn ? markerColors.filter(fn => fn !== excludeFn) : markerColors;
  return pool[Math.floor(Math.random() * pool.length)];
}

function initializeMarkers() {
  if (Object.keys(sessionState.initialMarkers).length === 0) {
    MENU_OPTIONS.forEach(opt => {
      sessionState.initialMarkers[opt.id] = getRandomMarker();
    });
  }
}

// ============================================
// UTILITIES
// ============================================

function clearScreen() {
  // Hard clear so previous menu/option text cannot bleed into the next screen
  // (esp. after option 4 mounting-errors result -> main menu).
  try {
    process.stdout.write('\x1b[?25l');   // hide cursor while clearing
    process.stdout.write('\x1b[?1049l'); // leave alternate screen buffer
    process.stdout.write('\x1b[0m');     // reset all attributes
    process.stdout.write('\x1bc');      // RIS full reset (many terminals)
    process.stdout.write('\x1b[2J');     // erase entire screen
    process.stdout.write('\x1b[3J');     // erase scrollback
    process.stdout.write('\x1b[H');      // cursor to 1;1
    process.stdout.write('\x1b[0J');     // erase down from cursor
    if (typeof process.stdout.cursorTo === 'function') process.stdout.cursorTo(0, 0);
    if (typeof process.stdout.clearScreenDown === 'function') process.stdout.clearScreenDown();
    if (typeof process.stdout.write === 'function' && process.stdout.isTTY) {
      try { process.stdout.write(''); } catch (_) {}
    }
    process.stdout.write('\x1b[?25h');   // show cursor
  } catch (_) {
    try { process.stdout.write('\x1b[2J\x1b[3J\x1b[H\x1b[?25h'); } catch (__) {}
  }
}

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

function isRoot() {
  return !!(process.getuid && process.getuid() === 0);
}

function handlePromptError(err, context = 'operation') {
  if (err && err.code === 'ERR_USE_AFTER_CLOSE') {
    clearScreen();
    console.error(colors.danger(`\nTerminal input was closed during ${context}.`));
    console.error(colors.info('Please run NTFS-REPAIR directly in an interactive terminal.'));
    process.exit(1);
  }
  throw err;
}

async function safePrompt(questions, context = 'prompt') {
  try {
    return await inquirer.prompt(questions);
  } catch (err) {
    handlePromptError(err, context);
  }
}

// Quote a value so the shell receives it as ONE literal word (paths with spaces,
// quotes, $ ... are safe). Always use it when putting a path/device into a command.
function shq(value) {
  return "'" + String(value).replace(/'/g, "'\\''") + "'";
}

const SBIN_DIRS = ['/usr/local/sbin', '/usr/sbin', '/sbin'];
const SHELL = (fs.existsSync('/bin/bash') || fs.existsSync('/usr/bin/bash')) ? 'bash' : 'sh';
const toolCache = new Map();

function searchPathDirs() {
  const fromEnv = String(process.env.PATH || '').split(':').filter(Boolean);
  // local ./deps build first, then the environment PATH, then the usual (s)bin dirs
  // (a non-root shell often lacks /sbin and /usr/sbin).
  return [...new Set([DEPS_BIN_DIR, ...fromEnv, '/usr/local/bin', '/usr/bin', '/bin', ...SBIN_DIRS])];
}

// Pure-JS replacement for `bash -lc "command -v X"`: no login shell is spawned (that was
// slow, spawned dozens of times and could print junk from profile scripts) and nothing
// is interpolated into a shell command line.
function findExecutable(name) {
  if (toolCache.has(name)) return toolCache.get(name);
  let found = null;
  for (const dir of searchPathDirs()) {
    const candidate = path.join(dir, name);
    try {
      if (fs.statSync(candidate).isFile()) {
        fs.accessSync(candidate, fs.constants.X_OK);
        found = candidate;
        break;
      }
    } catch (_) { /* not in this directory */ }
  }
  toolCache.set(name, found);
  return found;
}

function commandExists(cmd) {
  return !!findExecutable(cmd);
}

function resolveToolPath(tool) {
  return findExecutable(tool) || tool;
}

// Environment for every child process: complete PATH + libs of the local ./deps build.
function toolEnv() {
  const env = { ...process.env, PATH: searchPathDirs().join(':') };
  const libDirs = ['lib', 'lib64'].map(d => path.join(DEPS_DIR, 'usr', d)).filter(d => fs.existsSync(d));
  if (libDirs.length) {
    env.LD_LIBRARY_PATH = [...libDirs, process.env.LD_LIBRARY_PATH].filter(Boolean).join(':');
  }
  return env;
}

// Synchronous runner: only for short commands. Long/unknown-duration commands must use
// runCommandAsync() so the progress animation keeps running.
function runCommandCapture(cmd, opts = {}) {
  const timeout = opts.timeout ?? 30000;
  const maxBuffer = opts.maxBuffer ?? 4 * 1024 * 1024;
  const r = spawnSync(SHELL, ['-c', cmd], {
    encoding: 'utf8',
    timeout,
    maxBuffer,
    env: toolEnv(),
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const stdout = r.stdout ? String(r.stdout) : '';
  const stderr = r.stderr ? String(r.stderr) : '';
  let extra = '';
  if (r.error) {
    extra = r.error.code === 'ETIMEDOUT' ? `[Timed out after ${timeout}ms]` : String(r.error.message || r.error);
  }
  const code = typeof r.status === 'number' ? r.status : -1;
  return { code, stdout, stderr, output: [stdout, stderr, extra].filter(Boolean).join('\n') };
}

// Asynchronous runner (stdout+stderr merged, in order). Never blocks the event loop.
function runCommandAsync(cmd, opts = {}) {
  const timeout = opts.timeout ?? 30000;
  const maxBuffer = opts.maxBuffer ?? 8 * 1024 * 1024;
  return new Promise((resolve) => {
    let out = '';
    let finished = false;
    let timedOut = false;
    let child;
    const finish = (code) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      if (timedOut) out += `\n[Timed out after ${timeout}ms]`;
      resolve({ code: timedOut ? -1 : (code ?? -1), stdout: out, stderr: '', output: out });
    };
    const timer = setTimeout(() => {
      timedOut = true;
      try { child && child.kill('SIGKILL'); } catch (_) {}
    }, timeout);
    try {
      child = spawn(SHELL, ['-c', cmd], { stdio: ['ignore', 'pipe', 'pipe'], env: toolEnv() });
    } catch (e) {
      out = String((e && e.message) || e);
      return finish(-1);
    }
    const onData = (d) => { if (out.length < maxBuffer) out += d.toString(); };
    child.stdout.on('data', onData);
    child.stderr.on('data', onData);
    child.on('error', (e) => { out += '\n' + String((e && e.message) || e); finish(-1); });
    child.on('close', (code) => finish(code));
  });
}

// `ntfsinfo -m <volume>` (first <lines> lines), or a friendly message when not installed.
function ntfsinfoCmd(volume, lines = 60) {
  if (!commandExists('ntfsinfo')) return 'echo "ntfsinfo does not exist / not available"';
  return `${shq(resolveToolPath('ntfsinfo'))} -m ${shq(volume)} 2>&1 | head -${lines}`;
}

function isReadOnlyOptions(options) {
  // matches the "ro" mount option only (NOT "errors=remount-ro", "uid=..." etc.)
  return /(^|,)ro(,|$)/.test(String(options || ''));
}

function truncate(text, max) {
  const t = String(text);
  if (max <= 0) return '';
  return t.length <= max ? t : t.slice(0, Math.max(0, max - 1)) + '…';
}

function termCols() {
  return process.stdout.columns || 100;
}

function formatBox(title, body, borderColor = 'cyan') {
  return boxen(
    (title ? colors.title(title) + '\n\n' : '') + body,
    { padding: 1, margin: 1, borderStyle: 'round', borderColor }
  );
}

function hr(width = 70, ch = '─') {
  return colors.border(ch.repeat(Math.max(10, width)));
}

// ============================================
// IMAGE / HEADER RENDERING
// ============================================

// Size of the key image for the current terminal (null = do not show it).
function computeKeyImageSize() {
  const cols = process.stdout.columns || 80;
  const rows = process.stdout.rows || 40;
  const scale = Math.min(1, (cols - 2) / KEY_IMG_COLS, (rows - KEY_IMG_ROWS_RESERVED) / KEY_IMG_ROWS);
  if (!(scale > 0)) return null;
  const outRows = Math.round(KEY_IMG_ROWS * scale);
  if (outRows < KEY_IMG_MIN_ROWS) return null;
  return { cols: Math.max(10, Math.floor(KEY_IMG_COLS * scale)), rows: outRows };
}

// Rendered once per size and cached: it used to be re-decoded (735 KB PNG) on every
// single frame of every progress animation.
async function getKeyImageLines() {
  const size = computeKeyImageSize();
  if (!size) return [];
  const chafa = getChafa();
  if (!chafa) return [];
  const key = `${size.cols}x${size.rows}`;
  if (keyImageCache.has(key)) return keyImageCache.get(key);
  let lines;
  try {
    if (!fs.existsSync(KEY_IMAGE_PATH)) {
      lines = [colors.warning('[Key image does not exist: ' + KEY_IMAGE_PATH + ']')];
    } else {
      chafa.updateConfig({ termW: size.cols, termH: size.rows });
      const result = chafa.render(fs.readFileSync(KEY_IMAGE_PATH));
      lines = String(result.ansi || '').split('\n');
      while (lines.length && !lines[lines.length - 1].trim()) lines.pop();
    }
  } catch (e) {
    lines = [colors.warning('[Key Image Error] ' + (e && e.message ? e.message : String(e)))];
  }
  keyImageCache.set(key, lines);
  return lines;
}

async function drawHeader({ showVolumes = true, showMountingErrors = true } = {}) {
  initializeMarkers();
  console.log(colors.title(getTitleText()));
  console.log('');
  const imageLines = await getKeyImageLines();
  if (imageLines.length) {
    imageLines.forEach(line => console.log(line));
    console.log('');
  }

  if (showVolumes) {
    if (sessionState.selectedVolumes.length > 0) {
      const parts = sessionState.selectedVolumes.map(path => {
        const d = sessionState.selectedVolumeDetails[path] || {};
        const company = d.company || d.diskModel || d.model || '';
        const label = d.label ? ` "${d.label}"` : '';
        const size = d.size ? ` ${d.size}` : '';
        if (company) return `${path} (${company}${label}${size})`;
        return path + (label || size ? ` (${(label + size).trim()})` : '');
      });
      console.log(colors.volumeSelected('Selected volumes: ') + colors.info(parts.join(', ')));
    } else {
      console.log(colors.warning('Selected volumes: ') + colors.dim('(none) - use option 1 to select'));
    }
  }

  if (showMountingErrors && sessionState.showMountingErrors) {
    // Do NOT dump the full option-4 report here — it flooded the main menu and
    // visually replaced title / key image / selected volumes. One-line notice only.
    console.log('');
    console.log(colors.info('Mounting errors check (option 4): ') +
      colors.dim('last report kept — re-run option 4 to refresh; full text was shown after the check.'));
  }

  console.log('');
  console.log(hr(72));
}

async function drawFullInterface(options = {}) {
  clearScreen();
  await sleep(20);
  clearScreen();
  await drawHeader(options);
}

// ============================================
// VOLUME DETECTION / SELECTION
// ============================================

function getNTFSVolumes() {
  const volumes = [];
  function fmtSize(bytes) {
    const n = Number(bytes);
    if (!isFinite(n) || n <= 0) return 'Unknown';
    const units = ['B', 'KB', 'MB', 'GB', 'TB'];
    let i = 0, v = n;
    while (v >= 1024 && i < units.length - 1) { v /= 1024; i++; }
    return (i === 0 ? String(v) : v.toFixed(1)) + units[i];
  }

  try {
    // Include VENDOR + MODEL so we can show company/disk name (usually on parent disk)
    const r = runCommandCapture(
      "lsblk -J -b -o NAME,PATH,FSTYPE,SIZE,MOUNTPOINT,MOUNTPOINTS,RO,MODEL,VENDOR,LABEL,UUID,TYPE,TRAN 2>/dev/null || " +
      "lsblk -J -b -o NAME,PATH,FSTYPE,SIZE,MOUNTPOINT,RO,MODEL,LABEL,UUID,TYPE 2>/dev/null",
      { timeout: 12000 }
    );
    const data = JSON.parse(r.stdout);

    function traverse(blockDevices, parentCtx) {
      if (!blockDevices) return;
      for (const dev of blockDevices) {
        const vendor = (dev.vendor || '').trim();
        const model = (dev.model || '').trim();
        const ctx = {
          diskModel: model || (parentCtx && parentCtx.diskModel) || '',
          diskVendor: vendor || (parentCtx && parentCtx.diskVendor) || '',
          diskSize: (dev.type === 'disk' && dev.size) ? fmtSize(dev.size)
            : (parentCtx && parentCtx.diskSize) || '',
          diskName: (dev.type === 'disk' ? (dev.name || '') : (parentCtx && parentCtx.diskName) || ''),
          diskPath: (dev.type === 'disk' ? (dev.path || ('/dev/' + (dev.name || ''))) : (parentCtx && parentCtx.diskPath) || ''),
          transport: (dev.tran || (parentCtx && parentCtx.transport) || ''),
        };
        // Prefer combined company name: "Vendor Model"
        const company = [ctx.diskVendor, ctx.diskModel].filter(Boolean).join(' ').trim()
          || ctx.diskModel || ctx.diskVendor || '';

        if (String(dev.fstype || '').toLowerCase() === 'ntfs') {
          const devPath = dev.path || ('/dev/' + dev.name);
          const mp = dev.mountpoint
            || (Array.isArray(dev.mountpoints) ? (dev.mountpoints.filter(Boolean)[0] || '') : (dev.mountpoints || ''))
            || 'not mounted';
          volumes.push({
            path: devPath,
            name: dev.name || devPath,
            size: fmtSize(dev.size),
            sizeBytes: Number(dev.size) || 0,
            mountpoint: mp,
            ro: (dev.ro === true || dev.ro === '1' || dev.ro === 1) ? 'ro' : 'rw',
            model: model || ctx.diskModel || '',
            vendor: vendor || ctx.diskVendor || '',
            company: company || 'Unknown disk',
            diskModel: ctx.diskModel || '',
            diskVendor: ctx.diskVendor || '',
            diskSize: ctx.diskSize || fmtSize(dev.size),
            diskName: ctx.diskName || '',
            diskPath: ctx.diskPath || '',
            transport: ctx.transport || '',
            label: (dev.label || '').trim(),
            uuid: dev.uuid || '',
            selected: sessionState.selectedVolumes.includes(devPath),
          });
        }
        if (dev.children) traverse(dev.children, ctx);
      }
    }
    traverse(data.blockdevices, null);
  } catch (e) {
    try {
      const output = runCommandCapture("blkid -t TYPE=ntfs -o device 2>/dev/null", { timeout: 10000 }).stdout;
      output.trim().split('\n').filter(Boolean).forEach(p => {
        const devPath = p.trim();
        // Enrich from lsblk single device if possible
        let company = '', size = 'Unknown', label = '', model = '';
        try {
          const one = runCommandCapture(
            `lsblk -n -b -o SIZE,MODEL,VENDOR,LABEL,TYPE ${devPath.replace(/[^a-zA-Z0-9/_\-]/g, '')} 2>/dev/null; ` +
            `lsblk -n -b -o SIZE,MODEL,VENDOR -d $(lsblk -n -o PKNAME ${devPath.replace(/[^a-zA-Z0-9/_\-]/g, '')} 2>/dev/null | head -1 | sed 's|^|/dev/|') 2>/dev/null`,
            { timeout: 5000 }
          ).stdout.trim();
          // best-effort parse ignored if empty
        } catch (_) {}
        volumes.push({
          path: devPath,
          name: devPath.replace('/dev/', ''),
          size,
          sizeBytes: 0,
          mountpoint: 'Unknown',
          ro: '?',
          model,
          vendor: '',
          company: company || 'Unknown disk',
          diskModel: model,
          diskVendor: '',
          diskSize: size,
          diskName: '',
          diskPath: '',
          transport: '',
          label,
          uuid: '',
          selected: sessionState.selectedVolumes.includes(devPath),
        });
      });
    } catch (_) {}
  }
  return volumes;
}

// ---- progress bar --------------------------------------------------------
// The header (title + image + info) is drawn ONCE; only the 3 progress lines are redrawn
// in place. Previously the whole screen (including the image) was cleared and re-rendered
// every 120 ms, which flickered badly and re-decoded the PNG on every frame.
const PROGRESS_LINES = 3; // blank line + bar line + hint line

function buildProgressBar(position, { done = false } = {}) {
  const frames = STATUS_BAR_LENGTH;
  const open = colors.bracketYellow('[');
  const close = colors.bracketYellow(']');
  if (done) return open + colors.starCyan('*'.repeat(frames)) + close;
  // Animation: [$####...] -> [>$###...] -> [->$##...] -> [-------------->$]
  // '>' always immediately before '$'. When arrowPos == maxPos, the head replaces
  // the last '#' so the bar is fully filled: [----------------------------->$]
  const headLen = 2; // '>' + '$'
  const maxPos = Math.max(0, frames - headLen);
  const arrowPos = Math.min(Math.max(0, position), maxPos);
  const dashes = colors.dashOrange('-'.repeat(arrowPos));
  const head = colors.arrowGreen('>') + colors.keyRed('$');
  const hashes = colors.hashGray('#'.repeat(Math.max(0, frames - arrowPos - headLen)));
  return open + dashes + head + hashes + close;
}

/** Inclusive max head position so the bar can replace the final '#'. */
function progressMaxPos() {
  return Math.max(0, STATUS_BAR_LENGTH - 2);
}

// Draws one progress frame. With rewind=true the previous frame is erased first; erase +
// redraw go out in ONE write so the terminal never shows the empty gap in between.
function drawProgressFrame(bar, label, hint = '', rewind = false) {
  // Keep every line shorter than the terminal width, otherwise the line wraps and the
  // "rewind PROGRESS_LINES lines" below would leave garbage on screen.
  const room = termCols() - (STATUS_BAR_LENGTH + 2) - 5;
  process.stdout.write(
    (rewind ? `\x1b[${PROGRESS_LINES}A\x1b[0J` : '') +
    '\n  ' + bar + '  ' + colors.info(truncate(label, room)) + '\n' +
    (hint ? colors.dim('  ' + truncate(hint, termCols() - 4)) : '') + '\n'
  );
}

// Runs `work()` (must return a Promise and must NOT block the event loop) while an
// animated progress bar is shown. Returns the value produced by `work`.
async function runWithProgress(label, work, { hint = 'Working... please wait', showMountingErrors = false } = {}) {
  clearScreen();
  await drawHeader({ showVolumes: true, showMountingErrors: false });
  let finished = false;
  let value;
  let error = null;
  const task = Promise.resolve()
    .then(work)
    .then((v) => { value = v; }, (e) => { error = e; })
    .then(() => { finished = true; });
  let i = 0;
  let drawn = false;
  while (!finished) {
    drawProgressFrame(buildProgressBar(i % (progressMaxPos() + 1)), label, hint, drawn);
    drawn = true;
    await Promise.race([sleep(120), task]);
    i++;
  }
  await task;
  drawProgressFrame(buildProgressBar(0, { done: true }), label, '', drawn);
  await sleep(3000); // cyan stars hold 3 seconds before bar disappears
  if (error) throw error;
  return value;
}

async function animateProgress(label, duration = 1200) {
  const maxPos = progressMaxPos();
  const steps = maxPos + 1; // 0 .. maxPos inclusive so last '#' is replaced
  const frameDuration = Math.max(20, Math.floor(duration / steps));
  clearScreen();
  await drawHeader({ showVolumes: true, showMountingErrors: false });
  for (let i = 0; i <= maxPos; i++) {
    drawProgressFrame(buildProgressBar(i), label, '', i > 0);
    await sleep(frameDuration);
  }
  // Final frame: head has replaced the last '#', then cyan stars for 3s
  drawProgressFrame(buildProgressBar(0, { done: true }), label, '', true);
  await sleep(3000);
}

async function selectVolumesMenu() {
  await animateProgress('Detecting NTFS volumes...', 1200);
  const volumes = getNTFSVolumes();
  clearScreen();
  await drawHeader({ showVolumes: true, showMountingErrors: false });
  console.log('\n' + colors.title('SELECT NTFS VOLUME(S)'));
  console.log(colors.subtitle('SPACE = tick/untick a volume, ENTER = confirm. Multiple volumes supported.\n'));

  if (volumes.length === 0) {
    console.log(colors.warning('No NTFS volumes detected. (does not exist / none found)'));
    console.log(colors.dim('Tips: run as root (sudo), ensure disks are connected, and NTFS partitions exist.'));
    console.log('');
    await safePrompt([{ type: 'input', name: 'continue', message: colors.subtitle('Press ENTER to return...') }], 'volume selection (no volumes)');
    return { changed: false };
  }

  const infoRoom = termCols() - 10;
  const choices = volumes.map(v => {
    // Rich line: path | partition size | company/disk | volume label | mount | ro
    const company = v.company || [v.vendor, v.model || v.diskModel].filter(Boolean).join(' ').trim() || 'Unknown disk';
    const diskSz = v.diskSize && v.diskSize !== v.size ? ` disk ${v.diskSize}` : '';
    const volLabel = v.label ? `label="${v.label}"` : '';
    const tran = v.transport ? v.transport : '';
    const bits = [
      v.path.padEnd(12),
      String(v.size || '?').padEnd(7),
      company.slice(0, 28),
      diskSz,
      volLabel,
      String(v.mountpoint || '').slice(0, 14),
      v.ro,
      tran,
    ].filter(Boolean).join('  ');
    return { name: colors.optionNumber(truncate(bits, infoRoom)), value: v.path, checked: v.selected };
  });
  // Cache details for main-menu display after confirm
  sessionState._volumeCatalog = {};
  volumes.forEach(v => { sessionState._volumeCatalog[v.path] = v; });
  choices.push(new inquirer.Separator());
  // Last option confirms the selection. Must be reachable with arrow keys (pageSize large enough).
  choices.push({ name: colors.warning('← Back (keep current selection)'), value: '__back__' });

  // Confirmation rule:
  // - Tick volume(s) with SPACE.
  // - Navigate to "Back (keep current selection)", tick it with SPACE, then press ENTER
  //   to confirm. Selected volumes are only applied when "__back__" is among the checked
  //   items. This makes the last option the explicit confirmation step.
  // - If ENTER is pressed without "__back__" checked, re-prompt with a clear message
  //   so volumes are not silently dropped and the user can still reach the last option.
  let confirmed = false;
  let picked = [];
  while (!confirmed) {
    const ans = await safePrompt([{
      type: 'checkbox',
      name: 'picked',
      message: colors.info('Select NTFS volumes (SPACE to tick volumes + Back, ENTER to confirm):'),
      choices,
      pageSize: Math.max(20, choices.length + 2),
      loop: true,
    }], 'volume selection');

    picked = (ans && ans.picked) || [];
    if (picked.includes('__back__')) {
      confirmed = true;
      break;
    }
    console.log(colors.warning('\n  To confirm, also tick "← Back (keep current selection)" then press ENTER.'));
    console.log(colors.dim('  (Or tick Back alone to keep the previous selection and return.)\n'));
    // Preserve ticks for the next prompt
    choices.forEach(c => {
      if (c && typeof c === 'object' && 'value' in c && c.value !== undefined) {
        c.checked = picked.includes(c.value);
      }
    });
  }

  const volumesPicked = picked.filter(x => !String(x).startsWith('__'));
  // Back alone = keep current selection unchanged
  if (volumesPicked.length === 0 && picked.includes('__back__')) {
    return { changed: false };
  }
  sessionState.selectedVolumes = volumesPicked;
  const catalog = sessionState._volumeCatalog || {};
  const details = {};
  volumesPicked.forEach(path => {
    const v = catalog[path] || { path };
    details[path] = {
      path,
      size: v.size || '',
      label: v.label || '',
      company: v.company || v.diskModel || v.model || '',
      model: v.model || v.diskModel || '',
      vendor: v.vendor || v.diskVendor || '',
      diskSize: v.diskSize || '',
      diskName: v.diskName || '',
      transport: v.transport || '',
    };
  });
  sessionState.selectedVolumeDetails = details;
  return { changed: true };
}

// ============================================
// RESULT / OUTPUT DISPLAY
// ============================================

function printOutputBlock(text) {
  const lines = String(text || '').replace(/\r\n/g, '\n').split('\n');
  if (lines.length === 0) {
    console.log(colors.dim('(no output)'));
    return;
  }
  for (const line of lines) {
    if (/^===|^--- SUMMARY ---/.test(line)) console.log(colors.info(line));
    else if (/^--- /.test(line)) console.log(colors.optionLabel(line));
    else if (/error|fail|corrupt|dirty|denied|invalid|cannot|unable|refused|not found|unsupported|warning/i.test(line)) console.log(colors.warning(line));
    else if (/success|ok|clean|fixed|completed|no errors/i.test(line)) console.log(colors.success(line));
    else console.log(colors.optionDesc(line));
  }
}

async function showResultScreen({ title, summaryLines = [], output = '', status = 'info', wait = true }) {
  clearScreen();
  await drawHeader({ showVolumes: true, showMountingErrors: false });
  const color = status === 'success' ? 'green' : status === 'warning' ? 'yellow' : status === 'danger' ? 'red' : 'cyan';
  const icon = status === 'success' ? '✓' : status === 'warning' ? '⚠' : status === 'danger' ? '✗' : 'ℹ';
  const head = `${icon} ${title}`;
  const summary = summaryLines.length ? summaryLines.map(l => `• ${l}`).join('\n') : '';
  console.log(boxen((status === 'danger' ? colors.danger(head) : status === 'warning' ? colors.warning(head) : status === 'success' ? colors.success(head) : colors.info(head)) + (summary ? '\n\n' + colors.optionDesc(summary) : ''), { padding: 1, margin: 1, borderStyle: 'round', borderColor: color }));

  if (output && String(output).trim()) {
    console.log(colors.info('Output / Details:'));
    console.log(hr(72));
    printOutputBlock(output);
    console.log(hr(72));
  }

  if (wait) {
    await safePrompt([{ type: 'input', name: 'continue', message: colors.subtitle('Press ENTER to return to menu...') }], 'result screen');
  }
}

// ============================================
// SAFETY / CHECKS
// ============================================

function getMountInfo(volume) {
  const r = runCommandCapture(`findmnt -nr -o TARGET,FSTYPE,OPTIONS,SOURCE ${shq(volume)} 2>/dev/null`, { timeout: 8000 });
  const line = (r.output || '').trim();
  if (!line) return { mounted: false, raw: '', mountpoint: '', options: '' };
  const parts = line.split(/\s+/);
  return {
    mounted: true,
    raw: line,
    mountpoint: parts[0] || '',
    fstype: parts[1] || '',
    options: parts[2] || '',
  };
}

function ensureVolumeUnmountedForWrite(volume, operationLabel) {
  const mi = getMountInfo(volume);
  if (mi.mounted) {
    return {
      ok: false,
      reason: `${operationLabel} requires the volume to be unmounted. Currently mounted at "${mi.mountpoint}" (${mi.options}). Unmount it first (e.g. sudo umount ${volume}).`,
      mountInfo: mi,
    };
  }
  return { ok: true, mountInfo: mi };
}

function requireRootMessage() {
  if (isRoot()) return null;
  return 'Root privileges are required for most NTFS repair operations. Run with: sudo ntfs-repair (or sudo ksvn / sudo ntfsre-pair).';
}

// ============================================
// SHARED REPAIR HELPERS
// Used by menu fix functions to actually repair NTFS volumes safely and reliably.
// ============================================

function kernelSupportsNtfs3() {
  try { return /\bntfs3\b/.test(fs.readFileSync('/proc/filesystems', 'utf8')); } catch (_) { return false; }
}

function getBlockDevReadOnly(volume) {
  if (!commandExists('blockdev')) return null;
  const r = runCommandCapture(`blockdev --getro ${shq(volume)} 2>/dev/null`, { timeout: 5000 });
  return r.code === 0 ? /^1$/.test((r.output || '').trim()) : null;
}

// Read NTFS geometry from `ntfsinfo -m`: sector size (for badblocks -b), cluster size,
// volume flags/state, and MFT/bitmap info. Safe read-only call.
function getNtfsGeometry(volume) {
  const geo = { sectorSize: 512, clusterSize: 4096, volumeFlags: '', volumeState: '', raw: '' };
  if (!commandExists('ntfsinfo')) return geo;
  const r = runCommandCapture(`${shq(resolveToolPath('ntfsinfo'))} -m ${shq(volume)} 2>&1 | head -80`, { timeout: 20000 });
  geo.raw = r.output || '';
  const get = (label) => {
    const m = geo.raw.match(new RegExp('^\\s*' + escapeRegExp(label) + ':\\s*(.+)$', 'im'));
    return m ? m[1].trim() : '';
  };
  const sec = parseInt(get('Sector Size'), 10);
  const clu = parseInt(get('Cluster Size'), 10);
  if (Number.isFinite(sec) && sec >= 512 && sec <= 65536 && (sec & (sec - 1)) === 0) geo.sectorSize = sec;
  if (Number.isFinite(clu) && clu >= 512 && clu <= 1048576) geo.clusterSize = clu;
  geo.volumeFlags = get('Volume Flags');
  geo.volumeState = get('Volume State');
  return geo;
}

// Detect real dirty/hibernation/chkdsk signals without false positives on healthy output
// ("Processing of $MFT and $MFTMirr completed successfully", "NTFS partition was processed successfully").
function detectNtfsIssues(text) {
  const t = String(text || '');
  return {
    dirty: /\b(dirty|unclean)\b/i.test(t) && !/(not dirty|no dirty|dirty flag cleared|cleared dirty flag)/i.test(t),
    hiber: /hibernat|hiberfil|\bfast startup\b/i.test(t),
    chkdsk: /\bchkdsk\b/i.test(t),
    integrity: INTEGRITY_RE.test(t),
  };
}

// Definitive mountability check via ntfs-3g.probe (RO + RW); falls back to a real
// temporary RO/RW mount + write test when the probe is unavailable.
// Returns { ro, rw, write, detail }.
async function probeNtfsMountability(volume, { withWriteTest = true } = {}) {
  const v = shq(volume);
  const res = { ro: false, rw: false, write: false, detail: '' };
  const probeBin = resolveToolPath('ntfs-3g.probe');
  if (commandExists('ntfs-3g.probe')) {
    const roR = await runCommandAsync(`${shq(probeBin)} --readonly ${v} 2>&1; echo EC:$?`, { timeout: 60000 });
    const rwR = await runCommandAsync(`${shq(probeBin)} --readwrite ${v} 2>&1; echo EC:$?`, { timeout: 60000 });
    res.ro = /EC:0/.test(roR.output || '');
    res.rw = /EC:0/.test(rwR.output || '');
    res.detail = `probe ro=${res.ro} rw=${res.rw}`;
    if (res.rw && withWriteTest && isRoot() && !getMountInfo(volume).mounted) {
      const vres = await verifyNtfsWrite(volume);
      res.write = vres.ok;
      res.detail += ` write=${res.write} (${vres.detail})`;
    } else if (res.rw) {
      res.write = res.rw;
    }
    return res;
  }

  // Fallback: actual temporary mount test
  if (!isRoot()) { res.detail = 'root required for mountability test'; return res; }
  const mp = fs.mkdtempSync(path.join(os.tmpdir(), 'ntfsrepair-mntprobe-'));
  const mq = shq(mp);
  const ro = await runCommandAsync(`(${ntfs3gBinMountCommand(volume, mq, 'ro')}) 2>&1; echo EC:$?; umount ${mq} 2>&1 || true`, { timeout: 45000 });
  res.ro = /EC:0/.test(ro.output || '');
  try { fs.rmdirSync(mp); } catch (_) {}
  if (withWriteTest) {
    const vres = await verifyNtfsWrite(volume);
    res.rw = vres.ok;
    res.write = vres.ok;
    res.detail = `mount ro=${res.ro} rw=${res.rw} write=${res.write} (${vres.detail})`;
  } else {
    const mp2 = fs.mkdtempSync(path.join(os.tmpdir(), 'ntfsrepair-mntprobe-'));
    const mq2 = shq(mp2);
    const rw = await runCommandAsync(`(${ntfs3gBinMountCommand(volume, mq2, 'rw,force,remove_hiberfile')}) 2>&1; echo EC:$?; umount ${mq2} 2>&1 || true`, { timeout: 90000 });
    res.rw = /EC:0/.test(rw.output || '');
    res.detail = `mount ro=${res.ro} rw=${res.rw}`;
    try { fs.rmdirSync(mp2); } catch (_) {}
  }
  return res;
}

// Build the best available mount command for a volume (prefer ntfs-3g when kernel ntfs3
// is unavailable; kernel ntfs3 first when the module is actually loaded).
function ntfs3gBinMountCommand(volume, mountQuoted, opts) {
  const v = shq(volume);
  const ntfs3g = resolveToolPath('ntfs-3g');
  const useNtfs3g = ntfs3g && commandExists('ntfs-3g');
  if (useNtfs3g) {
    return `${shq(ntfs3g)} -o ${opts} ${v} ${mountQuoted}`;
  }
  const kOpts = opts.split(',').filter(o => o !== 'remove_hiberfile' && o !== 'allow_other' && o !== 'windows_names').join(',');
  return `mount -t ntfs3 -o ${kOpts || 'rw'} ${v} ${mountQuoted}`;
}

// Bring a volume offline before any write-stage repair so ntfsfix never writes to a
// mounted NTFS (which can corrupt metadata). Returns { mounted, mountpoint, blockRo }.
async function bringVolumeOffline(volume, { aggressive = false, log = null } = {}) {
  const append = log || (() => {});
  const vq = shq(volume);
  await runCommandAsync('sync', { timeout: 15000 });
  const blockRo = getBlockDevReadOnly(volume);
  if (blockRo && isRoot()) {
    const clr = await runCommandAsync(`blockdev --setrw ${vq} 2>&1`, { timeout: 10000 });
    append(`blockdev --setrw ${vq}: ${clr.code === 0 ? 'cleared RO block flag' : (clr.output || 'failed')}`);
  }
  let mi = getMountInfo(volume);
  if (!mi.mounted) return { mounted: false, mountpoint: '', blockRo };

  const mp = mi.mountpoint ? shq(mi.mountpoint) : '';
  const tries = [
    mp ? `umount ${mp} 2>&1` : null,
    `umount ${vq} 2>&1`,
    `fuser -vkm ${vq} 2>&1 || true`,
    mp ? `fuser -vkm ${mp} 2>&1 || true` : null,
    `udisksctl unmount -b ${vq} 2>&1 || true`,
    `umount -l ${vq} 2>&1`,
    aggressive ? `umount -f ${vq} 2>&1 || true` : null,
  ].filter(Boolean);
  for (const c of tries) {
    const r = await runCommandAsync(c, { timeout: 25000 });
    if (r.output && r.output.trim()) append(r.output.trim());
    mi = getMountInfo(volume);
    if (!mi.mounted) break;
  }
  await runCommandAsync('sync', { timeout: 10000 });
  mi = getMountInfo(volume);
  append(mi.mounted
    ? 'WARNING: volume is still mounted — write stages are SKIPPED to protect NTFS metadata. Close file managers and retry.'
    : 'Volume offline — safe for write-stage repairs.');
  return { mounted: mi.mounted, mountpoint: mi.mountpoint || '', blockRo };
}

// Remove Windows hibernation/Fast Startup lock via ntfs-3g remove_hiberfile, then
// replay journal and clear the dirty flag. Returns true when a cleanup cycle succeeded.
async function removeHibernationAndReplay(volume, { log = null } = {}) {
  const append = log || (() => {});
  const ntfs3g = resolveToolPath('ntfs-3g');
  const ntfsfix = shq(resolveToolPath('ntfsfix'));
  const vq = shq(volume);
  if (!ntfs3g || !commandExists('ntfs-3g') || !isRoot() || getMountInfo(volume).mounted) return false;
  const mp = fs.mkdtempSync(path.join(os.tmpdir(), 'ntfsrepair-hiber-'));
  const mq = shq(mp);
  const attempts = [
    ntfs3gBinMountCommand(volume, mq, 'rw,remove_hiberfile,force,recover'),
    ntfs3gBinMountCommand(volume, mq, 'rw,remove_hiberfile,force'),
    ntfs3gBinMountCommand(volume, mq, 'rw,remove_hiberfile'),
    ntfs3gBinMountCommand(volume, mq, 'rw,force,recover'),
  ];
  let ok = false;
  for (const cmd of attempts) {
    append(`$ ${cmd}`);
    const mr = await runCommandAsync(`(${cmd}) 2>&1; echo EC:$?`, { timeout: 90000 });
    append(mr.output || '(no output)');
    if (/EC:0/.test(mr.output || '') || getMountInfo(volume).mounted) {
      ok = true;
      const clean = await runCommandAsync(
        `rm -f ${mq}/hiberfil.sys ${mq}/Hiberfil.sys 2>&1 || true; sync; ` +
        `umount ${mq} 2>&1 || umount -l ${mq} 2>&1 || true`,
        { timeout: 90000 }
      );
      if (clean.output && clean.output.trim()) append(clean.output.trim());
      append('Hibernation file removed and journal replayed.');
      break;
    }
  }
  try { fs.rmdirSync(mp); } catch (_) {}
  if (getMountInfo(volume).mounted) {
    await runCommandAsync(`umount ${vq} 2>&1 || umount -l ${vq} 2>&1 || true`, { timeout: 20000 });
  }
  if (ok && !getMountInfo(volume).mounted) {
    const d = await runCommandAsync(`${ntfsfix} -d ${shq(volume)} 2>&1`, { timeout: 90000 });
    append(`$ ${ntfsfix} -d ${shq(volume)}`);
    append(d.output || '(no output)');
  }
  return ok;
}

// ============================================
const NTFS_SYSTEM_INODES = ['$MFT','$MFTMirr','$LogFile','$Volume','$AttrDef','.','$Bitmap','$Boot','$BadClus','$Secure','$UpCase','$Extend','$Extend/$Reparse','$Extend/$ObjId','$Extend/$Quota','$Extend/$UsnJrnl'];

function getParentDisk(volume) {
  if (!/^\/dev\//.test(volume)) return null;
  if (/^\/dev\/(nvme|mmcblk|loop|nbd|dm-\d)/.test(volume)) return volume.replace(/p?\d+$/, '');
  return volume.replace(/\d+$/, '');
}

function parseVolumeFlags(flags) {
  const v = parseInt(String(flags || '').replace(/^0x/i, ''), 16);
  if (!Number.isFinite(v)) return { raw: flags || '', dirty: false, logInUse: false };
  return { raw: flags || '', dirty: !!(v & 0x0001), logInUse: !!(v & 0x0002) };
}

async function checkSystemInodes(volume, { log = null } = {}) {
  const append = log || (() => {});
  const res = { ok: false, failed: [], output: '', checked: NTFS_SYSTEM_INODES.length };
  if (!commandExists('ntfsinfo')) { res.output = '(ntfsinfo not available)'; return res; }
  const bin = shq(resolveToolPath('ntfsinfo'));
  const v = shq(volume);
  const list = NTFS_SYSTEM_INODES.map((_, i) => i).join(' ');
  const r = await runCommandAsync(`for i in ${list}; do out=$(${bin} -i $i ${v} 2>&1); ec=$?; echo "--- INODE $i exit=$ec ---"; echo "$out" | head -16; done`, { timeout: 90000 });
  res.output = r.output || '';
  const blocks = res.output.split(/^--- INODE (\d+) exit=(\d+) ---$/m);
  const badTokens = /error loading node|not a valid|corrupt|invalid|failed|input\/output error|i\/o error/i;
  for (let i = 1; i + 2 < blocks.length; i += 3) {
    const idx = Number(blocks[i]);
    const ec = Number(blocks[i + 1]);
    const body = blocks[i + 2] || '';
    if (ec !== 0 || badTokens.test(body)) res.failed.push(`${idx} (${NTFS_SYSTEM_INODES[idx] || '?'})`);
  }
  res.ok = res.failed.length === 0;
  append(`System inode scan (0..15): ${res.ok ? 'all readable' : 'FAILED: ' + res.failed.join(', ')}`);
  return res;
}

async function deepConsistencyCheck(volume, { log = null, metadataWalk = true } = {}) {
  const append = log || (() => {});
  const v = shq(volume);
  const res = { ok: true, resizeOk: null, cloneOk: null, inodesOk: null, failedInodes: [], flags: null, issues: [] };
  const geo = getNtfsGeometry(volume);
  res.flags = parseVolumeFlags(geo.volumeFlags);
  if (res.flags.dirty) res.issues.push('NTFS dirty flag set (0x0001)');
  if (res.flags.logInUse) res.issues.push('NTFS transaction-log flag set (0x0002)');

  if (commandExists('ntfsresize')) {
    const r = await runCommandAsync(`${shq(resolveToolPath('ntfsresize'))} -i -n -P ${v} 2>&1; echo EC:$?`, { timeout: 300000 });
    const o = r.output || '';
    res.resizeOk = /EC:0/.test(o) && !/inconsist|corrupt|error:|error\(|failed to|bad cluster/i.test(o);
    append(`ntfsresize -i -n -P consistency: ${res.resizeOk ? 'OK' : 'ISSUES'}`);
    if (!res.resizeOk) res.issues.push('ntfsresize consistency check flagged filesystem problems');
    append(o.replace(/\s*\r/g, '').split('\n').filter(Boolean).slice(-12).join('\n'));
  }

  if (metadataWalk && commandExists('ntfsclone')) {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ntfsrepair-clone-'));
    const img = path.join(tmpDir, 'metadata.img');
    const r = await runCommandAsync(`${shq(resolveToolPath('ntfsclone'))} -m -q -O ${shq(img)} ${v} 2>&1; echo EC:$?`, { timeout: 300000 });
    const o = r.output || '';
    res.cloneOk = /EC:0/.test(o) && !/ERROR|failed|read error/i.test(o);
    append(`ntfsclone -m metadata walk: ${res.cloneOk ? 'OK' : 'ISSUES'}`);
    if (!res.cloneOk) { res.issues.push('ntfsclone metadata walk reported errors'); append(o); }
    try { if (fs.existsSync(img)) fs.unlinkSync(img); fs.rmdirSync(tmpDir); } catch (_) {}
  }

  const ino = await checkSystemInodes(volume, { log: append });
  res.inodesOk = ino.ok;
  res.failedInodes = ino.failed;
  if (!ino.ok) res.issues.push('unreadable system inodes: ' + ino.failed.join(', '));

  res.ok = res.issues.length === 0;
  return res;
}

async function assessDiskHealth(volume, { log = null } = {}) {
  const append = log || (() => {});
  const disk = getParentDisk(volume);
  const res = { available: false, passed: null, warnings: [], disk: disk || '', raw: '' };
  if (!disk || !fs.existsSync(disk) || !commandExists('smartctl')) return res;
  const r = await runCommandAsync(`smartctl -H -A -l error ${shq(disk)} 2>&1`, { timeout: 20000 });
  res.raw = r.output || '';
  if (/Unable to detect device type|Smart Open failed|Permission denied|command not found/i.test(res.raw)) {
    append(`SMART: unavailable for ${disk}`);
    return res;
  }
  res.available = true;
  res.passed = /overall-health self-assessment test result:\s*PASSED/i.test(res.raw)
    ? true : (/FAILED/i.test(res.raw) ? false : null);
  const watch = ['Reallocated_Sector_Ct','Current_Pending_Sector','Offline_Uncorrectable','UDMA_CRC_Error_Count','Reallocated_Event_Count'];
  for (const line of res.raw.split('\n')) {
    const m = line.match(/^\s*\d+\s+(\w+)\s+.*?\s+(\d+)\s*$/);
    if (m && watch.includes(m[1]) && Number(m[2]) > 0) res.warnings.push(`${m[1]}=${m[2]}`);
  }
  append(`SMART (${disk}): ${res.passed === true ? 'PASSED' : res.passed === false ? 'FAILED' : 'unknown'}` +
    (res.warnings.length ? ' | warnings: ' + res.warnings.join(', ') : ''));
  return res;
}

async function surfaceScan(volume, { log = null, geometry = null, timeout = 600000 } = {}) {
  const append = log || (() => {});
  const geo = geometry || getNtfsGeometry(volume);
  if (!commandExists('badblocks')) return { code: -1, found: false, badBlocks: [], output: '(badblocks not available)' };
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ntfsrepair-bb-'));
  const listFile = path.join(tmpDir, 'bad.txt');
  const cmd = `${shq(resolveToolPath('badblocks'))} -sv -b ${geo.sectorSize} -o ${shq(listFile)} ${shq(volume)}`;
  const r = await runCommandWithProgress(`Surface scan ${volume} (badblocks -b ${geo.sectorSize})`, cmd, timeout);
  let badBlocks = [];
  try {
    if (fs.existsSync(listFile)) badBlocks = fs.readFileSync(listFile, 'utf8').split(/\s+/).map(s=>s.trim()).filter(s=>/^\d+$/.test(s));
    fs.unlinkSync(listFile); fs.rmdirSync(tmpDir);
  } catch (_) {}
  const output = r.output || '';
  const found = badBlocks.length > 0 || (/bad blocks? found/i.test(output) && !/0 bad blocks found/i.test(output));
  append(`Surface scan: ${found ? 'BAD BLOCKS FOUND (' + (badBlocks.length || 'see output') + ')' : '0 bad blocks'} (code=${r.code}, -b ${geo.sectorSize})`);
  return { code: r.code, found, badBlocks, output };
}

function shouldPreserveBadClus({ surface = null, disk = null } = {}) {
  const unsafeSurface = !!(surface && surface.found);
  const unsafeSmart = !!(disk && disk.available && (disk.passed === false || disk.warnings.length > 0));
  const why = [
    unsafeSurface ? `physical bad blocks reported by badblocks (${surface.badBlocks.slice(0, 10).join(', ') || 'see scan'})` : '',
    unsafeSmart ? `SMART health warning (${disk.passed === false ? 'FAILED' : ''} ${disk.warnings.join(', ')})` : '',
  ].filter(Boolean).join('; ');
  return { unsafe: unsafeSurface || unsafeSmart, why };
}

async function clearBadSectorsSafe(volume, { log = null, surface = null, disk = null } = {}) {
  const append = log || (() => {});
  const guard = shouldPreserveBadClus({ surface, disk });
  if (guard.unsafe) {
    append(`SKIP ntfsfix -b (preserve $BadClus): ${guard.why}. Run Windows chkdsk /r or replace the disk.`);
    return { ok: false, skipped: true, reason: guard.why };
  }
  const r = await runCommandWithProgress(`Clear NTFS bad-sector list (${volume})`, `${shq(resolveToolPath('ntfsfix'))} -b ${shq(volume)}`, 180000);
  append(`$ ntfsfix -b ${shq(volume)} -> code=${r.code}`);
  append(r.output || '(no output)');
  return { ok: r.code === 0, skipped: false, code: r.code };
}

async function verifyNtfsWrite(volume, { log = null } = {}) {
  const append = log || (() => {});
  if (!isRoot() || getMountInfo(volume).mounted) return { ok: false, detail: 'root + offline volume required' };
  const v = shq(volume);
  const ntfs3g = resolveToolPath('ntfs-3g');
  const ntfs3gBin = shq(ntfs3g || 'ntfs-3g');
  const attempts = [];
  if (ntfs3g && commandExists('ntfs-3g')) {
    attempts.push(
      `${ntfs3gBin} -o rw,remove_hiberfile,force,recover ${v} MOUNT`,
      `${ntfs3gBin} -o rw,remove_hiberfile,force ${v} MOUNT`,
      `${ntfs3gBin} -o rw,force ${v} MOUNT`
    );
  }
  if (kernelSupportsNtfs3()) attempts.push(`mount -t ntfs3 -o rw,force ${v} MOUNT`);
  const token = 'ntfsrepair-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8);
  for (const tmpl of attempts) {
    const mp = fs.mkdtempSync(path.join(os.tmpdir(), 'ntfsrepair-verify-'));
    const mq = shq(mp);
    const cmd = tmpl.replace(/\bMOUNT\b/, mq);
    const testCmd = `(${cmd}) 2>&1; echo MOUNT_EC:$?; ` +
      `printf '%s' ${shq(token)} > ${mq}/.ntfsrepair_wtest 2>&1; echo WRITE_EC:$?; ` +
      `cat ${mq}/.ntfsrepair_wtest 2>&1; echo ''; ` +
      (commandExists('ntfsls') ? `ntfsls ${v} 2>&1 | head -15; echo LS_EC:$?; ` : '') +
      `rm -f ${mq}/.ntfsrepair_wtest 2>&1 || true; sync; umount ${mq} 2>&1 || umount -l ${mq} 2>&1 || true`;
    const r = await runCommandAsync(testCmd, { timeout: 120000 });
    const o = r.output || '';
    append(`$ ${cmd.replace(mq, mp)}`);
    append(o);
    try { fs.rmdirSync(mp); } catch (_) {}
    const mountOk = /MOUNT_EC:0/.test(o);
    const writeOk = /WRITE_EC:0/.test(o);
    const readOk = o.includes(token);
    if (mountOk && writeOk && readOk) {
      const post = await runCommandCapture(`${shq(resolveToolPath('ntfsfix'))} -n ${v} 2>&1`, { timeout: 90000 });
      const clean = /completed successfully|processed successfully/i.test(post.output || '') && !detectNtfsIssues(post.output).dirty;
      append(`RW verification: OK (write + read-back${clean ? ', post-check clean' : ''}).`);
      return { ok: true, clean, detail: 'mount/write/read-back OK' };
    }
  }
  append('RW verification: FAILED on all mount strategies.');
  return { ok: false, detail: 'no RW mount strategy accepted writes' };
}

async function escalateNtfsRecovery(volume, { log = null, maxCycles = 2 } = {}) {
  const append = log || (() => {});
  const v = shq(volume);
  const ntfsfix = shq(resolveToolPath('ntfsfix'));
  let verified = false;
  for (let cycle = 1; cycle <= maxCycles && !verified; cycle++) {
    append(`--- Recovery escalation cycle ${cycle}/${maxCycles} ---`);
    const off = await bringVolumeOffline(volume, { aggressive: true, log: append });
    if (off.mounted) break;
    await runCommandWithProgress(`Recovery ${cycle}: ntfsfix`, `${ntfsfix} ${v}`, 300000);
    await runCommandWithProgress(`Recovery ${cycle}: ntfsfix -d -b`, `${ntfsfix} -d ${v} ; ${ntfsfix} -b ${v}`, 180000);
    await removeHibernationAndReplay(volume, { log: append });
    await runCommandWithProgress(`Recovery ${cycle}: final dirty clear`, `${ntfsfix} -d ${v}`, 90000);
    const vres = await verifyNtfsWrite(volume, { log: append });
    verified = vres.ok;
    append(`Recovery cycle ${cycle}: ${verified ? 'RW verified' : 'still not writable'}`);
  }
  return { verified };
}

// ============================================
// OPTION 4: MOUNTING ERRORS CHECK (IMPROVED)
// ============================================

// "$MFT", "$Bitmap", "$LogFile" are named in the output of every healthy ntfsfix/ntfsinfo run,
// so they only count when they appear together with an error word on the same line.
const INTEGRITY_RE = /(mft|bitmap|logfile)[^\n]*(corrupt|invalid|damaged|error|fail|inconsisten|mismatch)|(corrupt|invalid|damaged|error|fail|inconsisten|mismatch)[^\n]*(mft|bitmap|logfile)|corrupt|damaged|bad sector|i\/o error|input\/output error/;

function escapeRegExp(text) {
  return String(text).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// Keep the matching lines of a kernel/journal dump. If nothing matches but the dump
// itself is an error (e.g. dmesg "Operation not permitted"), show that error instead of
// pretending there are simply no entries.
function filterLogLines(raw, re, emptyMessage, max = 40) {
  const text = String(raw || '');
  const hits = text.split('\n').filter(l => re.test(l)).slice(-max);
  if (hits.length) return hits.join('\n');
  if (/not permitted|permission denied|read kernel buffer failed|command not found|no such file/i.test(text)) {
    return text.trim().split('\n').slice(0, 3).join('\n');
  }
  return emptyMessage;
}

// NOTE: this function is async and uses runCommandAsync(), so the progress animation keeps
// running. It used to call execSync() up to 12 times (15 s timeout each) which froze the
// whole UI while it ran.
async function checkMountingErrorsForVolume(volume) {
  const v = shq(volume);
  const shortName = volume.replace('/dev/', '');
  const ts = new Date().toISOString();
  const ntfsfix = shq(resolveToolPath('ntfsfix'));
  const devRe = new RegExp('ntfs|' + escapeRegExp(shortName), 'i');
  const errRe = /error|fail|corrupt|dirty|read[- ]?only|denied|invalid|cannot|unable|refus|mount|i\/o|input\/output|bad sector|mft|bitmap|logfile|unmounted|recover/i;

  const dmesgRaw = (await runCommandAsync('dmesg -T 2>&1', { timeout: 15000 })).output;
  const journalRaw = (await runCommandAsync('journalctl -k --no-pager -n 300 2>&1', { timeout: 15000 })).output;
  const probe = commandExists('ntfs-3g.probe')
    ? `${shq(resolveToolPath('ntfs-3g.probe'))} --readonly ${v} 2>&1; echo "PROBE_RO_EXIT:$?"; ${shq(resolveToolPath('ntfs-3g.probe'))} --readwrite ${v} 2>&1; echo "PROBE_RW_EXIT:$?"`
    : 'echo "ntfs-3g.probe not available"';

  const inodes = await checkSystemInodes(volume);
  const smart = await assessDiskHealth(volume);
  const checks = [
    { label: 'Mount status (findmnt)', cmd: `findmnt -n -o TARGET,FSTYPE,OPTIONS,SOURCE ${v} 2>&1 || echo "NOT_MOUNTED"` },
    { label: 'Block device RO flag (blockdev)', cmd: commandExists('blockdev') ? `blockdev --getro ${v} 2>&1` : 'echo "blockdev not available"' },
    { label: 'Mount table (mount)', cmd: `mount 2>&1 | grep -E ${shq(volume + '|' + shortName)} || echo "NOT_IN_MOUNT_TABLE"` },
    { label: 'Block device info (lsblk)', cmd: `lsblk -o NAME,PATH,FSTYPE,SIZE,RO,MOUNTPOINTS,LABEL,UUID,MODEL ${v} 2>&1` },
    { label: 'Filesystem signature (blkid)', cmd: `blkid -o full ${v} 2>&1 || blkid ${v} 2>&1` },
    { label: 'Partition/filesystem state (ntfsfix -n)', cmd: `${ntfsfix} -n ${v} 2>&1 || echo "ntfsfix not available or failed"` },
    { label: 'NTFS metadata summary (ntfsinfo -m)', cmd: ntfsinfoCmd(volume, 60) },
    { label: 'NTFS system inodes 0..15 (ntfsinfo -i)', text: inodes.output || '(unavailable)' },
    { label: 'Deep consistency + cluster accounting (ntfsresize -i -n)', cmd: commandExists('ntfsresize') ? `${shq(resolveToolPath('ntfsresize'))} -i -n -P ${v} 2>&1` : 'echo "ntfsresize not available"' },
    { label: 'SMART disk health', text: smart.raw || 'SMART unavailable for this device' },
    { label: 'NTFS-3G probe (readonly + readwrite)', cmd: probe },
    { label: 'Kernel messages (dmesg, NTFS/device)', text: filterLogLines(dmesgRaw, devRe, 'No dmesg NTFS/device entries') },
    { label: 'Kernel errors/warnings (filtered)', text: filterLogLines(dmesgRaw, { test: (l) => devRe.test(l) && errRe.test(l) }, 'No filtered kernel errors/warnings') },
    { label: 'Journal (kernel, recent)', text: filterLogLines(journalRaw, devRe, 'No journal NTFS/device entries') },
    { label: 'fstab references', cmd: `grep -nE ${shq(volume + '|' + shortName)} /etc/fstab 2>&1 || echo "No fstab entry found"` },
    { label: 'Hibernation/Windows hints (ntfsfix -n scan text)', cmd: `${ntfsfix} -n ${v} 2>&1 | grep -i -E 'hiber|chkdsk|dirty|unclean|windows' || echo "(no hints found in ntfsfix output)"` },
  ];

  let out = '';
  out += `=== MOUNTING ERRORS CHECK ===\n`;
  out += `Volume: ${volume}\n`;
  out += `Timestamp: ${ts}\n\n`;

  const issues = [];
  const addIssue = (msg) => { if (msg && !issues.includes(msg)) issues.push(msg); };

  for (const check of checks) {
    const r = check.cmd ? await runCommandAsync(check.cmd, { timeout: 15000 }) : { output: check.text };
    const text = (r.output || '').trim() || '(no output)';
    out += `--- ${check.label} ---\n${text}\n\n`;

    const low = text.toLowerCase();
    if (check.label === 'Mount status (findmnt)') {
      if (text.includes('NOT_MOUNTED') || text === '(no output)') addIssue('Volume is not currently mounted.');
      if (text.split(/\s+/).some(isReadOnlyOptions) || /read-only/.test(low)) addIssue('Volume is mounted read-only (ro).');
    }
    if (check.label === 'Block device RO flag (blockdev)' && /^1$/.test(text)) {
      addIssue('Block device itself has the read-only flag set (blockdev --setrw may be needed).');
    }
    if (/not_mounted|not_in_mount_table/.test(low) && /cannot|error|fail/.test(low)) addIssue(`${check.label}: mount-related errors reported.`);
    if (/dirty|unclean|chkdsk/.test(low)) addIssue('NTFS dirty/unclean state detected (Windows chkdsk or ntfsfix may be needed).');
    if (/hiber/.test(low)) addIssue('Hibernation/Fast Startup signature detected; Windows full shutdown/disable Fast Startup may be required.');
    if (INTEGRITY_RE.test(low)) addIssue(`${check.label}: filesystem/disk integrity issue indications found.`);
    if (/permission denied|operation not permitted/.test(low)) addIssue(`${check.label}: permission issue encountered (try running as root).`);
    if (/unknown filesystem type|wrong fs type/.test(low)) addIssue('Filesystem type/mount type issue reported.');
    if (/cannot mount/.test(low)) addIssue('Kernel/userspace reported a mount failure.');
    if (check.label.startsWith('NTFS system inodes') && /exit=[1-9]|error loading node/i.test(text)) {
      addIssue('One or more NTFS system inodes (0..15) are unreadable/corrupt.');
    }
    if (check.label.startsWith('Deep consistency') && /inconsist|corrupt|error\(|error:|failed to/i.test(low)) {
      addIssue('ntfsresize read-only consistency check flagged filesystem inconsistencies.');
    }
  }
  if (smart.available && (smart.passed === false || smart.warnings.length)) {
    addIssue(`SMART disk health warning: ${smart.passed === false ? 'FAILED ' : ''}${smart.warnings.join(', ')}`);
  }

  out += `--- SUMMARY ---\n`;
  if (issues.length === 0) {
    out += `1. No obvious mounting errors detected by heuristics.\n`;
    out += `2. Review the detailed sections above for warnings, mount state, and kernel logs.\n`;
  } else {
    issues.forEach((iss, i) => { out += `${i + 1}. ${iss}\n`; });
  }
  out += `\n=== END OF CHECK ===`;
  return { output: out, issues };
}

// ============================================
// GENERIC VOLUME OPERATION RUNNERS
// ============================================

function collectVolumeListOrPrompt() {
  return [...sessionState.selectedVolumes];
}

async function runCommandWithProgress(label, cmd, timeout = 120000) {
  const r = await runWithProgress(label, () => runCommandAsync(cmd, { timeout }), { showMountingErrors: false });
  return { code: r.code, output: r.output };
}

async function executeVolumeOperation(optionId) {
  const volumes = collectVolumeListOrPrompt();
  if (volumes.length === 0) {
    await showResultScreen({
      title: 'No volumes selected',
      status: 'warning',
      summaryLines: ['Select at least one NTFS volume first (option 1).'],
      output: '',
    });
    return { completed: false, output: '' };
  }

  const rootMsg = requireRootMessage();
  if (rootMsg && [2,5,6,7,8,9,10,15,16,17].includes(optionId)) {
    // allow continuing but warn in output; some checks still useful
  }

  let combinedOutput = '';
  let overallStatus = 'success';
  const summary = [];

  if (optionId === 4) {
    // Fresh recheck: clear stale menu report during check
    sessionState.showMountingErrors = false;
    sessionState.mountingErrorsOutput = '';
  }

  for (const volume of volumes) {
    combinedOutput += `\n===== ${volume} =====\n`;
    if (!fs.existsSync(volume)) {
      combinedOutput += `Device does not exist: ${volume}\n`;
      overallStatus = overallStatus === 'danger' ? 'danger' : 'warning';
      summary.push(`${volume}: device does not exist`);
      if (optionId === 4) {
        combinedOutput += `--- SUMMARY ---\n1. Selected volume/device does not exist: ${volume}\n\n=== END OF CHECK ===\n`;
      }
      continue;
    }
    const mountInfo = getMountInfo(volume);

    if (optionId === 4) {
      // run diagnostics with progress UI per volume (async, UI stays animated)
      const label = `Checking mounting errors on ${volume}`;
      const result = await runWithProgress(label, () => checkMountingErrorsForVolume(volume), {
        hint: 'Collecting mount state, ntfsfix/ntfsinfo probes, dmesg, journal, fstab...',
        showMountingErrors: false,
      });
      combinedOutput += (result && result.output ? result.output : '(no output)') + '\n';
      if (result && result.issues && result.issues.length) overallStatus = 'warning';
      summary.push(`${volume}: ${result && result.issues && result.issues.length ? result.issues.length + ' issue(s) flagged' : 'no obvious issues flagged'}`);
      continue;
    }

    // For all other volume operations, do per-option behavior
    const op = await runSingleVolumeOperation(optionId, volume, mountInfo);
    combinedOutput += op.output + '\n';
    if (op.status === 'danger') overallStatus = 'danger';
    else if (op.status === 'warning' && overallStatus !== 'danger') overallStatus = 'warning';
    summary.push(`${volume}: ${op.summary}`);
  }

  // Store and display option 4 results immediately and persistently in menu
  if (optionId === 4) {
    sessionState.mountingErrorsOutput = combinedOutput.trim();
    sessionState.showMountingErrors = true;
    await showResultScreen({
      title: 'Mounting errors check complete',
      status: overallStatus === 'success' ? 'info' : overallStatus,
      summaryLines: [
        ...summary,
        'Full report is above. Main menu stays clean (one-line notice only).',
        'Re-run option 4 any time to refresh the report.',
      ],
      output: combinedOutput.trim(),
      wait: true,
    });
    return { completed: true, output: combinedOutput };
  }

  const labels = {
    2: 'Auto-fix completed',
    3: 'Filesystem integrity check completed',
    5: 'Read-only mount fix attempt completed',
    6: 'Bad blocks scan/fix completed',
    7: 'MFT repair/diagnostics completed',
    8: '$Bitmap repair attempt completed',
    9: '$LogFile fix attempt completed',
    10: 'Dirty flag clear attempt completed',
    15: 'chkdsk NTFS fix (beta) completed',
    16: 'DD bad-block operation completed',
    17: 'Force mount completed',
  };

  await showResultScreen({
    title: labels[optionId] || 'Operation completed',
    status: overallStatus,
    summaryLines: summary.length ? summary : ['Operation finished.'],
    output: combinedOutput.trim(),
  });
  return { completed: true, output: combinedOutput };
}

async function runSingleVolumeOperation(optionId, volume, mountInfo) {
  const ntfsfix = shq(resolveToolPath('ntfsfix'));
  const badblocks = shq(resolveToolPath('badblocks'));
  const vq = shq(volume);
  const ro = isReadOnlyOptions(mountInfo && mountInfo.options);
  let out = '';
  const append = (s='') => { out += String(s).replace(/\r\n/g, '\n') + (String(s).endsWith('\n') ? '' : '\n'); };
  append(`Volume: ${volume}`);
  append(`Mounted: ${mountInfo.mounted ? `yes (${mountInfo.mountpoint}, ${mountInfo.options})` : 'no'}`);
  append('');

  const needUnmountWarn = (op) => `Note: ${op} is safest on an unmounted volume.`;

  const run = async (label, cmd, timeout=120000) => {
    append(`$ ${cmd}`);
    const r = await runCommandWithProgress(`${label} (${volume})`, cmd, timeout);
    append(r.output && r.output.trim() ? r.output.trim() : '(no output)');
    append(`exit_code=${r.code}`);
    append('');
    return r;
  };

  const geometry = getNtfsGeometry(volume);
  append(`NTFS geometry: sector=${geometry.sectorSize} cluster=${geometry.clusterSize} flags=${geometry.volumeFlags || 'n/a'} state=${geometry.volumeState || 'n/a'}`);
  append('');

  const goOffline = async (label, aggressive = false) => {
    append(`--- Preparing offline for ${label} ---`);
    const off = await bringVolumeOffline(volume, { aggressive, log: append });
    append('');
    return off;
  };

  const repairPasses = async (label, { passes = 3, clearBadSectors = true } = {}) => {
    const codes = [];
    let clean = false;
    for (let pass = 1; pass <= passes; pass++) {
      append(`--- ${label}: repair pass ${pass}/${passes} ---`);
      const fix = await run(`${label}: ntfsfix (journal replay + fundamental fix)`, `${ntfsfix} ${vq}`, 300000);
      const d = await run(`${label}: ntfsfix -d (clear dirty flag)`, `${ntfsfix} -d ${vq}`, 90000);
      codes.push(fix.code, d.code);
      if (clearBadSectors && pass === 1) {
        const b = await run(`${label}: ntfsfix -b (clear bad-sector list)`, `${ntfsfix} -b ${vq}`, 180000);
        codes.push(b.code);
      }
      const chk = await run(`${label}: verify state (ntfsfix -n)`, `${ntfsfix} -n ${vq}`, 120000);
      const iss = detectNtfsIssues(chk.output);
      if (!iss.dirty && !iss.hiber && !iss.chkdsk && !iss.integrity && (fix.code === 0 || d.code === 0)) {
        clean = true;
        append(`${label}: clean after pass ${pass}.`);
        append('');
        break;
      }
      append(`${label}: still inconsistent after pass ${pass}; continuing.`);
      append('');
    }
    return { codes, clean };
  };

  const verifyRw = async (label) => {
    const p = await probeNtfsMountability(volume);
    append(`--- ${label}: mountability / write verification ---`);
    append(p.detail || '(no probe output)');
    append('');
    return p;
  };

  const disk = await assessDiskHealth(volume, { log: append });

  if (optionId === 2) { // auto-fix — full safe automatic kit + escalation
    append('=== AUTO-FIX (safe automatic NTFS kit) ===');
    append('Sequence: offline → deep diagnose → surface/SMART gate → multi-pass ntfsfix →');
    append('safe bad-sector clear → hibernation/journal replay → RW write verify → escalation → post-check.');
    append('');
    const off = await goOffline('Auto-fix');
    const r0 = await run('Auto-fix: diagnose (ntfsfix -n)', `${ntfsfix} -n ${vq}`, 180000);
    append('--- Auto-fix: deep metadata consistency check ---');
    const deep = await deepConsistencyCheck(volume, { log: append, metadataWalk: true });
    append(`Deep check: ${deep.ok ? 'no structural issues' : 'flags: ' + deep.issues.join('; ')}`);
    append('');
    let codes = [r0.code], hiberOk = false, escOk = false, writeOk = false;
    if (!off.mounted) {
      append(`--- Auto-fix: read-only surface scan (badblocks -b ${geometry.sectorSize}) ---`);
      const surface = await surfaceScan(volume, { log: append, geometry });
      const badGuard = shouldPreserveBadClus({ surface, disk });
      if (badGuard.unsafe) append(`SKIP ntfsfix -b (preserve $BadClus): ${badGuard.why}`);
      const rp = await repairPasses('Auto-fix', { passes: 4, clearBadSectors: !badGuard.unsafe });
      codes = codes.concat(rp.codes);
      append('--- Auto-fix: hibernation / journal replay cycle ---');
      hiberOk = await removeHibernationAndReplay(volume, { log: append });
      const d = await run('Auto-fix: post-hiber dirty clear', `${ntfsfix} -d ${vq}`, 90000);
      codes.push(d.code);
      append('--- Auto-fix: verified RW write test ---');
      writeOk = (await verifyNtfsWrite(volume, { log: append })).ok;
      if (!writeOk) { append('--- Auto-fix: adaptive recovery escalation ---'); escOk = (await escalateNtfsRecovery(volume, { log: append })).verified; writeOk = escOk; }
    } else {
      append('Write stages skipped (volume still mounted).');
      append('');
    }
    const rN = await run('Auto-fix: post-check (ntfsfix -n)', `${ntfsfix} -n ${vq}`, 120000);
    const iss = detectNtfsIssues(rN.output);
    const deep2 = !off.mounted ? await deepConsistencyCheck(volume, { log: () => {}, metadataWalk: false }) : deep;
    const ok = !off.mounted && writeOk && !iss.dirty && !iss.hiber && !iss.integrity && deep2.resizeOk !== false;
    append(`Auto-fix summary: codes=${codes.join(',')} dirty=${iss.dirty} hiber=${iss.hiber} hiberCleanup=${hiberOk} escalated=${escOk} rw=${writeOk} resizeCheck=${deep2.resizeOk}`);
    return { status: ok ? 'success' : 'warning', summary: ok ? 'auto-fix OK — RW write verified, consistency clean' : `auto-fix attempted (dirty=${iss.dirty}, rw=${writeOk})`, output: out };
  }

  if (optionId === 3) { // integrity check (read-only, deep)
    append('=== FILESYSTEM INTEGRITY CHECK (read-only, deep) ===');
    const r1 = await run('Integrity check: ntfsfix -n', `${ntfsfix} -n ${vq}`, 180000);
    const r2 = await run('Integrity check: ntfsinfo -m', ntfsinfoCmd(volume, 120), 30000);
    if (commandExists('ntfsinfo')) await run('Integrity check: MFT record 0 (ntfsinfo -i 0)', `${shq(resolveToolPath('ntfsinfo'))} -i 0 ${vq} 2>&1 | head -60`, 30000);
    append('--- Deep consistency (ntfsresize + ntfsclone metadata + system inodes) ---');
    const deep = await deepConsistencyCheck(volume, { log: append, metadataWalk: true });
    const probe = await probeNtfsMountability(volume, { withWriteTest: false });
    const iss = detectNtfsIssues((r1.output || '') + '\n' + (r2.output || ''));
    const mftOk = /Processing of \$MFT and \$MFTMirr completed successfully/i.test(r1.output || '');
    const bad = iss.dirty || iss.hiber || iss.chkdsk || iss.integrity || !mftOk || !probe.ro || !deep.ok;
    append(`Integrity summary: MFT/MFTMirr=${mftOk ? 'OK' : 'CHECK'} dirty=${iss.dirty} hiber=${iss.hiber} chkdsk=${iss.chkdsk} probeRO=${probe.ro} deep=${deep.ok ? 'OK' : 'ISSUES'}`);
    if (disk.available && (disk.passed === false || disk.warnings.length)) append(`Hardware caution: SMART=${disk.passed === false ? 'FAILED' : 'warning'} (${disk.warnings.join(', ')})`);
    return { status: bad ? 'warning' : 'success', summary: bad ? 'potential NTFS issues found in deep diagnostics' : 'NTFS integrity looks healthy (deep check OK)', output: out };
  }

  if (optionId === 5) { // fix read-only mount
    append('=== FIX READ-ONLY MOUNT ===');
    const blockRo = getBlockDevReadOnly(volume);
    append(`Block device RO flag: ${blockRo === null ? 'unavailable' : (blockRo ? 'YES (read-only)' : 'no')}`);
    if (blockRo && isRoot()) await run('Clear block device RO flag (blockdev --setrw)', `blockdev --setrw ${vq} 2>&1`, 10000);
    const off = await goOffline('Read-only mount fix', true);
    const rDiag = await run('Diagnose dirty / hiber state (ntfsfix -n)', `${ntfsfix} -n ${vq}`, 120000);
    let hiberOk = false, writeOk = false;
    if (!off.mounted) {
      await run('Clear dirty flag (ntfsfix -d)', `${ntfsfix} -d ${vq}`, 90000);
      await run('Replay NTFS journal (ntfsfix)', `${ntfsfix} ${vq}`, 300000);
      append('--- Hibernation / journal replay cleanup ---');
      hiberOk = await removeHibernationAndReplay(volume, { log: append });
      await run('Post-cleanup dirty flag (ntfsfix -d)', `${ntfsfix} -d ${vq}`, 90000);
      append('--- Verified RW write test ---');
      writeOk = (await verifyNtfsWrite(volume, { log: append })).ok;
      if (!writeOk) { append('--- Escalating recovery ---'); writeOk = (await escalateNtfsRecovery(volume, { log: append })).verified; }
    } else {
      append('Write repair skipped while mounted (close programs, unmount, re-run).');
      append(`  sudo umount ${shq(off.mountpoint || volume)}`);
    }
    const r2 = await run('Recheck state (ntfsfix -n)', `${ntfsfix} -n ${vq}`, 120000);
    const iss2 = detectNtfsIssues(r2.output);
    append(off.mounted ? `Mount remount hint: sudo mount -o remount,rw ${shq(off.mountpoint || volume)}` : `Mount hint: sudo mkdir -p /mnt/ntfs && sudo ${resolveToolPath('ntfs-3g')} -o rw ${volume} /mnt/ntfs`);
    const ok = !off.mounted && writeOk && !iss2.dirty && !iss2.hiber;
    return { status: ok ? 'success' : 'warning', summary: ok ? 'read-only mount fixed — RW write verified' : `read-only fix attempted (rw=${writeOk}, dirty=${iss2.dirty})`, output: out };
  }

  if (optionId === 6) { // bad blocks fix
    append('=== BAD BLOCKS FIX (read-only scan + SMART + safe NTFS helpers) ===');
    append(`Using sector size ${geometry.sectorSize} for badblocks -b (accurate block addressing).`);
    append('');
    const surface = await surfaceScan(volume, { log: append, geometry });
    const off = await goOffline('Bad blocks NTFS helpers');
    append('--- NTFS repair helpers (ntfsfix) ---');
    await run('ntfsfix -n (read-only check)', `${ntfsfix} -n ${vq}`, 120000);
    let r3 = { ok: false, skipped: true }, writeOk = false;
    if (!off.mounted) {
      r3 = await clearBadSectorsSafe(volume, { log: append, surface, disk });
      await run('ntfsfix -d (clear dirty flag)', `${ntfsfix} -d ${vq}`, 90000);
      await run('ntfsfix (journal replay / fundamental fix)', `${ntfsfix} ${vq}`, 300000);
      writeOk = (await verifyRw('Bad blocks fix')).write;
    }
    append('--- Guidance ---');
    if (surface.found) {
      append(`Bad blocks reported (${surface.badBlocks.length ? 'block numbers: ' + surface.badBlocks.slice(0, 40).join(', ') + (surface.badBlocks.length > 40 ? ' ...' : '') : 'see scan output'}).`);
      append('  • $BadClus was preserved so NTFS will NOT reuse failing sectors.');
      append('  • Back up important data immediately; use Windows: chkdsk X: /f /r for remapping.');
      append('  • Option 16 can guide targeted dd writes ONLY with backups and data-loss awareness.');
    } else {
      append(surface.code === 0 ? 'Surface scan clean: 0 bad blocks reported.' : 'Surface scan could not complete; treat disk health as uncertain.');
      append('If Windows still reports bad sectors, run chkdsk /f /r from Windows for cluster remapping.');
    }
    append('Always keep backups before any write-level repair.');
    const anyWarn = surface.found || surface.code !== 0 || off.mounted;
    return { status: anyWarn ? 'warning' : 'success', summary: surface.found ? `bad blocks reported (${surface.badBlocks.length}) — $BadClus preserved; prefer chkdsk /r` : `bad-blocks kit finished (scan=${surface.code}, ntfsfix -b=${r3.ok}, rw=${writeOk})`, output: out };
  }

  if (optionId === 7) { // repair MFT
    append('=== REPAIR MFT (best effort / deep diagnostics) ===');
    append('ntfsfix can replay the journal and check $MFT/$MFTMirr; full MFT rebuild requires Windows chkdsk.');
    append('');
    const off = await goOffline('MFT repair');
    const r1 = await run('MFT check (ntfsfix -n)', `${ntfsfix} -n ${vq}`, 180000);
    await run('MFT metadata summary (before)', ntfsinfoCmd(volume, 120), 30000);
    append('--- MFT/system inode + metadata integrity check ---');
    const deep = await deepConsistencyCheck(volume, { log: append, metadataWalk: true });
    let writeOk = false;
    if (!off.mounted) {
      await run('MFT journal replay + fundamental fix (ntfsfix)', `${ntfsfix} ${vq}`, 300000);
      await run('Clear dirty flag (ntfsfix -d)', `${ntfsfix} -d ${vq}`, 90000);
      await removeHibernationAndReplay(volume, { log: append });
      const surface = await surfaceScan(volume, { log: append, geometry });
      await clearBadSectorsSafe(volume, { log: append, surface, disk });
      await run('MFT metadata summary (after)', ntfsinfoCmd(volume, 120), 30000);
      writeOk = (await verifyRw('MFT repair')).write;
      if (!writeOk) writeOk = (await escalateNtfsRecovery(volume, { log: append })).verified;
    }
    const iss = detectNtfsIssues(r1.output);
    const mftOk = /Processing of \$MFT and \$MFTMirr completed successfully/i.test(r1.output || '');
    const healthy = mftOk && !iss.integrity && deep.inodesOk !== false && deep.cloneOk !== false && writeOk;
    append('Recommended if corruption persists: run "chkdsk /f /r X:" from Windows on this volume.');
    return { status: healthy ? 'success' : 'warning', summary: `MFT deep diagnostics/repair done (MFT=${mftOk ? 'OK' : 'CHECK'}, inodes=${deep.inodesOk ? 'OK' : 'FAIL'}, rw=${writeOk})`, output: out };
  }

  if (optionId === 8) { // rebuild $Bitmap
    append('=== REBUILD $BITMAP (best effort, cluster-aware) ===');
    append('ntfsresize cluster accounting verifies $Bitmap consistency; ntfsfix -b clears the bad sector');
    append('list only when the physical surface is healthy; journal replay reconciles cluster usage.');
    append('');
    const off = await goOffline('$Bitmap repair');
    await run('Bitmap/bad-sector check (ntfsfix -n)', `${ntfsfix} -n ${vq}`, 120000);
    const rAcc = commandExists('ntfsresize') ? await run('$Bitmap cluster accounting (ntfsresize -i -n -P)', `${shq(resolveToolPath('ntfsresize'))} -i -n -P ${vq}`, 300000) : null;
    if (commandExists('ntfsinfo')) await run('$Bitmap inode 6 (ntfsinfo -i 6)', `${shq(resolveToolPath('ntfsinfo'))} -i 6 ${vq} 2>&1 | head -40`, 30000);
    let r1 = { ok: false, skipped: true }, writeOk = false;
    if (!off.mounted) {
      const surface = await surfaceScan(volume, { log: append, geometry });
      r1 = await clearBadSectorsSafe(volume, { log: append, surface, disk });
      await run('Journal replay + fundamental fix (ntfsfix)', `${ntfsfix} ${vq}`, 300000);
      await run('Clear dirty flag (ntfsfix -d)', `${ntfsfix} -d ${vq}`, 90000);
      await removeHibernationAndReplay(volume, { log: append });
      await run('Bitmap info (ntfsinfo -m)', ntfsinfoCmd(volume, 60), 30000);
      writeOk = (await verifyRw('$Bitmap repair')).write;
      if (!writeOk) writeOk = (await escalateNtfsRecovery(volume, { log: append })).verified;
    }
    const accOk = !rAcc || (rAcc.code === 0 && !/inconsist|corrupt|error:|error\(/i.test(rAcc.output || ''));
    return { status: (!off.mounted && accOk && writeOk) ? 'success' : 'warning', summary: `bitmap cluster fix attempted (accounting=${accOk ? 'OK' : 'ISSUES'}, badClear=${r1.ok}, rw=${writeOk})`, output: out };
  }

  if (optionId === 9) { // fix $LogFile
    append('=== FIX $LOGFILE (journal / dirty-state repair) ===');
    append('ntfsfix replays the journal and clears the dirty flag; ntfs-3g recover finalizes $LogFile state.');
    append('');
    const off = await goOffline('$LogFile repair');
    await run('Journal state check (ntfsfix -n)', `${ntfsfix} -n ${vq}`, 120000);
    if (commandExists('ntfsinfo')) await run('$LogFile inode 2 (ntfsinfo -i 2)', `${shq(resolveToolPath('ntfsinfo'))} -i 2 ${vq} 2>&1 | head -40`, 30000);
    let r1 = { code: -1 }, hiberOk = false, writeOk = false;
    if (!off.mounted) {
      r1 = await run('Replay journal / fix $LogFile (ntfsfix)', `${ntfsfix} ${vq}`, 300000);
      await run('Clear dirty flag (ntfsfix -d)', `${ntfsfix} -d ${vq}`, 90000);
      hiberOk = await removeHibernationAndReplay(volume, { log: append });
      await run('Final dirty clear (ntfsfix -d)', `${ntfsfix} -d ${vq}`, 90000);
      append('--- Verified RW write test (journal replay) ---');
      writeOk = (await verifyNtfsWrite(volume, { log: append })).ok;
      if (!writeOk) writeOk = (await escalateNtfsRecovery(volume, { log: append })).verified;
    }
    const rN = await run('Post-check (ntfsfix -n)', `${ntfsfix} -n ${vq}`, 120000);
    const iss = detectNtfsIssues(rN.output);
    append('If log corruption persists, back up data and run Windows chkdsk.');
    return { status: (!off.mounted && !iss.dirty && writeOk) ? 'success' : 'warning', summary: `$LogFile/dirty-state fix attempted (code ${r1.code}, dirty=${iss.dirty}, hiberClear=${hiberOk}, rw=${writeOk})`, output: out };
  }

  if (optionId === 10) { // clear dirty flag
    append('=== CLEAR DIRTY FLAG ===');
    const flagsBefore = parseVolumeFlags(getNtfsGeometry(volume).volumeFlags);
    append(`$Volume flags before: ${flagsBefore.raw || 'n/a'} (dirty=${flagsBefore.dirty}, logInUse=${flagsBefore.logInUse})`);
    const off = await goOffline('Dirty flag clear');
    let r1 = { code: -1 };
    if (!off.mounted) {
      r1 = await run('Clear dirty flag (ntfsfix -d)', `${ntfsfix} -d ${vq}`, 90000);
      await run('Journal consistency pass (ntfsfix)', `${ntfsfix} ${vq}`, 300000);
      await run('Clear dirty flag again (ntfsfix -d)', `${ntfsfix} -d ${vq}`, 90000);
      await removeHibernationAndReplay(volume, { log: append });
    }
    const flagsAfter = parseVolumeFlags(getNtfsGeometry(volume).volumeFlags);
    append(`$Volume flags after:  ${flagsAfter.raw || 'n/a'} (dirty=${flagsAfter.dirty}, logInUse=${flagsAfter.logInUse})`);
    const r2 = await run('Post-check (ntfsfix -n)', `${ntfsfix} -n ${vq}`, 120000);
    const iss = detectNtfsIssues(r2.output);
    const probe = await verifyRw('Dirty flag clear');
    return { status: (!off.mounted && !iss.dirty && !flagsAfter.dirty && probe.rw) ? 'success' : 'warning', summary: `dirty flag clear attempted (code ${r1.code}, flagsDirty=${flagsAfter.dirty}, dirty=${iss.dirty}, rw=${probe.rw})`, output: out };
  }

  if (optionId === 15) { // chkdsk NTFS fix - beta (Linux multi-phase kit)
    return await runChkdskNtfsBeta(volume, mountInfo, out);
  }

  if (optionId === 16) { // dd fix bad blocks (guided, targeted)
    return await runGuidedDdFix(volume, mountInfo, out);
  }

  if (optionId === 17) { // force mount — data loss assumed
    return await runForceMount(volume, mountInfo, out);
  }

  return { status: 'warning', summary: 'No operation implemented', output: out + 'No operation implemented for this option.\n' };
}


// ============================================
// chkdsk NTFS fix - beta (full Linux repair kit)
// Goal: make USB/NTFS usable on Linux without Windows whenever possible.
// Strategy mirrors Windows chkdsk phases as far as open tools allow:
//   force offline → diagnose → multi-pass ntfsfix → dirty/hiber clear →
//   bad-sector list → journal reset → mount with remove_hiberfile →
//   RW verify → optional recovery loops → post-check.
// ============================================
async function runChkdskNtfsBeta(volume, mountInfo, preface = '') {
  let out = preface || '';
  const append = (s = '') => { out += String(s).replace(/\r\n/g, '\n') + (String(s).endsWith('\n') ? '' : '\n'); };
  const ntfsfixBin = resolveToolPath('ntfsfix');
  const badblocksBin = resolveToolPath('badblocks');
  const ntfs3gBin = resolveToolPath('ntfs-3g');
  const ntfsfix = shq(ntfsfixBin);
  const vq = shq(volume);
  const geometry = getNtfsGeometry(volume);
  const flagsBefore = parseVolumeFlags(geometry.volumeFlags);

  append('╔══════════════════════════════════════════════════════════════════╗');
  append('║  chkdsk NTFS fix - beta  |  FULL Linux repair kit  v13.0.9       ║');
  append('║  Author: Svn DtkQdev                                             ║');
  append('║  Goal: fix NTFS/USB so it mounts RW without Windows              ║');
  append('╚══════════════════════════════════════════════════════════════════╝');
  append('');
  const det = sessionState.selectedVolumeDetails[volume] || {};
  if (det.company || det.size) append(`Disk: ${det.company || '?'}  partition ${volume}  size ${det.size || '?'}  label ${det.label || '(none)'}`);
  append(`Volume: ${volume}`);
  append(`Mounted: ${mountInfo.mounted ? 'YES at ' + (mountInfo.mountpoint || '?') + ' opts=' + (mountInfo.options || '') : 'no'}`);
  append(`Root: ${isRoot() ? 'yes' : 'NO — re-run with sudo for full repair'}`);
  append(`Tools: ntfsfix=${ntfsfixBin || 'MISSING'} ntfs-3g=${ntfs3gBin || 'MISSING'} badblocks=${badblocksBin || 'MISSING'} ntfsresize=${commandExists('ntfsresize') ? 'yes' : 'no'} ntfsclone=${commandExists('ntfsclone') ? 'yes' : 'no'}`);
  append(`Geometry: sector=${geometry.sectorSize} cluster=${geometry.clusterSize} flags=${geometry.volumeFlags || 'n/a'} (dirty=${flagsBefore.dirty}) state=${geometry.volumeState || 'n/a'}`);
  append('');

  async function stage(name, cmd, timeout = 120000) {
    append(`--- ${name} ---`);
    append(`$ ${cmd}`);
    const r = await runCommandWithProgress(name, cmd, timeout);
    append(r.output || '(no output)');
    append(`Exit code: ${r.code}`);
    append('');
    return r;
  }
  const isMounted = () => !!getMountInfo(volume).mounted;

  append('--- Stage 0: Take volume offline (force unmount + clear RO block flag) ---');
  const off = await bringVolumeOffline(volume, { aggressive: true, log: append });
  mountInfo = getMountInfo(volume);
  append(isMounted() ? 'WARNING: still mounted — write stages are SKIPPED. Close file managers and retry.' : 'Volume offline — OK.');
  append('');
  const disk = await assessDiskHealth(volume, { log: append });
  const hwUnsafe = disk.available && (disk.passed === false || disk.warnings.length > 0);
  if (hwUnsafe) append('Hardware caution: avoid aggressive write loops; back up data first.');
  append('');

  const r1 = await stage('Stage 1: Diagnose (ntfsfix -n)', `${ntfsfix} -n ${vq}`, 180000);
  const diag = detectNtfsIssues(r1.output);
  const probe1 = await probeNtfsMountability(volume, { withWriteTest: false });
  append(`Stage 1 summary: dirty=${diag.dirty} hiber=${diag.hiber} chkdsk=${diag.chkdsk} integrity=${diag.integrity} probeRO=${probe1.ro} probeRW=${probe1.rw}`);
  append('');
  append('--- Stage 1b: Deep metadata consistency (ntfsresize + ntfsclone -m + system inodes 0..15) ---');
  const deep1 = await deepConsistencyCheck(volume, { log: append, metadataWalk: true });
  append(`Stage 1b summary: ${deep1.ok ? 'consistent' : 'ISSUES: ' + deep1.issues.join('; ')}`);
  append('');

  append(`--- Stage 2: Surface scan (read-only badblocks -sv -b ${geometry.sectorSize}) ---`);
  const surface = await surfaceScan(volume, { log: append, geometry, timeout: 600000 });
  if (surface.found) {
    append('BAD BLOCKS: ' + (surface.badBlocks.slice(0, 40).join(', ') || 'see output') + (surface.badBlocks.length > 40 ? ' ...' : ''));
    append('$BadClus will be PRESERVED so NTFS does not reuse failing sectors.');
  }
  append('');

  const fixCodes = [];
  let cleanPasses = false;
  const badGuard = shouldPreserveBadClus({ surface, disk });
  let badSafe = { ok: false, skipped: badGuard.unsafe, reason: badGuard.why };
  if (!isMounted()) {
    for (let pass = 1; pass <= 4; pass++) {
      const r = await stage(`Stage 3.${pass}: ntfsfix journal replay + fundamental fix`, `${ntfsfix} ${vq}`, 300000);
      fixCodes.push(r.code);
      const d = await stage(`Stage 4.${pass}: Clear dirty flag`, `${ntfsfix} -d ${vq}`, 90000);
      fixCodes.push(d.code);
      const chk = await runCommandAsync(`${ntfsfix} -n ${vq}`, { timeout: 90000 });
      append(chk.output || '');
      const iss = detectNtfsIssues(chk.output);
      if (!iss.dirty && !iss.hiber && !iss.chkdsk && !iss.integrity && (r.code === 0 || d.code === 0)) { cleanPasses = true; append(`Clean after pass ${pass}.`); append(''); break; }
      append(`Still inconsistent after pass ${pass} — continuing...`);
      append('');
    }
    const r5 = await stage('Stage 5: Extra ntfsfix pass', `${ntfsfix} ${vq} ; ${ntfsfix} -d ${vq}`, 300000);
    fixCodes.push(r5.code);
    if (badGuard.unsafe) {
      append('Stage 6: ntfsfix -b SKIPPED (bad sectors / SMART warnings — $BadClus preserved).');
      append('');
    } else {
      const b = await stage('Stage 6: Clear bad-sector list (ntfsfix -b)', `${ntfsfix} -b ${vq}`, 180000);
      badSafe = { ok: b.code === 0, skipped: false };
      fixCodes.push(b.code);
      await stage('Stage 6b: Post -b journal + dirty clear', `${ntfsfix} ${vq} ; ${ntfsfix} -d ${vq}`, 300000);
    }
  } else {
    append('--- Stages 3–6 SKIPPED (volume still mounted) ---');
    append('');
  }

  append('--- Stage 7: Remove Windows hibernation / Fast Startup lock + replay journal ---');
  const hiberOk = await removeHibernationAndReplay(volume, { log: append });
  append(hiberOk ? 'Hibernation cleanup / journal replay cycle completed.' : 'Hibernation cleanup skipped or unavailable (need root, ntfs-3g, offline volume).');
  append('');

  await stage('Stage 8: Structure / MFT probe (ntfsinfo -m)', ntfsinfoCmd(volume, 120), 90000);
  if (commandExists('ntfsinfo')) await stage('Stage 8b: MFT record 0 (ntfsinfo -i 0)', `${shq(resolveToolPath('ntfsinfo'))} -i 0 ${vq} 2>&1 | head -60`, 30000);
  const inodes = await checkSystemInodes(volume, { log: append });
  append(`Stage 8 system inodes: ${inodes.ok ? 'all 0..15 readable' : 'FAILED ' + inodes.failed.join(', ')}`);
  append('');

  if (!isMounted()) {
    await stage('Stage 9a: Final ntfsfix', `${ntfsfix} ${vq}`, 300000);
    await stage('Stage 9b: Final dirty clear', `${ntfsfix} -d ${vq}`, 90000);
    if (!hiberOk) await removeHibernationAndReplay(volume, { log: append });
  } else {
    append('--- Stage 9 SKIPPED (mounted) ---');
    append('');
  }

  append('--- Stage 10: Mount verification (probe RO/RW + RW write/read-back + root listing) ---');
  const probe10 = await probeNtfsMountability(volume, { withWriteTest: false });
  append(`Probe: ${probe10.detail}`);
  let mountOk = probe10.ro, mountRwOk = probe10.rw, writeOk = false;
  if (isRoot() && !isMounted()) {
    const mp = fs.mkdtempSync(path.join(os.tmpdir(), 'ntfsrepair-ro-'));
    const mq = shq(mp);
    const ro = await runCommandAsync(`(${ntfs3gBinMountCommand(volume, mq, 'ro')}) 2>&1; echo EC:$?; findmnt -n ${mq} 2>&1; umount ${mq} 2>&1 || umount -l ${mq} 2>&1 || true`, { timeout: 45000 });
    append('RO mount:'); append(ro.output || '');
    mountOk = mountOk || /EC:0/.test(ro.output || '');
    try { fs.rmdirSync(mp); } catch (_) {}
    const w = await verifyNtfsWrite(volume, { log: append });
    writeOk = w.ok; mountRwOk = mountRwOk || writeOk;
  } else if (mountInfo && mountInfo.mounted && !isReadOnlyOptions(mountInfo.options)) {
    writeOk = true; mountRwOk = true; mountOk = true;
  }
  append('');

  let escalated = false;
  if (isRoot() && !writeOk && !isMounted()) {
    append('--- Stage 11: Adaptive last-resort recovery loop ---');
    const esc = await escalateNtfsRecovery(volume, { log: append, maxCycles: 2 });
    escalated = true; writeOk = esc.verified; mountRwOk = mountRwOk || writeOk;
    append(`Last-resort recovery: ${writeOk ? 'RW WRITE VERIFIED' : 'still not writable'}`);
    append('');
  }

  const r12 = await stage('Stage 12: Post-check (ntfsfix -n)', `${ntfsfix} -n ${vq}`, 120000);
  const post = detectNtfsIssues(r12.output);
  const stillDirty = post.dirty || post.hiber;
  const flagsAfter = parseVolumeFlags(getNtfsGeometry(volume).volumeFlags);
  append(`$Volume flags: before=${flagsBefore.raw || 'n/a'} (dirty=${flagsBefore.dirty}) → after=${flagsAfter.raw || 'n/a'} (dirty=${flagsAfter.dirty})`);
  const deep2 = !isMounted() ? await deepConsistencyCheck(volume, { log: append, metadataWalk: false }) : deep1;
  append(`Post-check deep consistency: ${deep2.ok ? 'OK' : 'ISSUES: ' + deep2.issues.join('; ')}`);
  append('');

  append('══════════════════════════════════════════════════════════════════');
  append('chkdsk NTFS fix - beta  SUMMARY  (v13.0.9 / Svn DtkQdev)');
  append('──────────────────────────────────────────────────────────────────');
  append(`  Offline:      ${off.mounted ? 'FAILED (still mounted)' : 'OK'}`);
  append(`  SMART:        ${disk.available ? (disk.passed === true ? 'PASSED' : disk.passed === false ? 'FAILED' : 'unknown') + (disk.warnings.length ? ' (' + disk.warnings.join(', ') + ')' : '') : 'unavailable'}`);
  append(`  Diagnose:     code ${r1.code}${diag.dirty || diag.hiber || diag.chkdsk ? ' [dirty/hiber/chkdsk hints]' : ''}`);
  append(`  Deep check:   ${deep1.ok ? 'OK' : deep1.issues.join('; ')} → ${deep2.ok ? 'OK' : deep2.issues.join('; ')}`);
  append(`  Surface:      code ${surface.code}${surface.found ? ` [${surface.badBlocks.length} BAD BLOCKS]` : ' [clean]'}`);
  append(`  $BadClus:     ${badSafe.skipped ? 'preserved (unsafe to clear)' : 'cleared OK'}`);
  append(`  Fix passes:   ${fixCodes.join(', ') || 'n/a'}${cleanPasses ? ' [clean pass reached]' : ''}`);
  append(`  Hiber clear:  ${hiberOk ? 'OK' : 'skipped or failed'}`);
  append(`  Inodes 0-15:  ${inodes.ok ? 'OK' : 'FAILED ' + inodes.failed.join(', ')}`);
  append(`  Mount RO/RW:  ${mountOk ? 'RO-OK' : 'RO-FAIL'} / ${mountRwOk ? 'RW-OK' : 'RW-FAIL'} write/read-back=${writeOk ? 'OK' : 'FAIL'}${escalated ? ' (escalated)' : ''}`);
  append(`  Post-check:   code ${r12.code}${stillDirty ? ' [still dirty]' : ''} flagsDirty=${flagsAfter.dirty}`);
  append('');
  if (writeOk && !stillDirty && !flagsAfter.dirty) {
    append('RESULT: SUCCESS — volume accepts read/write on Linux without Windows.');
    append(`  Mount example:  sudo mkdir -p /mnt/usb && sudo ${ntfs3gBin || 'ntfs-3g'} ${volume} /mnt/usb`);
  } else if (mountOk && !writeOk) {
    append('RESULT: Readable but not fully writable.');
    append('  Typical cause: Windows Fast Startup/hibernation still locking metadata.');
    append('  Try: fully Shut down Windows (not Restart), or from Windows: powercfg /h off');
    append('  Then re-run option 15 as root. If still failing, Windows: chkdsk X: /f /r');
  } else if (stillDirty || flagsAfter.dirty) {
    append('RESULT: Still dirty after full Linux kit.');
    append('  Linux ntfsfix cannot rebuild complex MFT/index damage.');
    append('  Next: Windows chkdsk X: /f /r  OR backup with ddrescue and reformat.');
  } else if (surface.found || hwUnsafe) {
    append('RESULT: Physical bad sectors / SMART warning — backup data; disk may be failing.');
    append('  $BadClus was preserved; use Windows chkdsk /r for remapping or replace the disk.');
  } else if (!inodes.ok || !deep2.ok) {
    append('RESULT: Metadata inconsistency detected — run Windows chkdsk X: /f /r.');
  } else {
    append('RESULT: Repair finished — review stages. Re-plug USB and retry mount.');
  }
  append('══════════════════════════════════════════════════════════════════');

  const status = (writeOk && !stillDirty && !flagsAfter.dirty && !surface.found && inodes.ok && !hwUnsafe) ? 'success' : 'warning';
  return { status, summary: writeOk && !stillDirty ? 'chkdsk-beta: RW write verified — volume fixed for Linux use' : stillDirty || flagsAfter.dirty ? 'chkdsk-beta: still dirty after full kit' : writeOk ? 'chkdsk-beta: RW OK (minor warnings)' : `chkdsk-beta: RO=${mountOk} RW=${mountRwOk} write=${writeOk}`, output: out };
}


// ============================================

// Option 17: FORCE MOUNT (data loss assumed)
// Aggressive path only — no "safe" mount. Clears dirty/hiber flags, then
// mounts with force/rw/remove_hiberfile. May overwrite metadata state.
// ============================================
async function runForceMount(volume, mountInfo, preface = '') {
  let out = preface || '';
  const append = (s = '') => { out += String(s).replace(/\r\n/g, '\n') + (String(s).endsWith('\n') ? '' : '\n'); };
  const ntfsfixBin = resolveToolPath('ntfsfix');
  const ntfs3gBin = resolveToolPath('ntfs-3g');
  const badblocksBin = resolveToolPath('badblocks');
  const ntfsfix = shq(ntfsfixBin || 'ntfsfix');
  const vq = shq(volume);
  const geometry = getNtfsGeometry(volume);

  const WARN =
    'Linux already has NTFS drivers that can read and write NTFS, and the kernel\'s ntfs3 driver supports journal replay. ' +
    'But a driver\'s job is normal filesystem access—not necessarily discovering and safely repairing every possible contradiction in a damaged filesystem. ' +
    'badblocks is different: it checks a drive for unreadable blocks; it doesn\'t repair NTFS metadata. ' +
    'System avoid its write mode on a disk containing data, because it overwrites data.';

  clearScreen();
  await drawHeader({ showVolumes: true, showMountingErrors: false });
  console.log('');
  console.log(boxen(
    colors.danger('FORCE MOUNT — DATA LOSS ASSUMED') + '\n\n' +
    colors.warning(WARN) + '\n\n' +
    colors.optionDesc('This option uses ONLY the aggressive path (no safe/read-only mount):') + '\n' +
    colors.optionDesc('force unmount → multi-pass ntfsfix → optional badblocks note → force RW mount.') + '\n' +
    colors.danger('Continue only if you accept possible data loss / overwritten metadata.'),
    { padding: 1, margin: 1, borderStyle: 'round', borderColor: 'red' }
  ));

  const { go } = await safePrompt([{
    type: 'confirm',
    name: 'go',
    message: colors.danger('I understand data may be lost / overwritten. Continue force mount?'),
    default: false,
  }], 'force mount confirm');
  if (!go) {
    return { status: 'warning', summary: 'force mount cancelled by user', output: out + 'Cancelled by user.\n' };
  }
  const { go2 } = await safePrompt([{
    type: 'confirm',
    name: 'go2',
    message: colors.danger('FINAL CONFIRM: force mount ' + volume + ' now?'),
    default: false,
  }], 'force mount final confirm');
  if (!go2) {
    return { status: 'warning', summary: 'force mount cancelled by user', output: out + 'Cancelled at final confirm.\n' };
  }

  append('FORCE MOUNT (data loss assumed) — ' + volume);
  append(WARN);
  append('');

  // A: force offline
  append('--- A: Force unmount ---');
  await runCommandAsync('sync', { timeout: 10000 });
  if (mountInfo.mounted || getMountInfo(volume).mounted) {
    const mp = getMountInfo(volume).mountpoint || mountInfo.mountpoint || '';
    for (const c of [
      mp ? `umount ${shq(mp)} 2>&1` : null,
      `umount ${vq} 2>&1`,
      `umount -l ${vq} 2>&1`,
      `fuser -vkm ${vq} 2>&1 || true`,
      `udisksctl unmount -b ${vq} 2>&1 || true`,
      `umount -f ${vq} 2>&1 || true`,
    ].filter(Boolean)) {
      const r = await runCommandAsync(c, { timeout: 20000 });
      if (r.output && r.output.trim()) append(r.output.trim());
      if (!getMountInfo(volume).mounted) break;
    }
  }
  await runCommandAsync(`blockdev --setrw ${vq} 2>&1 || true`, { timeout: 8000 });
  append(getMountInfo(volume).mounted ? 'Still mounted (continuing).' : 'Offline OK.');
  append('');

  // B: multi-pass metadata repair (ntfsfix — not badblocks write mode)
  append('--- B: NTFS metadata repair (ntfsfix multi-pass; NOT badblocks -w) ---');
  append('badblocks write mode is intentionally NOT used here (it overwrites user data).');
  if (ntfsfixBin) {
    for (const [label, cmd] of [
      ['diagnose', `${ntfsfix} -n ${vq}`],
      ['full fix', `${ntfsfix} ${vq}`],
      ['clear dirty', `${ntfsfix} -d ${vq}`],
      ['clear bad-sector list', `${ntfsfix} -b ${vq}`],
      ['full fix again', `${ntfsfix} ${vq}`],
      ['clear dirty again', `${ntfsfix} -d ${vq}`],
    ]) {
      const r = await runCommandWithProgress('Force: ' + label, cmd, 180000);
      append(`$ ${cmd}`);
      append(r.output || '(no output)');
      append(`exit=${r.code}`);
      append('');
    }
  } else {
    append('ntfsfix missing — install via ./install.sh');
  }

  // C: read-only badblocks surface check only (never -w)
  if (badblocksBin) {
    append('--- C: badblocks READ-ONLY surface check (no -w / no overwrite) ---');
    const r = await runCommandWithProgress('Force: badblocks -sv (RO)', `${shq(badblocksBin)} -sv -b ${geometry.sectorSize} ${vq}`, 300000);
    append(r.output || '');
    append(`exit=${r.code}`);
    if (/bad blocks?/i.test(r.output || '') && !/0 bad blocks found/i.test(r.output || '')) {
      append('Unreadable blocks reported. Force mount may still work; data on bad sectors can be lost.');
    }
    append('');
  }

  // D: FORCE mount only
  append('--- D: FORCE mount (rw, force, remove_hiberfile) — no safe RO path ---');
  const mp = fs.mkdtempSync(path.join(os.tmpdir(), 'ntfsrepair-force-'));
  const mq = shq(mp);
  let mounted = false;
  let writeOk = false;
  const attempts = [];
  if (ntfs3gBin) {
    attempts.push(`${shq(ntfs3gBin)} -o force,rw,remove_hiberfile,windows_names,allow_other ${vq} ${mq} 2>&1; echo EC:$?`);
    attempts.push(`${shq(ntfs3gBin)} -o force,rw,remove_hiberfile ${vq} ${mq} 2>&1; echo EC:$?`);
    attempts.push(`${shq(ntfs3gBin)} -o force,rw ${vq} ${mq} 2>&1; echo EC:$?`);
  }
  attempts.push(`mount -t ntfs3 -o rw,force ${vq} ${mq} 2>&1; echo EC:$?`);
  attempts.push(`mount -t ntfs-3g -o force,rw,remove_hiberfile ${vq} ${mq} 2>&1; echo EC:$?`);

  for (const mcmd of attempts) {
    if (getMountInfo(volume).mounted) {
      await runCommandAsync(`umount ${mq} 2>&1 || umount -l ${mq} 2>&1 || umount ${vq} 2>&1 || true`, { timeout: 15000 });
    }
    const r = await runCommandWithProgress('Force mount attempt', mcmd, 60000);
    append(`$ ${mcmd}`);
    append(r.output || '');
    append('');
    if (/EC:0/.test(r.output || '') || getMountInfo(volume).mounted) {
      mounted = true;
      // remove hiber files if present
      const hib = await runCommandAsync(
        `rm -f ${mq}/hiberfil.sys ${mq}/Hiberfil.sys 2>&1 || true; ` +
        `touch ${mq}/.ntfsrepair_force_wtest 2>&1; echo WRITE_EC:$?; rm -f ${mq}/.ntfsrepair_force_wtest 2>&1; findmnt -n ${mq} 2>&1 || true`,
        { timeout: 30000 }
      );
      append(hib.output || '');
      writeOk = /WRITE_EC:0/.test(hib.output || '');
      append(`Mount point: ${mp}`);
      append('Unmount later: sudo umount ' + mp);
      break;
    }
  }
  if (!mounted) {
    append('FORCE MOUNT FAILED.');
    try { fs.rmdirSync(mp); } catch (_) {}
  } else if (ntfsfixBin && !getMountInfo(volume).mounted) {
    // remount cycle done — optional post dirty clear if they unmounted
  }

  // E: if still not mounted, last ntfsfix + retry one force mount
  if (!mounted && ntfsfixBin && !getMountInfo(volume).mounted) {
    append('--- E: Last-resort ntfsfix + one more force mount ---');
    await runCommandWithProgress('LR ntfsfix', `${ntfsfix} ${vq} ; ${ntfsfix} -d ${vq}`, 300000);
    if (ntfs3gBin) {
      const r = await runCommandWithProgress(
        'LR force mount',
        `${shq(ntfs3gBin)} -o force,rw,remove_hiberfile ${vq} ${mq} 2>&1; echo EC:$?`,
        60000
      );
      append(r.output || '');
      if (/EC:0/.test(r.output || '')) {
        mounted = true;
        const wt = await runCommandAsync(`touch ${mq}/.w 2>&1; echo WRITE_EC:$?; rm -f ${mq}/.w`, { timeout: 15000 });
        append(wt.output || '');
        writeOk = /WRITE_EC:0/.test(wt.output || '');
        append(`Mount point: ${mp}`);
      }
    }
  }

  append('');
  append('══════════════════════════════════════');
  append(mounted
    ? (writeOk ? 'RESULT: Force-mounted RW with write access.' : 'RESULT: Force-mounted (write limited).')
    : 'RESULT: Could not force-mount.');
  append('Data integrity is not guaranteed after this operation.');
  append('══════════════════════════════════════');

  return {
    status: mounted ? (writeOk ? 'success' : 'warning') : 'danger',
    summary: mounted
      ? (writeOk ? `force-mounted RW at ${mp}` : `force-mounted (limited write) at ${mp}`)
      : 'force mount failed',
    output: out,
  };
}

async function runGuidedDdFix(volume, mountInfo, preface = '') {
  let out = preface || '';
  const append = (s='') => { out += String(s).replace(/\r\n/g, '\n') + (String(s).endsWith('\n') ? '' : '\n'); };
  const geometry = getNtfsGeometry(volume);
  append('GUIDED DD BAD BLOCK FIX (TARGETED ONLY)');
  append('This tool can overwrite specific blocks/sectors with zeros. It can DESTROY DATA if used incorrectly.');
  append('It will NOT wipe the whole device automatically.');
  append(`NTFS sector size: ${geometry.sectorSize} (use the same -b value as option 6 / badblocks).`);
  append('');
  if (mountInfo.mounted) {
    append('ABORTED: Volume is mounted. Unmount it before any dd write operation.');
    return { status: 'danger', summary: 'aborted (volume mounted)', output: out };
  }

  clearScreen();
  await drawHeader({ showVolumes: true, showMountingErrors: false });
  console.log(boxen(colors.danger('DANGEROUS OPERATION: targeted dd write') + '\n\n' +
    colors.optionDesc('You must specify block size and target blocks/sectors. Only those ranges will be written.\n') +
    colors.optionDesc('Recommended: run option 6 (badblocks read-only scan) first and use reported block numbers with the same block size.\n') +
    colors.warning('Back up important data before proceeding.'), { padding: 1, margin: 1, borderStyle: 'round', borderColor: 'red' }));

  const { proceed } = await safePrompt([{ type: 'confirm', name: 'proceed', message: colors.danger(`Proceed with guided dd on ${volume}?`), default: false }], 'guided dd confirmation');
  if (!proceed) {
    append('User cancelled guided dd operation.');
    return { status: 'warning', summary: 'cancelled by user', output: out };
  }

  const ans = await safePrompt([
    { type: 'input', name: 'bs', message: colors.info('Block size in bytes (e.g. 4096):'), default: '4096', validate: v => (/^\d+$/.test(v) && Number(v) > 0) || 'Enter a positive integer' },
    { type: 'input', name: 'targets', message: colors.info('Bad block numbers (comma/space separated, e.g. "128 133 200"):'), validate: v => (String(v).trim().length > 0) || 'Provide at least one block number' },
    { type: 'input', name: 'count', message: colors.info('Blocks to write per target (usually 1):'), default: '1', validate: v => (/^\d+$/.test(v) && Number(v) > 0) || 'Enter a positive integer' },
  ], 'guided dd parameters');

  const bs = Number(ans.bs);
  const count = Number(ans.count);
  const targets = String(ans.targets).split(/[\s,]+/).map(s => s.trim()).filter(Boolean);
  const invalid = targets.filter(t => !/^\d+$/.test(t));
  if (invalid.length) {
    append('Invalid block numbers: ' + invalid.join(', '));
    return { status: 'warning', summary: 'invalid block input', output: out };
  }

  append(`Parameters: bs=${bs} count=${count} targets=${targets.join(',')}`);
  append('');
  for (const t of targets) {
    const cmd = `${shq(resolveToolPath('dd'))} if=/dev/zero of=${shq(volume)} bs=${bs} seek=${t} count=${count} conv=notrunc,fsync status=none`;
    append(`$ ${cmd}`);
    const { confirmOne } = await safePrompt([{ type: 'confirm', name: 'confirmOne', message: colors.danger(`Write ${count} block(s) at offset ${t} (bs=${bs}) on ${volume}?`), default: false }], 'guided dd block confirmation');
    if (!confirmOne) {
      append(`Skipped target ${t} (user declined).`);
      append('');
      continue;
    }
    const r = await runCommandWithProgress(`dd overwrite block ${t} on ${volume}`, cmd, 60000);
    append(r.output && r.output.trim() ? r.output.trim() : '(no output)');
    append(`exit_code=${r.code}`);
    append('');
  }
  append('Completed guided dd pass. Re-run integrity checks (option 3) and consider filesystem repair/chkdsk as needed.');
  return { status: 'warning', summary: 'guided targeted dd completed (review output)', output: out };
}

// ============================================
// SCREENS: INFO / HELP / SYSTEM DEPS / ADVANCED
// ============================================

async function showHelp() {
  clearScreen();
  await drawHeader({ showVolumes: true, showMountingErrors: false });
  const help = [
    colors.title('NTFS-REPAIR Help & Usage'),
    '',
    colors.optionLabel('Workflow:'),
    `  ${colors.optionNumber('1.')} Select one or more NTFS volumes (option 1).`,
    `  ${colors.optionNumber('2.')} Run diagnostics (3, 4) before repairs when possible.`,
    `  ${colors.optionNumber('3.')} Unmount volumes before write operations when possible.`,
    `  ${colors.optionNumber('4.')} For Windows hibernation/Fast Startup issues, fully shut down Windows.`,
    '',
    colors.optionLabel('Marker behavior:'),
    `  ${colors.optionDesc('Initial: random marker, white, inside white brackets [x].')}`,
    `  ${colors.optionDesc('Completed: marker changes to a new random special character and random color (brackets stay white).')}`,
    `  ${colors.optionDesc('Re-run: marker/color changes again for that option; other completed options keep their current markers.')}`,
    `  ${colors.optionDesc('Restart app: all markers reset to initial white state.')}`,
    '',
    colors.optionLabel('Keyboard:'),
    `  ${colors.optionDesc('UP / DOWN: move   |   ENTER: select / confirm   |   Ctrl+C: quit')}`,
    `  ${colors.optionDesc('Volume list (option 1): SPACE ticks/unticks a volume, "a" toggles all, ENTER confirms.')}`,
    '',
    colors.optionLabel('Option notes:'),
    `  ${colors.optionNumber('[4]')} Mounting errors check stores a report shown only on the main menu (other menus stay clean).`,
    `  ${colors.optionNumber('[6]')} Bad blocks scan is read-only by default; use [16] only for targeted writes.`,
    `  ${colors.optionNumber('[15]')} chkdsk NTFS fix - beta: multi-phase Linux kit (ntfsfix stages mapped to chkdsk /f [/r]).`,
    `  ${colors.danger('[16]')} DD fix is destructive; targeted blocks only, requires confirmation.`,
    `  ${colors.danger('[17]')} Force mount assumes data loss; aggressive force/rw mount only (no safe path).`,
    '',
    colors.optionLabel('Commands:'),
    `  ${colors.info('sudo ntfs-repair')}   ${colors.dim('(alias: sudo ksvn, sudo ntfsre-pair)')}`,
    '',
    colors.warning('Always back up important data before repair operations. Some NTFS issues require Windows chkdsk.'),
  ].join('\n');
  console.log(boxen(help, { padding: 1, margin: 1, borderStyle: 'round', borderColor: 'cyan' }));
  await safePrompt([{ type: 'input', name: 'c', message: colors.subtitle('Press ENTER to return...') }], 'help screen');
}

function keyImageInfo() {
  if (!chafaLib) return `unavailable - static-chafa could not be loaded (${chafaLoadError && chafaLoadError.message ? String(chafaLoadError.message).split('\n')[0] : 'unknown error'}); the app works without it`;
  if (!getChafa()) return `unavailable - static-chafa failed to initialise (${chafaLoadError && chafaLoadError.message ? String(chafaLoadError.message).split('\n')[0] : 'unknown error'})`;
  const size = computeKeyImageSize();
  if (!size) return `hidden - terminal too small (needs at least ${KEY_IMG_ROWS_RESERVED + KEY_IMG_MIN_ROWS} rows and ${Math.round(KEY_IMG_COLS * KEY_IMG_MIN_ROWS / KEY_IMG_ROWS) + 2} columns)`;
  return `redkeys.png via static-chafa, ${size.cols}x${size.rows} text cells (~2:1), no rotation, no tint, scaled to this terminal`;
}

async function showInformations() {
  clearScreen();
  await drawHeader({ showVolumes: true, showMountingErrors: false });

  const tools = [
    'ntfsfix', 'ntfs-3g', 'ntfsinfo', 'mkntfs', 'lowntfs-3g', 'ntfs-3g.probe',
    'badblocks', 'blkid', 'lsblk', 'findmnt', 'mount', 'umount',
    'dmesg', 'journalctl', 'dd', 'blockdev', 'fuser', 'udisksctl', 'sync',
  ];
  let toolLines = '';
  for (const t of tools) {
    const p = findExecutable(t);
    const exists = !!p;
    toolLines += `  ${exists ? colors.success('✓') : colors.warning('✗')} ${colors.optionNumber(t.padEnd(12))} ${colors.optionDesc(exists ? p : 'not found')}\n`;
  }

  let volInfo = '';
  if (sessionState.selectedVolumes.length) {
    for (const v of sessionState.selectedVolumes) {
      const mi = getMountInfo(v);
      volInfo += `  ${colors.optionNumber(v)} ${colors.optionDesc(mi.mounted ? `mounted at ${mi.mountpoint} (${mi.options})` : 'not mounted')}\n`;
      const info = runCommandCapture(commandExists('ntfsinfo') ? ntfsinfoCmd(v, 20) : `blkid ${shq(v)} 2>&1 | head -20`, { timeout: 10000 });
      if (info.output && info.output.trim()) {
        volInfo += colors.dim(info.output.trim().split('\n').map(l => '    ' + l).join('\n')) + '\n';
      }
    }
  } else {
    volInfo = `  ${colors.dim('No volumes selected.')}\n`;
  }

  const body = [
    colors.optionLabel('Application'),
    `  ${colors.optionNumber('Name:')}      ${colors.info('NTFS-REPAIR')}`,
    `  ${colors.optionNumber('Version:')}   ${colors.info(APP_VERSION)}`,
    `  ${colors.optionNumber('Author:')}    ${colors.info(APP_AUTHOR)}`,
    `  ${colors.optionNumber('App dir:')}   ${colors.info(APP_DIR)}`,
    '',
    colors.optionLabel('Runtime'),
    `  ${colors.optionNumber('Node:')}      ${colors.info(process.version)}`,
    `  ${colors.optionNumber('Platform:')}  ${colors.info(process.platform + ' (' + process.arch + ')')}`,
    `  ${colors.optionNumber('Root:')}      ${isRoot() ? colors.success('YES') : colors.warning('NO')}`,
    '',
    colors.optionLabel('System dependencies / tools'),
    toolLines.trimEnd(),
    '',
    colors.optionLabel('Node / runtime packages (bundled with install)'),
    `  ${colors.optionNumber('inquirer')} ${colors.optionDesc('interactive menus')}`,
    `  ${colors.optionNumber('chalk')} ${colors.optionDesc('terminal colors')}`,
    `  ${colors.optionNumber('figlet')} ${colors.optionDesc('title banner')}`,
    `  ${colors.optionNumber('gradient-string')} ${colors.optionDesc('title gradient')}`,
    `  ${colors.optionNumber('boxen')} ${colors.optionDesc('result boxes')}`,
    `  ${colors.optionNumber('static-chafa')} ${colors.optionDesc('key image rendering')}`,
    `  ${colors.optionNumber('ora / cli-spinners')} ${colors.optionDesc('spinners (optional UI)')}`,
    '',
    colors.optionLabel('Install-time system packages (install.sh)'),
    `  ${colors.optionDesc('ntfs-3g / ntfsprogs (ntfsfix, ntfsinfo, mkntfs)')}`,
    `  ${colors.optionDesc('e2fsprogs (badblocks)')}`,
    `  ${colors.optionDesc('util-linux (lsblk, blkid, findmnt, mount, umount, blockdev)')}`,
    `  ${colors.optionDesc('coreutils / psmisc (dd, sync, fuser) — usually preinstalled')}`,
    '',
    colors.optionLabel('Local deps paths'),
    `  ${colors.optionNumber('deps dir:')}  ${colors.info(DEPS_DIR)}`,
    `  ${colors.optionNumber('bin dir:')}   ${colors.info(DEPS_BIN_DIR)}`,
    `  ${colors.optionNumber('env.sh:')}    ${colors.info(DEPS_ENV_SCRIPT)}`,
    '',
    colors.optionLabel('Selected volume(s)'),
    volInfo.trimEnd(),
    '',
    colors.optionLabel('Key image'),
    `  ${colors.optionDesc(keyImageInfo())}`,
  ].join('\n');

  console.log(boxen(colors.title('NTFS-REPAIR - Informations') + '\n\n' + body, { padding: 1, margin: 1, borderStyle: 'round', borderColor: 'cyan' }));
  await safePrompt([{ type: 'input', name: 'c', message: colors.subtitle('Press ENTER to return...') }], 'informations screen');
}

async function executeSystemDepsMenu() {
  while (true) {
    clearScreen();
    await drawHeader({ showVolumes: true, showMountingErrors: false });
    const localTools = ['ntfsfix', 'ntfs-3g', 'ntfsinfo', 'mkntfs', 'badblocks'];
    let status = '';
    for (const t of localTools) {
      const p = path.join(DEPS_BIN_DIR, t);
      status += `  ${fs.existsSync(p) ? colors.success('✓') : colors.warning('✗')} ${colors.optionNumber(t)} ${colors.dim(fs.existsSync(p) ? p : 'missing')}\n`;
    }
    console.log(boxen(colors.title('System Dependencies (local build/install)') + '\n\n' + colors.optionLabel('Local tool status:') + '\n' + status + '\n' + colors.optionLabel('Paths:') + '\n' + `  ${colors.optionDesc('App:')} ${colors.info(APP_DIR)}\n  ${colors.optionDesc('Deps:')} ${colors.info(DEPS_DIR)}\n  ${colors.optionDesc('Env:')} ${colors.info(DEPS_ENV_SCRIPT)}`, { padding: 1, margin: 1, borderStyle: 'round', borderColor: 'cyan' }));

    const { action } = await safePrompt([{
      type: 'list',
      name: 'action',
      message: colors.info('System dependencies action:'),
      choices: [
        { name: colors.success('Install/Reinstall all from source (local deps)'), value: 'install' },
        { name: colors.info('Verify installation status'), value: 'verify' },
        { name: colors.warning('Troubleshooting tips'), value: 'troubleshoot' },
        { name: colors.optionDesc('Show package manager commands'), value: 'pkg' },
        { name: colors.optionDesc('Show env.sh'), value: 'env' },
        { name: colors.optionDesc('Clean build directory'), value: 'clean' },
        new inquirer.Separator(),
        { name: colors.warning('← Back'), value: 'back' },
      ],
      pageSize: 12,
    }], 'system deps menu');

    if (action === 'back') return;
    if (action === 'install') await runSystemDepsInstall();
    else if (action === 'verify') await verifyInstallation();
    else if (action === 'troubleshoot') await troubleshootDeps();
    else if (action === 'pkg') await showPkgManagerCommands();
    else if (action === 'env') await showEnvScript();
    else if (action === 'clean') await cleanBuildDir();
  }
}

async function runSystemDepsInstall() {
  clearScreen();
  await drawHeader({ showVolumes: true, showMountingErrors: false });
  const scriptPath = path.join(APP_DIR, 'install-system-deps.sh');
  if (!fs.existsSync(scriptPath)) {
    await showResultScreen({ title: 'Installer script does not exist', status: 'warning', summaryLines: [`Installer script does not exist: ${scriptPath}`] });
    return;
  }
  const { proceed } = await safePrompt([{ type: 'confirm', name: 'proceed', message: colors.info('Run local source installer for ntfs-3g/ntfsprogs and e2fsprogs?'), default: true }], 'system deps install confirmation');
  if (!proceed) return;
  if (!isRoot()) {
    await showResultScreen({ title: 'Root required', status: 'warning', summaryLines: ['Run NTFS-REPAIR with sudo to install into deps/usr.'] });
    return;
  }
  console.log(colors.info('\nRunning installer script...\n'));
  const code = await new Promise((resolve) => {
    const child = spawn('bash', [scriptPath], { cwd: APP_DIR, stdio: 'inherit' });
    child.on('close', (c) => resolve(c ?? 1));
    child.on('error', () => resolve(1));
  });
  toolCache.clear(); // the installer may have created new tools under ./deps/usr/bin
  await showResultScreen({
    title: code === 0 ? 'System dependencies installation finished' : 'System dependencies installation failed',
    status: code === 0 ? 'success' : 'warning',
    summaryLines: [code === 0 ? `Local tools installed under ${DEPS_DIR}` : `Installer exited with code ${code}`],
    output: code === 0 ? `Use: source ${DEPS_ENV_SCRIPT}` : '',
  });
}

async function verifyInstallation() {
  const localTools = [
    { name: 'ntfsfix', cmd: `${shq(path.join(DEPS_BIN_DIR,'ntfsfix'))} --version 2>&1 | head -1` },
    { name: 'ntfs-3g', cmd: `${shq(path.join(DEPS_BIN_DIR,'ntfs-3g'))} --version 2>&1 | head -1` },
    { name: 'ntfsinfo', cmd: `${shq(path.join(DEPS_BIN_DIR,'ntfsinfo'))} --version 2>&1 | head -1` },
    { name: 'mkntfs', cmd: `${shq(path.join(DEPS_BIN_DIR,'mkntfs'))} --version 2>&1 | head -1` },
    { name: 'badblocks', cmd: `${shq(path.join(DEPS_BIN_DIR,'badblocks'))} -V 2>&1 | head -2` },
  ];
  let out = '';
  let ok = 0;
  for (const t of localTools) {
    const p = path.join(DEPS_BIN_DIR, t.name);
    if (fs.existsSync(p)) {
      ok++;
      const v = runCommandCapture(t.cmd, { timeout: 5000 }).output.trim();
      out += `✓ ${t.name}: ${p}\n  ${v || '(version unavailable)'}\n`;
    } else {
      out += `✗ ${t.name}: does not exist / missing (${p})\n`;
    }
  }
  out += `\nenv.sh: ${fs.existsSync(DEPS_ENV_SCRIPT) ? 'present' : 'does not exist / missing'} (${DEPS_ENV_SCRIPT})\n`;
  await showResultScreen({ title: 'Local dependency verification', status: ok === localTools.length ? 'success' : 'warning', summaryLines: [`${ok}/${localTools.length} local tools found in ${DEPS_BIN_DIR}`], output: out.trim() });
}

async function troubleshootDeps() {
  const out = [
    'Common issues:',
    '- Missing build tools: install gcc, make, pkg-config, autoconf, automake, libtool, fuse dev headers, uuid/blkid dev headers.',
    '- Permission errors: run installer with sudo so it can write to deps/usr.',
    '- Download failures: check network access and source URLs in install-system-deps.sh.',
    '- Runtime shared library issues: source deps/env.sh to set PATH/LD_LIBRARY_PATH/PKG_CONFIG_PATH.',
    '- ntfsfix flags vary by build/version; the app uses common flags and reports command output/exit codes.',
    '',
    `Diagnostics:`,
    `  ls -la "${DEPS_BIN_DIR}"`,
    `  source "${DEPS_ENV_SCRIPT}"`,
    `  ldd "${path.join(DEPS_BIN_DIR,'ntfsfix')}" 2>&1 | head`,
  ].join('\n');
  await showResultScreen({ title: 'Dependency troubleshooting', status: 'info', summaryLines: ['Tips for local source-built dependencies.'], output: out });
}

async function showPkgManagerCommands() {
  const out = [
    '# Debian/Ubuntu',
    'sudo apt update && sudo apt install -y ntfs-3g ntfs-3g-dev e2fsprogs build-essential pkg-config libfuse-dev uuid-dev libblkid-dev',
    '',
    '# Arch/CachyOS/Manjaro',
    'sudo pacman -Sy --needed ntfs-3g e2fsprogs base-devel pkgconf fuse2 util-linux-libs',
    '',
    '# Fedora/RHEL',
    'sudo dnf install -y ntfs-3g ntfsprogs e2fsprogs @development-tools pkgconf fuse-devel libuuid-devel libblkid-devel',
    '',
    '# openSUSE',
    'sudo zypper install -y ntfs-3g e2fsprogs gcc make pkgconf fuse-devel libuuid-devel libblkid-devel',
    '',
    'Note: Local source build (option 12: Install/Reinstall all from source) is preferred for this app; package manager installs are useful for quick troubleshooting.',
  ].join('\n');
  await showResultScreen({ title: 'Package manager commands', status: 'info', summaryLines: ['Reference commands (distro-dependent).'], output: out });
}

async function showEnvScript() {
  let out = '';
  if (fs.existsSync(DEPS_ENV_SCRIPT)) out = fs.readFileSync(DEPS_ENV_SCRIPT, 'utf8');
  else out = `env.sh does not exist at ${DEPS_ENV_SCRIPT}. Run the local dependency installer first.`;
  await showResultScreen({ title: 'Environment script (env.sh)', status: fs.existsSync(DEPS_ENV_SCRIPT) ? 'info' : 'warning', summaryLines: [DEPS_ENV_SCRIPT], output: out });
}

async function cleanBuildDir() {
  const buildDir = path.join(DEPS_DIR, 'build');
  const { proceed } = await safePrompt([{ type: 'confirm', name: 'proceed', message: colors.warning(`Delete build directory ${buildDir}?`), default: false }], 'clean build dir confirmation');
  if (!proceed) return;
  if (fs.existsSync(buildDir)) {
    fs.rmSync(buildDir, { recursive: true, force: true });
    await showResultScreen({ title: 'Build directory cleaned', status: 'success', summaryLines: [buildDir] });
  } else {
    await showResultScreen({ title: 'Build directory does not exist', status: 'warning', summaryLines: [`Build directory does not exist: ${buildDir}`] });
  }
}

async function showAdvancedOptions() {
  while (true) {
    clearScreen();
    await drawHeader({ showVolumes: true, showMountingErrors: false });
    console.log(boxen(colors.title('Advanced Options') + '\n\n' + colors.optionDesc('Additional diagnostics and guided utilities for selected volume(s).'), { padding: 1, margin: 1, borderStyle: 'round', borderColor: 'cyan' }));
    const { action } = await safePrompt([{
      type: 'list',
      name: 'action',
      message: colors.info('Select advanced action:'),
      choices: [
        { name: 'Show detailed NTFS volume info (ntfsinfo -m)', value: 'ntfsinfo' },
        { name: 'Show blkid/lsblk/findmnt details', value: 'blk' },
        { name: 'Attempt read-only mount test (temporary mountpoint)', value: 'mounttest' },
        { name: 'List recent NTFS/kernel log entries', value: 'logs' },
        new inquirer.Separator(),
        { name: colors.warning('← Back'), value: 'back' },
      ],
      pageSize: 10,
    }], 'advanced options menu');
    if (action === 'back') return;
    await runAdvancedAction(action);
  }
}

async function runAdvancedAction(action) {
  const volumes = sessionState.selectedVolumes;
  if (volumes.length === 0) {
    await showResultScreen({ title: 'No volumes selected', status: 'warning', summaryLines: ['Select volumes first (option 1).'] });
    return;
  }
  let out = '';
  for (const v of volumes) {
    const vq = shq(v);
    out += `\n===== ${v} =====\n`;
    let r = null;
    if (action === 'ntfsinfo') {
      r = await runCommandWithProgress(`Reading NTFS volume info (${v})`, ntfsinfoCmd(v, 1000), 20000);
    } else if (action === 'blk') {
      r = await runCommandWithProgress(`Reading blkid/lsblk/findmnt details (${v})`, `blkid -o full ${vq} 2>&1; echo; lsblk -O ${vq} 2>&1 | head -80; echo; findmnt -n -o TARGET,FSTYPE,OPTIONS,SOURCE ${vq} 2>&1 || echo "not mounted"`, 15000);
    } else if (action === 'mounttest') {
      if (!isRoot()) {
        out += 'Root required for mount test.\n';
        continue;
      }
      // mkdtemp: private, unpredictable directory (the old fixed /tmp/ntfsrepair-mounttest-<pid> name could be pre-created by another user)
      const mp = fs.mkdtempSync(path.join(os.tmpdir(), 'ntfsrepair-mounttest-'));
      const mq = shq(mp);
      const cmd = `(mount -t ntfs3 -o ro ${vq} ${mq} 2>&1 || mount -t ntfs-3g -o ro ${vq} ${mq} 2>&1); ec=$?; echo "---MOUNT_EXIT:$ec---"; findmnt -n ${mq} 2>&1 || true; umount ${mq} 2>&1 || true; rmdir ${mq} 2>&1 || true`;
      r = await runCommandWithProgress(`Read-only mount test (${v})`, cmd, 30000);
      try { fs.rmdirSync(mp); } catch (_) { /* already removed by the command */ }
    } else if (action === 'logs') {
      const re = new RegExp('ntfs|' + escapeRegExp(v.replace('/dev/', '')), 'i');
      r = await runWithProgress(`Reading kernel/journal logs (${v})`, async () => {
        const dm = await runCommandAsync('dmesg -T 2>&1', { timeout: 15000 });
        const jr = await runCommandAsync('journalctl -k --no-pager -n 200 2>&1', { timeout: 15000 });
        return { output: filterLogLines(dm.output, re, 'No dmesg entries', 60) + '\n\n' + filterLogLines(jr.output, re, 'No journal entries', 60) };
      });
    }
    if (r) out += (r.output || '') + '\n';
  }
  await showResultScreen({ title: 'Advanced action result', status: 'info', summaryLines: [`Action: ${action}`, `Volumes: ${volumes.join(', ')}`], output: out.trim() });
}

// ============================================
// MAIN EXECUTION / MENU
// ============================================

// Called once per return to the main menu: ONLY the previously selected option gets a
// new random marker from MARKER_POOL and a new random color. All previously changed and
// colored markers in sessionState.optionStatus are kept untouched.
function markOptionCompleted(optionId) {
  const prev = sessionState.optionStatus[optionId];
  const excludeChar = prev ? prev.marker : sessionState.initialMarkers[optionId];
  const excludeColor = prev ? prev.color : colors.bracketWhite;
  const marker = getRandomMarker(excludeChar);
  const color = getRandomMarkerColor(excludeColor);
  sessionState.optionStatus[optionId] = { done: true, marker, color };
  sessionState.lastCompletedOption = optionId;
  sessionState.sessionCount += 1;
}

async function executeMenuOption(optionId) {
  sessionState.selectedOption = optionId;
  // Always wipe previous menu content before entering any option
  clearScreen();

  try {
    if (optionId === 1) {
      await selectVolumesMenu();
      return;
    }
    if (optionId === 11) { await showInformations(); return; }
    if (optionId === 12) { await executeSystemDepsMenu(); return; }
    if (optionId === 13) { await showHelp(); return; }
    if (optionId === 14) { await showAdvancedOptions(); return; }

    // volume-based operations
    const needsVolume = [2,3,4,5,6,7,8,9,10,15,16,17].includes(optionId);
    if (needsVolume && sessionState.selectedVolumes.length === 0) {
      await showResultScreen({ title: 'Volume selection required', status: 'warning', summaryLines: ['Please select NTFS volume(s) first (option 1).'] });
      const res = await selectVolumesMenu();
      if (!(res && res.changed) && sessionState.selectedVolumes.length === 0) return;
    }

    // root warning for write operations
    if (!isRoot() && [2,5,6,7,8,9,10,15,16,17].includes(optionId)) {
      const { cont } = await safePrompt([{ type: 'confirm', name: 'cont', message: colors.warning('Not running as root. Many operations may fail. Continue anyway?'), default: false }], 'root warning confirmation');
      if (!cont) return;
    }

    await executeVolumeOperation(optionId);
  } finally {
    sessionState.selectedOption = null;
  }
}

function renderMenuChoice(opt) {
  const status = sessionState.optionStatus[opt.id];
  const done = !!(status && status.done);
  const markerChar = done ? status.marker : sessionState.initialMarkers[opt.id];
  const markerColorFn = done ? status.color : colors.bracketWhite;
  const marker = colors.bracketWhite('[') + markerColorFn(markerChar) + colors.bracketWhite(']');
  const label = colors.optionLabel(opt.label.padEnd(26));
  // inquirer prefix (2) + "[x] " (4) + "NN " (3) + label (26) + space (1) = 36 columns
  const room = termCols() - 36 - 1;
  const desc = room >= 12 ? colors.optionDesc(truncate(opt.desc, room)) : '';
  return `${marker} ${colors.optionNumber(String(opt.id).padStart(2, '0'))} ${label} ${desc}`.trimEnd();
}

async function showMainMenu() {
  while (true) {
    clearScreen();
    await sleep(30); // let terminal apply clear before redraw (avoids option-4 residue)
    clearScreen();
    await drawFullInterface({ showVolumes: true, showMountingErrors: true });
    initializeMarkers();
    const choices = MENU_OPTIONS.map(opt => ({ name: renderMenuChoice(opt), value: opt.id, short: `${opt.id}. ${opt.label}` }));
    choices.push(new inquirer.Separator());
    choices.push({ name: colors.warning('[x] Exit'), value: 'exit' });

    const ans = await safePrompt([{
      type: 'list',
      name: 'option',
      message: colors.info('Select an option:'),
      choices,
      pageSize: 22,
      loop: false,
    }], 'main menu');

    if (ans.option === 'exit') {
      clearScreen();
      console.log(colors.success('NTFS-REPAIR closed.'));
      process.exit(0);
    }

    await executeMenuOption(ans.option);
    // On return to the first main menu, change only the just-used option's marker/color;
    // every previously changed marker/color remains in sessionState.optionStatus.
    markOptionCompleted(ans.option);
    // clean redraw after each action/return (esp. after option 4)
    clearScreen();
    await sleep(30);
    clearScreen();
  }
}

// ============================================
// ENTRY POINT
// ============================================

function checkTTY() {
  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    console.error(colors.danger('Error: NTFS-REPAIR requires an interactive terminal (TTY).'));
    console.error(colors.warning('This application uses interactive menus that need a real terminal.'));
    console.error(colors.info('Please run directly in a terminal: sudo ntfs-repair'));
    console.error(colors.info('Or use: sudo ksvn  /  sudo ntfsre-pair'));
    console.error('');
    console.error(colors.dim('Note: Running via background jobs, pipes, timeout, or non-TTY launchers will not work.'));
    process.exit(1);
  }
}

async function main() {
  checkTTY();
  
  if (!isRoot()) {
    console.log(colors.warning('⚠  Warning: many operations require root privileges.'));
    console.log(colors.info('   Run with: sudo ntfs-repair (or sudo ksvn / sudo ntfsre-pair)'));
    console.log('');
    await sleep(800);
  }
  clearScreen();
  try {
    await showMainMenu();
  } catch (err) {
    if (err && err.code === 'ERR_USE_AFTER_CLOSE') {
      console.error(colors.danger('\nTerminal input was closed unexpectedly.'));
      console.error(colors.info('Please run NTFS-REPAIR directly in an interactive terminal.'));
      process.exit(1);
    }
    throw err;
  }
}

function fatal(err) {
  try { clearScreen(); } catch (_) {}
  console.error(colors.danger('Fatal error:'));
  console.error(err && err.stack ? err.stack : err);
  process.exit(1);
}

process.on('uncaughtException', fatal);
process.on('unhandledRejection', fatal);
// make sure the cursor is visible again whichever way we exit
process.on('exit', () => { try { process.stdout.write('\x1b[?25h'); } catch (_) {} });

// Expose internals only for the automated marker test harness; normal launch is unchanged.
if (process.env.NTFSREPAIR_TEST_HOOK === '1') {
  module.exports = {
    MARKER_POOL,
    markerColors,
    sessionState,
    initializeMarkers,
    markOptionCompleted,
    renderMenuChoice,
    getRandomMarker,
    getRandomMarkerColor,
  };
} else {
  main().catch(fatal);
}
