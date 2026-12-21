#!/usr/bin/env bash
# Builds the native helpers: the system-audio recorder (meeting mode) and the
# mouse/keyboard controller (Act mode).
set -euo pipefail
cd "$(dirname "$0")/.."

if [[ "$(uname)" != "Darwin" ]]; then
  echo "Skipping native helpers (macOS only)."
  exit 0
fi
if ! command -v swiftc >/dev/null 2>&1; then
  echo "swiftc not found. Install the Xcode command line tools: xcode-select --install" >&2
  exit 1
fi

mkdir -p native/bin
swiftc -O -parse-as-library \
  -target "$(uname -m)-apple-macos13.0" \
  -o native/bin/wingmate-audio native/sysaudio/main.swift
echo "Built native/bin/wingmate-audio"

swiftc -O -parse-as-library \
  -target "$(uname -m)-apple-macos13.0" \
  -o native/bin/wingmate-control native/control/main.swift
echo "Built native/bin/wingmate-control"
