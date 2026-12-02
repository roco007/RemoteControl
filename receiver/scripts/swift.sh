#!/bin/bash
set -euo pipefail

if [[ $# -eq 0 ]] || [[ "$1" != build && "$1" != test ]]; then
  printf 'Usage: %s {build|test} [Swift options...]\n' "$0" >&2
  exit 64
fi

SWIFT_COMMAND="$1"
shift
RECEIVER_ROOT="$(cd "$(dirname "$0")/.." && pwd -P)"

# Keep callers' explicit scratch directories, including the --option=value form.
for argument in "$@"; do
  case "$argument" in
    --scratch-path|--scratch-path=*)
      exec swift "$SWIFT_COMMAND" --package-path "$RECEIVER_ROOT" "$@"
      ;;
  esac
done

# Swift's compiled modules contain absolute paths. A copied or renamed checkout
# needs its own cache; retain the previous cache for the original location.
CHECKOUT_HASH="$(printf '%s' "$RECEIVER_ROOT" | shasum -a 256)"
SCRATCH_PATH="$RECEIVER_ROOT/.build/locations/${CHECKOUT_HASH%% *}"
exec swift "$SWIFT_COMMAND" --package-path "$RECEIVER_ROOT" \
  --scratch-path "$SCRATCH_PATH" "$@"
