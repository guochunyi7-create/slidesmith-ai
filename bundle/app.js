/**
 * SlideSmith · AI 演示工坊
 * Anna App bundle — pure UI app, calls anna.llm.complete on the user's own quota.
 */
import { AnnaAppRuntime } from "/static/anna-apps/_sdk/latest/index.js";

const $ = (id) => document.getElementById(id);
const DECK_KEY = "slidesmith:deck";
const LAYOUTS = ["cover", "bullets", "split", "stat", "quote", "closing"];
const PALETTES = {
  "商务": { accent: "#2C5D78", soft: "#E8F0F5", label: "BUSINESS" },
  "科技": { accent: "#5854C7", soft: "#ECEBFB", label: "TECHNOLOGY" },
  "学术": { accent: "#8A5A32", soft: "#F5EDE4", label: "RESEARCH" },
  "创意": { accent: "#C84F79", soft: "#FBE9F0", label: "CREATIVE" },
  "极简": { accent: "#25272B", soft: "#ECEDEF", label: "MINIMAL" },
};

const palette = () => PALETTES[state.deck.style] || PALETTES["商务"];
const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const uid = () => `s${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n));
const hex = (c) => String(c).replace("#", "");

function unwrap(res) {
  if (!res) return {};
  if (typeof res === "object" && Object.prototype.hasOwnProperty.call(res, "ok")) {
    if (!res.ok) {
      const err = res.error || {};
      throw new Error(err.message || err.code || "Host RPC failed");
    }
    return res.result ?? {};
  }
  return res;
}

const blankSlide = (layout = "bullets") => ({
  id: uid(), layout, title: "新页面", subtitle: "", bullets: ["在这里写下第一个要点", "在这里写下第二个要点"], note: "",
});

const defaultDeck = () => ({
  title: "未命名演示文稿",
  topic: "", audience: "投资人", goal: "说服", tone: "专业克制", style: "商务",
  language: "中文", slideCount: 8, createdAt: new Date().toISOString(),
  slides: [blankSlide("cover"), blankSlide()],
});

let anna;
let offline = false;
let state = { deck: defaultDeck(), current: 0, busy: false };
let saveTimer = null;

/* ------------------------------------------------------------------ *
 * Local fallback host — makes the bundle inspectable without a host.
 * Never used once the app is installed on Anna.
 * ------------------------------------------------------------------ */
function fallbackHost() {
  const localGet = (key) => { try { const v = localStorage.getItem(key); return v ? JSON.parse(v) : null; } catch { return null; } };
  const localSet = (key, value) => { try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* quota */ } return { ok: true, result: {} }; };
  return {
    theme: "light", locale: "zh-CN", entryPayload: null, runtimeState: localGet(DECK_KEY) ? { [DECK_KEY]: localGet(DECK_KEY) } : {},
    storage: { get: async ({ key }) => ({ ok: true, result: { value: localGet(key) } }), set: async ({ key, value }) => localSet(key, value) },
    window: { set_title: async () => ({ ok: true, result: {} }), resize: async () => ({ ok: true, result: {} }) },
    on: () => () => {},
    onThemeChange: () => () => {},
    llm: {
      complete: async (args) => {
        const prompt = args.messages?.map((m) => typeof m.content === "string" ? m.content : JSON.stringify(m.content)).join(" ") || "";
        const isRewrite = /单页润色|rewrite/i.test(prompt);
        const slide = state.deck.slides[state.current] || blankSlide();
        const text = isRewrite
          ? JSON.stringify({ title: slide.title, subtitle: slide.subtitle || "本地示例副标题", bullets: (slide.bullets.length ? slide.bullets : ["示例要点"]).map((b) => `精炼表达：${b}`), note: slide.note || "离线预览备注" })
          : JSON.stringify(demoDeck(state.deck));
        return { ok: true, result: { content: { type: "text", text }, model: "local-preview", usage: {}, _meta: { quotaConsumed: 0 } } };
      },
    },
  };
}

function demoDeck(deck) {
  const topic = deck.topic || "AI 演示文稿";
  const n = clamp(Number(deck.slideCount) || 8, 3, 16);
  const slides = [{
    layout: "cover", title: topic.slice(0, 26), subtitle: `面向${deck.audience || "团队"} · ${deck.goal || "分享"}`, bullets: [], note: "开场先讲清楚为什么这个话题值得听。",
  }];
  const ideas = ["现状与痛点", "机会窗口", "核心方案", "关键差异化", "落地路径", "预期效果", "风险与对策", "下一步行动", "数据洞察", "竞争对比", "用户价值", "商业模式", "团队与资源", "里程碑"];
  for (let i = 1; i < n - 1; i++) {
    const idea = ideas[(i - 1) % ideas.length];
    slides.push({
      layout: i % 4 === 0 ? "split" : i % 5 === 0 ? "stat" : "bullets",
      title: idea,
      subtitle: `围绕「${topic.slice(0, 14)}」的关键判断`,
      bullets: [`${idea}：当前最值得关注的变化`, `用具体数据或案例说明价值`, `对${deck.audience || "受众"}意味着什么`],
      note: `这一页重点解释${idea}，控制在 40 秒内。`,
    });
  }
  slides.push({ layout: "closing", title: "谢谢 · 讨论时间", subtitle: topic.slice(0, 30), bullets: [], note: "用一句话收尾，并抛出明确行动请求。" });
  return { deck_title: topic.slice(0, 40), slides };
}

/* ------------------------------------------------------------------ *
 * Host connection & persistence
 * ------------------------------------------------------------------ */
async function connect() {
  try {
    anna = await AnnaAppRuntime.connect();
    await anna.window.set_title?.({ title: "SlideSmith · AI 演示工坊" });
    if (typeof anna.on === "function") {
      anna.on("entry_payload", (payload) => applyPayload(payload));
      anna.on("runtime_state_synced", (s) => {
        const d = s?.[DECK_KEY];
        if (d?.slides?.length && JSON.stringify(d) !== JSON.stringify(state.deck)) {
          state.deck = d; state.current = 0; renderAll();
        }
      });
    }
    if (typeof anna.onThemeChange === "function") anna.onThemeChange(({ theme }) => applyTheme(theme));
  } catch (e) {
    offline = true;
    anna = fallbackHost();
    $("offlineBanner").hidden = false;
    console.warn("Anna host unavailable:", e);
  }
  applyTheme(anna.theme);
  const saved = unwrap(await anna.storage.get({ key: DECK_KEY }).catch(() => ({})));
  if (saved?.value?.slides?.length) state.deck = saved.value;
  else if (anna.runtimeState?.[DECK_KEY]?.slides?.length) state.deck = anna.runtimeState[DECK_KEY];
  applyPayload(anna.entryPayload);
  renderAll();
}

function applyTheme(theme) { document.documentElement.dataset.theme = theme === "dark" ? "dark" : "light"; }

function applyPayload(payload) {
  if (!payload) return;
  if (typeof payload === "string") { state.deck.topic = payload; }
  else if (typeof payload === "object") {
    if (typeof payload.topic === "string") state.deck.topic = payload.topic;
    if (typeof payload.title === "string") state.deck.title = payload.title;
    if (typeof payload.audience === "string") state.deck.audience = payload.audience;
    if (typeof payload.goal === "string") state.deck.goal = payload.goal;
    if (payload.slideCount) state.deck.slideCount = clamp(Number(payload.slideCount), 3, 16);
  }
  renderBrief();
  if (payload && typeof payload === "object" && payload.autoGenerate) generateDeck();
}

function saveDeck() {
  clearTimeout(saveTimer);
  $("saveState").textContent = "保存中…";
  saveTimer = setTimeout(async () => {
    try {
      await anna.storage.set({ key: DECK_KEY, value: state.deck });
      $("saveState").textContent = offline ? "本地已保存" : "已保存到 Anna";
    } catch (e) {
      $("saveState").textContent = "保存失败";
    }
  }, 500);
}

/* ------------------------------------------------------------------ *
 * Rendering
 * ------------------------------------------------------------------ */
function renderBrief() {
  const d = state.deck;
  $("deckTitle").value = d.title || "";
  $("topic").value = d.topic || "";
  $("audience").value = d.audience || "";
  $("goal").value = d.goal || "";
  $("tone").value = d.tone || "专业克制";
  $("style").value = d.style || "商务";
  $("language").value = d.language || "中文";
  $("slideCount").value = d.slideCount || 8;
}

function collectBrief() {
  const d = state.deck;
  d.title = $("deckTitle").value.trim() || "未命名演示文稿";
  d.topic = $("topic").value.trim();
  d.audience = $("audience").value.trim();
  d.goal = $("goal").value.trim();
  d.tone = $("tone").value;
  d.style = $("style").value;
  d.language = $("language").value;
  d.slideCount = clamp(parseInt($("slideCount").value, 10) || 8, 3, 16);
}

function slideHtml(slide, index, total) {
  const p = palette();
  const bullets = (slide.bullets || []).filter((b) => String(b).trim()).slice(0, 8);
  const bulletHtml = bullets.map((b) => `<div class="bullet"><span class="dot"></span><span class="bullet-text">${esc(b)}</span></div>`).join("");
  const callout = slide.layout === "split" && bullets.length
    ? `<div class="slide-callout">${esc(bullets[0])}</div>` : "";
  const empty = !slide.title && !bullets.length;
  if (empty) return `<div class="slide is-empty" style="--slide-accent:${p.accent}">还没有内容 · 在右侧编辑这一页</div>`;
  return `
    <div class="slide" data-layout="${esc(slide.layout)}" style="--slide-accent:${p.accent};--accent-soft-color:${p.soft}aa">
      <span class="slide-rail"></span>
      <div class="slide-inner">
        <div class="slide-kicker">${esc(p.label)} · ${esc(state.deck.tone)}</div>
        <h1 class="slide-title">${esc(slide.title)}</h1>
        ${slide.subtitle ? `<p class="slide-subtitle">${esc(slide.subtitle)}</p>` : ""}
        <div class="slide-bullets">${bulletHtml}</div>
        ${callout}
        <div class="slide-footer"><span>${esc(state.deck.title)}</span><span>${String(index + 1).padStart(2, "0")} / ${String(total).padStart(2, "0")}</span></div>
      </div>
    </div>`;
}

function renderStage(skipEditor = false) {
  const slides = state.deck.slides;
  state.current = clamp(state.current, 0, slides.length - 1);
  $("slideCanvas").innerHTML = slideHtml(slides[state.current], state.current, slides.length);
  $("thumbs").innerHTML = slides.map((s, i) => `
    <button class="thumb ${i === state.current ? "active" : ""}" data-index="${i}" type="button" title="第 ${i + 1} 页：${esc(s.title)}">
      <span class="thumb-num">${String(i + 1).padStart(2, "0")}</span>${slideHtml(s, i, slides.length)}
    </button>`).join("");
  $("pageIndicator").textContent = `${state.current + 1} / ${slides.length}`;
  $("prev").disabled = state.current === 0;
  $("next").disabled = state.current === slides.length - 1;
  $("btnUp").disabled = state.current === 0;
  $("btnDown").disabled = state.current === slides.length - 1;
  $("btnDelete").disabled = slides.length <= 1;
  if (!skipEditor) syncEditor();
}

function syncEditor() {
  const s = state.deck.slides[state.current];
  if (!s) return;
  $("editLayout").value = LAYOUTS.includes(s.layout) ? s.layout : "bullets";
  $("editTitle").value = s.title || "";
  $("editSubtitle").value = s.subtitle || "";
  $("editBullets").value = (s.bullets || []).join("\n");
  $("editNote").value = s.note || "";
  $("layoutHint").textContent = `第 ${state.current + 1} 页 · ${s.layout.toUpperCase()}`;
}

function renderAll() { renderBrief(); renderStage(); }

let toastTimer;
function toast(msg, error = false) {
  const el = $("toast");
  el.textContent = msg;
  el.className = `toast show ${error ? "error" : ""}`;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.className = "toast"; }, 3200);
}
const setStatus = (msg) => { $("stageStatus").textContent = msg; };

/* ------------------------------------------------------------------ *
 * AI calls — one call for the whole deck, one small call for a page.
 * ------------------------------------------------------------------ */
function deckSystemPrompt(count) {
  return `You are a senior presentation strategist and visual storyteller. Output ONLY strict JSON with no prose, no Markdown fences.
Schema:
{"deck_title":"string","slides":[{"layout":"cover|bullets|split|stat|quote|closing","title":"string","subtitle":"string","bullets":["string"],"note":"string"}]}
Rules:
- Exactly ${count} slides. Slide 1 layout must be "cover"; the last must be "closing".
- Build a clear narrative arc: context -> insight -> solution -> evidence -> action.
- Each middle slide has 2-4 bullets; each bullet <= 30 Chinese characters (or <= 14 English words). Titles <= 20 Chinese characters.
- Be concrete: include numbers, trade-offs, named stakeholders or concrete actions when the brief allows. Never write empty filler.
- "note" is a 1-2 sentence speaker note for that slide.
- Use the language requested in the user brief. Escape quotes properly so the JSON parses.`;
}

function userBriefMessage() {
  const d = state.deck;
  return `Topic/material: ${d.topic || "Choose a compelling topic"}\nAudience: ${d.audience || "general"}\nGoal: ${d.goal || "inform"}\nTone: ${d.tone}\nVisual style: ${d.style}\nLanguage: ${d.language}\nSlides: ${d.slideCount}\nTASK=deck-generation`;
}

async function callLLM({ systemPrompt, userMessage, maxTokens, temperature = 0.65 }) {
  const result = unwrap(await anna.llm.complete({
    messages: [{ role: "user", content: userMessage }],
    systemPrompt,
    maxTokens,
    temperature,
    thinking: false,
  }, { timeoutMs: 180000 }));
  const text = result?.content?.text ?? (typeof result?.content === "string" ? result.content : "");
  if (!text) throw new Error("模型没有返回文本，请重试");
  const cu = result?._meta?.quotaConsumed;
  if (typeof cu === "number" && cu > 0) {
    $("quotaBadge").hidden = false;
    $("quotaBadge").textContent = `本次消耗 ${Number(cu.toFixed(2))} CU`;
  }
  return { text, result };
}

function parseJson(text) {
  let s = String(text).trim().replace(/^```(?:json)?\s*/i, "").replace(/```\s*$/, "").trim();
  try { return JSON.parse(s); } catch { /* continue */ }
  const start = s.indexOf("{");
  const end = s.lastIndexOf("}");
  if (start >= 0 && end > start) {
    try { return JSON.parse(s.slice(start, end + 1)); } catch { /* continue */ }
  }
  throw new Error("AI 返回的内容不是合法 JSON，请再试一次");
}

function normalizeSlides(data, count) {
  const raw = Array.isArray(data?.slides) ? data.slides : (Array.isArray(data) ? data : []);
  if (!raw.length) throw new Error("AI 没有生成任何页面，请修改简报后重试");
  const limited = raw.slice(0, count);
  return limited.map((item, i) => {
    const requested = String(item?.layout || "").toLowerCase();
    const fallback = i === 0 ? "cover" : i === limited.length - 1 ? "closing" : "bullets";
    return {
      id: uid(),
      layout: LAYOUTS.includes(requested) ? requested : fallback,
      title: String(item?.title || "未命名页面").slice(0, 80),
      subtitle: String(item?.subtitle || "").slice(0, 140),
      bullets: Array.isArray(item?.bullets)
        ? item.bullets.filter((b) => b !== null && b !== undefined).slice(0, 6).map((b) => String(b).slice(0, 140))
        : [],
      note: String(item?.note || "").slice(0, 600),
    };
  });
}

async function generateDeck() {
  if (state.busy) return;
  collectBrief();
  if (!state.deck.topic) { toast("请先写下主题或素材", true); $("topic").focus(); return; }
  state.busy = true;
  $("btnGenerate").disabled = true;
  $("btnRewrite").disabled = true;
  const steps = ["正在规划叙事结构…", "正在撰写每页要点…", "正在生成演讲备注…"];
  let step = 0;
  setStatus(steps[0]);
  const progress = setInterval(() => { step = (step + 1) % steps.length; setStatus(steps[step]); }, 1400);
  try {
    const count = clamp(Number(state.deck.slideCount) || 8, 3, 16);
    const maxTokens = Math.min(3800, 700 + count * 330);
    const { text } = await callLLM({ systemPrompt: deckSystemPrompt(count), userMessage: userBriefMessage(), maxTokens });
    const data = parseJson(text);
    const slides = normalizeSlides(data, count);
    if (slides.length > 1) slides[0].layout = "cover";
    slides[slides.length - 1].layout = "closing";
    state.deck.slides = slides;
    state.deck.title = String(data.deck_title || state.deck.title || "未命名演示文稿").slice(0, 80);
    state.current = 0;
    renderAll();
    saveDeck();
    toast(`已生成 ${slides.length} 页演示文稿，可以逐页编辑了`);
    setStatus(`生成完成 · ${slides.length} 页`);
  } catch (e) {
    const code = e?.message?.includes("APP_QUOTA_EXCEEDED") ? "额度不足，请检查 Anna 账户额度" : e.message;
    toast(`生成失败：${code}`, true);
    setStatus("生成失败，请重试");
  } finally {
    clearInterval(progress);
    state.busy = false;
    $("btnGenerate").disabled = false;
    $("btnRewrite").disabled = false;
  }
}

async function rewriteSlide() {
  if (state.busy) return;
  const s = state.deck.slides[state.current];
  if (!s) return;
  state.busy = true;
  $("btnRewrite").disabled = true; $("btnGenerate").disabled = true;
  setStatus("AI 正在润色本页…");
  try {
    const sys = `You are a presentation editor. Polish ONE slide. Output ONLY strict JSON:
{"title":"string","subtitle":"string","bullets":["string"],"note":"string"}
Keep the same language and facts; make wording sharper and more specific. 2-4 bullets, each <= 30 Chinese characters (or <= 14 English words). Do not change the layout.`;
    const payload = JSON.stringify({ task: "TASK=slide-rewrite", topic: state.deck.topic, audience: state.deck.audience, tone: state.deck.tone, slide: { title: s.title, subtitle: s.subtitle, bullets: s.bullets, note: s.note } });
    const { text } = await callLLM({ systemPrompt: sys, userMessage: payload, maxTokens: 800, temperature: 0.7 });
    const data = parseJson(text);
    if (data.title) s.title = String(data.title).slice(0, 80);
    if (typeof data.subtitle === "string") s.subtitle = data.subtitle.slice(0, 140);
    if (Array.isArray(data.bullets) && data.bullets.length) s.bullets = data.bullets.slice(0, 6).map((b) => String(b).slice(0, 140));
    if (data.note) s.note = String(data.note).slice(0, 600);
    renderStage(); saveDeck();
    toast("本页已润色");
    setStatus("润色完成");
  } catch (e) {
    toast(`润色失败：${e.message}`, true);
    setStatus("润色失败");
  } finally {
    state.busy = false;
    $("btnRewrite").disabled = false; $("btnGenerate").disabled = false;
  }
}

/* ------------------------------------------------------------------ *
 * Exports — real .pptx, standalone HTML, print/PDF
 * ------------------------------------------------------------------ */
function fileName() {
  return (state.deck.title || "演示文稿").replace(/[\\/:*?"<>|]/g, "_").slice(0, 60) || "slidesmith-deck";
}

/** Save through Anna's host upload when available; fall back to a plain Blob download. */
async function downloadBlob(blob, filename, mimeType) {
  if (!offline && anna?.upload?.inline) {
    try {
      const b64 = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result).split(",")[1] || "");
        reader.onerror = reject;
        reader.readAsDataURL(blob);
      });
      const saved = unwrap(await anna.upload.inline({
        filename, mime_type: mimeType, content_b64: b64, purpose: "user_artifact",
      }));
      if (saved?.download_url && window.open(saved.download_url, "_blank", "noopener")) {
        toast(`已生成 ${filename}，下载链接已在新窗口打开`);
        return;
      }
    } catch (e) {
      console.warn("host upload unavailable, using direct download", e);
    }
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url; a.download = filename; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 3000);
  toast(`已生成 ${filename}`);
}

async function exportPptx() {
  if (typeof window.PptxGenJS === "undefined") { toast("PPTX 导出组件未加载", true); return; }
  setStatus("正在生成 PPTX…");
  try {
    const pptx = new window.PptxGenJS();
    pptx.layout = "LAYOUT_WIDE";
    pptx.author = "SlideSmith · Anna App";
    pptx.company = "Anna Apps";
    pptx.subject = state.deck.title;
    pptx.title = state.deck.title;
    pptx.lang = "zh-CN";
    const p = palette();
    const accent = hex(p.accent);
    const soft = hex(p.soft);
    const ink = "17191E";
    const muted = "5D626B";
    const font = state.deck.language === "English" ? "Arial" : "Microsoft YaHei";
    const total = state.deck.slides.length;

    state.deck.slides.forEach((s, i) => {
      const slide = pptx.addSlide();
      slide.background = { color: "FFFFFF" };
      slide.addShape(pptx.ShapeType.rect, { x: 0, y: 0, w: 0.12, h: 7.5, fill: { color: accent }, line: { color: accent } });
      slide.addShape(pptx.ShapeType.ellipse, {
        x: 10.9, y: -1.5, w: 3.6, h: 3.6,
        fill: { color: soft, transparency: 18 }, line: { color: soft, transparency: 100 },
      });
      slide.addShape(pptx.ShapeType.line, { x: 0.85, y: 7.05, w: 11.6, h: 0, line: { color: "E6E7EA", width: 1 } });
      slide.addText(p.label, { x: 0.9, y: 0.5, w: 8, h: 0.3, fontSize: 9, bold: true, color: accent, charSpacing: 2, fontFace: font });
      slide.addText(`${state.deck.title}    ${String(i + 1).padStart(2, "0")} / ${String(total).padStart(2, "0")}`, {
        x: 0.85, y: 7.08, w: 11.6, h: 0.25, fontSize: 9, color: muted, fontFace: font,
      });
      const bullets = (s.bullets || []).filter(Boolean).slice(0, 6);

      if (s.layout === "cover" || s.layout === "closing") {
        slide.addText(s.title || state.deck.title, { x: 0.9, y: 2.15, w: 11.2, h: 1.6, fontSize: 42, bold: true, color: ink, fontFace: font, valign: "mid" });
        if (s.subtitle) slide.addText(s.subtitle, { x: 0.95, y: 3.9, w: 10.6, h: 0.8, fontSize: 20, color: muted, fontFace: font });
        slide.addShape(pptx.ShapeType.rect, { x: 0.95, y: 3.72, w: 1.4, h: 0.06, fill: { color: accent }, line: { color: accent } });
      } else if (s.layout === "quote") {
        slide.addText(`“${s.title || ""}”`, { x: 1.1, y: 2.1, w: 11, h: 2.2, fontSize: 32, italic: true, color: ink, fontFace: font, align: "center", valign: "mid" });
        if (bullets[0]) slide.addText(bullets[0], { x: 1.1, y: 4.5, w: 11, h: 0.5, fontSize: 15, color: muted, fontFace: font, align: "center" });
      } else if (s.layout === "stat") {
        slide.addText(s.title || "", { x: 0.9, y: 0.95, w: 11.4, h: 0.8, fontSize: 30, bold: true, color: ink, fontFace: font });
        bullets.slice(0, 3).forEach((b, j) => {
          slide.addText(b, { x: 0.95 + j * 4.1, y: 2.6, w: 3.8, h: 1.6, fontSize: 27, bold: true, color: accent, fontFace: font, valign: "mid" });
        });
      } else {
        slide.addText(s.title || "", { x: 0.9, y: 0.95, w: 11.4, h: 0.8, fontSize: 30, bold: true, color: ink, fontFace: font });
        if (s.subtitle) slide.addText(s.subtitle, { x: 0.92, y: 1.75, w: 11, h: 0.45, fontSize: 15, color: muted, fontFace: font });
        bullets.forEach((b, j) => {
          const y = 2.55 + j * 0.72;
          slide.addShape(pptx.ShapeType.ellipse, { x: 1.0, y: y + 0.14, w: 0.12, h: 0.12, fill: { color: accent }, line: { color: accent } });
          slide.addText(b, { x: 1.32, y: y - 0.02, w: s.layout === "split" ? 6.0 : 10.7, h: 0.55, fontSize: 17, color: ink, fontFace: font, valign: "mid" });
        });
        if (s.layout === "split" && bullets[0]) {
          slide.addShape(pptx.ShapeType.roundRect, { x: 7.7, y: 2.35, w: 4.5, h: 3.5, fill: { color: soft }, line: { color: soft } });
          slide.addText(bullets[0], { x: 8.0, y: 2.7, w: 3.9, h: 2.8, fontSize: 20, bold: true, color: ink, fontFace: font, valign: "mid" });
        }
      }
      if (s.note) slide.addNotes(s.note);
    });
    const blob = await pptx.write({ outputType: "blob" });
    await downloadBlob(blob, `${fileName()}.pptx`, "application/vnd.openxmlformats-officedocument.presentationml.presentation");
    setStatus("PPTX 导出完成");
  } catch (e) {
    toast(`PPTX 导出失败：${e.message}`, true);
    setStatus("导出失败");
  }
}

function htmlDeck() {
  const p = palette();
  const slides = state.deck.slides.map((s, i) => {
    const bullets = (s.bullets || []).filter(Boolean).map((b) => `<li>${esc(b)}</li>`).join("");
    return `<section class="pg ${esc(s.layout)}" data-i="${i}">
      <div class="kicker">${esc(p.label)}</div>
      <h1>${esc(s.title)}</h1>
      ${s.subtitle ? `<p class="sub">${esc(s.subtitle)}</p>` : ""}
      <ul>${bullets}</ul>
      ${s.note ? `<aside class="note">${esc(s.note)}</aside>` : ""}
      <footer>${esc(state.deck.title)} · ${i + 1}/${state.deck.slides.length}</footer>
    </section>`;
  }).join("");
  return `<!doctype html><html lang="zh"><head><meta charset="utf-8"><title>${esc(state.deck.title)}</title>
<style>
*{box-sizing:border-box}body{margin:0;background:#ececec;font-family:system-ui,"Microsoft YaHei",sans-serif;color:#17191e}
.pg{width:100vw;height:100vh;position:relative;padding:7vh 7vw;background:#fff;page-break-after:always;display:flex;flex-direction:column;justify-content:center}
.pg:not(.cover):not(.closing):not(.quote){justify-content:flex-start}.kicker{color:${p.accent};font-size:12px;letter-spacing:3px;font-weight:700;margin-bottom:18px}
h1{font-size:clamp(30px,4.6vw,64px);line-height:1.15;margin:0 0 18px;max-width:85%}.sub{font-size:clamp(14px,1.8vw,24px);color:#5d626b;margin:0 0 30px}
ul{font-size:clamp(15px,1.9vw,25px);line-height:1.7;padding-left:1.2em;max-width:85%}li{margin-bottom:10px}
.quote{text-align:center;align-items:center}.quote h1{font-style:italic}.closing{text-align:center;align-items:center}
.note{position:absolute;left:7vw;bottom:7vh;color:#8a8e96;font-size:12px;max-width:70%}
footer{position:absolute;right:7vw;bottom:5vh;color:#9a9ea6;font-size:12px}
@media print{body{background:#fff}.pg{width:100%;height:100vh;box-shadow:none}}
</style></head><body>${slides}
<script>let i=0;const p=document.querySelectorAll('.pg');function go(n){i=Math.max(0,Math.min(p.length-1,n));p[i].scrollIntoView({behavior:'smooth'})}document.addEventListener('keydown',e=>{if(['ArrowRight',' ','PageDown'].includes(e.key))go(i+1);if(['ArrowLeft','PageUp'].includes(e.key))go(i-1)});<\/script>
</body></html>`;
}

function downloadHtml() {
  downloadBlob(new Blob([htmlDeck()], { type: "text/html;charset=utf-8" }), `${fileName()}.html`, "text/html");
}

function printDeck() {
  const w = window.open("", "_blank");
  if (!w) { toast("请允许弹窗后重试，或先导出 HTML", true); return; }
  w.document.open(); w.document.write(htmlDeck()); w.document.close();
  setTimeout(() => { try { w.focus(); w.print(); } catch { /* ignore */ } }, 400);
}

/* ------------------------------------------------------------------ *
 * Events
 * ------------------------------------------------------------------ */
function wireEvents() {
  ["deckTitle", "topic", "audience", "goal", "tone", "style", "language", "slideCount"].forEach((id) => {
    $(id).addEventListener("input", () => { collectBrief(); if (id === "style") renderStage(); saveDeck(); });
  });
  document.querySelectorAll(".chip").forEach((chip) => chip.addEventListener("click", () => {
    $("topic").value = chip.dataset.topic; collectBrief(); saveDeck(); $("topic").focus();
  }));

  $("btnGenerate").addEventListener("click", generateDeck);
  $("btnRewrite").addEventListener("click", rewriteSlide);
  $("btnPptx").addEventListener("click", exportPptx);
  $("btnHtml").addEventListener("click", downloadHtml);
  $("btnPrint").addEventListener("click", printDeck);

  $("prev").addEventListener("click", () => { state.current--; renderStage(); });
  $("next").addEventListener("click", () => { state.current++; renderStage(); });
  $("thumbs").addEventListener("click", (e) => {
    const btn = e.target.closest(".thumb");
    if (btn) { state.current = Number(btn.dataset.index); renderStage(); }
  });

  $("btnAdd").addEventListener("click", () => {
    state.deck.slides.splice(state.current + 1, 0, blankSlide());
    state.current++; renderStage(); saveDeck(); toast("已添加新页面");
  });
  $("btnDup").addEventListener("click", () => {
    const copy = JSON.parse(JSON.stringify(state.deck.slides[state.current]));
    copy.id = uid();
    state.deck.slides.splice(state.current + 1, 0, copy);
    state.current++; renderStage(); saveDeck(); toast("已复制页面");
  });
  $("btnUp").addEventListener("click", () => {
    if (state.current === 0) return;
    const arr = state.deck.slides; [arr[state.current - 1], arr[state.current]] = [arr[state.current], arr[state.current - 1]];
    state.current--; renderStage(); saveDeck();
  });
  $("btnDown").addEventListener("click", () => {
    const arr = state.deck.slides;
    if (state.current >= arr.length - 1) return;
    [arr[state.current + 1], arr[state.current]] = [arr[state.current], arr[state.current + 1]];
    state.current++; renderStage(); saveDeck();
  });
  $("btnDelete").addEventListener("click", () => {
    if (state.deck.slides.length <= 1) return;
    state.deck.slides.splice(state.current, 1);
    state.current = clamp(state.current, 0, state.deck.slides.length - 1);
    renderStage(); saveDeck(); toast("已删除页面");
  });

  [["editLayout", "layout"], ["editTitle", "title"], ["editSubtitle", "subtitle"], ["editBullets", "bullets"], ["editNote", "note"]].forEach(([id, key]) => {
    $(id).addEventListener("input", () => {
      const s = state.deck.slides[state.current];
      if (!s) return;
      s[key] = key === "bullets" ? $(id).value.split("\n") : $(id).value;
      renderStage(true);
      if (id === "editLayout") $("layoutHint").textContent = `第 ${state.current + 1} 页 · ${s.layout.toUpperCase()}`;
      saveDeck();
    });
  });

  document.addEventListener("keydown", (e) => {
    if (["INPUT", "TEXTAREA", "SELECT"].includes(document.activeElement?.tagName)) return;
    if (e.key === "ArrowRight") { state.current++; renderStage(); }
    if (e.key === "ArrowLeft") { state.current--; renderStage(); }
  });
}

wireEvents();
connect();
