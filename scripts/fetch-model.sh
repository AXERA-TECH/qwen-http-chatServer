#!/usr/bin/env bash
set -euo pipefail

root=$(cd -- "$(dirname -- "$0")/.." && pwd)
model="${QWEN_MODEL_DIR:-$root/models/Qwen3-1.7B}"
mkdir -p "$model"
hf download AXERA-TECH/Qwen3-1.7B \
    --revision f77a4ab10991c6476dafb111371960d6cdce5e6f \
    --include '*.axmodel' '*.bin' '*.txt' '*.json' \
    --local-dir "$model" --max-workers "${QWEN_DOWNLOAD_JOBS:-6}"
(cd "$model" && sha256sum --quiet -c "$root/scripts/model.sha256")
echo "Verified Qwen3-1.7B AX650 model in $model"
