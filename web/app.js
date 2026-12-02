"use strict";

const byId = (id) => document.getElementById(id);
const promptBox = byId("prompt");
const send = byId("send");
const chatScroll = byId("chat-scroll");
const messages = byId("messages");
const sessionList = byId("sessions");
const settingsPanel = byId("settings-panel");
const settingsToggle = byId("settings-toggle");
const historyPanel = byId("history-panel");
const historyToggle = byId("history-toggle");
const scrim = byId("scrim");
const note = byId("composer-note");
const settingsFeedback = byId("settings-feedback");
const contextInput = byId("context-tokens");
const outputInput = byId("max-tokens");
const mobileSettings = matchMedia("(max-width: 920px)");
const mobileHistory = matchMedia("(max-width: 680px)");
const themeKey = "qwen-board-theme";
const historyKey = "qwen-board-chats-v1";
const activeKey = "qwen-board-active-v1";
const connectionKey = "qwen-board-key";
let model = "";
let running = null;
let settingsAvailable = false;
let apiKey = sessionStorage.getItem(connectionKey) || "";
let chats = [];

const themeOptions = byId("appearance-settings");
const pageRoot = document.documentElement;
const themeColor = document.querySelector('meta[name="theme-color"]');

function applyTheme(preference) {
  const theme = preference === "dark" ? "dark" : "light";
  pageRoot.dataset.theme = theme;
  themeOptions.querySelector(`input[value="${theme}"]`).checked = true;
  themeColor.content = getComputedStyle(pageRoot).getPropertyValue("--canvas").trim();
}

applyTheme(localStorage.getItem(themeKey));
themeOptions.addEventListener("change", (event) => {
  applyTheme(event.target.value);
  localStorage.setItem(themeKey, pageRoot.dataset.theme);
});

try {
  const saved = JSON.parse(localStorage.getItem(historyKey) || "[]");
  if (Array.isArray(saved)) chats = saved.filter((chat) => Array.isArray(chat?.messages) && typeof chat.id === "string");
} catch (error) {
  console.warn("读取聊天记录失败", error);
}

let active = chats.find((chat) => chat.id === localStorage.getItem(activeKey)) || null;
const makeElement = (tag, className, text) => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
};

function persist() {
  try {
    localStorage.setItem(historyKey, JSON.stringify(chats));
    localStorage.setItem(activeKey, active?.id || "");
  } catch {
    setNote("浏览器存储已满，当前聊天可能无法保存。", true);
  }
}

function setNote(message = "Enter 发送 · Shift + Enter 换行", error = false) {
  note.textContent = message;
  note.classList.toggle("error", error);
}

function showScrim() {
  scrim.hidden = !(mobileHistory.matches && historyPanel.classList.contains("open")) &&
    !(mobileSettings.matches && !settingsPanel.hidden);
}

function showHistory(open) {
  if (open && mobileHistory.matches) showSettings(false);
  historyPanel.classList.toggle("open", open);
  historyToggle.setAttribute("aria-expanded", String(open));
  showScrim();
}

function showSettings(open) {
  if (open && mobileSettings.matches) showHistory(false);
  settingsPanel.hidden = !open;
  settingsToggle.setAttribute("aria-expanded", String(open));
  showScrim();
  if (open && !settingsAvailable) loadSettings();
}

function chooseChat(chat) {
  active = chat;
  persist();
  renderConversation();
  showHistory(false);
  setNote();
}

function renderSessions() {
  sessionList.replaceChildren();
  if (!chats.length) sessionList.append(makeElement("p", "history-empty", "暂无聊天记录"));
  for (const chat of chats) {
    const row = makeElement("div", "session");
    row.classList.toggle("active", active === chat);
    const title = makeElement("button", "session-title", chat.title);
    title.type = "button";
    title.title = chat.title;
    if (active === chat) title.setAttribute("aria-current", "true");
    title.addEventListener("click", () => chooseChat(chat));
    const remove = makeElement("button", "session-remove", "×");
    remove.type = "button";
    remove.title = "删除对话";
    remove.setAttribute("aria-label", "删除对话 " + chat.title);
    remove.disabled = running?.chat === chat;
    remove.addEventListener("click", () => {
      if (!confirm("删除这段对话？")) return;
      chats = chats.filter((item) => item !== chat);
      if (active === chat) chooseChat(null);
      else {
        persist();
        renderSessions();
      }
    });
    row.append(title, remove);
    sessionList.append(row);
  }
}

function renderText(node, text) {
  node.replaceChildren();
  const segments = text.split("\x60\x60\x60");
  for (const [index, segment] of segments.entries()) {
    if (index % 2 === 1) {
      const code = segment.replace(/^[\w#+.-]*\r?\n/, "").replace(/\r?\n$/, "");
      const pre = makeElement("pre");
      pre.append(makeElement("code", "", code));
      node.append(pre);
    } else {
      for (const part of segment.trim().split(/\n{2,}/)) {
        if (!part) continue;
        const paragraph = makeElement("p");
        for (const fragment of part.split(/(\*\*[^\n*]+\*\*|\x60[^\n\x60]+\x60)/)) {
          if (fragment.startsWith("**") && fragment.endsWith("**")) {
            paragraph.append(makeElement("strong", "", fragment.slice(2, -2)));
          } else if (fragment.startsWith("\x60") && fragment.endsWith("\x60")) {
            paragraph.append(makeElement("code", "", fragment.slice(1, -1)));
          } else {
            paragraph.append(document.createTextNode(fragment));
          }
        }
        node.append(paragraph);
      }
    }
  }
}

async function copyText(text) {
  if (navigator.clipboard && window.isSecureContext) return navigator.clipboard.writeText(text);
  const buffer = makeElement("textarea", "sr-only");
  buffer.value = text;
  document.body.append(buffer);
  buffer.select();
  const copied = document.execCommand("copy");
  buffer.remove();
  if (!copied) throw new Error("复制失败");
}

function renderMessage(message) {
  const row = makeElement("article", "message " + message.role);
  if (message.role === "user") {
    row.append(makeElement("div", "message-content", message.content));
    return row;
  }

  const heading = makeElement("div", "message-heading");
  const mark = makeElement("span", "mark", "✦");
  mark.setAttribute("aria-hidden", "true");
  heading.append(mark, makeElement("span", "", "Qwen"));
  const reasoning = makeElement("details", "message-reasoning");
  const reasoningText = makeElement("div", "reasoning-text", message.reasoning || "");
  reasoning.append(makeElement("summary", "", "思考过程"), reasoningText);
  reasoning.hidden = !message.reasoning;
  const content = makeElement("div", "message-content");
  const generating = running?.reply === message;
  if (generating) {
    content.textContent = message.content || (message.reasoning ? "" : "正在生成…");
  } else {
    renderText(content, message.content);
  }
  const footer = makeElement("div", "message-footer");
  if (!generating && message.content) {
    const copy = makeElement("button", "copy-button", "复制");
    copy.type = "button";
    copy.addEventListener("click", async () => {
      try {
        await copyText(message.content);
        copy.textContent = "已复制";
      } catch {
        copy.textContent = "复制失败";
      }
    });
    footer.append(copy);
  }
  if (message.stopped) footer.append(makeElement("span", "", "已停止"));
  if (message.finish === "length") footer.append(makeElement("span", "", "已达到生成长度上限"));
  if (message.error) footer.append(makeElement("span", "message-error", message.error));
  row.append(heading, reasoning, content, footer);
  if (generating) running.elements = {content, reasoning, reasoningText};
  return row;
}

function renderConversation() {
  const entries = active?.messages || [];
  messages.replaceChildren(...entries.map(renderMessage));
  byId("welcome").hidden = entries.length > 0;
  byId("model-title").textContent = active?.title || "新对话";
  renderSessions();
  chatScroll.scrollTop = chatScroll.scrollHeight;
}

function updateReply(item) {
  if (active !== item.chat || !item.elements) return;
  const pinned = chatScroll.scrollHeight - chatScroll.scrollTop - chatScroll.clientHeight < 100;
  const {content, reasoning, reasoningText} = item.elements;
  content.textContent = item.reply.content;
  reasoning.hidden = !item.reply.reasoning;
  reasoningText.textContent = item.reply.reasoning || "";
  if (pinned) chatScroll.scrollTop = chatScroll.scrollHeight;
}

function updateComposer() {
  promptBox.style.height = "auto";
  promptBox.style.height = Math.min(promptBox.scrollHeight, 180) + "px";
  send.disabled = !running && (!promptBox.value.trim() || !model);
  send.classList.toggle("stopping", Boolean(running));
  const label = running ? "停止生成" : "发送消息";
  send.setAttribute("aria-label", label);
  send.title = label;
}

function headers(json = false) {
  const result = {};
  if (json) result["Content-Type"] = "application/json";
  if (apiKey) result.Authorization = "Bearer " + apiKey;
  return result;
}

async function jsonResponse(response) {
  const body = await response.json();
  if (!response.ok) throw new Error(body.error?.message || "HTTP " + response.status);
  return body;
}

function writeSettings(data) {
  model = data.model;
  byId("system-prompt").value = data.settings.system_prompt;
  contextInput.max = data.limits.context_tokens;
  contextInput.value = data.settings.context_tokens;
  outputInput.max = Number(contextInput.value) - 1;
  outputInput.value = data.settings.max_tokens;
  byId("thinking").checked = data.settings.enable_thinking;
  byId("context-hint").textContent = "上限 " + data.limits.context_tokens +
    " tokens · 模型输入上限 " + data.limits.prompt_tokens;
  updateComposer();
}

async function loadSettings() {
  try {
    const response = await fetch("/api/settings", {headers: headers(), cache: "no-store"});
    if (response.status === 401) throw new Error("请在 API 连接中填写有效的 API Key。");
    writeSettings(await jsonResponse(response));
    settingsAvailable = true;
    byId("save-settings").disabled = false;
    settingsFeedback.textContent = "";
    settingsFeedback.classList.remove("error");
  } catch (error) {
    settingsAvailable = false;
    byId("save-settings").disabled = true;
    settingsFeedback.textContent = error.message;
    settingsFeedback.classList.add("error");
  }
}

function showMemory(data, valueId, labelId) {
  byId(valueId).textContent = data ? data.percent.toFixed(1) + "%" : "—";
  if (data) {
    byId(labelId).title = (data.used_kib / 1048576).toFixed(2) + " / " +
      (data.total_kib / 1048576).toFixed(2) + " GiB";
  }
}

async function refreshStatus() {
  const dot = byId("device-dot");
  try {
    const response = await fetch("/api/status", {headers: headers(), cache: "no-store", signal: AbortSignal.timeout(3500)});
    if (response.status === 401) {
      dot.className = "status-dot offline";
      byId("device-status").textContent = "需要 API Key";
      return;
    }
    const status = await jsonResponse(response);
    if (!model) {
      model = status.model;
      updateComposer();
    }
    dot.className = "status-dot online";
    byId("device-status").textContent = status.busy ? "NPU · 推理中" : "NPU · 在线";
    showMemory(status.memory, "memory-value", "memory-stat");
    showMemory(status.cmm_memory, "cmm-value", "cmm-stat");
    const last = status.last_generation;
    const tps = status.busy ? status.live_decode_tps : last?.decode_tps;
    byId("speed-value").textContent = tps ? tps.toFixed(1) + " t/s" : (status.busy ? "生成中" : "—");
    byId("speed-stat").title = last?.ttft_ms ?
      "最近一次首 token " + last.ttft_ms.toFixed(0) + " ms · " + last.completion_tokens + " tokens" : "模型解码速度";
  } catch {
    dot.className = "status-dot offline";
    byId("device-status").textContent = "服务未连接";
    byId("memory-value").textContent = "—";
    byId("cmm-value").textContent = "—";
    byId("speed-value").textContent = "—";
  }
}

async function readStream(response, item) {
  if (!response.ok || !response.headers.get("content-type")?.includes("text/event-stream")) {
    const body = await jsonResponse(response);
    throw new Error(body.error?.message || "服务未返回流式响应");
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let finished = false;
  function consumeEvent(event) {
    const data = event.split(/\r?\n/).filter((line) => line.startsWith("data:"))
      .map((line) => line.slice(5).trimStart()).join("\n");
    if (!data) return;
    if (data === "[DONE]") {
      finished = true;
      return;
    }
    const frame = JSON.parse(data);
    if (frame.error) throw new Error(frame.error.message || "推理失败");
    const choice = frame.choices?.[0];
    const delta = choice?.delta;
    if (typeof delta?.content === "string") item.reply.content += delta.content;
    if (typeof delta?.reasoning_content === "string") item.reply.reasoning += delta.reasoning_content;
    if (choice?.finish_reason) item.reply.finish = choice.finish_reason;
    if (delta) updateReply(item);
  }
  try {
    while (!finished) {
      const {value, done} = await reader.read();
      buffer += decoder.decode(value, {stream: !done});
      const events = buffer.split(/\r?\n\r?\n/);
      buffer = events.pop();
      for (const event of events) consumeEvent(event);
      if (done) {
        if (buffer.trim()) consumeEvent(buffer);
        if (!finished) throw new Error("连接中断，回复可能不完整。");
      }
    }
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

async function submitMessage(text) {
  if (!active) {
    const id = globalThis.crypto?.randomUUID?.() || Date.now().toString(36) + Math.random().toString(36).slice(2);
    const title = Array.from(text.replace(/\s+/g, " ")).slice(0, 29).join("");
    active = {id, title, messages: []};
    chats.unshift(active);
  }
  const chat = active;
  const userMessage = {role: "user", content: text};
  chat.messages.push(userMessage);
  const request = chat.messages.filter((entry) => entry.content && !entry.error && !entry.failed)
    .map(({role, content}) => ({role, content}));
  const reply = {role: "assistant", content: "", reasoning: ""};
  chat.messages.push(reply);
  const controller = new AbortController();
  const item = {chat, reply, controller, elements: null};
  running = item;
  promptBox.value = "";
  setNote("正在生成，点击方形按钮可停止。");
  updateComposer();
  persist();
  renderConversation();
  refreshStatus();
  try {
    const response = await fetch("/v1/chat/completions", {
      method: "POST",
      headers: headers(true),
      body: JSON.stringify({model, messages: request, stream: true, stream_options: {include_usage: true}}),
      signal: controller.signal,
    });
    await readStream(response, item);
  } catch (error) {
    if (controller.signal.aborted) reply.stopped = true;
    else {
      reply.error = error.message;
      userMessage.failed = true;
      if (active === chat && !promptBox.value) promptBox.value = text;
    }
  } finally {
    running = null;
    if (active === chat) {
      setNote();
      renderConversation();
    } else {
      renderSessions();
    }
    persist();
    updateComposer();
    refreshStatus();
  }
}

byId("composer").addEventListener("submit", (event) => {
  event.preventDefault();
  if (running) {
    running.controller.abort();
    return;
  }
  const text = promptBox.value.trim();
  if (model && text) submitMessage(text);
});
promptBox.addEventListener("input", updateComposer);
promptBox.addEventListener("keydown", (event) => {
  if (event.key === "Enter" && !event.shiftKey && !event.isComposing && event.keyCode !== 229) {
    event.preventDefault();
    if (!running && !send.disabled) byId("composer").requestSubmit();
  }
});
byId("new-chat").addEventListener("click", () => {
  chooseChat(null);
  promptBox.value = "";
  updateComposer();
  promptBox.focus();
});
for (const button of document.querySelectorAll("[data-prompt]")) {
  button.addEventListener("click", () => {
    promptBox.value = button.dataset.prompt;
    updateComposer();
    promptBox.focus();
  });
}

historyToggle.addEventListener("click", () => showHistory(!historyPanel.classList.contains("open")));
settingsToggle.addEventListener("click", () => showSettings(settingsPanel.hidden));
byId("close-settings").addEventListener("click", () => {
  showSettings(false);
  settingsToggle.focus();
});
scrim.addEventListener("click", () => {
  showSettings(false);
  showHistory(false);
});
document.addEventListener("keydown", (event) => {
  if (event.key !== "Escape") return;
  if (!settingsPanel.hidden) {
    showSettings(false);
    settingsToggle.focus();
  } else if (historyPanel.classList.contains("open")) {
    showHistory(false);
    historyToggle.focus();
  }
});
mobileSettings.addEventListener("change", showScrim);
mobileHistory.addEventListener("change", showScrim);
contextInput.addEventListener("input", () => {
  outputInput.max = Math.max(1, Number(contextInput.value) - 1);
});

byId("settings-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const save = byId("save-settings");
  save.disabled = true;
  settingsFeedback.classList.remove("error");
  settingsFeedback.textContent = "正在保存…";
  try {
    const response = await fetch("/api/settings", {
      method: "POST",
      headers: headers(true),
      body: JSON.stringify({
        system_prompt: byId("system-prompt").value,
        context_tokens: Number(contextInput.value),
        max_tokens: Number(outputInput.value),
        enable_thinking: byId("thinking").checked,
      }),
    });
    writeSettings(await jsonResponse(response));
    settingsFeedback.textContent = "已保存到板端";
  } catch (error) {
    settingsFeedback.classList.add("error");
    settingsFeedback.textContent = error.message;
  } finally {
    save.disabled = false;
  }
});
byId("api-key").value = apiKey;
byId("apply-key").addEventListener("click", async () => {
  apiKey = byId("api-key").value.trim();
  sessionStorage.setItem(connectionKey, apiKey);
  model = "";
  updateComposer();
  await Promise.all([loadSettings(), refreshStatus()]);
});

renderConversation();
if (!mobileSettings.matches) showSettings(true);
else loadSettings();
refreshStatus();
setInterval(refreshStatus, 2500);
