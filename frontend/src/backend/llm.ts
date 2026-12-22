// LLM 调用封装 —— 兼容任意 OpenAI 风格 /chat/completions 接口（默认 DeepSeek）

import { httpPostJson } from "./http";
import { loadConfig } from "./config";

export interface ChatOpts {
  temperature?: number;
  maxTokens?: number;
  json?: boolean;
}

// 通用：调用 chat.completions（OpenAI 兼容接口），返回 content 字符串
export async function llmGenerate(system: string, user: string, opts: ChatOpts = {}): Promise<string> {
  const res = await llmGenerateMeta(system, user, opts);
  return res.content;
}

export interface ChatMetaResult {
  content: string;
  // stop = 正常结束；length = 触达 max_tokens 被截断
  finishReason: string;
}

// 同 llmGenerate，但同时返回 finish_reason，便于调用方识别「输出被截断」
export async function llmGenerateMeta(system: string, user: string, opts: ChatOpts = {}): Promise<ChatMetaResult> {
  const cfg = loadConfig();
  if (!cfg.apiKey) throw new Error("AI API Key 未配置，请在设置页填写");
  const base = (cfg.baseUrl || "https://api.deepseek.com").replace(/\/+$/, "");
  const body: Record<string, any> = {
    model: cfg.model || "deepseek-chat",
    messages: [
      { role: "system", content: system },
      { role: "user", content: user },
    ],
    temperature: opts.temperature ?? 0.3,
    max_tokens: opts.maxTokens ?? 2000,
  };
  if (opts.json) body.response_format = { type: "json_object" };

  const res = await httpPostJson(`${base}/chat/completions`, JSON.stringify(body), {
    headers: {
      authorization: `Bearer ${cfg.apiKey}`,
      "content-type": "application/json",
    },
  });
  if (!res || !res.choices || !res.choices.length) {
    throw new Error("LLM 返回异常");
  }
  return {
    content: res.choices[0].message?.content || "",
    finishReason: String(res.choices[0].finish_reason || ""),
  };
}

// 解析 JSON（LLM 返回可能带 ```json 包裹）
export function parseJsonLoose(text: string): any {
  let t = text.trim();
  t = t.replace(/^```(?:json)?\s*/i, "").replace(/```\s*$/, "");
  return JSON.parse(t);
}

function stripHtml(html: string): string {
  if (!html) return "";
  return html
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/\n\s*\n/g, "\n")
    .trim();
}

// 诊断风格：detail = 专业详细（原版）；simple = 简洁通俗（说人话、一针见血）
export type DiagnoseStyle = "detail" | "simple";

// 批量诊断错题（5~8 题一批）
export async function diagnoseErrorBatch(
  questions: any[],
  userProfile = "",
  retry = 2,
  style: DiagnoseStyle = "detail",
): Promise<any[]> {
  if (!questions.length) return [];

  const labelMap: Record<string, string> = { "0": "A", "1": "B", "2": "C", "3": "D" };
  const items: string[] = [];
  for (let i = 0; i < questions.length; i++) {
    const q = questions[i];
    const content = stripHtml(q.content || "").slice(0, 300);
    const opts = (q.options || []).map((o: string) => stripHtml(o).slice(0, 80));
    const sol = stripHtml(q.solution || "").slice(0, 300);
    const kps = (q.keypoints || []).map((k: any) => k.name || "");
    const mod = q.module || "";
    const modHint = mod ? `模块=${mod}，` : "";

    const yourIdx = String(q.your_answer ?? "");
    const yourLabel = labelMap[yourIdx] ?? "?";
    const yourOptText = /^\d$/.test(yourIdx) && Number(yourIdx) < opts.length ? opts[Number(yourIdx)] : "";
    const correctIdx = String(q.correct_answer ?? "");
    const correctLabel = labelMap[correctIdx] ?? "?";
    const correctOptText = /^\d$/.test(correctIdx) && Number(correctIdx) < opts.length ? opts[Number(correctIdx)] : "";

    let diffHint = "";
    const gcr = q.global_correct_ratio;
    if (gcr != null) {
      const v = Number(gcr);
      if (!Number.isNaN(v)) {
        if (v < 20) diffHint = ` [全站正确率仅${v.toFixed(0)}%，极难题]`;
        else if (v < 40) diffHint = ` [全站正确率${v.toFixed(0)}%，偏难题]`;
        else if (v >= 80) diffHint = ` [全站正确率${v.toFixed(0)}%，简单题不应错]`;
      }
    }

    let item = `题${i + 1}：${modHint}${content}${diffHint}\n`;
    item += `选项：${opts.map((o: string, j: number) => `${String.fromCharCode(65 + j)}.${o}`).join(" | ")}\n`;
    item += `考生选了${yourLabel}："${yourOptText}" | 正确答案${correctLabel}："${correctOptText}"\n`;
    item += `知识点：${kps.slice(0, 3).join(",")} | 用时：${q.time_spent_sec ?? "?"}秒`;
    if (sol) item += `\n解析：${sol}`;
    items.push(item);
  }

  const batchText = items.join("\n\n---\n\n");
  const simple = style === "simple";

  const userMessage = simple
    ? `请逐题点评以下 ${questions.length} 道行测错题，像朋友聊天一样说人话，一针见血。输出 JSON，每道题：specific_error（错在哪一步，20字内，直接点破）、countermeasure（下次怎么改，20字内，一句能照做的话）、explanation（为什么错，20字内，口语一点）、confidence（0~1）：\n\n${batchText}`
    : `诊断以下 ${questions.length} 道行测错题的错误原因。输出 JSON，每道题 specific_error（一句话说清错在哪）、countermeasure（一句可执行的对策/技巧，告诉考生下次怎么避免，20-60字）、explanation（为什么错，20-60字）、confidence（0~1）：\n\n${batchText}`;

  const profileSection = userProfile
    ? `\n\n【考生能力画像】\n${userProfile}\n请结合画像进行个性化诊断：如果某错题符合画像中的薄弱模式，请在explanation中指出；如果是新出现的错误，请指出需要关注。`
    : "";
  const simpleProfileSection = userProfile
    ? `\n\n【考生情况（只作参考，别照抄里面的专业词）】\n${userProfile}\n如果某道错题正好对应上面的薄弱点，就在 explanation 里顺口点一句；对不上就别硬扯。`
    : "";

  const detailSystemPrompt =
    `你是公考行测辅导专家。对每道错题进行深度诊断。\n\n` +
    `【诊断方法】先推理后判断：\n` +
    `1. 先看正确答案的选项内容，理解正确解法应该是什么\n` +
    `2. 再看考生选错的选项内容，分析选了它说明考生走了哪条错误路径\n` +
    `3. 结合用时和全站正确率，判断错误的根本原因\n\n` +
    `【常见错误路径对照】\n` +
    `- 选错选项与正确选项含义相反 → 审题时忽略了否定词/提问方向\n` +
    `- 选错选项是某个中间计算结果 → 公式步骤不完整，差最后一步\n` +
    `- 选错选项与正确选项是同类但不同对象 → 概念区分不清（如环比vs同比）\n` +
    `- 选错选项是题干中出现的数字 → 直接抄数，没做任何计算\n` +
    `- 用时极短（<10秒）+全站正确率高 → 可能是蒙的或根本没读题\n` +
    `- 用时正常但选了明显不相关的选项 → 知识点完全不会，凭感觉猜\n\n` +
    `对每道题输出以下字段：\n` +
    `- specific_error：一句话说清错在哪个步骤（必须结合考生具体选错的选项内容来分析，不要泛泛说"审题不清"，要说清楚审题时漏掉了哪个词/哪个条件）\n` +
    `- countermeasure：针对这个错误的一句可执行对策（20-60字）\n` +
    `- explanation：简述考生可能的思维路径（如"选了B说明他把增长量当成了增长率"），20-60字\n` +
    `- confidence：0-1 置信度（诊断依据充分→高；信息不足→低）\n\n` +
    `置信度校准：如果考生的错误路径有多种可能，降低 confidence。如果错选选项与正确选项内容差异明显、容易推断错误路径，可以提高 confidence。\n` +
    profileSection +
    `\n输出 JSON：{"items":[{"specific_error":"...","countermeasure":"...","explanation":"...","confidence":0.85},...]}`;

  const simpleSystemPrompt =
    `你是一个说话直白、接地气的行测辅导老师，帮考生快速看错题。\n\n` +
    `【说话方式】\n` +
    `- 用大白话，像当面讲题：能说「把减号看成加号」，就不说「审题偏差」。\n` +
    `- 每条只说最关键的一点：短、准、狠，不铺垫、不讲大道理。\n` +
    `- 禁用专业词：审题不清、概念混淆、知识迁移、元认知、认知负荷、能力分层等，一律换成具体动作或具体原因。\n` +
    `- 不用「应、须、需加强」这种官腔，直接说「下次…」。\n` +
    `- 必须结合考生具体选错的选项内容来点破，别写「粗心」「基础不牢」这种空话。\n` +
    simpleProfileSection +
    `\n\n输出 JSON：{"items":[{"specific_error":"...","countermeasure":"...","explanation":"...","confidence":0.85},...]}`;

  const systemPrompt = simple ? simpleSystemPrompt : detailSystemPrompt;
  const fieldMax = simple ? 24 : 80;
  const explanationMax = simple ? 28 : 120;

  let lastErr = "";
  for (let attempt = 0; attempt <= retry; attempt++) {
    try {
      const text = await llmGenerate(systemPrompt, userMessage, {
        temperature: simple ? 0.4 : 0.3,
        maxTokens: simple ? 700 : 800,
        json: true,
      });
      let data: any;
      try {
        data = parseJsonLoose(text);
      } catch {
        throw new Error("JSON 解析失败");
      }
      let results: any[];
      if (Array.isArray(data)) results = data;
      else if (data && typeof data === "object") results = data.items || data.results || Object.values(data);
      else throw new Error("意外格式");

      const clip = (v: any, max: number) => {
        const t = String(v ?? "").trim();
        if (t.length <= max) return t;
        return t.slice(0, max - 1).replace(/[，。,.；;、：:\s]+$/, "") + "…";
      };
      const out = results.map((r: any) => {
        if (!r || typeof r !== "object") r = {};
        return {
          confidence: Number(r.confidence ?? 0.3) || 0,
          explanation: clip(r.explanation, explanationMax),
          specific_error: clip(r.specific_error, fieldMax),
          countermeasure: clip(r.countermeasure, fieldMax),
        };
      });
      while (out.length < questions.length) {
        out.push({ confidence: 0, explanation: "", specific_error: "", countermeasure: "" });
      }
      return out.slice(0, questions.length);
    } catch (e: any) {
      lastErr = `${e?.name || "Error"}: ${e?.message || e}`;
      if (attempt < retry) await sleep(2 ** attempt * 1000);
    }
  }
  return questions.map(() => ({
    confidence: 0,
    explanation: `诊断失败(${lastErr.slice(0, 60)})`,
    specific_error: "",
    countermeasure: "",
  }));
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

// AI 顾问对话
export async function chatWithContext(
  userQuery: string,
  dbContext: string,
  conversationHistory: any[] = [],
): Promise<string> {
  const now = new Date();
  const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  const systemPrompt = `你是一位专业的公考备考顾问。今天是 ${today}。\n\n拥有以下考生的学习数据：\n${dbContext}\n\n请基于以上数据回答考生的问题。你的建议应该：\n1. 数据驱动：引用具体数字和趋势\n2. 聚焦模块层面分析，禁止罗列具体知识点名称和错误类型标签\n3. 可操作：给出具体的学习建议和计划\n4. 鼓励性：保持积极正面的语气\n\n回复格式要求：使用 Markdown 格式组织内容，适当使用标题、列表、加粗等增强可读性。`;

  const messages = [{ role: "system", content: systemPrompt }];
  if (conversationHistory) messages.push(...conversationHistory.slice(-10));
  messages.push({ role: "user", content: userQuery });

  const cfg = loadConfig();
  if (!cfg.apiKey) return "抱歉，AI 服务未配置。请在设置页填写 API Key。";
  const base = (cfg.baseUrl || "https://api.deepseek.com").replace(/\/+$/, "");
  try {
    const res = await httpPostJson(
      `${base}/chat/completions`,
      JSON.stringify({
        model: cfg.model || "deepseek-chat",
        messages,
        temperature: 0.7,
        max_tokens: 2000,
      }),
      { headers: { authorization: `Bearer ${cfg.apiKey}`, "content-type": "application/json" } },
    );
    return res.choices?.[0]?.message?.content?.trim() || "";
  } catch (e: any) {
    return `抱歉，AI 服务暂时不可用：${e?.message || e}`;
  }
}

// 申论批改
export async function evaluateShenlunAnswer(params: {
  question: string;
  answer: string;
  materials: string;
  question_type: string;
  score: string;
  word_limit: string;
}): Promise<Record<string, any>> {
  const systemPrompt =
    "你是公考申论阅卷专家。请按评分标准批改答案。" +
    "申论评分维度：内容要点（是否覆盖核心得分点）、结构逻辑（层次清晰/论证有力）、" +
    "语言表达（规范/简洁/无口语）。满分100。" +
    '输出 JSON：{"total_score":75,"content_score":30,"structure_score":25,' +
    '"language_score":20,"comments":"逐段点评","improvement":"改进建议"}';

  const matText = params.materials ? `\n【给定资料】\n${params.materials}` : "";
  const userMsg =
    `题型：${params.question_type}，分值：${params.score}分，字数：${params.word_limit}\n` +
    `【题目】${params.question}\n${matText}\n【考生答案】\n${params.answer}\n请批改。输出JSON。`;

  try {
    const text = await llmGenerate(systemPrompt, userMsg, { maxTokens: 600, temperature: 0.3, json: true });
    let result: any;
    try {
      result = parseJsonLoose(text);
    } catch {
      result = {};
    }
    return {
      total_score: Number(result.total_score ?? 70) || 0,
      content_score: Number(result.content_score ?? 25) || 0,
      structure_score: Number(result.structure_score ?? 25) || 0,
      language_score: Number(result.language_score ?? 20) || 0,
      comments: result.comments ?? "",
      improvement: result.improvement ?? "",
    };
  } catch (e: any) {
    return {
      total_score: 0, content_score: 0, structure_score: 0, language_score: 0,
      comments: `批改失败：${e?.message || e}`, improvement: "",
    };
  }
}
