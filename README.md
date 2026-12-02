# Qwen3 1.7B · AX8850 聊天服务

本工程为 AX8850 提供 Qwen3-1.7B 对话服务。用户可以通过网页进行流式对话、查看和恢复本地聊天记录，并调整系统提示词、上下文长度、生成长度和思考模式；也可以通过 OpenAI 兼容 API 接入 ChatBox 等客户端。网页还会显示服务状态、内存占用和生成速度，并支持 API Key 认证。

## 板端入口

- 网页 · http://10.126.29.206:8080/
- ChatBox 的 OpenAI 兼容地址 · `http://10.126.29.206:8080/v1`
- 模型 ID · `AXERA-TECH/Qwen3-1.7B`
- 服务目录 · `/root/wangzizhen/qwen-http-server`，systemd 单元 `qwen-http-server.service`

## 板端启动与停止

通过 SSH 登录板端后，用 systemd 管理服务。板端地址为 `10.126.29.206`，工程目录为 `/root/wangzizhen/qwen-http-server`：

```bash
ssh root@10.126.29.206
systemctl start qwen-http-server.service
```

部署脚本会启用该单元，因此服务会随板端开机自动启动。常用管理命令：

```bash
systemctl stop qwen-http-server.service      # 停止
systemctl restart qwen-http-server.service   # 重启
systemctl status qwen-http-server.service    # 查看状态
journalctl -u qwen-http-server.service -f    # 实时查看日志
```

也可以在板端直接运行 `scripts/run-board.sh` 前台启动服务；按 `Ctrl-C` 停止。systemd 是常规运行方式，服务监听端口默认为 `8080`，可在板端 `service.env` 中通过 `QWEN_PORT` 配置。

网页聊天记录保存在浏览器内。网页默认使用浅色主题，可以在右侧面板切换深色，主题偏好保存在当前浏览器。右侧面板的系统提示词、上下文上限、默认生成长度和思考开关即时写入板端 `settings.json`。第三方客户端可以用自己的 `system` 消息、`max_tokens` 或 `max_completion_tokens`、`enable_thinking` 覆盖对应默认值。服务按模型 tokenizer 计算消息与模板的长度，限制输入与生成的总 token 数。模型硬件容量为 2048 tokens，模型单次输入上限为 1152 tokens。当前部署的默认生成上限为 512 tokens，思考模式默认关闭。

当前服务供板卡所在局域网使用。启用 Bearer 认证可在板端 `service.env` 填写 `QWEN_API_KEY` 后重启服务，网页右侧和 ChatBox 填同一个 Key。

## 获取 Qwen3-1.7B 模型

本工程使用 AXERA 官方预转换的 W8A16 AXModel。请在开发机安装 Hugging Face CLI（`hf`），然后从工程根目录运行下载脚本。 [AXERA 官方模型仓库](https://huggingface.co/AXERA-TECH/Qwen3-1.7B)

```bash
cd /data/wangzizhen/workspce/qwen-http-server
./scripts/fetch-model.sh
```

脚本将模型下载到 `/data/wangzizhen/workspce/qwen-http-server/models/Qwen3-1.7B`，并按 `scripts/model.sha256` 校验 29 个 AXModel 文件及配置、词表和嵌入权重。

也可以在工程根目录手动下载同一版本并校验。

```bash
hf download AXERA-TECH/Qwen3-1.7B \
  --revision f77a4ab10991c6476dafb111371960d6cdce5e6f \
  --include '*.axmodel' '*.bin' '*.txt' '*.json' \
  --local-dir models/Qwen3-1.7B

(cd models/Qwen3-1.7B && sha256sum --quiet -c ../../scripts/model.sha256)
```

## 获取 ax-llm 源码

首次运行 `./scripts/build.sh` 时，若尚未初始化 `vendor/ax-llm`，脚本会从 AXERA 官方仓库拉取固定提交并递归初始化子模块。编译前，脚本会应用本工程在 `patches/` 中的 ax-llm 和 OpenAI API 补丁。 [AXERA ax-llm 仓库](https://github.com/AXERA-TECH/ax-llm)

如需在首次构建前获取源码，可从工程根目录执行以下命令。源码保存在 `/data/wangzizhen/workspce/qwen-http-server/vendor/ax-llm`。

```bash
git init vendor/ax-llm
git -C vendor/ax-llm remote add origin https://github.com/AXERA-TECH/ax-llm.git
git -C vendor/ax-llm fetch --depth 1 origin c4cb2e264d0d03cdf186f07b0bd7f4fa3409f151
git -C vendor/ax-llm checkout --detach FETCH_HEAD
git -C vendor/ax-llm submodule update --init --recursive --depth 1
```

## 重新构建与部署

下载模型后，在开发机上使用 AArch64 GNU 交叉编译器、CMake 和 Git 构建。`AX8850_SDK_DIR` 指向包含 AX8850 SDK 头文件和目标固件配套 ARM64 库的目录。编译及链接时使用该目录，运行时由板端 `/soc/lib` 提供库。

```bash
AX8850_SDK_DIR=/path/to/ax8850-sdk ./scripts/build.sh
./scripts/deploy.sh root@10.126.29.206
```

部署脚本会再次校验板端模型文件。部署需要板端约 2.5 GiB 模型空间、额外的更新暂存空间、SSH 权限和 systemd。复用现有 SSH 控制套接字时，可设置 `QWEN_SSH_CONTROL_PATH`。

## 调用与测速

```bash
curl --noproxy '*' http://10.126.29.206:8080/v1/models

curl --noproxy '*' -N http://10.126.29.206:8080/v1/chat/completions \
  -H 'Content-Type: application/json' \
  -d '{
    "model": "AXERA-TECH/Qwen3-1.7B",
    "messages": [{"role": "user", "content": "用中文介绍一下边缘计算。"}],
    "max_tokens": 64,
    "stream": true,
    "stream_options": {"include_usage": true}
  }'

python3 scripts/benchmark.py http://10.126.29.206:8080
```

推理测量使用服务端 `usage.decode_tps` 和 `usage.ttft_ms`，并单列客户端收到首个文本片段的耗时。网页右上角显示 Linux 系统内存、AX CMM 共享内存与生成速度。`GET /api/status` 返回这些指标。

## 板端实测

2026-12-02 在 `10.126.29.206` 的 AX8850 板上测得。使用 AXERA 官方 W8A16 模型，板端 AX Engine 2.12.0s 报告 VNPU 模式为 0，首个 Transformer AXModel 的类型为 2（三组算力）。[AXERA 官方模型](https://huggingface.co/AXERA-TECH/Qwen3-1.7B) · [Neutron v3 NPU 模式说明](https://pulsar2-docs.readthedocs.io/en/latest/neutron/v3/introduction.html)

| 测量项 | 3 次测量的中位数 |
| --- | ---: |
| 解码速度 | 9.32 tokens/s |
| 板端首 token | 332.0 ms |
| HTTP 客户端收到首段文本 | 384.3 ms |
| 生成 64 tokens 的完整 HTTP 请求 | 7.146 s |

测速前预热 1 次。3 次测量各生成 64 tokens，使用不同中文提示词，关闭思考，流式输出。板端的 `/v1/models`、普通聊天和流式聊天已用 OpenAI SDK 验证。网页复核了真实流式回复、设置保存及生效、刷新后恢复历史、桌面与移动端面板切换。
