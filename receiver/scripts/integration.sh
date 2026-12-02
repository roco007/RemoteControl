#!/bin/bash
set -euo pipefail

RECEIVER_ROOT="$(cd "$(dirname "$0")/.." && pwd -P)"
REPO_ROOT="$(cd "$RECEIVER_ROOT/.." && pwd -P)"

if [[ -z "${REMOTE_MAC_TEST_HARNESS:-}" ]]; then
  bash "$RECEIVER_ROOT/scripts/swift.sh" build --product ReceiverIntegrationHarness
  BIN_DIR="$(bash "$RECEIVER_ROOT/scripts/swift.sh" build --show-bin-path)"
  export REMOTE_MAC_TEST_HARNESS="$BIN_DIR/ReceiverIntegrationHarness"
fi

exec node --test "$REPO_ROOT/scripts/integration.test.mjs" "$@"
