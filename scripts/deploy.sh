#!/usr/bin/env bash
set -euo pipefail

root=$(cd -- "$(dirname -- "$0")/.." && pwd)
host="${1:-root@10.126.29.206}"
destination=/root/wangzizhen/qwen-http-server
build_dir="${QWEN_BUILD_DIR:-$root/build/ax650}"
model_dir="${QWEN_MODEL_DIR:-$root/models/Qwen3-1.7B}"
login=(ssh)
if [[ -n "${QWEN_SSH_CONTROL_PATH:-}" ]]; then login+=(-S "$QWEN_SSH_CONTROL_PATH"); fi
login+=("$host")
manifest="$root/scripts/model.sha256"

test -x "$build_dir/axllm"
(cd "$model_dir" && sha256sum --quiet -c "$manifest")
"${login[@]}" "install -d '$destination/models/Qwen3-1.7B' '$destination/bin'"

# Compare the board's existing model files with the pinned checksums.
missing=$("${login[@]}" "cd '$destination/models/Qwen3-1.7B' &&
    (sha256sum -c 2>/dev/null || true) | awk '/: FAILED/ {sub(/:.*/, \"\"); print}'" < "$manifest")
if [[ -n "$missing" ]]; then
    echo "Transferring model files to $host"
    stage=$("${login[@]}" "mktemp -d '$destination/.model-upload.XXXXXXXX'")
    trap '"${login[@]}" "rmdir \"$stage\"" >/dev/null 2>&1 || true' EXIT
    printf '%s\n' "$missing" | tar -C "$model_dir" -T - -cf - \
        | "${login[@]}" "tar -C '$stage' -xf - &&
            mv -f -- '$stage'/* '$destination/models/Qwen3-1.7B/' &&
            rmdir '$stage'"
    trap - EXIT
fi
"${login[@]}" "cd '$destination/models/Qwen3-1.7B' && sha256sum --quiet -c" < "$manifest"

tar -C "$root" -cf - web scripts/run-board.sh scripts/qwen-http-server.service \
    | "${login[@]}" "tar -C '$destination' -xf -"
"${login[@]}" "cat > '$destination/bin/axllm.new' &&
    chmod 0755 '$destination/bin/axllm.new' &&
    mv -f '$destination/bin/axllm.new' '$destination/bin/axllm'" < "$build_dir/axllm"
"${login[@]}" "install -m 0644 '$destination/scripts/qwen-http-server.service' /etc/systemd/system/qwen-http-server.service &&
    systemctl daemon-reload && systemctl enable qwen-http-server.service &&
    systemctl restart qwen-http-server.service"

"${login[@]}" '
port=8080
if [ -f /root/wangzizhen/qwen-http-server/service.env ]; then
    configured=$(sed -n "s/^QWEN_PORT=\([0-9][0-9]*\)$/\1/p" /root/wangzizhen/qwen-http-server/service.env | tail -1)
    port=${configured:-8080}
fi
for attempt in $(seq 1 40); do
    if curl --noproxy "*" -fsS --max-time 2 "http://127.0.0.1:$port/health"; then
        exit 0
    fi
    sleep 1
done
journalctl -u qwen-http-server.service -n 40 --no-pager
exit 1'
