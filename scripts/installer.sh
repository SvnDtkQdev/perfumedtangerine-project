#!/usr/bin/env bash
# NTFS-REPAIR installer
# Usage: ./installer.sh   (or: sudo ./installer.sh)
# Installs system tools, npm dependencies and global command aliases.

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
cd "$ROOT_DIR"

echo "========================================="
echo "  NTFS-REPAIR Installation Script"
echo "========================================="
echo ""

if [ "$(id -u)" -eq 0 ]; then
  SUDO=""
else
  if command -v sudo >/dev/null 2>&1; then
    SUDO="sudo"
  else
    SUDO=""
  fi
fi

# ------------------------------------------
# 1. Node.js / npm
# ------------------------------------------
install_node=false
if ! command -v node >/dev/null 2>&1 || ! command -v npm >/dev/null 2>&1; then
  install_node=true
else
  NODE_MAJOR=$(node --version | sed 's/^v//' | cut -d. -f1)
  if [ "$NODE_MAJOR" -lt 18 ]; then
    echo "⚠  Node.js >= 18 required (found $(node --version)); will try to upgrade."
    install_node=true
  fi
fi

# ------------------------------------------
# 2. System packages (distro auto-detect)
# ------------------------------------------
SYS_PKGS="ntfs-3g ntfsprogs e2fsprogs util-linux psmisc coreutils"
if [ "$install_node" = true ]; then
  SYS_PKGS="$SYS_PKGS nodejs npm"
fi

echo "Checking system dependencies..."
if command -v pacman >/dev/null 2>&1; then
  echo "  Package manager: pacman (Arch / CachyOS / Manjaro)"
  $SUDO pacman -S --needed --noconfirm $SYS_PKGS || \
    echo "⚠  pacman could not install all packages; continuing (source build is available via install-system-deps.sh)."
elif command -v apt-get >/dev/null 2>&1; then
  echo "  Package manager: apt (Debian / Ubuntu)"
  $SUDO apt-get update || true
  $SUDO apt-get install -y ntfs-3g e2fsprogs util-linux psmisc coreutils \
    $( [ "$install_node" = true ] && echo nodejs npm ) || \
    echo "⚠  apt could not install all packages; continuing."
  $SUDO apt-get install -y ntfsprogs || true
elif command -v dnf >/dev/null 2>&1; then
  echo "  Package manager: dnf (Fedora / RHEL)"
  $SUDO dnf install -y $SYS_PKGS || \
    echo "⚠  dnf could not install all packages; continuing."
elif command -v zypper >/dev/null 2>&1; then
  echo "  Package manager: zypper (openSUSE)"
  $SUDO zypper --non-interactive install $SYS_PKGS || \
    echo "⚠  zypper could not install all packages; continuing."
else
  echo "⚠  No supported package manager found; skipping system packages."
fi

if ! command -v node >/dev/null 2>&1; then
  echo "❌ Node.js is required (>= 18) and could not be installed automatically."
  exit 1
fi
if ! command -v npm >/dev/null 2>&1; then
  echo "❌ npm is required and could not be installed automatically."
  exit 1
fi
NODE_VERSION=$(node --version | sed 's/^v//')
NODE_MAJOR=$(echo "$NODE_VERSION" | cut -d. -f1)
if [ "$NODE_MAJOR" -lt 18 ]; then
  echo "❌ Node.js >= 18 required (found $NODE_VERSION)"
  exit 1
fi
echo "✅ Node.js $NODE_VERSION"
echo "✅ npm $(npm --version)"

# ------------------------------------------
# 3. Node dependencies
# ------------------------------------------
echo ""
echo "Installing npm dependencies in: $ROOT_DIR"
npm install

# ------------------------------------------
# 4. Global command aliases
# ------------------------------------------
echo ""
echo "Installing global commands (ntfs-repair, ksvn, ntfsre-pair) from this folder..."
if [ "$(id -u)" -ne 0 ]; then
  echo "⚠  Global install may require sudo. Attempting without sudo first..."
  if npm install -g .; then
    :
  else
    $SUDO npm install -g .
  fi
else
  npm install -g .
fi

# ------------------------------------------
# 5. Verify
# ------------------------------------------
echo ""
echo "Verifying commands..."
for cmd in ntfs-repair ksvn ntfsre-pair; do
  if command -v "$cmd" >/dev/null 2>&1; then
    echo "  ✅ $cmd -> $(command -v "$cmd")"
  else
    echo "  ⚠  $cmd not found in PATH yet (try: hash -r)"
  fi
done
for tool in ntfsfix ntfsinfo badblocks; do
  if command -v "$tool" >/dev/null 2>&1; then
    echo "  ✅ $tool -> $(command -v "$tool")"
  else
    echo "  ⚠  $tool not found in PATH"
  fi
done

echo ""
echo "Optional: build local NTFS/e2fsprogs dependencies from source:"
echo "  sudo bash ./scripts/install-system-deps.sh"
echo ""
echo "Run (after install, from PATH):"
echo "  sudo ntfs-repair"
echo "  sudo ksvn"
echo "  sudo ntfsre-pair"
echo ""
echo "Or from this folder without global install:"
echo "  sudo ./ntfs-repair"
echo "  sudo ./ksvn"
echo "  sudo ./ntfsre-pair"
