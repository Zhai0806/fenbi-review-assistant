// 统计与诊断逻辑 —— 移植自 utils/analysis.py

import { llmGenerate } from "./llm";
import type { KnowledgeDB } from "./db";

// ======================== 考试类型配置 ========================

const EXAM_TYPE_CONFIG: Record<string, { modules: string[]; name_patterns: string[] }> = {
  "行测/职测": {
    modules: ["政治理论", "常识判断", "言语理解与表达", "数量关系", "判断推理", "资料分析"],
    name_patterns: ["行测", "行政职业能力", "省考", "国考", "模考大赛", "公务员录用", "职业能力测试", "职测", "职业能力倾向测验", "事业单位联考"],
  },
  "公基": {
    modules: ["时事政治", "政治", "经济", "管理", "公文", "人文历史", "科技地理", "法律", "农业农村知识", "其他"],
    name_patterns: ["综合知识", "公基", "公共基础", "公共基础知识"],
  },
  "申论": { modules: ["归纳概括", "综合分析", "提出对策", "贯彻执行", "文章写作"], name_patterns: ["申论"] },
  "专业科目": { modules: [], name_patterns: ["专业科目", "财会", "计算机", "法律专业", "公安"] },
};

export function detectExamType(examName: string): string {
  for (const [examType, config] of Object.entries(EXAM_TYPE_CONFIG)) {
    for (const pat of config.name_patterns) {
      if (examName.includes(pat)) return examType;
    }
  }
  return "行测/职测";
}

export function detectQuestionFormat(q: any): string {
  const opts = q.options || [];
  const ca = String(q.correct_answer ?? "").trim();
  const nOpts = opts.length;
  if (nOpts === 0) {
    if (ca === "0" || ca === "1") return "判断";
    return "写作";
  }
  if (nOpts === 2) return "判断";
  if (ca.length > 1 || ca.includes(",")) return "多选";
  return "单选";
}

// ======================== 模块关键词 ========================

const XINGCE_MODULE_KEYWORDS: Record<string, string[]> = {
  "资料分析": ["增长率", "增长量", "比重", "倍数", "平均数", "年均增长", "综合分析", "综合资料", "综合材料", "基期", "现期", "同比", "环比", "拉动增长", "贡献率", "指数", "翻番", "百分点", "图表", "统计图", "折线图", "柱状图", "饼图", "统计表", "年均增速", "年均增长量", "混合增速", "间隔增速", "两期比重", "基期比重", "比重差", "比重变化", "比重问题", "倍数与翻番", "倍数与比值", "平均数的增长量", "平均数的增长率", "平均数问题", "容斥", "多部分", "拉动…增长", "进出口", "贸易", "进口", "出口", "文字资料", "简单加减", "加减计算", "简单计算", "现期比重", "直接找数", "找数", "排序类"],
  "数量关系": ["方程", "不定方程", "排列组合", "概率", "几何", "行程", "工程", "合作", "浓度", "牛吃草", "容斥", "抽屉", "数列", "最值", "利润", "年龄", "钟表", "植树", "方阵", "鸡兔", "盈亏", "日期", "周期", "余数", "等差数列", "等比数列", "分段计费", "空瓶换酒", "均值不等式", "三元", "极值", "约数", "倍数特性", "整除", "奇偶", "质合", "代入排除", "和差倍比", "完工", "给工", "给效率", "给具体", "统筹", "分堆", "平均速度", "相遇", "追及", "比值计算", "数学运算", "分段计算"],
  "言语理解与表达": ["言语", "阅读理解", "逻辑填空", "语句表达", "语序", "主旨", "意图", "细节", "标题", "衔接", "下文", "成语", "实词", "虚词", "混搭", "语境", "片段", "片段阅读", "篇章", "病句", "歧义", "修辞", "态度", "词语理解", "代词", "语句排序", "语句填空", "承接叙述", "道理启示", "关联词", "转折", "因果", "对策", "词的辨析", "感情色彩", "词义侧重", "搭配对象", "前后呼应", "主题词", "问法", "接语", "横线", "分述句", "语法", "框架题", "拆词", "首句", "确定尾句", "尾句"],
  "判断推理": ["判断", "图形", "定义", "类比", "逻辑", "图形推理", "定义判断", "类比推理", "逻辑判断", "翻译", "真假", "加强", "削弱", "前提", "归纳", "解释", "评价", "结构相似", "必然性", "可能性", "选言", "假言", "直言", "三段论", "论证", "平行结构", "位置类", "样式类", "数量类", "属性类", "重构类", "空间", "六面体", "三视图", "截面图", "立体拼合", "关联关系", "并列关系", "对应关系", "形象表达", "补充论据", "方式目的", "确定顺序", "拆桥", "日常结论", "属性规律", "对称", "黑白块", "集合", "捆绑", "位置规律", "平移", "主客体", "因果关系", "手段目的", "论证结构", "样式规律", "数量规律", "语义关系", "搭桥", "一真", "原因结果", "必要条件", "假设", "确定信息", "遍历", "加减同异", "黑白运算", "拆分", "特殊规律", "平面拼合", "拼合", "推理形式", "故事类", "语义", "组合排列"],
  "常识判断": ["常识", "历史", "地理", "科技", "生物", "化学", "物理", "医学", "农业", "航天", "文学", "文化", "艺术", "中国古代", "中国近代", "世界史", "省情", "天文", "气象", "节气", "民俗", "经济常识", "科技常识", "人文常识", "地理国情", "法律常识", "经济", "法律", "宪法", "刑法", "民法典", "民法", "行政法", "法规", "条例", "诉讼法", "劳动法", "宏观经济", "微观经济", "市场经济"],
  "政治理论": ["政治理论", "马克思主义", "新思想", "时事政治", "毛中特", "文件", "会议", "政策", "二十大", "十九大", "二十大报告", "十九届", "政府工作报告", "一号文件", "中央经济工作", "国家安全", "外交", "军事", "国防", "唯物", "史观", "辩证法", "重要会议", "重要文件", "重要事件", "建设", "政治建设", "经济建设", "社会建设", "文化建设", "生态建设", "资本主义", "社会主义制度", "资本无序扩张"],
};

const GONGJI_MODULE_KEYWORDS: Record<string, string[]> = {
  "时事政治": ["时政真题", "时政模拟题", "重要文件", "重要会议讲话", "重要事件", "时政"],
  "政治": ["马克思主义哲学", "毛泽东思想概论", "中国特色社会主义理论体系", "党的基本知识", "道德", "科学社会主义", "哲学", "毛概", "中特", "党史", "党建"],
  "经济": ["社会主义市场经济体制", "宏观经济", "微观经济", "市场经济", "经济体制"],
  "管理": ["行政管理", "公共管理"],
  "公文": ["公文", "公文的基本知识", "公文写作", "公文处理"],
  "人文历史": ["历史常识", "文学常识", "文化常识", "人文", "历史", "中国古代史", "中国近代史", "世界历史"],
  "科技地理": ["科技", "地理国情", "地理", "科技常识", "生物", "化学", "物理", "计算机基础知识"],
  "法律": ["法理学", "宪法", "刑法", "民法典", "知识产权", "行政法", "行政法与行政诉讼法", "经济法", "商法", "劳动法", "劳动法与社会保障法", "程序法", "诉讼法", "民法", "法规", "条例"],
  "农业农村知识": ["基层治理", "三农政策法规", "三农", "农业农村", "乡村振兴"],
  "其他": ["计算机基础知识"],
};

const QUESTION_TYPE_KEYWORDS: Record<string, Record<string, string[]>> = {
  "言语理解与表达": {
    "逻辑填空": ["实词填空", "成语填空", "混搭填空", "实词", "虚词", "成语", "前后呼应", "词的辨析", "感情色彩", "词义侧重", "程度轻重", "搭配对象", "关联词", "转折", "因果", "对策", "并列", "横线", "拆词", "逻辑填空"],
    "片段阅读": ["主题词", "细节判断", "标题填入", "分述句", "问法", "代词", "框架题", "态度", "词语理解", "主旨", "意图", "道理启示", "片段阅读"],
    "语句表达": ["接语", "语句填空", "语句表达", "语句排序", "确定首句", "确定顺序", "确定捆绑", "病句", "语法关系", "下文", "衔接", "确定尾句", "尾句"],
  },
  "判断推理": {
    "图形推理": ["属性规律", "黑白块", "空间类", "位置规律", "位置类", "特殊规律", "数量规律", "数量类", "样式规律", "样式类", "图形推理", "平移", "旋转", "对称", "遍历", "加减同异", "黑白运算", "六面体", "截面图", "三视图", "立体拼合", "平面拼合", "拼合", "重构类"],
    "定义判断": ["单定义", "多定义", "主客体", "定义判断", "故事类"],
    "类比推理": ["逻辑关系", "语义关系", "关联关系", "对应关系", "形象表达", "解释说明", "语法关系", "集合", "并列关系", "全同关系", "包容关系", "交叉关系", "因果关系", "方式目的", "手段目的", "类比推理", "语义-其他", "语义"],
    "逻辑判断": ["论证", "削弱", "加强", "前提", "论据", "论点", "拆桥", "搭桥", "日常结论", "集合推理", "真假推理", "真假", "一真", "解释", "评价", "归纳", "假设", "必要条件", "原因结果", "确定顺序", "确定信息", "确定捆绑", "从确定", "拆分思维", "捆绑", "翻译", "假言", "直言", "选言", "三段论", "必然性", "可能性", "平行结构", "结构相似", "他因", "大前提", "逻辑判断", "推理形式", "组合排列"],
  },
  "数量关系": {
    "数学运算": ["利润", "排列", "概率", "几何", "行程", "工程", "方程", "数列", "最值", "和差", "计算", "比值", "函数", "统筹", "同素", "合作", "完工", "给工", "给具体", "给效率", "速度", "相遇", "追及", "数学运算", "分段计算", "年龄"],
  },
  "资料分析": {
    "简单计算": ["简单计算", "简单加减", "加减计算", "直接找数", "找数", "排序类"],
    "基期与现期": ["基期", "现期"],
    "增长率": ["增长率", "年均增速", "混合增速", "间隔增速", "平均数的增长率"],
    "增长量": ["增长量", "年均增长量", "平均数的增长量"],
    "比重问题": ["比重", "比重问题", "两期比重", "基期比重", "比重差", "比重变化", "现期比重"],
    "平均数问题": ["平均数", "平均数问题"],
    "倍数与比值相关": ["倍数", "倍数与翻番", "倍数与比值"],
    "文字资料": ["文字资料"],
    "统计表": ["统计表"],
    "统计图": ["统计图", "图表", "折线图", "柱状图", "饼图"],
    "综合资料": ["综合资料", "综合材料", "综合分析"],
    "综合分析": ["综合分析"],
  },
  "常识判断": {
    "科技常识": ["物理", "化学", "生物", "科技", "科技常识", "生活常识"],
    "人文常识": ["文学", "文化", "艺术", "民俗", "人文常识"],
    "历史地理": ["历史", "中国古代", "中国近代", "世界史", "地理", "天文", "气象", "节气"],
    "法律常识": ["法律", "诉讼法", "法规", "法律常识", "民法典", "刑法", "行政法", "民法", "宪法"],
    "经济常识": ["经济常识", "宏观经济", "微观经济", "市场经济", "经济"],
    "地理国情": ["地理国情", "省情"],
  },
  "政治理论": {
    "马克思主义": ["马克思主义", "唯物", "史观", "辩证法", "哲学", "资本主义", "资本"],
    "新思想": ["新思想"],
    "时事政治": ["时政", "时事政治", "会议", "文件", "二十大", "十九大", "政府工作报告", "一号文件", "中央经济工作", "重要会议", "重要文件", "重要事件"],
    "毛中特": ["毛中特", "毛泽东思想", "中特", "建设", "政治建设", "经济建设", "社会建设", "文化建设", "生态建设", "党建"],
  },
  "时事政治": {
    "时政真题": ["时政真题", "重要文件", "重要会议讲话", "重要事件"],
    "时政模拟题": ["时政模拟题"],
  },
  "政治": {
    "马克思主义哲学": ["马克思主义哲学", "唯物论", "辩证法", "认识论", "历史唯物主义"],
    "毛泽东思想概论": ["毛泽东思想概论", "毛概"],
    "中国特色社会主义理论体系": ["中国特色社会主义理论体系", "中特"],
    "新思想": ["新思想"],
    "党的基本知识": ["党的基本知识", "党史", "党建"],
    "道德": ["道德"],
    "科学社会主义": ["科学社会主义"],
  },
  "经济": {
    "社会主义市场经济体制": ["社会主义市场经济体制", "市场经济"],
    "宏观经济": ["宏观经济", "微观经济", "经济"],
  },
  "管理": { "行政管理": ["行政管理", "公共管理", "管理"] },
  "公文": { "公文的基本知识": ["公文", "公文的基本知识", "公文写作", "公文处理"] },
  "人文历史": {
    "历史常识": ["历史常识", "历史", "中国古代史", "中国近代史", "世界历史"],
    "文学常识": ["文学常识", "文学"],
    "文化常识": ["文化常识", "文化", "艺术", "民俗"],
    "其他（人文历史）": ["人文"],
  },
  "科技地理": {
    "科技": ["科技", "生物", "化学", "物理", "计算机"],
    "地理国情": ["地理国情", "地理"],
  },
  "法律": {
    "法理学": ["法理学"], "宪法": ["宪法"], "刑法": ["刑法"], "民法典": ["民法典", "民法"],
    "知识产权": ["知识产权"], "行政法与行政诉讼法": ["行政法", "行政法与行政诉讼法"],
    "经济法": ["经济法"], "商法": ["商法"],
    "劳动法与社会保障法": ["劳动法", "劳动法与社会保障法"], "程序法": ["程序法", "诉讼法"],
  },
  "其他": { "计算机基础知识": ["计算机基础知识"] },
  "农业农村知识": {
    "基层治理": ["基层治理"], "三农政策法规": ["三农政策法规", "三农", "农业农村", "乡村振兴"],
  },
};

export function classifyQuestionType(pointName: string, module: string): string {
  const typeMap = QUESTION_TYPE_KEYWORDS[module];
  if (!typeMap) return "未归类";
  for (const [qtype, keywords] of Object.entries(typeMap)) {
    for (const kw of keywords) {
      if (pointName.includes(kw)) return qtype;
    }
  }
  return "未归类";
}

export function classifyModule(keypointNames: any[], examType: string | null = null): Record<string, string[]> {
  const result: Record<string, string[]> = {};
  let keywordSets: Record<string, string[]>[];
  if (examType === "公基") keywordSets = [GONGJI_MODULE_KEYWORDS];
  else keywordSets = [XINGCE_MODULE_KEYWORDS, GONGJI_MODULE_KEYWORDS];

  for (const name of keypointNames) {
    let matched = false;
    outer: for (const keywordsDict of keywordSets) {
      for (const [module, keywords] of Object.entries(keywordsDict)) {
        for (const kw of keywords) {
          if (name.includes(kw)) {
            (result[module] = result[module] || []).push(name);
            matched = true;
            break outer;
          }
        }
      }
    }
    if (!matched) (result["未归类"] = result["未归类"] || []).push(name);
  }
  return result;
}

// ======================== 难度 / 蒙对 / 时间异常 ========================

export function assessDifficulty(globalCorrectRatio: number | null): string {
  if (globalCorrectRatio === null || globalCorrectRatio === undefined) return "medium";
  if (globalCorrectRatio >= 80) return "easy";
  else if (globalCorrectRatio >= 30) return "medium";
  else return "hard";
}

export function isGuessedCorrect(
  status: number,
  timeSpentSec: number | null,
  globalCorrectRatio: number | null,
): boolean {
  if (status !== 1) return false;
  if (timeSpentSec !== null && timeSpentSec !== undefined && timeSpentSec < 5) return true;
  if (globalCorrectRatio !== null && globalCorrectRatio !== undefined && globalCorrectRatio < 0.3 && timeSpentSec !== null && timeSpentSec !== undefined && timeSpentSec < 20) return true;
  return false;
}

export function computeTimeAnomaly(
  timeSpentSec: number | null,
  moduleAvgTime: number,
  globalAvgTime: number,
  moduleQuestionCount: number,
): [boolean, number] {
  if (timeSpentSec === null || timeSpentSec === undefined || timeSpentSec <= 0) return [false, 1.0];
  const referenceTime = moduleQuestionCount >= 5 ? moduleAvgTime : globalAvgTime;
  if (referenceTime <= 0) return [false, 1.0];
  const ratio = timeSpentSec / referenceTime;
  return [ratio > 1.5, ratio];
}

// ======================== 报告解析 ========================

function loadQuestions(db: KnowledgeDB, reportPath: string): any[] {
  const data = db.loadReportData(reportPath);
  if (Array.isArray(data)) return data;
  if (data && typeof data === "object") return data.questions || data.data || [];
  return [];
}

function loadPayload(db: KnowledgeDB, reportPath: string): any | null {
  const data = db.loadReportData(reportPath);
  if (data && typeof data === "object") return data;
  return null;
}

export function extractExamInfo(questions: any[]): Record<string, any> {
  if (!questions.length) {
    return {
      exam_name: "未知试卷",
      exam_date: new Date().toISOString().slice(0, 10),
      total_questions: 0,
      correct_questions: 0,
      total_time: 0.0,
    };
  }
  const firstSource = questions[0].source || "";
  const m = firstSource.match(/^(.*?)第\d+题/);
  const examName = m ? m[1] : "未知试卷";
  const total = questions.length;
  const correct = questions.filter((q) => q.status === 1).length;
  const totalTime = questions.reduce((s, q) => s + (q.time_spent_sec || 0), 0);
  let examDate = questions[0]._exam_date || "";
  if (!examDate) examDate = new Date().toISOString().slice(0, 10);
  return { exam_name: examName, exam_date: examDate, total_questions: total, correct_questions: correct, total_time: totalTime };
}

// ======================== 初始化入库 ========================

export function processReportForInit(reportPath: string, db: KnowledgeDB, examKey = ""): Record<string, any> {
  const questions = loadQuestions(db, reportPath);
  if (!questions.length) return { success: false, error: "报告为空或无法解析" };

  const examInfo = extractExamInfo(questions);
  examInfo.report_path = reportPath;

  const payload = loadPayload(db, reportPath);
  if (payload && payload.exam_date) examInfo.exam_date = payload.exam_date;

  if (db.examExists(reportPath)) {
    return { success: false, error: `报告已入库：${reportPath}` };
  }

  const examType = detectExamType(examInfo.exam_name);
  db.insertExamRecord(reportPath, examInfo.exam_name, examInfo.exam_date, examInfo.total_questions, examInfo.correct_questions, examInfo.total_time, examType, examKey);

  const allKpNames: string[] = [];
  for (const q of questions) for (const kp of q.keypoints || []) allKpNames.push(kp.name || "");
  const moduleMap = classifyModule([...new Set(allKpNames)], examType);

  const nameToModule: Record<string, string> = {};
  for (const [mod, names] of Object.entries(moduleMap)) for (const n of names) nameToModule[n] = mod;

  const moduleTimes: Record<string, number[]> = {};
  for (const q of questions) {
    for (const kp of q.keypoints || []) {
      const mod = nameToModule[kp.name || ""] || "其他";
      if (q.time_spent_sec) (moduleTimes[mod] = moduleTimes[mod] || []).push(q.time_spent_sec);
    }
  }
  const moduleAvgTimes: Record<string, number> = {};
  for (const [mod, times] of Object.entries(moduleTimes)) {
    moduleAvgTimes[mod] = times.length ? times.reduce((a, b) => a + b, 0) / times.length : 0;
  }
  const globalAvgTime = questions.reduce((s, q) => s + (q.time_spent_sec || 0), 0) / Math.max(questions.length, 1);

  for (const q of questions) {
    const qk = q.key || "";
    const kps = q.keypoints || [];
    const status = q.status || 0;
    const isCorrect = status === 1;
    const timeSpent = q.time_spent_sec ?? null;
    const globalRatioRaw = q.global_correct_ratio ?? null;
    const globalRatio = globalRatioRaw !== null ? globalRatioRaw / 100.0 : null;

    const difficulty = assessDifficulty(globalRatioRaw);
    const primaryKpName = kps.length ? kps[0].name || "" : "未知";
    const primaryModule = nameToModule[primaryKpName] || "其他";
    const guessed = isGuessedCorrect(status, timeSpent, globalRatio);

    const modAvg = moduleAvgTimes[primaryModule] ?? globalAvgTime;
    const modCount = (moduleTimes[primaryModule] || []).length;
    const [isTimeAnom] = computeTimeAnomaly(timeSpent, modAvg, globalAvgTime, modCount);
    const qFormat = detectQuestionFormat(q);

    db.upsertQuestionAnalysis({
      report_key: reportPath,
      question_key: qk,
      is_correct: isCorrect ? 1 : 0,
      time_spent_sec: timeSpent,
      global_correct_ratio: globalRatio,
      question_format: qFormat,
      is_guessed_correct: guessed ? 1 : 0,
      is_time_anomaly: isTimeAnom ? 1 : 0,
      user_marked: q.user_marked ? 1 : 0,
      your_answer: q.your_answer ?? "",
      correct_answer: q.correct_answer ?? "",
      difficulty,
      user_note: "",
      source: q.source ?? "",
    });

    for (const kp of kps) {
      const kpName = kp.name || "未知";
      const mod = nameToModule[kpName] || "其他";
      const qtype = classifyQuestionType(kpName, mod);
      db.upsertKnowledgePoint(mod, kpName, isCorrect, timeSpent || 0.0, difficulty, globalRatio, examInfo.exam_date, qtype);
    }
  }

  return {
    success: true,
    exam_name: examInfo.exam_name,
    total_questions: examInfo.total_questions,
    correct_questions: examInfo.correct_questions,
  };
}

// ======================== 题号排序 ========================

function extractQnum(source: string): number {
  const m = (source || "").match(/第(\d+)题/);
  return m ? Number(m[1]) : 9999;
}

export function sortByQnum(items: any[], keyField = "source"): any[] {
  return [...items].sort((a, b) => extractQnum(a[keyField] || "") - extractQnum(b[keyField] || ""));
}

// ======================== 模块时间预算 ========================

const STANDARD_TIME_BUDGET_120: Record<string, { sec_per_q: number; pct: number }> = {
  "常识判断": { sec_per_q: 35, pct: 0.08 },
  "政治理论": { sec_per_q: 40, pct: 0.10 },
  "言语理解与表达": { sec_per_q: 52, pct: 0.29 },
  "数量关系": { sec_per_q: 70, pct: 0.12 },
  "判断推理": { sec_per_q: 55, pct: 0.29 },
  "资料分析": { sec_per_q: 75, pct: 0.20 },
};

const DEFAULT_EXAM_ORDER = ["政治理论", "常识判断", "言语理解与表达", "数量关系", "判断推理", "资料分析"];

export function analyzeModuleTiming(questions: any[]): any[] {
  const examOrder = DEFAULT_EXAM_ORDER;
  const modData: Record<string, { count: number; total_sec: number; wrong: number }> = {};
  for (const q of questions) {
    const kpNames = (q.keypoints || []).map((k: any) => k.name || "");
    const modMap = kpNames.length ? classifyModule([...new Set(kpNames)]) : {};
    const mod = Object.keys(modMap)[0];
    if (!mod) continue;
    if (!modData[mod]) modData[mod] = { count: 0, total_sec: 0, wrong: 0 };
    modData[mod].count += 1;
    modData[mod].total_sec += q.time_spent_sec || 0;
    if (q.status === -1) modData[mod].wrong += 1;
  }

  const results: any[] = [];
  const orderedMods = examOrder.filter((m) => modData[m]);
  for (const m of Object.keys(modData)) if (!orderedMods.includes(m)) orderedMods.push(m);

  orderedMods.forEach((mod, i) => {
    const data = modData[mod];
    if (!data || data.count === 0) return;
    const budgetCfg = STANDARD_TIME_BUDGET_120[mod] || { sec_per_q: 50, pct: 0.1 };
    const budgetSec = budgetCfg.sec_per_q * data.count;
    const actual = data.total_sec;
    const ratio = actual / Math.max(budgetSec, 1);
    const wrongRate = data.wrong / Math.max(data.count, 1);
    let verdict: string, advice: string;
    if (ratio > 1.4) { verdict = "🔴 严重超时"; advice = "拖慢全局节奏，练习时严格限时，超时就跳"; }
    else if (ratio > 1.15) { verdict = "🟡 偏慢"; advice = "有优化空间，检查是否在某几题上纠结过久"; }
    else if (ratio < 0.3 && wrongRate > 0.6) { verdict = "⚠️ 疑似全蒙"; advice = "用时极短但错很多，可能战略性放弃，需补基础"; }
    else if (ratio < 0.5) { verdict = "🟢 偏快"; advice = "时间充裕，检查正确率是否匹配"; }
    else { verdict = "✅ 正常"; advice = "节奏合理"; }
    results.push({
      module: mod, order: i + 1, question_count: data.count,
      actual_min: actual / 60, budget_min: budgetSec / 60, ratio,
      wrong_rate: wrongRate, verdict, advice,
    });
  });
  return results;
}

// ======================== 用户画像 + 整体分析 ========================

let _cachedProfile = "";

export async function generateUserProfile(db: KnowledgeDB, force = false): Promise<string> {
  if (!force && _cachedProfile) return _cachedProfile;
  const ctx = db.getDbContextForChat();
  const exams = db.getExamRecords();
  if (!ctx || exams.length < 1) return "";

  const userPrompt = `基于以下考生数据，生成一份简洁的能力画像：\n\n${ctx}\n\n请描述：\n1. 整体能力定位与趋势\n2. 优势模块与薄弱模块（基于正确率数据，不要列出具体错误类型或知识点标签）\n3. 时间管理特点\n4. 优先级最高的提升方向\n\n要求：\n- 客观、数据驱动、200-300字\n- 禁止出现任何具体错误类型标签\n- 禁止列出知识点名称\n- 只讨论模块层面的表现。用中文。`;

  try {
    const profile = await llmGenerate(
      "你是公考备考分析师。请基于考生的历史数据生成能力画像。禁止出现任何错误类型标签或知识点名称，只讨论模块层面的表现。",
      userPrompt,
      { maxTokens: 500, temperature: 0.3 },
    );
    _cachedProfile = profile.trim();
    return _cachedProfile;
  } catch {
    return "";
  }
}

export async function generateExamSummary(
  db: KnowledgeDB,
  reportPath: string,
  diagnoses: any[],
  userProfile = "",
  style: DiagnoseSummaryStyle = "detail",
): Promise<string> {
  const questions = loadQuestions(db, reportPath);
  const examInfo = extractExamInfo(questions);
  const totalQ = Math.max(examInfo.total_questions, 1);
  const correctQ = examInfo.correct_questions;

  const timingResults = analyzeModuleTiming(questions);
  let timingSummary = "";
  for (const t of timingResults) {
    timingSummary += `\n- ${t.order}.${t.module}：${t.question_count}题，实际${t.actual_min.toFixed(1)}分钟/预算${t.budget_min.toFixed(1)}分钟，错误率${(t.wrong_rate * 100).toFixed(0)}%，${t.verdict}（${t.advice}）`;
  }

  const examRec = db.getExamByPath(reportPath);
  const examType = examRec?.exam_type || "行测/职测";
  const qtypeStats: Record<string, { total: number; correct: number; global_acc_sum: number; global_acc_count: number }> = {};

  for (const q of questions) {
    const kpNames = (q.keypoints || []).map((k: any) => k.name || "");
    const modMap = kpNames.length ? classifyModule([...new Set(kpNames)], examType) : {};
    const mod = Object.keys(modMap)[0] || "未归类";
    const qtype = kpNames.length ? classifyQuestionType(kpNames[0], mod) : mod;
    const key = `${mod}|${qtype}`;
    if (!qtypeStats[key]) qtypeStats[key] = { total: 0, correct: 0, global_acc_sum: 0, global_acc_count: 0 };
    qtypeStats[key].total += 1;
    if (q.status === 1) qtypeStats[key].correct += 1;
    const gcrRaw = q.global_correct_ratio;
    if (gcrRaw != null) {
      const gcr = Number(gcrRaw) / 100.0;
      if (!Number.isNaN(gcr)) { qtypeStats[key].global_acc_sum += gcr; qtypeStats[key].global_acc_count += 1; }
    }
  }

  const qtypeLines: string[] = [];
  for (const [key, stats] of Object.entries(qtypeStats)) {
    if (stats.total < 2) continue;
    const [mod, qtype] = key.split("|");
    const userAcc = stats.correct / Math.max(stats.total, 1);
    const globalAvg = stats.global_acc_count > 0 ? stats.global_acc_sum / Math.max(stats.global_acc_count, 1) : null;
    const gap = globalAvg !== null ? userAcc - globalAvg : null;
    let gapNote = "";
    if (gap !== null) {
      if (gap < -0.15) gapNote = `（全站${(globalAvg! * 100).toFixed(0)}%，你${(userAcc * 100).toFixed(0)}%，⚠️ 明显低于全站——个人薄弱点）`;
      else if (gap < -0.05) gapNote = `（全站${(globalAvg! * 100).toFixed(0)}%，你${(userAcc * 100).toFixed(0)}%，略低于全站）`;
      else if (gap > 0.1) gapNote = `（全站${(globalAvg! * 100).toFixed(0)}%，你${(userAcc * 100).toFixed(0)}%，高于全站）`;
      else gapNote = `（全站${(globalAvg! * 100).toFixed(0)}%，你${(userAcc * 100).toFixed(0)}%，基本持平）`;
    } else gapNote = "（全站数据缺失）";
    qtypeLines.push(`\n- ${mod} → **${qtype}**：${stats.total}题，正确${stats.correct}/${stats.total}（${(userAcc * 100).toFixed(0)}%）${gapNote}`);
  }
  const qtypeDetail = qtypeLines.length ? qtypeLines.join("\n") : "暂无题型粒度数据";

  const modErrorCount: Record<string, number> = {};
  for (const d of diagnoses) {
    const mod = d.module || "其他";
    modErrorCount[mod] = (modErrorCount[mod] || 0) + 1;
  }
  let diagSummary = "";
  for (const [mod, cnt] of Object.entries(modErrorCount)) diagSummary += `\n- ${mod}：${cnt}道错题`;

  const profileText = userProfile ? `\n\n【考生能力画像】\n${userProfile}` : "";
  const dataBlock =
    `【考试信息】\n- 试卷：${examInfo.exam_name}\n- 成绩：${correctQ}/${totalQ}（${((correctQ / totalQ) * 100).toFixed(1)}%）\n- 总用时：${(examInfo.total_time / 60).toFixed(1)}分钟\n\n` +
    `【模块用时分析（考场策略视角）】\n${timingSummary}\n\n【模块→题型粒度正确率（含全站对比）】\n${qtypeDetail}\n\n【错题模块分布】\n${diagSummary}${profileText}`;

  const simple = style === "simple";
  const userPrompt = simple
    ? `请用大白话对这次模考做个整体复盘：\n\n${dataBlock}\n\n` +
      `要求（200~300字，Markdown）：\n` +
      `只写三部分，小标题就用：\n` +
      `**这次主要亏在哪**：1-2 句话点出最拖后腿的 1-2 个模块或题型，结合用时和全站正确率说人话\n` +
      `**最该先改的一件事**：一句话，具体、今天就能做\n` +
      `**下次做题提醒**：2-3 条短句，每条 15 字左右，直接能照做\n` +
      `像朋友聊天一样直白，一针见血；不要专业术语（如认知负荷、元认知、测试效应、能力分层），不要写六点长文，不要空话套话。`
    : `请对本次模考做整体复盘分析：\n\n${dataBlock}\n\n` +
      `请从以下角度深度分析（500-700字，Markdown格式）：\n` +
      `1. **题型级弱点诊断**：区分「全站正确率也低=题目难」和「全站高但你做错=个人弱」\n` +
      `2. **时间管理诊断**：哪些模块用时远超预算但正确率没提高；哪些用时极少且错误率极高\n` +
      `3. **认知负荷评估**：高认知负荷低回报题型、测试效应机会、元认知偏差\n` +
      `4. **与历史画像的关联**\n` +
      `5. **优先级建议**（按投入产出比排序）\n` +
      `6. **具体行动**：3-4条可立即执行的学习建议`;

  const systemPrompt = simple
    ? "你是公考备考顾问。用中文 Markdown，像朋友聊天一样说话直白、接地气、一针见血；只用大白话、短句，不许堆专业术语和官话套话。"
    : "你是公考备考顾问，擅长结合认知科学（间隔重复、测试效应、认知负荷理论、元认知校准、交错练习）进行学习诊断。\n" +
      "用中文，Markdown格式。分析必须精细到模块下属题型，结合全站正确率区分「题目难」和「个人弱」。\n" +
      "【语言规范】禁止使用笼统标签，必须说具体行为。禁止建议放弃某题型。使用策略优化视角。";

  try {
    const text = await llmGenerate(systemPrompt, userPrompt, {
      maxTokens: simple ? 700 : 2500,
      temperature: simple ? 0.4 : 0.5,
    });
    return text.trim();
  } catch (e: any) {
    return `整体分析生成失败：${e?.message || e}`;
  }
}

// ======================== 矛盾分析 ========================

function fmtDictTable(rows: any[]): string {
  if (!rows.length) return "无数据";
  const keys = Object.keys(rows[0]);
  const header = "| " + keys.join(" | ") + " |";
  const sep = "|" + keys.map(() => "---").join("|") + "|";
  const body = rows.map((r) => "| " + keys.map((k) => String(r[k] ?? "")).join(" | ") + " |").join("\n");
  return header + "\n" + sep + "\n" + body;
}

function fmtTrendLines(trends: any[]): string {
  return trends.map((t) => {
    const pts = t["趋势"].map((p: any) => `${p["考试"]}(${p["正确率"]}%)`).join(" → ");
    return `- ${t["模块"]}：${pts} | ${t["方向"]}${t["变化"]}%`;
  }).join("\n");
}

function fmtCascadeLines(cascade: any[]): string {
  return cascade.map((c) => {
    let l = `- ${c["超时模块"]}超时${c["超时倍数"]}倍（正确率仅${c["正确率"]}%），可能挤压了：${c["可能挤压的模块"].join(", ")}`;
    if (c["分析"]) l += `\n  → ${c["分析"]}`;
    return l;
  }).join("\n");
}

function budgetSec(mod: string): number {
  const b: Record<string, number> = { "常识判断": 35, "政治理论": 40, "言语理解与表达": 52, "数量关系": 70, "判断推理": 55, "资料分析": 75 };
  return b[mod] ?? 50;
}


const CONTRA_CACHE_KEY = "fenbi_contra_cache_v2";
const RECENT_EXAM_WINDOW = 5;

function loadContraCache(): Record<string, any> {
  try {
    if (typeof localStorage === "undefined") return {};
    const raw = localStorage.getItem(CONTRA_CACHE_KEY);
    const obj = raw ? JSON.parse(raw) : {};
    return obj && typeof obj === "object" ? obj : {};
  } catch {
    return {};
  }
}

function saveContraCache(cache: Record<string, any>): void {
  try {
    if (typeof localStorage !== "undefined") localStorage.setItem(CONTRA_CACHE_KEY, JSON.stringify(cache));
  } catch {
    /* ignore */
  }
}

function examSetSignature(exams: any[]): string {
  return [...exams]
    .map((e) => `${e.id}:${e.exam_date || ""}:${e.total_questions || 0}:${e.correct_questions || 0}`)
    .sort()
    .join("|");
}

export async function generateContradictionAnalysis(
  db: KnowledgeDB,
  force = false,
  examType: string | null = null,
): Promise<Record<string, any>> {
  const exams = db.getExamRecords();
  if (!exams.length) return { error: "需要至少1场考试" };
  const allTypes = [...new Set(exams.map((e) => e.exam_type || "行测/职测"))].sort();
  const targetTypes = examType ? [examType] : allTypes;
  const results: Record<string, any> = {};
  const cache = loadContraCache();
  let changed = false;

  for (const et of targetTypes) {
    const typeExams = exams.filter((e) => (e.exam_type || "行测/职测") === et);
    if (!typeExams.length) continue;
    const sig = examSetSignature(typeExams);
    const hit = cache[et];
    // 试卷集合没变化时直接复用上次分析结果，避免每次进洞察都等待 LLM
    if (!force && hit && hit.sig === sig && hit.data) {
      results[et] = hit.data;
      continue;
    }
    const latestDate = typeExams.reduce((mx, e) => ((e.exam_date || "") > mx ? e.exam_date || "" : mx), "");
    const data = await generateContraForType(db, et, typeExams);
    data._latest_exam_date = latestDate;
    data._exam_type = et;
    data._cached_at = Date.now();
    cache[et] = { sig, ts: Date.now(), data };
    results[et] = data;
    changed = true;
  }
  if (changed) saveContraCache(cache);
  if (examType) return results[examType] || { error: `无${examType}类型的考试` };
  return results;
}

function detectExamContradictions(ed: any): Record<string, any> {
  const out: Record<string, any> = {};
  for (const [mod, md] of Object.entries<any>(ed.modules || {})) {
    const ratio = md.avg_time / Math.max(budgetSec(mod), 1);
    const labels: string[] = [];
    if (ratio > 1.2 && md.accuracy < 65) labels.push("用时超支+正确率低");
    if (md.accuracy < 55) labels.push("正确率偏低");
    if (labels.length) out[mod] = { type: labels.join(" / "), timeRatio: Math.round(ratio * 10) / 10, accuracy: md.accuracy };
  }
  return out;
}

async function generateContraForType(db: KnowledgeDB, examType: string, typeExams: any[]): Promise<Record<string, any>> {
  const examsSorted = [...typeExams].sort(
    (a, b) => (a.exam_date || "").localeCompare(b.exam_date || "") || (Number(a.id) || 0) - (Number(b.id) || 0),
  );
  // 只看最近几次同类型模考，分析趋势与矛盾演变
  const recentExams = examsSorted.slice(-RECENT_EXAM_WINDOW);

  const examData: any[] = [];
  for (const exam of recentExams) {
    const rp = exam.report_path || "";
    const qs = db.getQuestionsByReport(rp);
    const payload = db.loadReportData(rp);
    const rawQs = Array.isArray(payload) ? payload : payload?.questions || [];
    const qMap: Record<string, any> = {};
    for (const q of rawQs) if (q && typeof q === "object") qMap[q.key || ""] = q;

    const mods: Record<string, any> = {};
    for (const qa of qs) {
      const rq = qMap[qa.question_key || ""] || {};
      const names = (rq.keypoints || []).map((k: any) => k.name || "");
      const mm = names.length ? classifyModule([...new Set(names)], examType) : {};
      const mod = Object.keys(mm)[0] || "其他";
      const qtype = names.length ? classifyQuestionType(names[0], mod) : mod;
      if (!mods[mod]) mods[mod] = { total: 0, correct: 0, time: 0, qtypes: {} };
      if (!mods[mod].qtypes[qtype]) mods[mod].qtypes[qtype] = { total: 0, correct: 0, global_sum: 0, global_n: 0 };
      mods[mod].total += 1;
      mods[mod].time += qa.time_spent_sec || 0;
      mods[mod].qtypes[qtype].total += 1;
      if (qa.is_correct) { mods[mod].correct += 1; mods[mod].qtypes[qtype].correct += 1; }
      const gcr = qa.global_correct_ratio;
      if (gcr != null) { mods[mod].qtypes[qtype].global_sum += Number(gcr) * 100; mods[mod].qtypes[qtype].global_n += 1; }
    }

    for (const mod of Object.keys(mods)) {
      const m = mods[mod];
      m.accuracy = Math.round((m.correct / Math.max(m.total, 1)) * 1000) / 10;
      m.avg_time = Math.round((m.time / Math.max(m.total, 1)) * 10) / 10;
      for (const qt of Object.keys(m.qtypes)) {
        const qd = m.qtypes[qt];
        qd.accuracy = Math.round((qd.correct / Math.max(qd.total, 1)) * 1000) / 10;
        qd.global_avg = qd.global_n > 0 ? Math.round((qd.global_sum / Math.max(qd.global_n, 1)) * 10) / 10 : null;
      }
    }

    examData.push({
      name: (exam.exam_name || "").slice(0, 30),
      date: exam.exam_date || "",
      total_q: exam.total_questions || 0,
      correct_q: exam.correct_questions || 0,
      total_time_min: Math.round(((exam.total_time_sec || 0) / 60) * 10) / 10,
      modules: Object.fromEntries(
        Object.entries(mods)
          .filter(([, v]: any) => v.total >= 2)
          .map(([m, v]: any) => [m, { accuracy: v.accuracy, avg_time: v.avg_time, total: v.total, qtypes: v.qtypes }]),
      ),
    });
  }

  if (!examData.length) return { error: "无有效考试数据" };
  const latest = examData[examData.length - 1];
  const examOrder = DEFAULT_EXAM_ORDER;

  const recent_exams = examData.map((ed) => ({
    name: ed.name,
    date: ed.date,
    total_q: ed.total_q,
    correct_q: ed.correct_q,
    accuracy: Math.round((ed.correct_q / Math.max(ed.total_q, 1)) * 1000) / 10,
    total_time_min: ed.total_time_min,
  }));

  // timing_matrix（最近一次）
  const timingMatrix: any[] = [];
  examOrder.forEach((mod, i) => {
    if (latest.modules[mod]) {
      const md = latest.modules[mod];
      timingMatrix.push({ "序号": i + 1, "模块": mod, "题数": md.total, "正确率": md.accuracy, "平均用时秒": md.avg_time, "预算秒": budgetSec(mod), "超支比例": Math.round((md.avg_time / Math.max(budgetSec(mod), 1)) * 100) / 100 });
    }
  });
  for (const [mod, md] of Object.entries<any>(latest.modules)) {
    if (!examOrder.includes(mod)) timingMatrix.push({ "序号": 99, "模块": mod, "题数": md.total, "正确率": md.accuracy, "平均用时秒": md.avg_time, "预算秒": budgetSec(mod), "超支比例": Math.round((md.avg_time / Math.max(budgetSec(mod), 1)) * 100) / 100 });
  }

  // qtype_detail（最近一次）
  const qtypeDetail: any[] = [];
  for (const [mod, md] of Object.entries<any>(latest.modules)) {
    for (const [qt, qd] of Object.entries<any>(md.qtypes)) {
      if (qd.total < 2) continue;
      const gap = qd.global_avg != null ? Math.round((qd.accuracy - qd.global_avg) * 10) / 10 : null;
      qtypeDetail.push({
        "模块": mod, "题型": qt, "题数": qd.total, "你的正确率": qd.accuracy, "全站正确率": qd.global_avg, "差距": gap,
        "判定": gap != null && gap < -10 ? "个人弱" : (gap != null && qd.global_avg != null && qd.global_avg < 40 ? "题目难" : "正常"),
      });
    }
  }

  // trends（近几次模考）
  const trends: any[] = [];
  if (examData.length >= 2) {
    const allMods = new Set<string>();
    for (const ed of examData) for (const m of Object.keys(ed.modules)) allMods.add(m);
    for (const mod of [...allMods].sort()) {
      const pts: any[] = [];
      for (const ed of examData) if (ed.modules[mod]) pts.push({ "考试": ed.name.slice(0, 12), "日期": ed.date, "正确率": ed.modules[mod].accuracy });
      if (pts.length >= 2) {
        const delta = Math.round((pts[pts.length - 1]["正确率"] - pts[0]["正确率"]) * 10) / 10;
        const prevDelta = Math.round((pts[pts.length - 1]["正确率"] - pts[pts.length - 2]["正确率"]) * 10) / 10;
        trends.push({
          "模块": mod, "趋势": pts, "变化": delta, "较上次": prevDelta,
          "方向": delta > 5 ? "↑提升" : (delta < -5 ? "↓下降" : "→持平"),
        });
      }
    }
  }

  // 矛盾变化：近几次模考里每个模块的「用时超支 / 正确率低」矛盾轨迹
  const perExamContras = examData.map((ed) => detectExamContradictions(ed));
  const allModNames = new Set<string>();
  examData.forEach((ed) => Object.keys(ed.modules).forEach((m) => allModNames.add(m)));
  const contradiction_changes: any[] = [];
  for (const mod of allModNames) {
    const flags = perExamContras.map((c) => !!c[mod]);
    if (!flags.some(Boolean)) continue;
    const latestHas = flags[flags.length - 1];
    const prevHas = flags.length >= 2 ? flags[flags.length - 2] : false;
    let status = "";
    if (latestHas) {
      if (prevHas) status = "持续存在";
      else status = flags.slice(0, -1).some(Boolean) ? "再次出现" : "新出现";
    } else if (prevHas) status = "明显缓解";
    else status = "已消失";
    let lastObserved: any = null;
    for (let i = perExamContras.length - 1; i >= 0; i--) if (perExamContras[i][mod]) { lastObserved = perExamContras[i][mod]; break; }
    const accPts = examData.map((ed) => (ed.modules[mod] ? ed.modules[mod].accuracy : null));
    contradiction_changes.push({
      "模块": mod,
      "状态": status,
      "出现轨迹": flags.map((f) => (f ? "●" : "○")).join(""),
      "最近矛盾": lastObserved?.type || "-",
      "最新正确率": latest.modules[mod]?.accuracy ?? accPts[accPts.length - 1] ?? null,
      "用时超支": lastObserved?.timeRatio ?? null,
      "近几次正确率": accPts,
    });
  }
  const statusOrder: Record<string, number> = { "持续存在": 0, "新出现": 1, "再次出现": 2, "明显缓解": 3, "已消失": 4 };
  contradiction_changes.sort((a, b) => (statusOrder[a["状态"]] ?? 9) - (statusOrder[b["状态"]] ?? 9));

  // cascade（最近一次）
  const cascade: any[] = [];
  if (examType !== "公基") {
    examOrder.forEach((mod, i) => {
      if (!latest.modules[mod]) return;
      const md = latest.modules[mod];
      const timeRatio = md.avg_time / Math.max(budgetSec(mod), 1);
      if (timeRatio > 1.2 && md.accuracy < 65) {
        const victims: string[] = [];
        for (const mod2 of examOrder.slice(i + 1)) {
          if (latest.modules[mod2]) {
            const md2 = latest.modules[mod2];
            if (md2.avg_time < budgetSec(mod2) * 0.75 && md2.accuracy < 70) victims.push(`${mod2}(仅${md2.avg_time.toFixed(0)}秒/预算${budgetSec(mod2)}秒)`);
          }
        }
        if (victims.length) cascade.push({ "超时模块": `${i + 1}.${mod}`, "超时倍数": Math.round(timeRatio * 10) / 10, "正确率": md.accuracy, "可能挤压的模块": victims, "分析": `按做题顺序，${mod}(第${i + 1}位)超时后，排在后面的模块被迫加速` });
      }
    });
  }

  // 给 LLM 的近几次模考摘要
  const recentHeader = examData
    .map((ed, i) => `- 第${i + 1}次：${ed.name}（${ed.date}） ${ed.correct_q}/${ed.total_q}（${((ed.correct_q / Math.max(ed.total_q, 1)) * 100).toFixed(0)}%），用时${ed.total_time_min}分钟`)
    .join("\n");
  const moduleTrendLines = [...allModNames].sort().map((mod) => {
    const pts = examData.map((ed) => (ed.modules[mod] ? `${ed.modules[mod].accuracy}%/均时${ed.modules[mod].avg_time}s` : "-"));
    return `- ${mod}（正确率/平均用时）：${pts.join(" → ")}`;
  });
  const contraLines = contradiction_changes.map(
    (c) => `- ${c["模块"]}：${c["状态"]}（轨迹 ${c["出现轨迹"]}，最近矛盾：${c["最近矛盾"]}）`,
  );
  const dataHeader = `## 近${examData.length}次同类型模考（按时间从早到晚）\n${recentHeader}`;
  const changesText = `### 各模块近${examData.length}次变化（正确率 / 平均用时）\n${moduleTrendLines.join("\n")}\n\n### 矛盾变化识别（●有矛盾 ○无矛盾，按时间从早到晚）\n${contraLines.length ? contraLines.join("\n") : "近几次未检测到明显的用时-正确率矛盾"}`;

  // LLM
  let aiAnalysis = "";
  try {
    const userProfileText = await generateUserProfile(db);
    const strategyText = "";
    let systemPrompt: string, dataText: string;

    if (examType === "公基") {
      dataText = `${dataHeader}\n\n${changesText}\n\n### 最近一次：模块正确率与用时\n${fmtDictTable(timingMatrix)}\n\n### 最近一次：题型粒度分析（含全站对比）\n${fmtDictTable(qtypeDetail)}`;
      systemPrompt = `你是公基/综合知识备考策略专家。请对考生近${examData.length}次模考做趋势与矛盾演变分析。\n\n【考生背景】${userProfileText.slice(0, 800)}\n\n【考生策略】${strategyText}\n\n公基考试特点：考察知识广度而非做题速度；不存在做题顺序挤压问题；核心矛盾通常是知识储备广度与深度之争、记忆效率与遗忘曲线对抗。\n\n分析要求：\n1. 先概括近${examData.length}次模考的整体走势（成绩、各模块正确率/用时变化，哪些在提升、哪些在下滑）\n2. 重点分析主要矛盾的演变：哪些矛盾持续存在、哪些新出现、哪些缓解或消失（结合矛盾变化识别）\n3. 指出当前最新一次的主要矛盾及矛盾的主要方面（结合全站正确率区分大家都难和你个人弱）\n4. 按投入产出比排序给出下一阶段可执行的改进方向（法律/时政通常ROI最高）\n5. 结合在职备考碎片时间特点给出策略`;
    } else {
      const orderLines: string[] = [];
      examOrder.forEach((mod, i) => {
        const before = examOrder.slice(0, i);
        const after = examOrder.slice(i + 1);
        if (before.length) orderLines.push(`- ${mod}(第${i + 1}位)：只能被${before.join(", ")}挤压；可能挤压${after.join(", ") || "无"}`);
        else orderLines.push(`- ${mod}(第${i + 1}位)：不可能被任何模块挤压；可能挤压${after.join(", ")}`);
      });
      const orderNote = `用户实际做题顺序：${examOrder.join(" → ")}\n\n【硬约束】前序模块超时才可能挤压后序，后序模块绝不可能影响前序：\n${orderLines.join("\n")}`;

      dataText = `${dataHeader}\n\n${changesText}\n\n### 最近一次：模块用时-正确率矩阵\n${fmtDictTable(timingMatrix)}\n\n### 最近一次：题型粒度分析（含全站对比）\n${fmtDictTable(qtypeDetail)}\n\n### 最近一次：连锁影响\n${cascade.length ? fmtCascadeLines(cascade) : "未检测到明显的连锁影响"}\n\n${orderNote}`;

      systemPrompt = `你是公考行测/职测备考策略专家。请对考生近${examData.length}次模考做趋势与矛盾演变分析，而不是只看最近一次。\n\n【考生背景】${userProfileText.slice(0, 800)}\n\n【考生策略】${strategyText}\n\n时间挤压方向铁律：前序超时才可能挤压后序，后序绝不可能影响前序。\n\n【语言规范】禁止笼统标签，必须说具体行为；禁止建议放弃某题型；使用策略优化视角。\n\n分析要求：\n1. 先概括近${examData.length}次模考整体走势：成绩、用时、各模块正确率变化，明确指出在提升/下滑/波动的模块\n2. 重点分析主要矛盾的演变：哪些矛盾持续存在、哪些新出现、哪些缓解或消失（结合矛盾变化识别中的轨迹）\n3. 指出当前最新一次的主要矛盾及矛盾的主要方面（具体到模块或题型）\n4. 区分普遍性（全站都难）与特殊性（你个人弱），给出最新一次题型粒度的证据\n5. 结合1年备考周期和在职状态，给出下一阶段按投入产出比排序的3-4条行动建议`;
    }

    aiAnalysis = (await llmGenerate(systemPrompt, `请对以下考生近几次模考数据做趋势与矛盾演变分析：\n\n${dataText}`, { maxTokens: 2200, temperature: 0.5 })).trim();
  } catch (e: any) {
    aiAnalysis = `AI分析暂不可用：${e?.message || e}`;
  }

  return {
    latest_exam: { name: latest.name, date: latest.date, score: `${latest.correct_q}/${latest.total_q}` },
    recent_exams,
    timing_matrix: timingMatrix,
    qtype_detail: qtypeDetail,
    trends,
    contradiction_changes,
    cascade,
    analysis: aiAnalysis,
  };
}

// ======================== 跨考持续薄弱点 ========================

export function detectPersistentWeakPoints(db: KnowledgeDB, minConsecutive = 2, maxExams = 10): any[] {
  const exams = db.getExamRecords();
  if (exams.length < 2) return [];
  let sorted = [...exams].reverse(); // 升序
  sorted = sorted.slice(-maxExams);

  const examKpErrors: any[] = [];
  for (const exam of sorted) {
    const rp = exam.report_path || "";
    const questions = loadQuestions(db, rp);
    const wrongKps = new Set<string>();
    for (const q of questions) {
      if (q.status === -1) for (const kp of q.keypoints || []) if (kp.name) wrongKps.add(kp.name);
    }
    if (wrongKps.size) examKpErrors.push({ exam_name: exam.exam_name || "", date: exam.exam_date || "", wrong_kps: wrongKps });
  }

  if (examKpErrors.length < minConsecutive) return [];

  const allKps = new Set<string>();
  for (const ek of examKpErrors) for (const k of ek.wrong_kps) allKps.add(k);
  const moduleMap = classifyModule([...allKps]);
  const kpToModule: Record<string, string> = {};
  const kpToQtype: Record<string, string> = {};
  for (const [mod, names] of Object.entries(moduleMap)) for (const n of names) { kpToModule[n] = mod; kpToQtype[n] = classifyQuestionType(n, mod); }

  const results: any[] = [];
  for (const kpName of allKps) {
    const streakRecords = examKpErrors.map((ek) => [ek.exam_name, ek.date, ek.wrong_kps.has(kpName)]);
    let bestStreak = 0, bestSlice: any[] = [], currentStreak = 0, currentSlice: any[] = [];
    for (const [examName, date, isWrong] of streakRecords as [string, string, boolean][]) {
      if (isWrong) { currentStreak += 1; currentSlice.push({ exam_name: examName, date }); }
      else {
        if (currentStreak > bestStreak) { bestStreak = currentStreak; bestSlice = [...currentSlice]; }
        currentStreak = 0; currentSlice = [];
      }
    }
    if (currentStreak > bestStreak) { bestStreak = currentStreak; bestSlice = [...currentSlice]; }
    if (bestStreak >= minConsecutive) {
      results.push({ point_name: kpName, module: kpToModule[kpName] || "其他", question_type: kpToQtype[kpName] || (kpToModule[kpName] || "其他"), streak: bestStreak, exams: bestSlice });
    }
  }
  results.sort((a, b) => b.streak - a.streak);
  return results;
}

// ======================== 诊断编排 ========================

// 整体分析风格：detail = 专业详细（原版）；simple = 简洁通俗（说人话、一针见血）
// 注意：两者只影响「顶部的整场模考整体分析」；下面的单题诊断（错因/对策/解析）两版完全相同
export type DiagnoseSummaryStyle = "detail" | "simple";

export interface DiagnoseEvent {
  status: string;
  [k: string]: any;
}

export async function diagnoseReportErrors(
  db: KnowledgeDB,
  reportPath: string,
  onEvent: (e: DiagnoseEvent) => void,
  shouldCancel: () => boolean,
  style: DiagnoseSummaryStyle = "detail",
): Promise<void> {
  const { diagnoseErrorBatch } = await import("./llm");
  const examRec = db.getExamByPath(reportPath);
  const examType = examRec?.exam_type || "行测/职测";

  const userProfile = await generateUserProfile(db);
  db.clearPendingDiagnoses(reportPath);

  const questions = db.getQuestionsByReport(reportPath);
  const wrongQs = questions.filter((q) => !q.is_correct);

  const payload = db.loadReportData(reportPath);
  const rawList = Array.isArray(payload) ? payload : payload?.questions || [];
  const rawQuestions: Record<string, any> = {};
  for (const q of rawList) if (q && typeof q === "object") rawQuestions[q.key || ""] = q;

  const toDiagnose: any[] = [];
  for (const q of wrongQs) {
    const rq = rawQuestions[q.question_key || ""] || {};
    const kpNames = (rq.keypoints || []).map((k: any) => k.name || "");
    const modMap = kpNames.length ? classifyModule([...new Set(kpNames)], examType) : {};
    const mod = Object.keys(modMap)[0] || "";
    const qtype = kpNames.length ? classifyQuestionType(kpNames[0], mod) : mod;
    toDiagnose.push({ ...rq, question_key_db: q.question_key || "", module: mod, question_type: qtype });
  }

  if (!toDiagnose.length) {
    onEvent({ status: "done", diagnosed: 0, skipped: 0, errors: 0, batches: 0 });
    return;
  }

  toDiagnose.sort((a, b) => extractQnum(a.source || "") - extractQnum(b.source || ""));

  const BATCH_SIZE = 5;
  const batches: any[][] = [];
  for (let i = 0; i < toDiagnose.length; i += BATCH_SIZE) batches.push(toDiagnose.slice(i, i + BATCH_SIZE));

  let diagnosed = 0;
  let errors = 0;
  const allDiags: any[] = [];

  for (let i = 0; i < batches.length; i++) {
    if (shouldCancel()) {
      onEvent({ status: "cancelled", diagnosed, skipped: 0, errors, batches: batches.length });
      return;
    }
    const batch = batches[i];
    try {
      // 单题解析始终用原版详细诊断，不随整体分析的简洁/详细切换而变短
      const results = await diagnoseErrorBatch(batch, userProfile);
      for (let j = 0; j < batch.length; j++) {
        const q = batch[j];
        const diag = results[j];
        const qk = q.question_key_db || q.key || "";
        // style 仅标记本次整体分析用的风格（simple / detail），供前端展示与按风格筛选
        db.insertPendingDiagnosis(qk, reportPath, diag.confidence, diag.explanation, diag.specific_error, diag.countermeasure, style);
        diagnosed += 1;
        allDiags.push({ module: q.module || "其他", question_type: q.question_type || q.module || "其他", specific_error: diag.specific_error || "" });
      }
    } catch (e: any) {
      errors += batch.length;
      onEvent({ status: "batch_error", msg: `第${i + 1}/${batches.length}批失败：${e?.message || e}`, batch: i + 1 });
    }
    onEvent({ status: "progress", current: diagnosed + errors, total: toDiagnose.length, batches_done: i + 1, total_batches: batches.length });
  }

  if (diagnosed > 0) {
    onEvent({ status: "summary_start", msg: "正在生成整体分析..." });
    try {
      const summary = await generateExamSummary(db, reportPath, allDiags, userProfile, style);
      db.saveExamSummary(reportPath, summary);
      onEvent({ status: "summary", content: summary });
    } catch (e: any) {
      onEvent({ status: "summary", content: `整体分析生成失败：${e?.message || e}` });
    }
    try {
      await generateContradictionAnalysis(db, true, examType);
    } catch {
      /* 矛盾分析失败不影响主流程 */
    }
  }

  onEvent({ status: "done", diagnosed, skipped: 0, errors, batches: batches.length });
}
