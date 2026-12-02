#!/usr/bin/env python3
"""Measure streaming chat throughput using the AXLLM usage fields."""

import argparse
import json
import os
import statistics
import time
import urllib.request


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("base_url", nargs="?", default="http://10.126.29.206:8080")
    parser.add_argument("--runs", type=int, default=3)
    parser.add_argument("--max-tokens", type=int, default=64)
    args = parser.parse_args()
    if args.runs < 1 or args.max_tokens < 2:
        parser.error("--runs must be positive and --max-tokens must be at least 2")

    client = urllib.request.build_opener(urllib.request.ProxyHandler({}))
    headers = {"Content-Type": "application/json"}
    if api_key := os.environ.get("QWEN_API_KEY"):
        headers["Authorization"] = f"Bearer {api_key}"
    base = args.base_url.rstrip("/")
    if not base.endswith("/v1"):
        base += "/v1"
    with client.open(urllib.request.Request(base + "/models", headers=headers), timeout=10) as response:
        model = json.load(response)["data"][0]["id"]

    prompts = (
        "请用中文详细解释边缘计算。写四段，每段至少80字，不要省略。",
        "请详细解释归并排序的工作原理和时间复杂度，并给出一段完整的 C++ 代码。",
        "写一篇至少500字的中文短文，描述一次雨天登山的经历。",
    )
    runs = []
    for index in range(args.runs + 1):
        content = prompts[index % len(prompts)] if index else "用中文写一段关于海边散步的长故事。"
        body = {
            "model": model,
            "messages": [{"role": "user", "content": content}],
            "stream": True,
            "stream_options": {"include_usage": True},
            "temperature": 0,
            "enable_thinking": False,
            "max_tokens": args.max_tokens,
        }
        request = urllib.request.Request(base + "/chat/completions",
                                         data=json.dumps(body).encode(), headers=headers)
        start = time.monotonic()
        first_text = None
        usage = None
        done = False
        with client.open(request, timeout=100) as response:
            for line in response:
                if not line.startswith(b"data:"):
                    continue
                payload = line[5:].strip()
                if payload == b"[DONE]":
                    done = True
                    break
                frame = json.loads(payload)
                if "error" in frame:
                    raise RuntimeError(frame["error"])
                if frame.get("usage"):
                    usage = frame["usage"]
                choices = frame.get("choices")
                if first_text is None and choices and choices[0].get("delta", {}).get("content"):
                    first_text = time.monotonic()
        total = time.monotonic() - start
        if not (done and usage and first_text and usage.get("decode_tps", 0) > 0):
            raise RuntimeError(f"Incomplete streaming result: done={done}, usage={usage}")
        measured = {
            "prompt_tokens": usage["prompt_tokens"],
            "completion_tokens": usage["completion_tokens"],
            "decode_tps": round(usage["decode_tps"], 2),
            "prefill_tps": round(usage.get("prefill_tps", 0), 2),
            "ttft_axllm_ms": round(usage["ttft_ms"], 1),
            "ttft_client_ms": round((first_text - start) * 1000, 1),
            "duration_s": round(total, 3),
        }
        if index:
            runs.append(measured)
        else:
            warmup = measured

    summary = {
        "model": model,
        "endpoint": base + "/chat/completions",
        "max_tokens": args.max_tokens,
        "warmup": warmup,
        "runs": runs,
        "median_decode_tps": statistics.median(run["decode_tps"] for run in runs),
        "median_ttft_axllm_ms": statistics.median(run["ttft_axllm_ms"] for run in runs),
        "median_ttft_client_ms": statistics.median(run["ttft_client_ms"] for run in runs),
    }
    print(json.dumps(summary, indent=2, ensure_ascii=False))


if __name__ == "__main__":
    main()
