#!/usr/bin/env bash
set -euo pipefail

root=$(cd -- "$(dirname -- "$0")/.." && pwd)
export LD_LIBRARY_PATH="/soc/lib${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}"
export QWEN_WEB_ROOT="$root/web"
export QWEN_SETTINGS_FILE="${QWEN_SETTINGS_FILE:-$root/settings.json}"
exec "$root/bin/axllm" serve "${QWEN_MODEL_DIR:-$root/models/Qwen3-1.7B}" \
    --port "${QWEN_PORT:-8080}"
