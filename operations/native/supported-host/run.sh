#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
export TEST_SUPPORTED_HOST=1
bash run-local.sh
bash supported-host/race.sh
