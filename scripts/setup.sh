#!/usr/bin/env bash
# One-time setup for Wingmate on a Mac.
#   - whisper.cpp for on-device speech recognition
#   - a speech model
#   - the native call-audio recorder and Act-mode controller
#   - checks that Claude Code is signed in to your Claude account
set -euo pipefail
cd "$(dirname "$0")/.."

MODEL="${WINGMATE_MODEL:-ggml-small.bin}"
MODELS_DIR="$HOME/Library/Application Support/Wingmate/models"

say_step() { printf '\n\033[1;36m==> %s\033[0m\n' "$1"; }

if [[ "$(uname)" != "Darwin" ]]; then
  echo "Wingmate's setup script is for macOS." >&2
  exit 1
fi

say_step "Checking Homebrew"
if ! command -v brew >/dev/null 2>&1; then
  echo "Homebrew is required: https://brew.sh" >&2
  exit 1
fi

say_step "Installing whisper.cpp (speech recognition, runs on your Mac)"
if command -v whisper-cli >/dev/null 2>&1 || command -v whisper-cpp >/dev/null 2>&1; then
  echo "already installed"
else
  brew install whisper-cpp
fi

say_step "Downloading speech model ($MODEL)"
mkdir -p "$MODELS_DIR"
if [[ -s "$MODELS_DIR/$MODEL" ]]; then
  echo "already downloaded"
else
  curl -L --fail --progress-bar \
    -o "$MODELS_DIR/$MODEL.part" \
    "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/$MODEL"
  mv "$MODELS_DIR/$MODEL.part" "$MODELS_DIR/$MODEL"
fi

say_step "Building the call-audio recorder and Act-mode controller"
if ! xcode-select -p >/dev/null 2>&1; then
  echo "Installing the Xcode command line tools (a window will open)..."
  xcode-select --install || true
  echo "Re-run 'npm run setup' after that finishes."
else
  bash scripts/build-helper.sh
fi

say_step "Installing app dependencies"
npm install

say_step "Checking your Claude sign-in"
if command -v claude >/dev/null 2>&1; then
  echo "Claude Code is installed. If you have never signed in, run:  claude   then type  /login"
else
  echo "Claude Code isn't on your PATH. Wingmate ships its own copy, but you still need to sign in once:"
  echo "  curl -fsSL https://claude.ai/install.sh | bash"
  echo "  claude      (then type /login and choose your Claude Pro/Max account)"
fi
if [[ -n "${ANTHROPIC_API_KEY:-}" ]]; then
  echo "Note: ANTHROPIC_API_KEY is set in your shell. Wingmate ignores it so usage stays on your subscription."
fi

say_step "Done"
echo "Start Wingmate with:  npm start"
echo "Build a .dmg with:    npm run dist"
