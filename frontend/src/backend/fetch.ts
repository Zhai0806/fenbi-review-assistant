// 粉笔模考数据抓取 —— 移植自 utils/fetch.py

import { httpGetJson, httpGetText } from "./http";
import { fenbiHeaders, fenbiParams, loadConfig } from "./config";
import { processReportForInit } from "./analysis";
import type { KnowledgeDB } from "./db";

const API_BASE = "https://tiku.fenbi.com/combine";

// 同时兼容 search 和 hash(#/route?examKey=...) 两种 URL 参数
function readUrlParam(url: string, name: string): string {
  try {
    const u = new URL(url);
    const v = u.searchParams.get(name);
    if (v) return v;
    const hash = u.hash || "";
    const qi = hash.indexOf("?");
    if (qi >= 0) {
      const hv = new URLSearchParams(hash.slice(qi + 1)).get(name);
      if (hv) return hv;
    }
  } catch {
    /* ignore */
  }
  const m = url.match(new RegExp(`[?&#]${name}=([^&#]+)`));
  return m ? decodeURIComponent(m[1]) : "";
}

function extractExamKeyFromUrl(url: string, defaultRoutecs = "xingce"): [string, string] {
  const routecs = readUrlParam(url, "routecs") || defaultRoutecs;
  const examKey = readUrlParam(url, "examKey") || readUrlParam(url, "key");
  if (examKey) return [examKey, routecs];
  const m = url.match(/[\w]+_[\w]+_[\w]+/);
  if (m) return [m[0], routecs];
  return ["", routecs];
}

function extractUserAnswers(htmlText: string): Record<string, any> {
  const text = typeof htmlText === "string" ? htmlText : JSON.stringify(htmlText ?? "");
  const idx = text.indexOf('"userAnswers"');
  if (idx < 0) return {};
  const braceStart = text.indexOf("{", idx);
  if (braceStart < 0) return {};
  let depth = 0;
  const limit = Math.min(braceStart + 500000, text.length);
  for (let i = braceStart; i < limit; i++) {
    if (text[i] === "{") depth += 1;
    else if (text[i] === "}") {
      depth -= 1;
      if (depth === 0) {
        try {
          const obj = JSON.parse(text.slice(braceStart, i + 1));
          return obj && typeof obj === "object" && !Array.isArray(obj) ? obj : {};
        } catch {
          return {};
        }
      }
    }
  }
  return {};
}

function extractRequestKey(htmlText: string): string {
  const text = typeof htmlText === "string" ? htmlText : JSON.stringify(htmlText ?? "");
  let m = text.match(/"requestKey"\s*:\s*"([A-Za-z0-9_\-]+)"/);
  if (m) return m[1];
  m = text.match(/'requestKey'\s*:\s*'([A-Za-z0-9_\-]+)'/);
  if (m) return m[1];
  m = text.match(/requestKey\s*=\s*["']([A-Za-z0-9_\-]+)["']/);
  if (m) return m[1];
  m = text.match(/requestKey["'\s]*[:=]["'\s]*([A-Za-z0-9_\-]{100,})/);
  if (m) return m[1];
  return "";
}

async function getSolutionKey(examKey: string, routecs: string): Promise<[string, Record<string, any>]> {
  const params = fenbiParams({ key: examKey, format: "html" }, routecs);
  const raw = await httpGetText(`${API_BASE}/exercise/getSolution`, { params, headers: fenbiHeaders(), timeoutMs: 30000 });
  if (!raw) throw new Error("获取长 key 失败，请检查 cookie 是否过期");
  const htmlText = typeof raw === "string" ? raw : JSON.stringify(raw);
  // 服务端返回 JSON 而不是 HTML，通常是 Cookie 失效/未登录
  if (!htmlText.trimStart().startsWith("<") && !htmlText.includes("requestKey")) {
    let hint = "";
    try {
      const obj = typeof raw === "string" ? JSON.parse(raw) : raw;
      hint = String(obj?.msg || obj?.message || obj?.error || "");
    } catch { /* ignore */ }
    if (/未提交|还未提交|未完成|未作答/.test(hint)) {
      throw new Error("这场模考还没有提交，提交后才能复盘");
    }
    if (/登录|登陆|权限|过期|cookie/i.test(hint)) {
      throw new Error(`获取模考失败：${hint || "登录状态失效"}，请到「设置」重新登录粉笔获取 Cookie`);
    }
    throw new Error(`获取模考失败${hint ? "：" + hint : ""}`);
  }
  const userAnswers = extractUserAnswers(htmlText);
  const solutionKey = extractRequestKey(htmlText);
  if (!solutionKey) throw new Error("无法从 HTML 中提取 requestKey，请确认 Cookie 有效且 exam key 正确");
  return [solutionKey, userAnswers];
}

function extractExercises(data: any): any[] {
  if (!data) return [];
  const paths: string[][] = [
    ["solutions"], ["data", "exercises"], ["data", "exerciseVOs"], ["data", "list"], ["data"], ["exercises"],
  ];
  for (const path of paths) {
    let d = data;
    let ok = true;
    for (const key of path) {
      if (d == null || typeof d !== "object") { ok = false; break; }
      d = d[key];
    }
    if (ok && Array.isArray(d) && d.length > 0) return d;
  }
  if (Array.isArray(data?.data)) return data.data;
  return [];
}

function extractOptions(ex: any): any[] {
  const opts = ex.options;
  if (Array.isArray(opts) && opts.length > 0) return opts;
  const accessories = ex.accessories || [];
  for (const acc of accessories) {
    if (acc && typeof acc === "object" && Array.isArray(acc.options) && acc.options.length > 0) return acc.options;
  }
  return [];
}

function extractCorrectAnswer(ex: any): string {
  const answer = ex.correctAnswer ?? ex.answer ?? "";
  if (answer && typeof answer === "object") return String(answer.choice ?? "");
  return String(answer);
}

function normalizeAnswerIndex(answer: any): string {
  if (answer === null || answer === undefined) return "";
  const s = String(answer).trim().toUpperCase();
  const m: Record<string, string> = { A: "0", B: "1", C: "2", D: "3", "0": "0", "1": "1", "2": "2", "3": "3" };
  return m[s] ?? s;
}

function extractCardMaterials(node: any, result: Record<string, string[]> = {}): Record<string, string[]> {
  if (node && typeof node === "object" && !Array.isArray(node)) {
    if (node.materialKeys && node.key) result[node.key] = node.materialKeys;
    for (const child of node.children || []) extractCardMaterials(child, result);
  }
  return result;
}

async function fetchAllData(examKey: string, solutionKey: string, routecs: string): Promise<Record<string, any>> {
  const headers = fenbiHeaders();
  const cfg = loadConfig();

  const task1 = httpGetJson(`${API_BASE}/static/solution`, {
    params: fenbiParams({ key: solutionKey, type: "1" }, routecs),
    headers,
  });
  const task2 = httpGetJson(`${API_BASE}/question/getMeta`, {
    params: fenbiParams({ requestKey: solutionKey }, routecs),
    headers,
  });
  const task3 = httpGetJson(`${API_BASE}/mark/getMark`, {
    params: fenbiParams({ exerciseKey: examKey }, routecs),
    headers,
  });

  const [staticSolution, meta, mark] = await Promise.all([task1, task2, task3]);
  void cfg;
  return { static_solution: staticSolution, meta, mark };
}

function mergeData(apiResults: Record<string, any>, userAnswers: Record<string, any>): [any[], any[]] {
  const staticData = apiResults.static_solution || {};
  const materials = typeof staticData === "object" ? staticData.materials || [] : [];
  const metaData = apiResults.meta || {};
  const markData = apiResults.mark || {};

  const card = typeof staticData === "object" ? staticData.card || {} : {};
  const cardMaterials = extractCardMaterials(card);
  const exercises = extractExercises(staticData);

  const metaIndex: Record<string, any> = {};
  if (metaData && typeof metaData === "object") {
    const metaRaw = metaData.data || metaData;
    if (metaRaw && typeof metaRaw === "object" && !Array.isArray(metaRaw)) Object.assign(metaIndex, metaRaw);
  }

  const markedKeys = new Set<string>();
  if (markData && typeof markData === "object") {
    const markedList = markData.data || markData.list || [];
    if (Array.isArray(markedList)) {
      for (const item of markedList) {
        if (item && typeof item === "object") markedKeys.add(String(item.exerciseId ?? item.key ?? ""));
        else if (typeof item === "string") markedKeys.add(item);
      }
    }
  }

  const merged: any[] = [];
  for (const ex of exercises) {
    const eid = String(ex.globalId ?? ex.exerciseId ?? ex.id ?? ex.key ?? "");
    const metaInfo = metaIndex[eid] && typeof metaIndex[eid] === "object" ? metaIndex[eid] : {};
    const ua = userAnswers[eid] && typeof userAnswers[eid] === "object" ? userAnswers[eid] : {};

    const options = extractOptions(ex);
    const correctAnswer = extractCorrectAnswer(ex);
    let userAnswerRaw = ua.answer ?? "";
    if (userAnswerRaw && typeof userAnswerRaw === "object") userAnswerRaw = String(userAnswerRaw.choice ?? "");
    const yourAnswer = normalizeAnswerIndex(userAnswerRaw);

    const question: Record<string, any> = {
      key: eid,
      id: ex.id ?? ex.exerciseId ?? "",
      content: ex.content || "",
      options,
      correct_answer: normalizeAnswerIndex(correctAnswer),
      solution: ex.solution || "",
      keypoints: ex.keypoints || ex.keyPoints || [],
      source: ex.source || "",
      your_answer: yourAnswer,
      time_spent_sec: ua.time,
      status: Number(ua.status ?? 0) || 0,
      score_rate: Number(ua.scoreRate ?? 0) || 0,
      global_correct_ratio: metaInfo.correctRatio ?? metaInfo.global_correct_ratio ?? null,
      global_total_count: metaInfo.totalCount ?? metaInfo.global_total_count ?? null,
      user_marked: markedKeys.has(eid),
    };

    if (question.global_correct_ratio != null) {
      const v = Number(question.global_correct_ratio);
      question.global_correct_ratio = Number.isNaN(v) ? null : v;
    }
    if (question.time_spent_sec != null) {
      const v = Number(question.time_spent_sec);
      question.time_spent_sec = Number.isNaN(v) ? null : v;
    }

    let materialKeys = ex.materialKeys || [];
    if (!materialKeys.length) materialKeys = cardMaterials[eid] || [];
    if (materialKeys.length) question.materialKeys = materialKeys;

    merged.push(question);
  }

  return [merged, materials];
}

function makeReportPath(examKey: string): string {
  return `rp_${Date.now()}_${examKey.replace(/[^\w]/g, "_")}_${Math.random().toString(36).slice(2, 7)}`;
}

// 获取粉笔练习历史列表（手机上直接点选模考，不用再去电脑上复制 Exam Key）
// 注意：该接口不接受 limit / cursor / noCacheTag，传了会返回「参数不合法」；
// 行测需带 categoryId=1，返回字段为 sheetName / questionCount。
export async function fetchExamHistory(): Promise<any[]> {
  const cfg = loadConfig();
  if (!cfg.cookie) throw new Error("未配置粉笔 Cookie，请先在设置页配置或登录");
  const routecs = cfg.routecs || "xingce";
  const extra: Record<string, string> = {};
  if (routecs === "xingce") extra.categoryId = "1";
  const data = await httpGetJson(`${API_BASE}/exercise/getExerciseBriefHistory`, {
    params: fenbiParams(extra, routecs),
    headers: fenbiHeaders(),
    timeoutMs: 20000,
  });
  if (!data) throw new Error("获取历史模考失败：网络异常或 Cookie 已过期，请重新登录获取 Cookie");
  if (data.code != null && data.code !== 1) {
    throw new Error(`获取历史模考失败：${data.msg || "接口返回异常"}`);
  }
  const raw = data?.data?.historyItems || data?.historyItems || [];
  const items = Array.isArray(raw) ? raw : [];
  return items
    .map((it: any) => ({
      key: String(it.exerciseKey || it.key || ""),
      name: String(it.sheetName || it.exerciseName || it.name || it.miniTitle || it.title || ""),
      time: Number(it.updatedTime || it.updateTime || it.createTime || 0),
      total: Number(it.questionCount || it.totalCount || it.totalNum || 0),
      status: it.status === undefined || it.status === null ? 1 : Number(it.status),
    }))
    .filter((x) => x.key && x.status === 1);
}

export async function fetchAndAnalyze(examInput: string, db: KnowledgeDB): Promise<Record<string, any>> {
  try {
    const cookie = loadConfig().cookie;
    if (!cookie) return { success: false, error: "未配置粉笔 Cookie，请在设置页填写" };

    let examKey: string, routecs = "xingce";
    if (examInput.includes("fenbi.com") || examInput.includes("spa.fenbi")) {
      [examKey, routecs] = extractExamKeyFromUrl(examInput);
    } else {
      examKey = examInput.trim();
    }
    if (!examKey) return { success: false, error: "无法解析试卷 Key" };

    // 同一份试卷只允许入库一次（按 examKey 去重）
    const existing = db.getExamByKey(examKey);
    if (existing) {
      return {
        success: false,
        duplicate: true,
        existing_id: existing.id,
        exam_name: existing.exam_name,
        error: "这场模考已经抓取过了，无需重复抓取",
      };
    }

    const [solutionKey, userAnswers] = await getSolutionKey(examKey, routecs);
    const apiResults = await fetchAllData(examKey, solutionKey, routecs);
    const [questions, materials] = mergeData(apiResults, userAnswers);
    if (!questions.length) return { success: false, error: "合并后无题目数据" };

    const staticData = apiResults.static_solution || {};
    const examName = typeof staticData === "object" ? staticData.name || "" : "";

    const reportPath = makeReportPath(examKey);
    const examDate = new Date().toISOString().slice(0, 10);
    db.saveReportData(reportPath, { exam_date: examDate, exam_name: examName, questions, materials });

    const result = processReportForInit(reportPath, db, examKey);
    await db.persist();

    const total = questions.length;
    const correct = questions.filter((q) => q.status === 1).length;
    return {
      success: !!result.success,
      report_path: reportPath,
      exam_name: examName,
      exam_date: examDate,
      total_q: total,
      correct_q: correct,
      error: result.error || "",
    };
  } catch (e: any) {
    return { success: false, error: e?.message || String(e) };
  }
}

export async function fetchShenlunData(
  examInput: string,
  db: KnowledgeDB,
  paperId = "",
  checkId = "",
): Promise<Record<string, any>> {
  try {
    const cookie = loadConfig().cookie;
    if (!cookie) return { success: false, error: "未配置粉笔 Cookie" };

    let examKey: string, routecs = "shenlun";
    if (examInput.includes("fenbi.com") || examInput.includes("spa.fenbi")) {
      [examKey, routecs] = extractExamKeyFromUrl(examInput, "shenlun");
      // 链接可能是 ?paperId=...&checkId=... 或在 hash 里，自动解析
      paperId = paperId || readUrlParam(examInput, "paperId");
      checkId = checkId || readUrlParam(examInput, "checkId");
    } else {
      examKey = examInput.trim();
    }
    if (!examKey) return { success: false, error: "无法解析申论 examKey，请粘贴完整试卷链接或 Exam Key" };

    const headers = fenbiHeaders();
    const url1 = `${API_BASE}/exercise/getPaperSolution`;
    const params = fenbiParams({ key: examKey, format: "html", paperId, checkId }, routecs);
    const paperData = await httpGetJson(url1, { params, headers, timeoutMs: 30000 });
    if (!paperData) {
      return { success: false, error: "获取申论试卷失败：请确认链接完整（含 examKey / paperId / checkId）且 Cookie 有效" };
    }
    if (paperData.code != null && paperData.code !== 1) {
      return { success: false, error: `获取申论试卷失败：${paperData.msg || "接口返回异常"}` };
    }
    const paper = paperData?.data || {};
    if (!paper || Object.keys(paper).length === 0) return { success: false, error: "getPaperSolution 返回空数据" };

    const examName = paper.name || "未知申论试卷";
    let staticUrl = "";
    if (paper.staticUrl && typeof paper.staticUrl === "object") {
      const urls = paper.staticUrl.urls || [];
      staticUrl = urls[0] || "";
    }
    if (!staticUrl) return { success: false, error: "未找到 CDN 地址" };

    const cdnData = await httpGetJson(staticUrl, { headers, timeoutMs: 30000 });
    if (!cdnData) return { success: false, error: "CDN 数据获取失败" };
    const rawMaterials = cdnData.materials || [];
    const solutions = cdnData.solutions || [];

    const examDate = new Date().toISOString().slice(0, 10);
    const examId = db.insertShenlunExam(examName, examDate);

    for (let mi = 0; mi < rawMaterials.length; mi++) {
      const m = rawMaterials[mi];
      db.insertShenlunMaterial(examId, mi + 1, m.content || "", m.id || 0);
    }

    const savedQs: any[] = [];
    for (let qi = 0; qi < solutions.length; qi++) {
      const s = solutions[qi];
      const acc = (s.accessories && s.accessories[0]) || {};
      const solAcc = s.solutionAccessories || [];
      let reference = "";
      for (const sa of solAcc) if (sa.label === "reference") { reference = sa.content || ""; break; }

      const contentText = s.content || "";
      const titleText = acc.title || "";
      const combined = titleText + contentText;
      let questionType: string;
      if (combined.includes("文章") || combined.includes("议论文") || combined.includes("写一篇")) questionType = "文章写作";
      else if (combined.includes("拟写") || combined.includes("讲话稿") || combined.includes("发言稿") || combined.includes("提纲") || combined.includes("推荐材料") || combined.includes("工作总结") || combined.includes("公开信")) questionType = "贯彻执行";
      else if (combined.includes("对策") || combined.includes("建议") || combined.includes("办法") || combined.includes("措施")) questionType = "提出对策";
      else if (combined.includes("分析") || combined.includes("理解") || combined.includes("解释") || combined.includes("认识") || combined.includes("看法")) questionType = "综合分析";
      else questionType = "归纳概括";

      const matIndexes = acc.materialIndexes || [];
      const matIndexesStr = matIndexes.length ? JSON.stringify(matIndexes) : "";
      const score = Number(acc.score || 0) || 0;
      const wordCount = acc.wordCount || "";
      const wordLimit = wordCount ? `不超过${wordCount}字` : "不限";

      const qid = db.insertShenlunQuestion(examId, qi + 1, `第${qi + 1}题`, questionType, s.content || "", score, wordLimit, examName, reference, matIndexesStr);
      savedQs.push({ id: qid, content: s.content || "", type: questionType, score, word_limit: wordCount || "不限", reference: reference.slice(0, 500) });
    }

    await db.persist();
    return { success: true, saved_id: examId, exam_name: examName, materials: rawMaterials.length, questions: savedQs };
  } catch (e: any) {
    return { success: false, error: e?.message || String(e) };
  }
}
