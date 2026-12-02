#!/usr/bin/env bash
set -euo pipefail

root=$(cd -- "$(dirname -- "$0")/.." && pwd)
vendor="$root/vendor/ax-llm"
revision=c4cb2e264d0d03cdf186f07b0bd7f4fa3409f151
sdk_dir="${AX8850_SDK_DIR:-${AX650_SDK_DIR:-}}"
: "${sdk_dir:?Set AX8850_SDK_DIR to the SDK root with include/ and lib/}"
sdk=$(cd -- "$sdk_dir" && pwd)
build_dir="${QWEN_BUILD_DIR:-$root/build/ax650}"
test -f "$sdk/include/ax_engine_api.h"
test -f "$sdk/lib/libax_engine.so"

if [[ ! -e "$vendor/.git" ]]; then
    git init "$vendor"
    git -C "$vendor" remote add origin https://github.com/AXERA-TECH/ax-llm.git
    git -C "$vendor" fetch --depth 1 origin "$revision"
    git -C "$vendor" checkout --detach FETCH_HEAD
fi
if [[ $(git -C "$vendor" rev-parse HEAD) != "$revision" ]]; then
    echo "Expected ax-llm revision $revision in $vendor" >&2
    exit 1
fi
git -C "$vendor" submodule update --init --recursive --depth 1

apply_patch() {
    local checkout=$1 patch=$2
    if git -C "$checkout" apply --reverse --check "$patch" 2>/dev/null; then
        return
    fi
    git -C "$checkout" apply "$patch"
}

apply_patch "$vendor/third_party/openai-api.cpp" "$root/patches/openai-api.patch"
apply_patch "$vendor" "$root/patches/ax-llm.patch"

cmake -S "$vendor" -B "$build_dir" -DCMAKE_BUILD_TYPE=Release \
    -DCMAKE_SYSTEM_NAME=Linux -DCMAKE_SYSTEM_PROCESSOR=aarch64 \
    -DCMAKE_C_COMPILER="${AX650_CC:-aarch64-linux-gnu-gcc}" \
    -DCMAKE_CXX_COMPILER="${AX650_CXX:-aarch64-linux-gnu-g++}" \
    -DBSP_MSP_DIR="$sdk" -DBUILD_AX650=ON -DBUILD_AXCL=OFF \
    -DCMAKE_DISABLE_FIND_PACKAGE_OpenCV=TRUE -DTOKENIZER_BUILD_TESTS=OFF
cmake --build "$build_dir" --target axllm --parallel "${QWEN_BUILD_JOBS:-6}"
file "$build_dir/axllm"
