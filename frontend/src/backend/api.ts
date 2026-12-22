// 本地 API 路由 —— 替代原 FastAPI 后端，映射前端所有接口调用

import { getKnowledgeDB, type KnowledgeDB } from "./db";
import { classifyModule, classifyQuestionType, detectPersistentWeakPoints, diagnoseReportErrors } from "./analysis";
import { fetchAndAnalyze, fetchShenlunData, fetchExamHistory } from "./fetch";
import { chatWithContext, evaluateShenlunAnswer } from "./llm";
import { saveConfig } from "./config";

// ── 聊天历史（存 localStorage）──
const CHAT_KEY = "fenbi_chat_history_v1";

function loadChatData(): any {
  try {
    const raw = localStorage.getItem(CHAT_KEY);
    if (raw) {
      const data = JSON.parse(raw);
      if (Array.isArray(data)) {
        return { conversations: [{ id: `conv_${Date.now()}`, name: "旧对话", messages: data }] };
      }
      return data;
    }
  } catch {
    /* ignore */
  }
  return { conversations: [] };
}

function saveChatData(data: any): void {
  localStorage.setItem(CHAT_KEY, JSON.stringify(data));
}

function currentConv(data: any): any {
  const convs = data.conversations || [];
  if (!convs.length) {
    const conv = { id: `conv_${Date.now()}`, name: "行测复盘", messages: [], active: true };
    data.conversations = [conv];
    return conv;
  }
  const active = convs.find((c: any) => c.active) || convs[convs.length - 1];
  active.active = true;
  return active;
}

function extractQnum(source: string): number {
  const m = (source || "").match(/第(\d+)题/);
  return m ? Number(m[1]) : 9999;
}

// ── 各端点实现 ──

async function listExams(db: KnowledgeDB): Promise<any[]> {
  return db.getExamRecords().map((e) => ({
    id: e.id,
    name: e.exam_name,
    date: e.exam_date,
    total: e.total_questions,
    correct: e.correct_questions,
    time_sec: e.total_time_sec,
    path: e.report_path,
    key: e.exam_key || "",
    type: e.exam_type || "行测/职测",
  }));
}

async function getExamDetail(db: KnowledgeDB, examId: number): Promise<any> {
  const exams = db.getExamRecords();
  const exam = exams.find((e) => e.id === examId);
  if (!exam) return { error: "not found" };

  const questions = db.getQuestionsByReport(exam.report_path);
  questions.sort((a, b) => extractQnum(a.source) - extractQnum(b.source));

  let materials: any[] = [];
  const payload = db.loadReportData(exam.report_path);
  if (payload && typeof payload === "object") {
    materials = (payload.materials || []).map((m: any) => ({
      id: m.id ?? 0,
      globalId: m.globalId ?? m.id ?? "",
      content: m.content || "",
    }));
    const rawList = payload.questions || [];
    const qMap: Record<string, any> = {};
    for (const q of rawList) if (q && typeof q === "object") qMap[q.key || ""] = q;

    const examType = exam.exam_type || "行测/职测";
    for (let qi = 0; qi < questions.length; qi++) {
      const q = questions[qi];
      q.key = q.question_key || "";
      const rq = qMap[q.question_key] || {};
      q.materialKeys = rq.materialKeys || [];
      q.raw_content = rq.content || "";
      let opts = rq.options || [];
      if (!opts.length && (rq.accessories || []).length) opts = rq.accessories[0]?.options || [];
      q.raw_options = opts;
      const kpNames = (rq.keypoints || []).map((k: any) => k.name || "");
      const modMap = kpNames.length ? classifyModule([...new Set(kpNames)], examType) : {};
      const mod = Object.keys(modMap)[0] || "未归类";
      q.module = mod;
      q.question_type = classifyQuestionType(kpNames[0] || "", mod);
      q.index = qi + 1;
      q.status = rq.status ?? 0;
      q._qnum = extractQnum(q.source);
    }
  }

  return {
    id: exam.id,
    name: exam.exam_name,
    date: exam.exam_date,
    type: exam.exam_type || "行测/职测",
    total: exam.total_questions,
    correct: exam.correct_questions,
    time_sec: exam.total_time_sec,
    accuracy: exam.total_questions ? exam.correct_questions / exam.total_questions : 0,
    summary: exam.exam_summary || "",
    materials,
    questions: questions.map((q) => ({ ...q, key: q.question_key || q.key || "", global_ratio: q.global_correct_ratio ?? 0 })),
  };
}

// listDiagnoses：返回某场模考的待确认诊断；?style=simple|detail 可按整体分析风格筛选（不传返回全部）
async function listDiagnoses(db: KnowledgeDB, examId: number | null, style: string | null = null): Promise<any[]> {
  let rp: string | null = null;
  if (examId) {
    const exams = db.getExamRecords();
    const exam = exams.find((e) => e.id === examId);
    rp = exam ? exam.report_path : null;
  }
  let pending = db.getPendingDiagnoses(rp);
  // 参数 style=detail|simple 可按风格筛选；不传返回全部
  if (style === "detail" || style === "simple") {
    pending = pending.filter((p: any) => (p.style || "detail") === style);
  }
  return pending.map((p: any) => {
    const qa = db.getQuestionByKey(p.question_key);
    return {
      id: p.id,
      question_key: p.question_key,
      confidence: p.confidence,
      specific_error: p.specific_error || "",
      countermeasure: p.countermeasure || "",
      explanation: p.explanation,
      style: p.style || "detail",
      source: qa?.source || "",
      your_answer: qa?.your_answer || "",
      correct_answer: qa?.correct_answer || "",
    };
  });
}

async function wrongBank(db: KnowledgeDB, module: string, count: number, shuffle: boolean): Promise<any[]> {
  const allWrong: any[] = [];
  const exams = db.getExamRecords();
  for (const exam of exams) {
    const payload = db.loadReportData(exam.report_path);
    if (!payload) continue;
    const qs = Array.isArray(payload) ? payload : payload.questions || [];
    for (const q of qs) {
      if (!q || typeof q !== "object" || q.status !== -1) continue;
      const names = (q.keypoints || []).map((k: any) => k.name || "");
      const mm = names.length ? classifyModule([...new Set(names)]) : {};
      const mod = Object.keys(mm)[0] || "其他";
      const qa = db.getQuestionByKey(q.key || "");
      allWrong.push({
        key: q.key,
        source: q.source || "",
        content: q.content || "",
        options: q.options || [],
        your_answer: qa?.your_answer ?? q.your_answer ?? "",
        correct_answer: qa?.correct_answer ?? q.correct_answer ?? "",
        module: mod,
        time_sec: q.time_spent_sec || 0,
        exam_name: exam.exam_name,
        exam_date: exam.exam_date,
      });
    }
  }
  if (module !== "全部") {
    for (let i = allWrong.length - 1; i >= 0; i--) if (allWrong[i].module !== module) allWrong.splice(i, 1);
  }
  if (shuffle) {
    for (let i = allWrong.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [allWrong[i], allWrong[j]] = [allWrong[j], allWrong[i]];
    }
  }
  return allWrong.slice(0, count);
}

async function examTrend(db: KnowledgeDB): Promise<any[]> {
  const exams = db.getExamRecords();
  const sorted = [...exams].sort((a, b) => (a.exam_date || "").localeCompare(b.exam_date || ""));
  const trend: any[] = [];
  for (const exam of sorted) {
    const rp = exam.report_path || "";
    const qs = db.getQuestionsByReport(rp);
    const payload = db.loadReportData(rp);
    const rawQs = Array.isArray(payload) ? payload : payload?.questions || [];
    const qMap: Record<string, any> = {};
    for (const q of rawQs) if (q && typeof q === "object") qMap[q.key || ""] = q;

    const modAcc: Record<string, any> = { date: exam.exam_date || "", name: (exam.exam_name || "").slice(0, 12) };
    const modCounts: Record<string, [number, number]> = {};
    for (const qa of qs) {
      const rq = qMap[qa.question_key || ""] || {};
      const names = (rq.keypoints || []).map((k: any) => k.name || "");
      const et = exam.exam_type || "行测/职测";
      const mm = names.length ? classifyModule([...new Set(names)], et) : {};
      const mod = Object.keys(mm)[0] || "未归类";
      if (!modCounts[mod]) modCounts[mod] = [0, 0];
      modCounts[mod][0] += 1;
      if (qa.is_correct) modCounts[mod][1] += 1;
    }
    for (const [mod, [t, c]] of Object.entries(modCounts)) {
      if (t >= 3) modAcc[mod] = Math.round((c / t) * 1000) / 10;
    }
    trend.push(modAcc);
  }
  return trend.filter((t) => Object.keys(t).length > 2);
}

async function examsCompare(db: KnowledgeDB, a: number, b: number): Promise<any> {
  const exams = db.getExamRecords();
  const e1 = exams.find((e) => e.id === a);
  const e2 = exams.find((e) => e.id === b);
  if (!e1 || !e2) return { error: "exam not found" };
  const t1 = e1.exam_type || "行测/职测";
  const t2 = e2.exam_type || "行测/职测";
  if (t1 !== t2) return { error: `不能跨考试类型比较：${t1} vs ${t2}` };

  const modAcc = (exam: any): Record<string, number> => {
    const payload = db.loadReportData(exam.report_path);
    if (!payload) return {};
    const qs = Array.isArray(payload) ? payload : payload.questions || [];
    const mods: Record<string, [number, number]> = {};
    for (const q of qs) {
      if (!q || typeof q !== "object") continue;
      const names = (q.keypoints || []).map((k: any) => k.name || "");
      if (!names.length) continue;
      const mm = classifyModule([...new Set(names)], exam.exam_type);
      const mod = Object.keys(mm)[0] || "未归类";
      if (!mods[mod]) mods[mod] = [0, 0];
      mods[mod][0] += 1;
      if (q.status === 1) mods[mod][1] += 1;
    }
    const out: Record<string, number> = {};
    for (const [m, [c0, c1]] of Object.entries(mods)) if (c0 > 0) out[m] = c1 / c0;
    return out;
  };

  const a1 = modAcc(e1);
  const a2 = modAcc(e2);
  const allMods = [...new Set([...Object.keys(a1), ...Object.keys(a2)])].sort();
  return {
    exam_a: e1.exam_name,
    exam_b: e2.exam_name,
    type_a: t1,
    type_b: t2,
    modules: allMods.map((m) => ({
      module: m,
      acc_a: a1[m] || 0,
      acc_b: a2[m] || 0,
      delta: (a2[m] || 0) - (a1[m] || 0),
    })),
  };
}

// ── 主分发 ──

export async function dispatch(method: string, url: string, params?: Record<string, any>, body?: any): Promise<any> {
  const db = await getKnowledgeDB();
  const path = url.split("?")[0];

  // GET
  if (method === "GET") {
    if (path === "/health") return { status: "ok" };
    if (path === "/exams") return listExams(db);
    if (path === "/diagnoses") return listDiagnoses(db, params?.exam_id ?? null, params?.style ?? null);
    if (path === "/modules/summary") return db.getModulesSummary();
    if (path === "/wrong-bank") return wrongBank(db, params?.module ?? "全部", Number(params?.count ?? 10), params?.shuffle !== false && params?.shuffle !== "false");
    if (path === "/insights/exam-trend") return examTrend(db);
    if (path === "/insights/contradiction") {
      const force = params?.force === "1" || params?.force === 1 || params?.force === true;
      const mod = await import("./analysis");
      return mod.generateContradictionAnalysis(db, force);
    }
    if (path === "/insights/exams-compare") return examsCompare(db, Number(params?.a), Number(params?.b));
    if (path === "/insights/persistent-weak") return detectPersistentWeakPoints(db);
    if (path === "/notes") return db.getAllNotes();
    if (path === "/links") return loadLinks();
    if (path === "/exams/history") {
      try { return await fetchExamHistory(); } catch (e: any) { throw new Error(e?.message || String(e)); }
    }
    if (path === "/shenlun/exams") return db.listShenlunExams();
    if (path === "/shenlun/phrases") return db.listShenlunPhrases(params?.category ?? "全部");
    if (path === "/chat/conversations") return listConversations();

    let m = path.match(/^\/exams\/(\d+)$/);
    if (m) return getExamDetail(db, Number(m[1]));

    m = path.match(/^\/shenlun\/exams\/(\d+)$/);
    if (m) {
      const { questions, materials } = db.getShenlunExam(Number(m[1]));
      const answers: Record<string, string> = {};
      for (const q of questions) {
        q._material_idxs = q.material_indexes ? safeJson(q.material_indexes) : [];
        // 回填最近一次保存的作答
        const saved = db.getShenlunAnswers(q.id);
        if (saved.length) answers[String(q.id)] = saved[0].answer_text || "";
      }
      return { questions, materials, answers };
    }
    m = path.match(/^\/questions\/([^/]+)\/raw$/);
    if (m) return getQuestionRaw(db, decodeURIComponent(m[1]));
    return { error: "not found" };
  }

  // POST
  if (method === "POST") {
    if (path === "/exams/fetch") {
      if (body?.cookie) saveConfig({ cookie: body.cookie });
      return fetchAndAnalyze(body?.input || "", db);
    }
    if (path === "/diagnoses") return { ok: true };
    if (path === "/notes") {
      const id = db.upsertNote(null, body?.title || "", body?.content || "");
      await db.persist();
      return { id };
    }
    if (path === "/links") return addLink(body);
    if (path === "/shenlun/fetch") return fetchShenlunData(body?.exam_input || "", db, body?.paper_id || "", body?.check_id || "");
    if (path === "/shenlun/answers") {
      db.saveShenlunAnswer(body?.question_id, body?.answer_text || "");
      await db.persist();
      return { ok: true };
    }
    if (path === "/shenlun/evaluate") {
      return evaluateShenlunAnswer({
        question: body?.question || "",
        answer: body?.answer || "",
        materials: body?.materials || "",
        question_type: body?.question_type || "",
        score: body?.score || "",
        word_limit: body?.word_limit || "",
      });
    }
    if (path === "/shenlun/phrases") {
      db.saveShenlunPhrase(body?.content || "", body?.tag || "", body?.category || "金句");
      await db.persist();
      return { ok: true };
    }
    if (path === "/chat/conversations") return createConversation(body?.name);
    if (path === "/chat/send") return sendChat(db, body?.query || "");

    let m = path.match(/^\/diagnoses\/(\d+)\/confirm$/);
    if (m) {
      db.confirmDiagnosis(Number(m[1]));
      await db.persist();
      return { ok: true };
    }
    m = path.match(/^\/diagnose\/(\d+)\/cancel$/);
    if (m) return { ok: true, msg: "已取消" };
    m = path.match(/^\/chat\/conversations\/([^/]+)\/activate$/);
    if (m) return activateConversation(decodeURIComponent(m[1]));
    return { error: "not found" };
  }

  // PUT
  if (method === "PUT") {
    let m = path.match(/^\/questions\/([^/]+)$/);
    if (m) {
      if (body?.user_note !== undefined) {
        db.updateQuestionField(decodeURIComponent(m[1]), "user_note", body.user_note);
        await db.persist();
      }
      return { ok: true };
    }
    return { error: "not found" };
  }

  // DELETE
  if (method === "DELETE") {
    let m = path.match(/^\/exams\/(\d+)$/);
    if (m) {
      db.deleteExam(Number(m[1]));
      await db.persist();
      return { ok: true };
    }
    m = path.match(/^\/notes\/(\d+)$/);
    if (m) {
      db.deleteNote(Number(m[1]));
      await db.persist();
      return { ok: true };
    }
    m = path.match(/^\/links\/(\d+)$/);
    if (m) return deleteLink(Number(m[1]));
    m = path.match(/^\/shenlun\/phrases\/(\d+)$/);
    if (m) {
      db.deleteShenlunPhrase(Number(m[1]));
      await db.persist();
      return { ok: true };
    }
    m = path.match(/^\/chat\/conversations\/([^/]+)$/);
    if (m) return deleteConversation(decodeURIComponent(m[1]));
    return { error: "not found" };
  }

  return { error: "not found" };
}

// ── 笔记链接（存 localStorage）──
const LINKS_KEY = "fenbi_links_v1";

function loadLinks(): any[] {
  try {
    const raw = localStorage.getItem(LINKS_KEY);
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}
function saveLinks(links: any[]): void {
  localStorage.setItem(LINKS_KEY, JSON.stringify(links));
}
function addLink(body: any): { ok: boolean } {
  const links = loadLinks();
  links.push({ name: body?.name || "", url: body?.url || "", desc: body?.desc || "" });
  saveLinks(links);
  return { ok: true };
}
function deleteLink(idx: number): { ok: boolean } {
  const links = loadLinks();
  if (idx >= 0 && idx < links.length) {
    links.splice(idx, 1);
    saveLinks(links);
  }
  return { ok: true };
}

// ── 聊天会话 ──
function listConversations(): any[] {
  const data = loadChatData();
  return (data.conversations || []).map((c: any) => ({
    id: c.id, name: c.name, active: !!c.active, msg_count: (c.messages || []).length,
  }));
}
function createConversation(name: string): any {
  const data = loadChatData();
  for (const c of data.conversations || []) c.active = false;
  const conv = { id: `conv_${Date.now()}`, name: name || "新对话", messages: [], active: true };
  data.conversations = data.conversations || [];
  data.conversations.push(conv);
  saveChatData(data);
  return conv;
}
function activateConversation(convId: string): any {
  const data = loadChatData();
  let conv: any = null;
  for (const c of data.conversations || []) {
    c.active = c.id === convId;
    if (c.active) conv = c;
  }
  saveChatData(data);
  return { ok: true, messages: conv?.messages || [] };
}
function deleteConversation(convId: string): { ok: boolean } {
  const data = loadChatData();
  data.conversations = (data.conversations || []).filter((c: any) => c.id !== convId);
  if (data.conversations.length) data.conversations[data.conversations.length - 1].active = true;
  saveChatData(data);
  return { ok: true };
}

async function sendChat(db: KnowledgeDB, query: string): Promise<any> {
  const data = loadChatData();
  const conv = currentConv(data);
  conv.messages = conv.messages || [];
  conv.messages.push({ role: "user", content: query });

  const dbCtx = db.getDbContextForChat();
  let response: string;
  try {
    response = await chatWithContext(query, dbCtx, conv.messages.slice(0, -1));
  } catch (e: any) {
    response = `AI 暂时不可用：${e?.message || e}`;
  }
  conv.messages.push({ role: "assistant", content: response });
  saveChatData(data);
  return { reply: response, messages: conv.messages };
}

function getQuestionRaw(db: KnowledgeDB, questionKey: string): any {
  const exams = db.getExamRecords();
  for (const exam of exams) {
    const payload = db.loadReportData(exam.report_path);
    if (!payload) continue;
    const qs = Array.isArray(payload) ? payload : payload.questions || [];
    for (const q of qs) {
      if (!q || typeof q !== "object") continue;
      if (q.key === questionKey) {
        return {
          key: q.key, content: q.content || "", options: q.options || [],
          solution: q.solution || "", keypoints: q.keypoints || [],
          source: q.source || "", materialKeys: q.materialKeys || [],
        };
      }
    }
  }
  return { error: "not found" };
}

function safeJson(s: string): any[] {
  try {
    const v = JSON.parse(s);
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
}

// 供前端页面在加载后手动持久化（诊断完成后调用）
export async function flushDb(): Promise<void> {
  const db = await getKnowledgeDB();
  await db.persist();
}

// 诊断编排入口（替代原 SSE 流式接口）
// 整体分析风格（detail / simple）：只决定顶部整场模考整体分析的写法；单题解析始终原版详细诊断
export async function runDiagnose(
  examId: number,
  style: "detail" | "simple",
  onEvent: (e: Record<string, any>) => void,
  shouldCancel: () => boolean,
): Promise<void> {
  const diagStyle: "detail" | "simple" = style === "simple" ? "simple" : "detail";
  const db = await getKnowledgeDB();
  const exams = db.getExamRecords();
  const exam = exams.find((e) => e.id === examId);
  if (!exam) {
    onEvent({ status: "error", msg: "exam not found" });
    return;
  }
  onEvent({ status: "started", msg: "开始诊断...", style: diagStyle });
  await diagnoseReportErrors(db, exam.report_path, onEvent, shouldCancel, diagStyle);
  await db.persist();
}

