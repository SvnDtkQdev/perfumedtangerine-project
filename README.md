# NTFS-REPAIR

**Version 1.0.1** · Svn DtkQdev · MIT License

Terminal-based NTFS diagnostics and repair helper for Linux.

It provides a menu-driven TUI for selecting NTFS volumes and running common checks/fixes using tools such as `ntfsfix`, `ntfsinfo`, `badblocks`, `blkid`, `lsblk`, and kernel logs. Some repairs are best-effort; severe NTFS corruption may require Windows `chkdsk`.

## Table of contents

- [About](#about)
- [Requirements](#requirements)
- [Install (git clone)](#install-git-clone)
- [Run](#run)
- [Options reference](#options-reference)
- [Dependencies](#dependencies)
- [Project layout](#project-layout)
- [Tests](#tests)
- [Safety](#safety)
- [Limits](#limits)
- [License](#license)

## About

| | |
|---|---|
| **UI** | Full-screen menus, ANSI clear, key image (`redkeys.png`) |
| **Core tools** | `ntfsfix`, `ntfs-3g`, `ntfsinfo`, `badblocks`, `lsblk`, `blkid` |
| **Goal** | Dirty flag / hibernation / light corruption / force mount hints |
| **Not a clone of** | Microsoft `chkdsk` (deep MFT rebuild still needs Windows) |

> **Backup important data before any write operation.** Some stages change on-disk NTFS metadata.

## Requirements

- **OS:** Linux (Arch / CachyOS, Debian / Ubuntu, Fedora, openSUSE, …)
- **Node.js:** `>= 18`
- **Privileges:** many repairs need **`sudo` / root**
- **TTY:** interactive terminal (not a pure pipe / non-TTY launcher)
- **Recommendation:** install Kitty terminal first and run the installer and NTFS-REPAIR inside it

## Install (git clone)

```bash
git clone https://github.com/SvnDtkQdev/perfumedtangerine-project.git
cd perfumedtangerine-project
sudo ./installer.sh
```

`./installer.sh` (also available as `./install.sh`) performs:

1. Installs system packages via **pacman / apt / dnf / zypper** (`ntfs-3g`, `e2fsprogs`, `util-linux`, `psmisc`, `coreutils`, and Node.js/npm if missing)
2. `npm install` (Node packages)
3. Installs global commands: `ntfs-repair`, `ksvn`, `ntfsre-pair`
4. If `ntfsfix` is still missing, you can optionally build local tools from source with `sudo bash ./install-system-deps.sh` (installs into `./deps`)

> An older `ntfsrepair.zip` archive is kept in the repository root for backwards compatibility; cloning the repository gives you the complete, git-tracked source directly — no unzip needed.

## Run

```bash
sudo ntfs-repair
sudo ntfsre-pair
sudo ksvn
```

Or run locally from the cloned folder without a global install:

```bash
sudo ./ntfs-repair
sudo ./ksvn
sudo ./ntfsre-pair
```

Keys: `UP`/`DOWN` move, `ENTER` selects/confirms, `SPACE` ticks a volume in the volume list (`a` = all), `Ctrl+C` quits.

## Options reference

| # | Name | Role |
|---|------|------|
| **1** | select NTFS volume | Multi-select NTFS volumes |
| **2** | auto-fix | Best-effort automatic fixes (`ntfsfix -d`, `ntfsfix -b`, post-check) |
| **3** | check filesystem integrity | Read-only diagnostics (`ntfsfix -n`, `ntfsinfo -m`) |
| **4** | check mounting errors | Detailed mounting/NTFS diagnostics with persisted report |
| **5** | fix read-only mount | Clears dirty/hibernation-related flags and shows mount hints |
| **6** | bad blocks fix | Read-only `badblocks` scan and guidance |
| **7** | repair MFT | Best-effort diagnostics/fix attempts (may require Windows `chkdsk`) |
| **8** | rebuild $Bitmap | Best-effort bitmap/bad-sector-list related fix attempts |
| **9** | fix $LogFile | Best-effort journal/dirty-state fix attempts |
| **10** | clear dirty flag | `ntfsfix -d` |
| **11** | informations | App/system/tool status and selected volume details |
| **12** | system dependencies | Local source-build install/verify/troubleshoot submenu |
| **13** | help & usage | Usage and safety notes |
| **14** | advanced options | Extra diagnostics (`ntfsinfo`, `blkid`/`lsblk`/`findmnt`, mount test, logs) |
| **15** | dd fix bad blocks | **DANGEROUS**, guided targeted block overwrite only (never whole-disk auto wipe) |

## Dependencies

### System (installed by `./installer.sh`)

| Package / tool | Role |
|----------------|------|
| **ntfs-3g** + **ntfsprogs** | `ntfsfix`, `ntfs-3g`, `ntfsinfo`, `mkntfs` |
| **e2fsprogs** | `badblocks` |
| **util-linux** | `lsblk`, `blkid`, `findmnt`, `mount`, `umount`, `blockdev` |
| **psmisc / coreutils** | `fuser`, `dd`, `sync` |

### Node (npm, installed by `./installer.sh`)

`inquirer` · `chalk` · `figlet` · `gradient-string` · `boxen` · `static-chafa` · `ora` / `cli-spinners`

See option **11 — informations** for live paths and ✓/✗ status.

### Local dependencies (source build)

`install-system-deps.sh` builds and installs tools into `./deps/usr` and generates `./deps/env.sh`:

```bash
source ./deps/env.sh
```

The app automatically prefers local binaries in `./deps/usr/bin` when present. The installer keeps everything inside `./deps/usr` so it never replaces system mount helpers. It stops with a clear message when `gcc`/`make`/`tar`/`pkg-config` are missing.

## Project layout

```
perfumedtangerine-project/
├── index.js                 # main application
├── package.json             # name ntfs-repair, version 1.0.1
├── package-lock.json        # locked npm dependencies
├── installer.sh             # main installer (system + npm + global bins)
├── install.sh               # backwards-compatible alias for installer.sh
├── install-system-deps.sh   # optional local source build -> ./deps
├── ntfs-repair / ksvn / ntfsre-pair   # local launchers
├── redkeys.png              # main-menu key image
├── test-*.js                # checks (npm test)
├── README.md
├── CHANGES.md
├── documentation.txt
├── LICENSE                  # MIT
└── ntfsrepair.zip           # legacy archive (kept for backwards compatibility)
```

## Tests

```bash
npm test
```

Besides the syntax check and key-image checks, `test-smoke.js` starts the real UI in a pseudo-terminal (needs `script` from util-linux, skipped otherwise) and fails if the app does not stay open, does not draw the menu, or does not quit on `Ctrl+C`.

## Safety

- **Back up important data first.**
- Unmount volumes before write operations when possible.
- Windows Fast Startup/hibernation can cause NTFS to mount read-only; perform a full Windows shutdown or disable Fast Startup.
- Option 15 (`dd fix bad blocks`) is destructive and writes only to blocks you specify after confirmations.
- Some issues cannot be fully repaired by Linux tools; use Windows `chkdsk /f` (and `/r` if needed) when recommended.

## Limits

- Linux **cannot** fully replace Microsoft **chkdsk** for every NTFS inconsistency.
- Cluster remapping and complex MFT rebuilds may require **Windows**.
- This project maximizes **practical Linux recovery** (dirty flag, hibernation, multi-pass `ntfsfix`).

## Troubleshooting

- **The app closes by itself right after the first menu appears** – fixed in 1.0.1. Cause: `static-chafa` was created with `new Chafa()`, whose terminal probe pauses `stdin`, so Node had nothing left to wait for and exited silently (exit code 0). The constructor now receives `pixelMode`, `cellW` and `cellH` explicitly, which disables the probe.
- **No key image shown** – the terminal is too small or `static-chafa` has no binary for your platform; option 11 explains which. Everything else works.

## License

**MIT** (see [LICENSE](LICENSE) and `package.json`).
