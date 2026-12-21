// 视频文字稿 / 讲义 → 结构化考公方法笔记（固定范式 + 字数/条目上限，避免输出超长被截断）
import { llmGenerate, llmGenerateMeta, parseJsonLoose } from "./llm";

const MAX_DIRECT_CHARS = 12000;
const CHUNK_SIZE = 8000;
const MAX_CHUNKS = 8;

function chunkText(text: string, size = CHUNK_SIZE): string[] {
  const chunks: string[] = [];
  let i = 0;
  while (i < text.length) {
    let end = Math.min(text.length, i + size);
    if (end < text.length) {
      const slice = text.slice(i, end);
      const cut = Math.max(slice.lastIndexOf("\n"), slice.lastIndexOf("。"), slice.lastIndexOf(". "));
      if (cut > size * 0.5) end = i + cut + 1;
    }
    chunks.push(text.slice(i, end).trim());
    i = end;
  }
  return chunks.filter(Boolean);
}

// ── 固定输出范式（视频方法笔记）─────────────────────────────────────────────
// 只输出这个 JSON 结构，再由前端按固定模板渲染成 Markdown：
// 1) 条目数、每条字数都有硬上限，整体不超过约 900 字，不会撑爆 max_tokens；
// 2) JSON 结构便于解析校验，避免模型自由发挥、越写越长。
export interface VideoNoteData {
  summary: string;
  methods: {
    name: string;
    apply: string;
    steps: string[];
    mnemonic: string;
    pitfall: string;
  }[];
  examples: { signal: string; action: string; conclusion: string }[];
  timestamps: { time: string; point: string }[];
  conclusion: string;
}

export const VIDEO_NOTE_SCHEMA_DESC =
  '{"summary":"一句话概括（≤40字）","methods":[{"name":"方法名（≤12字）","apply":"适用题型/识别信号（≤30字）","steps":["步骤1（≤35字）","步骤2","步骤3"],"mnemonic":"口诀/记忆点，无则写无","pitfall":"易错点，无则写无"}],"examples":[{"signal":"题干信号（≤25字）","action":"解题动作（≤40字）","conclusion":"结论（≤25字）"}],"timestamps":[{"time":"mm:ss","point":"要点（≤25字）"}],"conclusion":"一句话行动建议（≤40字）"}';

export const VIDEO_NOTE_LIMITS = {
  methods: 3,
  stepsPerMethod: 4,
  examples: 2,
  timestamps: 4,
  totalChars: 1100,
} as const;

function clip(text: unknown, max: number): string {
  const s = String(text ?? "").replace(/\s+/g, " ").trim();
  if (!s) return "";
  return s.length > max ? s.slice(0, max).replace(/[，,。.;；、\s]+$/, "") + "…" : s;
}

function normalizeTime(t: unknown): string {
  const s = String(t ?? "").trim();
  const m = s.match(/(\d{1,2}):(\d{2})(?::(\d{2}))?/);
  if (!m) return clip(s, 8);
  if (m[3] !== undefined) {
    const total = Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]);
    const mm = Math.floor(total / 60);
    const ss = total % 60;
    return `${String(mm).padStart(2, "0")}:${String(ss).padStart(2, "0")}`;
  }
  return `${m[1].padStart(2, "0")}:${m[2]}`;
}

// 把模型返回的 JSON 收敛到范式上限内（条目数、字数、空值处理）
export function normalizeVideoNote(raw: any): VideoNoteData {
  const o = raw && typeof raw === "object" ? raw : {};
  const arr = (v: any): any[] => (Array.isArray(v) ? v : []);
  const methods = arr(o.methods)
    .filter((m) => m && typeof m === "object" && clip(m.name || m.apply, 80))
    .slice(0, VIDEO_NOTE_LIMITS.methods)
    .map((m) => ({
      name: clip(m.name, 18) || "未命名方法",
      apply: clip(m.apply || m.scene || m.type, 42) || "无",
      steps: arr(m.steps)
        .map((s) => clip(s, 42))
        .filter(Boolean)
        .slice(0, VIDEO_NOTE_LIMITS.stepsPerMethod),
      mnemonic: clip(m.mnemonic || m.memory, 24) || "无",
      pitfall: clip(m.pitfall || m.error, 42) || "无",
    }));
  const examples = arr(o.examples)
    .filter((e) => e && typeof e === "object" && (clip(e.signal, 60) || clip(e.action, 60) || clip(e.conclusion, 60)))
    .slice(0, VIDEO_NOTE_LIMITS.examples)
    .map((e) => ({
      signal: clip(e.signal, 28) || "无",
      action: clip(e.action, 44) || "无",
      conclusion: clip(e.conclusion, 28) || "无",
    }));
  const timestamps = arr(o.timestamps)
    .filter((t) => t && typeof t === "object" && clip(t.point || t.text, 60))
    .slice(0, VIDEO_NOTE_LIMITS.timestamps)
    .map((t) => ({
      time: normalizeTime(t.time || t.ts || ""),
      point: clip(t.point || t.text, 28),
    }));
  return {
    summary: clip(o.summary || o.overview, 60) || "（未提炼出概括）",
    methods,
    examples,
    timestamps,
    conclusion: clip(o.conclusion || o.oneLine, 60) || "无",
  };
}

const CIRCLED = ["①", "②", "③", "④", "⑤"];

// 按固定范式渲染成 Markdown（渲染结果长度可控）
export function renderVideoNote(note: VideoNoteData, title: string): string {
  const lines: string[] = [];
  lines.push(`# ${title} · 方法笔记`, "");
  lines.push(`> ${note.summary}`, "");
  lines.push("## 核心方法");
  if (note.methods.length === 0) {
    lines.push("- 材料中未提炼出明确的方法", "");
  } else {
    note.methods.forEach((m, i) => {
      lines.push(`### ${i + 1}. ${m.name}`);
      lines.push(`- **适用**：${m.apply}`);
      if (m.steps.length) {
        lines.push(`- **步骤**：${m.steps.map((s, j) => `${CIRCLED[j] || `${j + 1}.`} ${s}`).join(" ")}`);
      } else {
        lines.push("- **步骤**：无");
      }
      lines.push(`- **口诀**：${m.mnemonic}`);
      lines.push(`- **易错**：${m.pitfall}`, "");
    });
  }
  lines.push("## 例题速记");
  if (note.examples.length === 0) {
    lines.push("- 本次材料未包含具体例题");
  } else {
    note.examples.forEach((e) => {
      lines.push(`- ${e.signal} → ${e.action} → ${e.conclusion}`);
    });
  }
  lines.push("", "## 回看时间点");
  if (note.timestamps.length === 0) {
    lines.push("- 无（文字稿没有时间戳）");
  } else {
    note.timestamps.forEach((t) => {
      lines.push(`- \`[${t.time}]\` ${t.point}`);
    });
  }
  lines.push("", "## 总结", note.conclusion);
  return lines.join("\n").trim();
}

function parseNoteJson(text: string): any | null {
  try {
    return parseJsonLoose(text);
  } catch {
    // 尝试截取第一个 { 到最后一个 } 再解析
    const a = text.indexOf("{");
    const b = text.lastIndexOf("}");
    if (a >= 0 && b > a) {
      try {
        return JSON.parse(text.slice(a, b + 1));
      } catch {
        return null;
      }
    }
    return null;
  }
}

// 超长文字稿分段提取「一句话要点」（每段最多 10 条、每条 ≤45 字，控制总长度）
async function extractChunkPoints(title: string, chunk: string, index: number, total: number): Promise<string[]> {
  const system =
    "你是公考教研助理。从教学视频文字稿片段中提取可复用的解题方法要点。只依据原文，不编造，不写空话。" +
    '严格输出 JSON：{"points":["要点1","要点2"]}，最多 10 条，每条一句话 ≤45 字，不要输出 JSON 以外的文字。';
  const user = `视频标题：${title}\n第 ${index + 1}/${total} 段文字稿：\n${chunk}`;
  try {
    const res = await llmGenerateMeta(system, user, { maxTokens: 500, temperature: 0.2, json: true });
    const data = parseNoteJson(res.content);
    const points = Array.isArray(data?.points) ? data.points : [];
    const out = points.map((p: any) => clip(typeof p === "string" ? p : p?.point || p?.text, 48)).filter(Boolean).slice(0, 10);
    if (out.length) return out;
  } catch {
    /* 失败时用原文截断兜底 */
  }
  return [clip(chunk, 200)];
}

export interface VideoNoteInput {
  title?: string;
  url?: string;
  transcript: string;
  handout?: string;
  onProgress?: (msg: string) => void;
}

export async function analyzeVideoNotes(input: VideoNoteInput): Promise<{ markdown: string; chars: number; chunks: number; truncated: boolean }> {
  const transcript = (input.transcript || "").trim();
  const handout = (input.handout || "").trim();
  if (transcript.length + handout.length < 30) {
    throw new Error("文字稿/讲义内容太短，至少粘贴一段字幕或上传一份文件");
  }
  const title = (input.title || "").trim() || "教学视频";
  const progress = input.onProgress || (() => {});
  let workingTranscript = transcript;
  let truncated = false;

  // 超长文字稿：先分块提取要点，再做最终结构化归纳
  let chunkNotes = "";
  let chunkCount = 0;
  if (transcript.length > MAX_DIRECT_CHARS) {
    const allChunks = chunkText(transcript);
    const chunks = allChunks.slice(0, MAX_CHUNKS);
    truncated = allChunks.length > MAX_CHUNKS;
    chunkCount = chunks.length;
    const parts: string[] = [];
    for (let i = 0; i < chunks.length; i++) {
      progress(`正在读取第 ${i + 1}/${chunks.length} 段文字稿...`);
      const points = await extractChunkPoints(title, chunks[i], i, chunks.length);
      parts.push(`第 ${i + 1} 段：\n- ${points.join("\n- ")}`);
    }
    chunkNotes = parts.join("\n\n");
    workingTranscript = `（文字稿较长，已分 ${chunks.length} 段提取要点，以下为分段要点）\n${chunkNotes}`;
  }

  progress("正在按固定范式生成方法笔记...");
  const systemPrompt = [
    "你是公考教研编辑，擅长从教学视频文字稿和配套讲义中提炼可复用的解题方法。",
    "只依据给定材料，不编造；缺少的信息写“无”；如果某方法必须依赖图形/图表而文字材料没有描述，在对应字段写“【需回看画面】”。",
    "必须严格按固定 JSON 范式输出，字段名和结构不能增删，不要输出 Markdown、解释或 JSON 以外的任何文字。",
    `JSON 范式：${VIDEO_NOTE_SCHEMA_DESC}`,
    `硬性上限：methods 1~${VIDEO_NOTE_LIMITS.methods} 个；每个 steps 最多 ${VIDEO_NOTE_LIMITS.stepsPerMethod} 条；examples 0~${VIDEO_NOTE_LIMITS.examples} 个（没有就给 []）；timestamps 0~${VIDEO_NOTE_LIMITS.timestamps} 个（没有时间戳就给 []）；全文不超过 800 字。`,
  ].join("\n");

  const handoutText = handout
    ? `\n\n【配套讲义 / 文档（可能为空）】\n${handout.slice(0, 8000)}${handout.length > 8000 ? "\n（讲义过长，已截取前 8000 字）" : ""}`
    : "\n\n【配套讲义 / 文档】\n（未提供，缺少画面信息的方法请标注【需回看画面】）";
  const sourceNote = [
    `视频标题：${title}`,
    input.url ? `视频链接：${input.url}` : "",
    `\n【字幕 / 文字稿】\n${workingTranscript || "（未提供文字稿，仅根据讲义分析）"}`,
    handoutText,
  ]
    .filter(Boolean)
    .join("\n");

  const userPrompt = `${sourceNote}\n\n请严格按固定 JSON 范式输出这份视频的方法笔记（只输出 JSON）：`;

  // 第一次：标准范式；若被截断或 JSON 不完整，第二次用更紧的压缩范式重试
  let note: VideoNoteData | null = null;
  try {
    const first = await llmGenerateMeta(systemPrompt, userPrompt, { maxTokens: 1600, temperature: 0.25, json: true });
    if (first.finishReason !== "length") {
      const data = parseNoteJson(first.content);
      if (data) note = normalizeVideoNote(data);
    }
  } catch {
    /* 下面统一重试 */
  }

  if (!note) {
    progress("输出过长，正在压缩为精简范式...");
    const compactSystem = [
      systemPrompt,
      "重要：上一次输出超长被截断。这次必须大幅压缩：methods 最多 2 个，每个 steps 最多 3 条；examples 最多 1 个；timestamps 最多 2 个；每个字段尽量简短，全文不超过 450 字。",
    ].join("\n");
    try {
      const second = await llmGenerateMeta(compactSystem, userPrompt, { maxTokens: 1100, temperature: 0.2, json: true });
      const data = parseNoteJson(second.content);
      if (data) note = normalizeVideoNote(data);
    } catch {
      /* 交由下面兜底 */
    }
  }

  if (!note) {
    // 最后兜底：再试一次非 JSON 的极简 Markdown，但严格限制长度
    const fallback = await llmGenerate(
      "你是公考教研编辑。只输出极简 Markdown 方法笔记，不超过 450 字，只依据材料，不编造。",
      `${sourceNote}\n\n请输出：一行概括；最多 2 个方法（每个：方法名、适用、步骤 1-2-3、口诀、易错）；最多 1 个例题；最多 2 个回看时间点；一句话总结。不要输出其他内容。`,
      { maxTokens: 900, temperature: 0.2 },
    );
    const md = (fallback || "").trim();
    if (!md) throw new Error("AI 没有返回内容，请稍后重试");
    return { markdown: md, chars: transcript.length + handout.length, chunks: chunkCount, truncated };
  }

  return {
    markdown: renderVideoNote(note, title),
    chars: transcript.length + handout.length,
    chunks: chunkCount,
    truncated,
  };
}
