#!/bin/bash
# Backwards-compatible alias for ./installer.sh
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
exec bash "$SCRIPT_DIR/installer.sh" "$@"
