// KnowledgeDB —— 移植自 utils/db.py（SQLite 层）

import { getDb, dbAll, dbGet, dbRun, dbLastId, persistDb } from "./storage";
import { classifyModule, classifyQuestionType } from "./analysis";

let _instance: KnowledgeDB | null = null;

export async function getKnowledgeDB(): Promise<KnowledgeDB> {
  if (!_instance) {
    await getDb();
    _instance = new KnowledgeDB();
    _instance.initSchema();
    _instance.reclassifyKnowledgePoints();
    await persistDb();
  }
  return _instance;
}

// 从报告路径中还原 examKey：rp_<时间戳>_<examKey>_<5位随机串>
function parseExamKeyFromReportPath(reportPath: string): string {
  const m = String(reportPath || "").match(/^rp_\d+_(.+)_[a-z0-9]{5}$/);
  return m ? m[1] : "";
}

export class KnowledgeDB {
  initSchema(): void {
    dbRun(`
      CREATE TABLE IF NOT EXISTS knowledge_points (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        module TEXT NOT NULL,
        point_name TEXT NOT NULL,
        full_label TEXT UNIQUE NOT NULL,
        total_occurrences INTEGER DEFAULT 0,
        correct_count INTEGER DEFAULT 0,
        total_time_sec REAL DEFAULT 0.0,
        time_squared_sum REAL DEFAULT 0.0,
        error_type_distribution TEXT DEFAULT '{}',
        difficulty_distribution TEXT DEFAULT '{}',
        global_accuracy_sum REAL DEFAULT 0.0,
        global_accuracy_count INTEGER DEFAULT 0,
        last_seen_date TEXT,
        trend_data TEXT DEFAULT '[]',
        question_type TEXT DEFAULT ''
      )
    `);
    dbRun(`
      CREATE TABLE IF NOT EXISTS exam_records (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        report_path TEXT NOT NULL UNIQUE,
        exam_name TEXT,
        exam_date TEXT,
        total_questions INTEGER,
        correct_questions INTEGER,
        total_time_sec REAL,
        exam_type TEXT DEFAULT '行测/职测',
        exam_summary TEXT DEFAULT '',
        exam_key TEXT DEFAULT ''
      )
    `);
    dbRun(`
      CREATE TABLE IF NOT EXISTS question_analysis (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        report_key TEXT,
        question_key TEXT UNIQUE,
        is_correct INTEGER,
        time_spent_sec REAL,
        global_correct_ratio REAL,
        error_type TEXT,
        is_guessed_correct INTEGER DEFAULT 0,
        is_time_anomaly INTEGER DEFAULT 0,
        consecutive_error_group INTEGER,
        user_marked INTEGER DEFAULT 0,
        your_answer TEXT,
        correct_answer TEXT,
        difficulty TEXT,
        user_note TEXT DEFAULT '',
        source TEXT DEFAULT '',
        question_format TEXT DEFAULT '单选'
      )
    `);
    dbRun(`
      CREATE TABLE IF NOT EXISTS pending_diagnosis (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        question_key TEXT NOT NULL,
        report_path TEXT NOT NULL,
        error_type TEXT,
        confidence REAL,
        explanation TEXT,
        specific_error TEXT DEFAULT '',
        countermeasure TEXT DEFAULT '',
        style TEXT DEFAULT 'detail',
        is_confirmed INTEGER DEFAULT 0,
        created_at TEXT DEFAULT (datetime('now', 'localtime'))
      )
    `);
    dbRun(`
      CREATE TABLE IF NOT EXISTS notes (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        title TEXT DEFAULT '',
        content TEXT DEFAULT '',
        created_at TEXT DEFAULT (datetime('now', 'localtime')),
        updated_at TEXT DEFAULT (datetime('now', 'localtime'))
      )
    `);
    dbRun(`
      CREATE TABLE IF NOT EXISTS shenlun_exams (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        exam_name TEXT, exam_date TEXT,
        total_score INTEGER DEFAULT 100,
        created_at TEXT DEFAULT (datetime('now', 'localtime'))
      )
    `);
    dbRun(`
      CREATE TABLE IF NOT EXISTS shenlun_materials (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        exam_id INTEGER, sort_order INTEGER DEFAULT 0,
        content TEXT, source_label TEXT,
        fenbi_id INTEGER DEFAULT 0
      )
    `);
    dbRun(`
      CREATE TABLE IF NOT EXISTS shenlun_questions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        exam_id INTEGER, sort_order INTEGER DEFAULT 0,
        question_number TEXT, question_type TEXT,
        content TEXT, score INTEGER DEFAULT 15,
        word_limit TEXT DEFAULT '不限',
        exam_name TEXT, reference_answer TEXT DEFAULT '',
        material_indexes TEXT DEFAULT ''
      )
    `);
    dbRun(`
      CREATE TABLE IF NOT EXISTS shenlun_answers (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        question_id INTEGER, answer_text TEXT,
        created_at TEXT DEFAULT (datetime('now', 'localtime'))
      )
    `);
    dbRun(`
      CREATE TABLE IF NOT EXISTS shenlun_phrases (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        content TEXT, tag TEXT, category TEXT DEFAULT '金句',
        created_at TEXT DEFAULT (datetime('now', 'localtime'))
      )
    `);
    dbRun(`
      CREATE TABLE IF NOT EXISTS report_data (
        report_path TEXT PRIMARY KEY,
        data TEXT
      )
    `);

    // 迁移：老库的 exam_records 没有 exam_key 列，补上并从 report_path 回填
    const cols = dbAll("PRAGMA table_info(exam_records)").map((c: any) => String(c.name));
    if (!cols.includes("exam_key")) {
      dbRun("ALTER TABLE exam_records ADD COLUMN exam_key TEXT DEFAULT ''");
    }
    // 迁移：老库 pending_diagnosis 没有 style 列（简洁版 / 详细版标识：simple / detail；单题诊断内容两版相同，只标记整体分析风格），补上默认 detail
    const diagCols = dbAll("PRAGMA table_info(pending_diagnosis)").map((c: any) => String(c.name));
    if (!diagCols.includes("style")) {
      dbRun("ALTER TABLE pending_diagnosis ADD COLUMN style TEXT DEFAULT 'detail'");
    }
    dbRun("CREATE INDEX IF NOT EXISTS idx_exam_records_exam_key ON exam_records(exam_key)");
    const legacy = dbAll("SELECT id, report_path FROM exam_records WHERE exam_key IS NULL OR exam_key = ''");
    for (const r of legacy) {
      const key = parseExamKeyFromReportPath(r.report_path || "");
      if (key) dbRun("UPDATE exam_records SET exam_key = ? WHERE id = ?", [key, r.id]);
    }
  }

  // 历史数据里已经写入「未归类」的知识点，按最新关键词表重新归类
  reclassifyKnowledgePoints(): void {
    const rows = dbAll("SELECT id, point_name, module, question_type FROM knowledge_points");
    for (const row of rows) {
      const name = String(row.point_name || "");
      if (!name) continue;
      let module = String(row.module || "");
      let qtype = String(row.question_type || "");
      if (module === "未归类" || module === "") {
        const mapped = classifyModule([name], null);
        const mods = Object.keys(mapped);
        if (mods.length && mods[0] !== "未归类") module = mods[0];
      }
      if (module !== "未归类" && (qtype === "未归类" || qtype === "")) {
        const t = classifyQuestionType(name, module);
        if (t && t !== "未归类") qtype = t;
      }
      if (module !== row.module || qtype !== row.question_type) {
        try {
          dbRun("UPDATE knowledge_points SET module = ?, full_label = ?, question_type = ? WHERE id = ?", [
            module,
            `${module}-${name}`,
            qtype,
            row.id,
          ]);
        } catch {
          // 极小概率与已存在的同名归类冲突，保底直接更新模块字段
          dbRun("UPDATE knowledge_points SET module = ?, question_type = ? WHERE id = ?", [module, qtype, row.id]);
        }
      }
    }
  }

  // ── 报告 JSON 存储（替代原文件系统读写）──
  saveReportData(reportPath: string, obj: unknown): void {
    dbRun("INSERT OR REPLACE INTO report_data (report_path, data) VALUES (?, ?)", [
      reportPath,
      JSON.stringify(obj),
    ]);
  }
  loadReportData(reportPath: string): any | null {
    const row = dbGet("SELECT data FROM report_data WHERE report_path = ?", [reportPath]);
    if (!row) return null;
    try {
      return JSON.parse(row.data);
    } catch {
      return null;
    }
  }

  // ── 知识点 ──
  upsertKnowledgePoint(
    module: string,
    pointName: string,
    isCorrect = false,
    timeSpent = 0.0,
    difficulty: string | null = null,
    globalAccuracy: number | null = null,
    examDate: string | null = null,
    questionType = "",
  ): void {
    const fullLabel = `${module}-${pointName}`;
    const row = dbGet("SELECT * FROM knowledge_points WHERE full_label = ?", [fullLabel]);
    const today = examDate || new Date().toISOString().slice(0, 10);

    if (!row) {
      const diffDist: Record<string, number> = {};
      if (difficulty) diffDist[difficulty] = 1;
      dbRun(
        `INSERT INTO knowledge_points
          (module, point_name, full_label, total_occurrences, correct_count,
           total_time_sec, time_squared_sum, difficulty_distribution,
           global_accuracy_sum, global_accuracy_count, last_seen_date, trend_data, question_type)
         VALUES (?, ?, ?, 1, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          module, pointName, fullLabel,
          isCorrect ? 1 : 0,
          timeSpent || 0.0,
          (timeSpent || 0.0) ** 2,
          JSON.stringify(diffDist),
          globalAccuracy !== null ? globalAccuracy : 0.0,
          globalAccuracy !== null ? 1 : 0,
          today,
          JSON.stringify([isCorrect ? 1 : 0]),
          questionType || "",
        ],
      );
    } else {
      const newTotal = (row.total_occurrences || 0) + 1;
      const newCorrect = (row.correct_count || 0) + (isCorrect ? 1 : 0);
      const newTime = (row.total_time_sec || 0.0) + (timeSpent || 0.0);
      const newTimeSq = (row.time_squared_sum || 0.0) + (timeSpent || 0.0) ** 2;

      let diffDist: Record<string, number> = {};
      try {
        diffDist = JSON.parse(row.difficulty_distribution || "{}");
      } catch {
        diffDist = {};
      }
      if (difficulty) diffDist[difficulty] = (diffDist[difficulty] || 0) + 1;

      if (globalAccuracy !== null) {
        dbRun(
          `UPDATE knowledge_points SET global_accuracy_sum = global_accuracy_sum + ?, global_accuracy_count = global_accuracy_count + 1 WHERE full_label = ?`,
          [globalAccuracy, fullLabel],
        );
      }

      let trend: number[] = [];
      try {
        trend = JSON.parse(row.trend_data || "[]");
      } catch {
        trend = [];
      }
      trend.push(isCorrect ? 1 : 0);
      if (trend.length > 10) trend = trend.slice(-10);

      dbRun(
        `UPDATE knowledge_points SET
          total_occurrences = ?, correct_count = ?,
          total_time_sec = ?, time_squared_sum = ?,
          difficulty_distribution = ?,
          last_seen_date = ?, trend_data = ?,
          question_type = CASE WHEN ? = '' THEN question_type ELSE ? END
         WHERE full_label = ?`,
        [
          newTotal, newCorrect, newTime, newTimeSq,
          JSON.stringify(diffDist),
          today, JSON.stringify(trend),
          questionType || "", questionType || "",
          fullLabel,
        ],
      );
    }
  }

  getKnowledgePoint(fullLabel: string): any | null {
    return dbGet("SELECT * FROM knowledge_points WHERE full_label = ?", [fullLabel]) || null;
  }

  getAllKnowledgePoints(): any[] {
    return dbAll("SELECT * FROM knowledge_points ORDER BY module, point_name");
  }

  getModulesSummary(): any[] {
    const rows = dbAll(`
      SELECT module, question_type,
        SUM(total_occurrences) as total_q,
        SUM(correct_count) as correct_q,
        SUM(total_time_sec) as total_time,
        COUNT(*) as point_count,
        AVG(CASE WHEN global_accuracy_count > 0 THEN global_accuracy_sum / global_accuracy_count ELSE NULL END) as avg_global_accuracy
      FROM knowledge_points
      GROUP BY module, question_type
      ORDER BY module, question_type
    `);
    for (const r of rows) {
      const total = r.total_q || 0;
      const correct = r.correct_q || 0;
      r.accuracy = total > 0 ? correct / total : 0.0;
      r.avg_time = total > 0 ? (r.total_time || 0.0) / total : 0.0;
    }
    return rows;
  }

  getWeakPoints(limit = 10, orderBy = "error_count"): any[] {
    const rows = dbAll(`
      SELECT full_label, module, question_type, point_name,
        total_occurrences, correct_count,
        (total_occurrences - correct_count) as error_count,
        CAST(correct_count AS REAL) / MAX(total_occurrences, 1) as accuracy,
        total_time_sec, error_type_distribution, trend_data
      FROM knowledge_points
      WHERE total_occurrences > 0
    `);
    if (orderBy === "accuracy") rows.sort((a, b) => a.accuracy - b.accuracy);
    else rows.sort((a, b) => b.error_count - a.error_count);
    return rows.slice(0, limit);
  }

  getTimeAnomalyPoints(limit = 5): any[] {
    const rows = dbAll(`
      SELECT full_label, module, point_name,
        total_occurrences, total_time_sec,
        CASE WHEN total_occurrences > 0 THEN total_time_sec / total_occurrences ELSE 0 END as avg_time
      FROM knowledge_points
      WHERE total_occurrences >= 3
    `);
    const allAvg = rows.reduce((s, r) => s + r.avg_time, 0) / Math.max(rows.length, 1);
    for (const r of rows) r.deviation_ratio = allAvg > 0 ? r.avg_time / allAvg : 1.0;
    rows.sort((a, b) => b.deviation_ratio - a.deviation_ratio);
    return rows.slice(0, limit);
  }

  getGlobalAccuracyGap(limit = 10): any[] {
    const rows = dbAll(`
      SELECT full_label, module, question_type, point_name,
        total_occurrences, correct_count,
        CAST(correct_count AS REAL) / MAX(total_occurrences, 1) as my_accuracy,
        CASE WHEN global_accuracy_count > 0 THEN global_accuracy_sum / global_accuracy_count ELSE NULL END as avg_global_accuracy
      FROM knowledge_points
      WHERE total_occurrences >= 2 AND global_accuracy_count > 0
    `);
    for (const r of rows) {
      r.gap = (r.avg_global_accuracy || 0) - (r.my_accuracy || 0);
    }
    rows.sort((a, b) => b.gap - a.gap);
    return rows.slice(0, limit);
  }

  getKpTrend(fullLabel: string): number[] {
    const kp = this.getKnowledgePoint(fullLabel);
    if (kp && kp.trend_data) {
      try {
        return JSON.parse(kp.trend_data);
      } catch {
        return [];
      }
    }
    return [];
  }

  // ── 模考记录 ──
  insertExamRecord(
    reportPath: string,
    examName: string | null = null,
    examDate: string | null = null,
    totalQuestions = 0,
    correctQuestions = 0,
    totalTimeSec = 0.0,
    examType = "行测/职测",
    examKey = "",
  ): number {
    dbRun(
      `INSERT INTO exam_records
        (report_path, exam_name, exam_date, total_questions, correct_questions, total_time_sec, exam_type, exam_key)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [reportPath, examName, examDate, totalQuestions, correctQuestions, totalTimeSec, examType, examKey],
    );
    return dbLastId();
  }

  saveExamSummary(reportPath: string, summary: string): void {
    dbRun("UPDATE exam_records SET exam_summary = ? WHERE report_path = ?", [summary, reportPath]);
  }

  getExamSummary(reportPath: string): string {
    const row = dbGet("SELECT exam_summary FROM exam_records WHERE report_path = ?", [reportPath]);
    return (row && row.exam_summary) || "";
  }

  getExamRecords(): any[] {
    return dbAll("SELECT * FROM exam_records ORDER BY exam_date DESC");
  }

  getExamByPath(reportPath: string): any | null {
    return dbGet("SELECT * FROM exam_records WHERE report_path = ?", [reportPath]) || null;
  }

  getExamByKey(examKey: string): any | null {
    if (!examKey) return null;
    return dbGet("SELECT * FROM exam_records WHERE exam_key = ? LIMIT 1", [examKey]) || null;
  }

  deleteExam(examId: number): void {
    const row = dbGet("SELECT report_path FROM exam_records WHERE id = ?", [examId]);
    if (!row) return;
    const rp = row.report_path;
    dbRun("DELETE FROM pending_diagnosis WHERE report_path = ?", [rp]);
    dbRun("DELETE FROM question_analysis WHERE report_key = ?", [rp]);
    dbRun("DELETE FROM exam_records WHERE id = ?", [examId]);
    dbRun("DELETE FROM report_data WHERE report_path = ?", [rp]);
  }

  resetAllExamData(): void {
    dbRun("DELETE FROM pending_diagnosis");
    dbRun("DELETE FROM question_analysis");
    dbRun("DELETE FROM knowledge_points");
    dbRun("DELETE FROM exam_records");
    dbRun("DELETE FROM report_data");
  }

  examExists(reportPath: string): boolean {
    const row = dbGet("SELECT COUNT(*) as c FROM exam_records WHERE report_path = ?", [reportPath]);
    return row ? row.c > 0 : false;
  }

  // ── 单题分析 ──
  upsertQuestionAnalysis(data: Record<string, any>): void {
    const qk = data.question_key || "";
    const exists = dbGet("SELECT id FROM question_analysis WHERE question_key = ?", [qk]);
    if (exists) {
      const updatable = [
        "error_type", "is_guessed_correct", "is_time_anomaly",
        "consecutive_error_group", "user_marked", "user_note", "source",
        "your_answer", "correct_answer", "global_correct_ratio",
        "time_spent_sec", "difficulty", "question_format",
      ];
      const sets: string[] = [];
      const values: any[] = [];
      for (const k of updatable) {
        if (k in data) {
          sets.push(`${k} = ?`);
          values.push(data[k]);
        }
      }
      if (sets.length) {
        values.push(qk);
        dbRun(`UPDATE question_analysis SET ${sets.join(", ")} WHERE question_key = ?`, values);
      }
    } else {
      const fields = [
        "report_key", "question_key", "is_correct", "time_spent_sec",
        "global_correct_ratio", "error_type", "is_guessed_correct",
        "is_time_anomaly", "consecutive_error_group", "user_marked",
        "your_answer", "correct_answer", "difficulty", "user_note", "source",
        "question_format",
      ];
      const values = fields.map((f) => (f in data ? data[f] : null));
      const placeholders = fields.map(() => "?").join(", ");
      dbRun(
        `INSERT INTO question_analysis (${fields.join(", ")}) VALUES (${placeholders})`,
        values,
      );
    }
  }

  getQuestionsByReport(reportPath: string): any[] {
    return dbAll("SELECT * FROM question_analysis WHERE report_key = ? ORDER BY id", [reportPath]);
  }

  getQuestionByKey(questionKey: string): any | null {
    return dbGet("SELECT * FROM question_analysis WHERE question_key = ?", [questionKey]) || null;
  }

  updateQuestionField(questionKey: string, field: string, value: any): void {
    // 白名单防注入（field 来自受控调用）
    const allowed = new Set(["user_note", "is_correct", "your_answer", "correct_answer", "source"]);
    if (!allowed.has(field)) return;
    dbRun(`UPDATE question_analysis SET ${field} = ? WHERE question_key = ?`, [value, questionKey]);
  }

  // ── 诊断 ──
  clearPendingDiagnoses(reportPath: string): void {
    dbRun("DELETE FROM pending_diagnosis WHERE report_path = ?", [reportPath]);
  }

  insertPendingDiagnosis(
    questionKey: string,
    reportPath: string,
    confidence: number,
    explanation: string,
    specificError = "",
    countermeasure = "",
    style = "detail",
  ): void {
    dbRun(
      `INSERT INTO pending_diagnosis
        (question_key, report_path, confidence, explanation, specific_error, countermeasure, style)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [questionKey, reportPath, confidence, explanation, specificError, countermeasure, style === "simple" ? "simple" : "detail"],
    );
  }

  getPendingDiagnoses(reportPath: string | null = null): any[] {
    if (reportPath) {
      return dbAll("SELECT * FROM pending_diagnosis WHERE report_path = ?", [reportPath]);
    }
    return dbAll("SELECT * FROM pending_diagnosis");
  }

  confirmDiagnosis(diagnosisId: number): void {
    const row = dbGet("SELECT * FROM pending_diagnosis WHERE id = ?", [diagnosisId]);
    if (!row) return;
    dbRun("UPDATE pending_diagnosis SET is_confirmed = 1 WHERE id = ?", [diagnosisId]);
  }

  // ── 笔记 ──
  getAllNotes(): any[] {
    return dbAll("SELECT * FROM notes ORDER BY created_at DESC");
  }

  upsertNote(noteId: number | null = null, title = "", content = ""): number {
    if (noteId) {
      dbRun("UPDATE notes SET title=?, content=?, updated_at=datetime('now','localtime') WHERE id=?", [
        title, content, noteId,
      ]);
      return noteId;
    }
    dbRun("INSERT INTO notes (title, content) VALUES (?, ?)", [title, content]);
    return dbLastId();
  }

  deleteNote(noteId: number): void {
    dbRun("DELETE FROM notes WHERE id=?", [noteId]);
  }

  // ── 统计 ──
  getGuessedCorrectCount(): number {
    const row = dbGet("SELECT COUNT(*) as c FROM question_analysis WHERE is_guessed_correct = 1");
    return row ? row.c : 0;
  }

  getDbContextForChat(): string {
    const modules = this.getModulesSummary();
    const guessed = this.getGuessedCorrectCount();
    const exams = this.getExamRecords();
    const lines: string[] = [`## 知识库统计摘要（共 ${exams.length} 次模考记录）\n`];
    lines.push("### 各模块正确率");
    for (const m of modules) {
      lines.push(
        `- ${m.module}：${m.total_q}题，正确率 ${(m.accuracy * 100).toFixed(1)}%，平均用时 ${m.avg_time.toFixed(1)}秒`,
      );
    }
    lines.push(`\n### 蒙对题总数：${guessed}`);
    lines.push("\n注意：分析时只使用模块正确率和用时数据。禁止列出任何错误类型标签、知识点名称、或其他分类标签。聚焦于整体表现和可操作建议。");
    return lines.join("\n");
  }

  // ── 申论 ──
  listShenlunExams(): any[] {
    return dbAll("SELECT id, exam_name, exam_date FROM shenlun_exams ORDER BY exam_date DESC");
  }
  getShenlunExam(examId: number): { questions: any[]; materials: any[] } {
    const questions = dbAll("SELECT * FROM shenlun_questions WHERE exam_id=? ORDER BY sort_order", [examId]);
    const materials = dbAll("SELECT * FROM shenlun_materials WHERE exam_id=? ORDER BY sort_order", [examId]);
    return { questions, materials };
  }
  insertShenlunExam(examName: string, examDate: string): number {
    dbRun("INSERT INTO shenlun_exams (exam_name, exam_date) VALUES (?, ?)", [examName, examDate]);
    return dbLastId();
  }
  insertShenlunMaterial(examId: number, sortOrder: number, content: string, fenbiId: number): void {
    dbRun("INSERT INTO shenlun_materials (exam_id, sort_order, content, fenbi_id) VALUES (?, ?, ?, ?)", [
      examId, sortOrder, content, fenbiId,
    ]);
  }
  insertShenlunQuestion(
    examId: number, sortOrder: number, questionNumber: string, questionType: string,
    content: string, score: number, wordLimit: string, examName: string,
    reference: string, materialIndexes: string,
  ): number {
    dbRun(
      `INSERT INTO shenlun_questions (exam_id, sort_order, question_number, question_type, content, score, word_limit, exam_name, reference_answer, material_indexes)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [examId, sortOrder, questionNumber, questionType, content, score, wordLimit, examName, reference, materialIndexes],
    );
    return dbLastId();
  }
  saveShenlunAnswer(questionId: number, answerText: string): void {
    dbRun("INSERT INTO shenlun_answers (question_id, answer_text) VALUES (?, ?)", [questionId, answerText]);
  }
  getShenlunAnswers(questionId: number): any[] {
    return dbAll("SELECT * FROM shenlun_answers WHERE question_id=? ORDER BY created_at DESC", [questionId]);
  }
  listShenlunPhrases(category = "全部"): any[] {
    if (category === "全部") return dbAll("SELECT * FROM shenlun_phrases ORDER BY id DESC LIMIT 30");
    return dbAll("SELECT * FROM shenlun_phrases WHERE category=? ORDER BY id DESC LIMIT 30", [category]);
  }
  saveShenlunPhrase(content: string, tag: string, category: string): void {
    dbRun("INSERT INTO shenlun_phrases (content, tag, category) VALUES (?, ?, ?)", [content, tag, category || "金句"]);
  }
  deleteShenlunPhrase(id: number): void {
    dbRun("DELETE FROM shenlun_phrases WHERE id=?", [id]);
  }

  async persist(): Promise<void> {
    await persistDb();
  }
}
