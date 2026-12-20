// 阶段 1：视频文字稿 / 讲义 → 结构化考公方法笔记（只走文本 LLM，不调用视频/视觉模型）
import { llmGenerate } from "./llm";

const MAX_DIRECT_CHARS = 16000;
const CHUNK_SIZE = 8000;
const MAX_CHUNKS = 6;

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

  // 超长文字稿：先分块提取方法要点，再做最终结构化归纳
  let chunkNotes = "";
  let chunkCount = 0;
  if (transcript.length > MAX_DIRECT_CHARS) {
    const allChunks = chunkText(transcript);
    const chunks = allChunks.slice(0, MAX_CHUNKS);
    truncated = allChunks.length > MAX_CHUNKS;
    chunkCount = chunks.length;
    const notes: string[] = [];
    for (let i = 0; i < chunks.length; i++) {
      progress(`正在读取第 ${i + 1}/${chunks.length} 段文字稿...`);
      const note = await llmGenerate(
        "你是公考教研员。请从给定的教学视频文字稿片段中提取全部具体、可操作的解题方法、步骤、例题应用、口诀、易错点和时间戳。只依据原文，不编造；没有的内容不要写。用简洁的 Markdown 列表输出。",
        `视频标题：${title}\n第 ${i + 1}/${chunks.length} 段文字稿：\n${chunks[i]}`,
        { maxTokens: 1200, temperature: 0.2 },
      );
      notes.push(note.trim());
    }
    chunkNotes = notes.join("\n\n");
    workingTranscript = `（文字稿较长，已分 ${chunks.length} 段提取，以下为分段要点）\n${chunkNotes}`;
  }

  progress("正在生成结构化考公方法笔记...");
  const systemPrompt = [
    "你是公考教研编辑，擅长从教学视频文字稿和配套讲义中提炼可复用的解题方法。",
    "要求：",
    "1. 只基于给定材料，不编造；如果某个方法必须依赖图形/图表而文字材料没有描述，在该处标注【需回看画面】。",
    "2. 按行测（言语/判断/资料/数量/常识/政治理论）或申论等题型归类；不确定时不要硬归。",
    "3. 方法必须具体可操作：说明适用题型、识别信号、解题步骤、例题如何套用、口诀/记忆点、易错点。",
    "4. 输出 Markdown，不要空话套话。",
  ].join("\n");

  const handoutText = handout ? `\n\n【配套讲义 / 文档（可能为空）】\n${handout.slice(0, 10000)}${handout.length > 10000 ? "\n（讲义过长，已截取前 10000 字）" : ""}` : "\n\n【配套讲义 / 文档】\n（未提供，缺少画面信息的方法请标注【需回看画面】）";
  const sourceNote = [
    `视频标题：${title}`,
    input.url ? `视频链接：${input.url}` : "",
    `\n【字幕 / 文字稿】\n${workingTranscript || "（未提供文字稿，仅根据讲义分析）"}`,
    handoutText,
  ].filter(Boolean).join("\n");

  const userPrompt = `${sourceNote}\n\n请输出一份结构化的考公方法笔记，格式如下：\n\n# ${title} - 考公方法笔记\n\n## 一、视频概览\n（讲什么、适用人群、核心价值，2-4 句）\n\n## 二、博主核心解题思路（每个方法一张卡片）\n### 方法 1：方法名\n- **适用题型 / 识别信号**：\n- **解题步骤**：1. ... 2. ... 3. ...\n- **例题/材料如何套用**：\n- **口诀 / 记忆点**：\n- **易错点**：\n（有多个方法就继续 方法 2、方法 3……）\n\n## 三、例题拆解\n（如果有，按“题干关键信息 → 解题动作 → 答案逻辑”写；没有就写“本次材料未包含具体例题”）\n\n## 四、可收藏的金句 / 素材 / 模板\n（申论、面试向内容；没有就写“无”）\n\n## 五、建议回看时间点\n（仅当文字稿带时间戳时填写，如 02:15 讲方法X；否则写“文字稿无时间信息”）\n\n## 六、一句话总结`;

  const markdown = await llmGenerate(systemPrompt, userPrompt, { maxTokens: 3000, temperature: 0.3 });
  return { markdown: (markdown || "").trim(), chars: transcript.length + handout.length, chunks: chunkCount, truncated };
}
