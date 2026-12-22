import { useEffect, useState, useRef } from "react";
import { useNavigate } from "react-router-dom";
import { Select, Button, Tag, Space, message, Card } from "antd";
import { OrderedListOutlined, FileTextOutlined, SearchOutlined } from "@ant-design/icons";
import { marked } from "marked";
import api from "../api/client";
import { runDiagnose as runDiagnoseBackend } from "../backend/api";
import { hasApiKey } from "../backend/config";
import type { DiagnoseSummaryStyle as DiagnoseStyle } from "../backend/analysis";

const DIAG_STYLE_KEY = "fenbi_diag_style_v1";
const diagStyleLabel = (style?: string) => (style === "simple" ? "简洁版" : "详细版");
// 诊断风格（整体分析）说明

const MOD_ORDER = ["政治理论", "常识判断", "言语理解与表达", "数量关系", "判断推理", "资料分析",
  "时事政治", "政治", "经济", "管理", "公文", "人文历史", "科技地理", "法律", "农业农村知识", "其他"];

function idxToL(i: string | number) {
  return { "0": "A", "1": "B", "2": "C", "3": "D" }[String(i)] || String(i);
}

export default function ExamReview() {
  const nav = useNavigate();
  const [exams, setExams] = useState<any[]>([]);
  const [examId, setExamId] = useState(0);
  const [exam, setExam] = useState<any>(null);
  const [showCard, setShowCard] = useState(false);
  const [showDiagCard, setShowDiagCard] = useState(false);
  const [noteKeys, setNoteKeys] = useState<Record<string, boolean>>({});
  const [pDiags, setPDiags] = useState<any[]>([]);
  const [diagnosing, setDiagnosing] = useState(false);
  const [examSummary, setExamSummary] = useState("");
  const [viewMode, setViewMode] = useState<"review" | "diagnose">("review");
  // 整体分析风格：detail = 专业详细（原版，默认）；simple = 简洁通俗（说人话、一针见血）。只影响顶部整体分析，单题解析不变
  const [diagStyle, setDiagStyle] = useState<DiagnoseStyle>(() => {
    try {
      return localStorage.getItem(DIAG_STYLE_KEY) === "simple" ? "simple" : "detail";
    } catch {
      return "detail";
    }
  });
  const changeDiagStyle = (v: DiagnoseStyle) => {
    setDiagStyle(v);
    try {
      localStorage.setItem(DIAG_STYLE_KEY, v);
    } catch {
      /* ignore */
    }
  };
  const activeMods = MOD_ORDER;
  const qRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const diagRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const diagAbortRef = useRef<boolean>(false);

  useEffect(() => {
    api.get("/exams").then(r => { setExams(r.data); if (r.data.length) setExamId(r.data[0].id); });
  }, []);
  useEffect(() => {
    if (!examId) return; nav(`/exam/${examId}`, { replace: true });
    Promise.all([api.get(`/exams/${examId}`), api.get("/diagnoses", { params: { exam_id: examId } })]).then(([e, d]) => {
      if (e.data?.error) {
        // 该模考不存在（例如导航默认 /exam/1 已被删除），回退到最近一场
        api.get("/exams").then((r2) => {
          const list = r2.data || [];
          if (list.length && list[0].id !== examId) setExamId(list[0].id);
          else setExam(null);
        });
        return;
      }
      setExam(e.data); setPDiags(d.data || []);
      if (e.data.summary) setExamSummary(e.data.summary);
    });
  }, [examId]);

  const applyNote = (key: string, note: string) => {
    setExam((prev: any) => prev ? {
      ...prev,
      questions: (prev.questions || []).map((q: any) => (q.key === key ? { ...q, user_note: note } : q)),
    } : prev);
  };

  const runDiagnose = async () => {
    if (!hasApiKey()) {
      message.warning("请先到「设置」填写 AI API Key，才能使用 AI 诊断");
      nav("/settings");
      return;
    }
    setDiagnosing(true);
    setExamSummary("");
    diagAbortRef.current = false;
    try {
      await runDiagnoseBackend(examId, diagStyle, (data) => {
        if (data.status === 'progress') {
          // 可选：未来加进度条
        } else if (data.status === 'summary') {
          setExamSummary(data.content);
        } else if (data.status === 'done') {
          api.get('/diagnoses', { params: { exam_id: examId } }).then(r => setPDiags(r.data));
          api.get(`/exams/${examId}`).then(r => setExam(r.data));
          message.success(`诊断完成（整体分析：${diagStyleLabel(diagStyle)}）：${data.diagnosed} 题已诊断，${data.errors} 题失败`);
        } else if (data.status === 'cancelled') {
          api.get('/diagnoses', { params: { exam_id: examId } }).then(r => setPDiags(r.data));
          message.info(`诊断已取消，已完成 ${data.diagnosed} 题`);
        } else if (data.status === 'error') {
          message.error(`诊断失败：${data.msg}`);
        } else if (data.status === 'batch_error') {
          message.warning(data.msg);
        }
      }, () => diagAbortRef.current);
    } catch (e: any) {
      message.error(`诊断请求失败：${e.message}`);
    } finally {
      setDiagnosing(false);
    }
  };

  const cancelDiagnose = () => {
    diagAbortRef.current = true;
  };
  const confirmDiag = (diagId: number) => {
    api.post(`/diagnoses/${diagId}/confirm`).then(() => {
      api.get("/diagnoses", { params: { exam_id: examId } }).then(r => setPDiags(r.data));
      api.get(`/exams/${examId}`).then(r => setExam(r.data));
    });
  };
  const scrollTo = (key: string) => { setShowCard(false); setTimeout(() => qRefs.current[key]?.scrollIntoView({ behavior: "smooth", block: "center" }), 100); };

  if (!exam) return null;

  const qs: any[] = exam.questions || [];
  const mats = exam.materials || [];
  const matByGid: Record<string, any> = {}; mats.forEach((m: any) => matByGid[m.globalId] = m);
  // 诊断总览中资料分析按材料分组（避免同一材料重复显示）
  const diagMatGroups: Record<string, any[]> = {};
  const diagNoMat: any[] = [];
  pDiags.forEach((d: any) => {
    const q = qs.find((q: any) => q.key === d.question_key);
    if (!q || q.module !== '资料分析') return;
    const mks = q.materialKeys || [];
    if (mks.length > 0) {
      mks.forEach((mk: string) => {
        if (!diagMatGroups[mk]) diagMatGroups[mk] = [];
        if (!diagMatGroups[mk].find((x: any) => x.id === d.id)) diagMatGroups[mk].push(d);
      });
    } else {
      diagNoMat.push(d);
    }
  });
  const diagKeys = new Set(pDiags.map((d: any) => d.question_key));
  const hasDiag = (q: any) => diagKeys.has(q.key);
  const hasNote = (q: any) => !!(q.user_note && q.user_note.trim());

  const modQs: Record<string, any[]> = {};
  MOD_ORDER.forEach(m => modQs[m] = []);
  qs.forEach((q: any) => {
    const mod = MOD_ORDER.includes(q.module) ? q.module : "其他";
    if (!modQs[mod]) modQs[mod] = [];
    modQs[mod].push(q);
  });
  Object.values(modQs).forEach(arr => arr.forEach((q: any, i: number) => q._mi = i + 1));

  // 资料分析分组
  const matGroups: Record<string, any[]> = {};
  (modQs["资料分析"] || []).forEach((q: any) => {
    (q.materialKeys || []).forEach((mk: string) => {
      if (!matGroups[mk]) matGroups[mk] = [];
      matGroups[mk].push(q);
    });
  });
  // 没有归属材料的资料分析题（避免因 matGroups 为空整组题不渲染）
  const dataNoMatQs = (modQs["资料分析"] || []).filter((q: any) => !(q.materialKeys || []).length);

  return (
    <div className="exam-review" style={{ maxWidth: "100%", textAlign: "left" }}>
      <div className="page-head">
        <div>
          <h2>模考复盘</h2>
          <p>{exam?.name ? `${exam.name} · ${exam.total} 题 · 正确率 ${(exam.accuracy * 100).toFixed(0)}%` : "选择一场模考开始复盘"}</p>
        </div>
      </div>
      <div className="wrap-row" style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, marginBottom: 12 }}>
        <Select value={examId} onChange={setExamId} className="full-w" style={{ width: 380, maxWidth: "100%" }}
          options={exams.map((e: any) => ({ value: e.id, label: `${e.name?.slice(0, 40)} (${e.date})` }))} />
        <Space wrap>
          <Button icon={<FileTextOutlined />} type={viewMode === "review" ? "primary" : "default"} onClick={() => setViewMode("review")}>题目浏览</Button>
          <Button icon={<SearchOutlined />} type={viewMode === "diagnose" ? "primary" : "default"} onClick={() => setViewMode("diagnose")}>
            诊断总览{pDiags.length > 0 && <Tag color="red" style={{ marginLeft: 4 }}>{pDiags.length}</Tag>}
          </Button>
          <Select
            value={diagStyle}
            onChange={changeDiagStyle}
            size="small"
            style={{ width: 200 }}
            aria-label="整体分析风格"
            options={[
              { value: "detail", label: "整体分析：详细版（原版）" },
              { value: "simple", label: "整体分析：简洁版（说人话）" },
            ]}
          />
          {diagnosing ? (
            <Button danger onClick={cancelDiagnose} size="small">⏹ 取消诊断</Button>
          ) : (
            <Button onClick={runDiagnose} size="small">{pDiags.length > 0 ? "重新诊断" : "🤖 AI诊断"}</Button>
          )}
        </Space>
      </div>

      {/* 诊断总览 */}
      {viewMode === "diagnose" && (
        pDiags.length === 0 ? (
          <div style={{ textAlign: "center", padding: 40, color: "#999" }}>
            <p>暂无 AI 诊断。</p>
            {diagnosing ? (
              <Button danger onClick={cancelDiagnose}>⏹ 取消诊断</Button>
            ) : (
              <Button type="primary" onClick={runDiagnose}>🤖 开始 AI 诊断</Button>
            )}
          </div>
        ) : (
          <>
            <div style={{ color: "#64748b", fontSize: 12, marginBottom: 12 }}>
              整体分析风格：<Tag color={pDiags[0]?.style === "simple" ? "orange" : "blue"} style={{ marginRight: 6 }}>{diagStyleLabel(pDiags[0]?.style)}</Tag>
              <span>只影响上面整场模考的整体分析；下面每道题的解析两版相同。换风格请切上方诊断风格后点「重新诊断」</span>
            </div>
            {examSummary && (
              <Card style={{ marginBottom: 16, borderLeft: "4px solid #2f6fed" }}>
                <div dangerouslySetInnerHTML={{ __html: marked.parse(examSummary, { breaks: true }) as string }} />
              </Card>
            )}
            {activeMods.map(mod => {
            const md = pDiags.filter((d: any) => qs.find((q: any) => q.key === d.question_key)?.module === mod);
            if (!md.length) return null;
            return (
              <div key={mod} style={{ marginBottom: 16 }}>
                <h3 style={{ fontSize: 14, borderBottom: "2px solid #2f6fed", paddingBottom: 4 }}>{mod} ({md.length}条)</h3>
                {mod === "资料分析" ? (
                  <>
                    {/* 按材料分组 */}
                    {Object.entries(diagMatGroups).map(([mk, gDiags]) => {
                      const mat = matByGid[mk];
                      return (
                        <div key={mk} className="stack-col" style={{ marginBottom: 16, border: "1px solid #e0e0e0", borderRadius: 8, overflow: "hidden", display: "flex", gap: 0 }}>
                          {mat && (
                            <div className="material-pane" style={{ flex: 1, background: "#f5f5f5", padding: 12, overflow: "auto", maxHeight: "70vh", fontSize: 13, lineHeight: 1.8, borderRight: "1px solid #e0e0e0" }}
                              dangerouslySetInnerHTML={{ __html: (mat.content || "").replace(/src="\/\//g, 'src="https://') }} />
                          )}
                          <div style={{ flex: 1, padding: "4px 12px 8px", overflow: "auto", maxHeight: "70vh" }}>
                            {gDiags.map((d: any) => {
                              const q = qs.find((q: any) => q.key === d.question_key);
                              return (
                                <div key={d.id} ref={(el) => { diagRefs.current[d.id] = el; }} style={{ marginTop: 8, padding: 10, background: "#f9f9f9", borderRadius: 6 }}>
                                  <div style={{ fontWeight: 600, marginBottom: 6 }}>{d.source?.replace(/.*?第(\d+)题/, "第$1题") || d.question_key?.slice(-8)}</div>
                                  {q && (
                                    <div style={{ marginBottom: 8, padding: 8, background: "#fff", borderRadius: 4, border: "1px solid #eee" }}>
                                      <div style={{ fontSize: 14, marginBottom: 4 }} dangerouslySetInnerHTML={{ __html: (q.raw_content || "").replace(/src="\/\//g, 'src="https://') }} />
                                      {(q.raw_options || []).map((opt: string, oi: number) => {
                                        const plain = (opt || "").replace(/<[^>]+>/g, "").trim();
                                        const isF = /<img/.test(opt || "");
                                        return (<span key={oi} style={{ display: "inline-block", margin: "2px 8px 2px 0", padding: "2px 6px", borderRadius: 3, fontSize: 13, background: String(q.your_answer) === String(oi) ? "#fce4ec" : String(q.correct_answer) === String(oi) ? "#e8f5e9" : "transparent", border: String(q.correct_answer) === String(oi) ? "1px solid #4caf50" : "1px solid transparent" }}>{idxToL(oi)}. {isF ? <span dangerouslySetInnerHTML={{ __html: opt.replace(/src="\/\//g, 'src="https://') }} /> : plain}</span>);
                                      })}
                                    </div>
                                  )}
                                  <div style={{ color: "#c62828" }}>❌ 错因：{d.specific_error || d.explanation || "未诊断"}</div>
                                  {d.countermeasure && <div style={{ color: "#2e7d32" }}>💡 对策：{d.countermeasure}</div>}
                                  <div style={{ color: "#888", fontSize: 12, marginTop: 2 }}>🖊 {idxToL(d.your_answer)} | ✅ {idxToL(d.correct_answer)} | 📊 全站{(q?.global_ratio != null ? (q.global_ratio * 100).toFixed(0) : '?')}% | 置信度 {(d.confidence * 100).toFixed(0)}% | 整体分析风格：{diagStyleLabel(d.style)}</div>
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      );
                    })}
                    {/* 无材料归属的题单独渲染（含材料内联） */}
                    {diagNoMat.map((d: any) => {
                      const q = qs.find((q: any) => q.key === d.question_key);
                      const mks = q?.materialKeys || [];
                      const hasMat = mks.length > 0 && mks.some((mk: string) => matByGid[mk]);
                      return (
                        <div key={d.id} ref={(el) => { diagRefs.current[d.id] = el; }} style={{ marginBottom: 8, padding: 10, background: "#f9f9f9", borderRadius: 6 }}>
                          <div style={{ fontWeight: 600, marginBottom: 6 }}>{d.source?.replace(/.*?第(\d+)题/, "第$1题") || d.question_key?.slice(-8)}</div>
                          {q && (
                            <div className="stack-col" style={{ marginBottom: 8, padding: 8, background: "#fff", borderRadius: 4, border: "1px solid #eee", display: "flex", gap: 16 }}>
                              {hasMat && (<div style={{ flex: 1.5, background: "#f5f5f5", padding: 10, borderRadius: 4, fontSize: 13, lineHeight: 1.8 }}>{mks.map((mk: string) => { const m = matByGid[mk]; return m ? <div key={mk} dangerouslySetInnerHTML={{ __html: m.content?.replace(/src="\/\//g, 'src="https://') }} /> : null; })}</div>)}
                              <div style={{ flex: 1 }}>
                                <div style={{ fontSize: 14, marginBottom: 4 }} dangerouslySetInnerHTML={{ __html: (q.raw_content || "").replace(/src="\/\//g, 'src="https://') }} />
                                {(q.raw_options || []).map((opt: string, oi: number) => {
                                  const plain = (opt || "").replace(/<[^>]+>/g, "").trim();
                                  const isF = /<img/.test(opt || "");
                                  return (<span key={oi} style={{ display: "inline-block", margin: "2px 8px 2px 0", padding: "2px 6px", borderRadius: 3, fontSize: 13, background: String(q.your_answer) === String(oi) ? "#fce4ec" : String(q.correct_answer) === String(oi) ? "#e8f5e9" : "transparent", border: String(q.correct_answer) === String(oi) ? "1px solid #4caf50" : "1px solid transparent" }}>{idxToL(oi)}. {isF ? <span dangerouslySetInnerHTML={{ __html: opt.replace(/src="\/\//g, 'src="https://') }} /> : plain}</span>);
                                })}
                              </div>
                            </div>
                          )}
                          <div style={{ color: "#c62828" }}>❌ 错因：{d.specific_error || d.explanation || "未诊断"}</div>
                          {d.countermeasure && <div style={{ color: "#2e7d32" }}>💡 对策：{d.countermeasure}</div>}
                          <div style={{ color: "#888", fontSize: 12, marginTop: 2 }}>🖊 {idxToL(d.your_answer)} | ✅ {idxToL(d.correct_answer)} | 📊 全站{(q?.global_ratio != null ? (q.global_ratio * 100).toFixed(0) : '?')}% | 置信度 {(d.confidence * 100).toFixed(0)}% | 整体分析风格：{diagStyleLabel(d.style)}</div>
                        </div>
                      );
                    })}
                  </>
                ) : (
                  md.map((d: any) => {
                    const q = qs.find((q: any) => q.key === d.question_key);
                    const mks = q?.materialKeys || [];
                    const hasMat = mks.length > 0 && mks.some((mk: string) => matByGid[mk]);
                    return (
                      <div key={d.id} ref={(el) => { diagRefs.current[d.id] = el; }} style={{ marginBottom: 8, padding: 10, background: "#f9f9f9", borderRadius: 6 }}>
                        <div style={{ fontWeight: 600, marginBottom: 6 }}>{d.source?.replace(/.*?第(\d+)题/, "第$1题") || d.question_key?.slice(-8)}</div>
                        {q && (
                          <div style={{ marginBottom: 8, padding: 8, background: "#fff", borderRadius: 4, border: "1px solid #eee", display: "flex", gap: 16 }}>
                            {hasMat && (<div style={{ flex: 1.5, background: "#f5f5f5", padding: 10, borderRadius: 4, fontSize: 13, lineHeight: 1.8 }}>{mks.map((mk: string) => { const m = matByGid[mk]; return m ? <div key={mk} dangerouslySetInnerHTML={{ __html: m.content?.replace(/src="\/\//g, 'src="https://') }} /> : null; })}</div>)}
                            <div style={{ flex: 1 }}>
                              <div style={{ fontSize: 14, marginBottom: 4 }} dangerouslySetInnerHTML={{ __html: (q.raw_content || "").replace(/src="\/\//g, 'src="https://') }} />
                              {(q.raw_options || []).map((opt: string, oi: number) => {
                                const plain = (opt || "").replace(/<[^>]+>/g, "").trim();
                                const isF = /<img/.test(opt || "");
                                return (<span key={oi} style={{ display: "inline-block", margin: "2px 8px 2px 0", padding: "2px 6px", borderRadius: 3, fontSize: 13, background: String(q.your_answer) === String(oi) ? "#fce4ec" : String(q.correct_answer) === String(oi) ? "#e8f5e9" : "transparent", border: String(q.correct_answer) === String(oi) ? "1px solid #4caf50" : "1px solid transparent" }}>{idxToL(oi)}. {isF ? <span dangerouslySetInnerHTML={{ __html: opt.replace(/src="\/\//g, 'src="https://') }} /> : plain}</span>);
                              })}
                            </div>
                          </div>
                        )}
                        <div style={{ color: "#c62828" }}>❌ 错因：{d.specific_error || d.explanation || "未诊断"}</div>
                        {d.countermeasure && <div style={{ color: "#2e7d32" }}>💡 对策：{d.countermeasure}</div>}
                        <div style={{ color: "#888", fontSize: 12, marginTop: 2 }}>🖊 {idxToL(d.your_answer)} | ✅ {idxToL(d.correct_answer)} | 📊 全站{(q?.global_ratio != null ? (q.global_ratio * 100).toFixed(0) : '?')}% | 置信度 {(d.confidence * 100).toFixed(0)}% | 整体分析风格：{diagStyleLabel(d.style)}</div>
                      </div>
                    );
                  })
                )}
              </div>
            );
          })}
        </>
      )
    )}

      {/* 题目浏览 */}
      {viewMode === "review" && activeMods.map(mod => {
        const mq = modQs[mod] || [];
        if (!mq.length) return null;
        if (mod === "资料分析") {
          return (<div key={mod} style={{ marginBottom: 24 }}>
            <h3 style={{ borderBottom: "2px solid #2f6fed", paddingBottom: 4, fontSize: 15, textAlign: "left", marginBottom: 12 }}>{mod}</h3>
            {Object.entries(matGroups).map(([mk, gqs]) => {
            const mat = matByGid[mk];
            gqs.forEach((q: any, i: number) => q._gi = i + 1);
            return (
              <div key={mk} className="stack-col" style={{ display: "flex", gap: 12, marginBottom: 24 }}>
                <div className="material-pane" style={{ flex: 1.5, background: "#fafafa", padding: 12, borderRadius: 6, fontSize: 14, lineHeight: 2, height: "80vh", overflow: "auto" }}
                  dangerouslySetInnerHTML={{ __html: (mat?.content || "").replace(/src="\/\//g, 'src="https://') }} />
                <div style={{ flex: 1, overflow: "auto", height: "80vh" }}>
                  {gqs.map((q: any) => (
                    <div key={q.key} ref={(el) => { qRefs.current[q.key] = el; }}>
                      <QuestionBlock q={q} open={!!noteKeys[q.key]} onToggle={() => setNoteKeys((prev) => ({ ...prev, [q.key]: !prev[q.key] }))} onSaved={applyNote} hasNote={hasNote} />
                    </div>
                  ))}
                </div>
              </div>
            );
          })}
          {dataNoMatQs.length > 0 && (
            <div>
              {dataNoMatQs.map((q: any) => (
                <div key={q.key} ref={(el) => { qRefs.current[q.key] = el; }}>
                  <QuestionBlock q={q} open={!!noteKeys[q.key]} onToggle={() => setNoteKeys((prev) => ({ ...prev, [q.key]: !prev[q.key] }))} onSaved={applyNote} hasNote={hasNote} />
                </div>
              ))}
            </div>
          )}
          </div>);
        }
        return (
          <div key={mod} style={{ marginBottom: 24 }}>
            <h3 style={{ borderBottom: "2px solid #2f6fed", paddingBottom: 4, fontSize: 15, textAlign: "left" }}>{mod}</h3>
            {mq.map((q: any) => (
              <div key={q.key} ref={(el) => { qRefs.current[q.key] = el; }}>
                <QuestionBlock q={q} open={!!noteKeys[q.key]} onToggle={() => setNoteKeys((prev) => ({ ...prev, [q.key]: !prev[q.key] }))} onSaved={applyNote} hasNote={hasNote} />
              </div>
            ))}
          </div>
        );
      })}

      {/* 题目页答题卡 */}
      {viewMode === "review" && (<>
        <div className="float-card-btn">
          <Button type="primary" shape="round" icon={<OrderedListOutlined />} onClick={() => setShowCard(true)} size="large">答题卡</Button>
        </div>
        <div style={{ position: "fixed", bottom: 0, left: 0, right: 0, zIndex: 1000, background: "#fff", borderTop: "2px solid #2f6fed", padding: "16px 24px", maxHeight: "50vh", overflow: "auto",
          transform: showCard ? "translateY(0)" : "translateY(100%)", transition: "transform 0.3s ease-in-out", boxShadow: "0 -4px 20px rgba(0,0,0,0.15)" }}>
        <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 8 }}><strong>答题卡</strong><span style={{ cursor: "pointer", color: "#999" }} onClick={() => setShowCard(false)}>✕ 收起</span></div>
        {activeMods.map(mod => {
          const mq2 = modQs[mod] || [];
          if (!mq2.length) return null;
          if (mod === "资料分析") {
            const gs: Record<string, any[]> = {};
            mq2.forEach((q: any) => (q.materialKeys || []).forEach((mk: string) => { if (!gs[mk]) gs[mk] = []; gs[mk].push(q); }));
            const noM = mq2.filter((q: any) => !(q.materialKeys || []).length);
            return (
              <div key={mod} style={{ marginBottom: 8 }}>
                <div style={{ fontSize: 12, fontWeight: 600, color: "#666", marginBottom: 4 }}>{mod}</div>
                {Object.entries(gs).map(([mk, gqs], gi) => (
                  <div key={mk} style={{ marginBottom: 4 }}>
                    {Object.keys(gs).length > 1 && <span style={{ fontSize: 11, color: "#999" }}>材料{gi + 1} </span>}
                    <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                      {gqs.map((q: any, i: number) => numBox(q, i + 1, scrollTo, hasDiag, hasNote))}
                    </div>
                  </div>
                ))}
                {noM.length > 0 && <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>{noM.map((q: any) => numBox(q, q._mi, scrollTo, hasDiag, hasNote))}</div>}
              </div>
            );
          }
          return (
            <div key={mod} style={{ marginBottom: 8 }}>
              <div style={{ fontSize: 12, fontWeight: 600, color: "#666", marginBottom: 4 }}>{mod}</div>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>{mq2.map((q: any) => numBox(q, q._mi, scrollTo, hasDiag, hasNote))}</div>
            </div>
          );
        })}
      </div>
      </> )}

      {/* 诊断页答题卡 */}
      {viewMode === "diagnose" && pDiags.length > 0 && (<>
        <div className="float-card-btn">
          <Button type="primary" shape="round" icon={<OrderedListOutlined />} onClick={() => setShowDiagCard(true)} size="large">错题卡 ({pDiags.length})</Button>
        </div>
        {showDiagCard && (<div style={{ position: "fixed", bottom: 0, left: 0, right: 0, zIndex: 1000, background: "#fff", borderTop: "2px solid #e53935", padding: "16px 24px", maxHeight: "50vh", overflow: "auto", boxShadow: "0 -4px 20px rgba(0,0,0,0.15)" }}>
          <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 8 }}><strong>诊断错题卡</strong><span style={{ cursor: "pointer", color: "#999" }} onClick={() => setShowDiagCard(false)}>✕ 收起</span></div>
          {activeMods.map(mod => {
            const md = pDiags.filter((d: any) => qs.find((q: any) => q.key === d.question_key)?.module === mod);
            if (!md.length) return null;
            return (<div key={mod} style={{ marginBottom: 8 }}>
              <div style={{ fontSize: 12, fontWeight: 600, color: "#666", marginBottom: 4 }}>{mod}</div>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                {md.map((d: any, di: number) => (<span key={d.id} onClick={() => { setShowDiagCard(false); setTimeout(() => diagRefs.current[d.id]?.scrollIntoView({ behavior: "smooth", block: "center" }), 100); }}
                  style={{ cursor: "pointer", display: "inline-flex", alignItems: "center", justifyContent: "center", width: 32, height: 32, borderRadius: 6, fontSize: 13, fontWeight: 600,
                    background: "#fce4ec", color: "#e53935", border: "1px solid #e53935" }}>{di + 1}</span>))}
              </div>
            </div>);
          })}
        </div>)}
      </> )}

    </div>
  );
}

function numBox(q: any, i: number, scrollTo: any, hasDiag: any, hasNote: any) {
  const unanswered = !q.your_answer || q.your_answer === "" || q.status === 0;
  const color = unanswered ? "#bbb" : q.is_correct ? "#4caf50" : "#e53935";
  const bg = unanswered ? "#f5f5f5" : q.is_correct ? "#e8f5e9" : "#fce4ec";
  return (
    <span key={q.key} onClick={() => scrollTo(q.key)} style={{ cursor: "pointer", display: "inline-flex", alignItems: "center", justifyContent: "center", width: 32, height: 32, borderRadius: 6, fontSize: 13, fontWeight: 600, background: bg, color, border: `1px solid ${color}` }}>
      {i}{hasDiag(q) ? "·" : ""}{hasNote(q) ? "✎" : ""}
    </span>
  );
}

function QuestionBlock({
  q,
  open,
  onToggle,
  onSaved,
  hasNote,
}: {
  q: any;
  open: boolean;
  onToggle: () => void;
  onSaved: (key: string, note: string) => void;
  hasNote: (q: any) => boolean;
}) {
  const wrong = !q.is_correct;
  const correct = String(q.correct_answer);
  const yours = String(q.your_answer);
  const [title, setTitle] = useState(q.source?.slice(0, 25) || "错题");
  const [note, setNote] = useState(q.user_note || "");
  const [saving, setSaving] = useState(false);
  const [syncing, setSyncing] = useState(false);

  useEffect(() => {
    setNote(q.user_note || "");
  }, [q.user_note]);

  const saveNote = async (): Promise<boolean> => {
    if (!q.key) {
      message.error("这道题缺少题目编号，无法保存笔记");
      return false;
    }
    setSaving(true);
    try {
      await api.put(`/questions/${encodeURIComponent(q.key)}`, { user_note: note });
      onSaved(q.key, note);
      message.success("笔记已保存");
      return true;
    } catch (e: any) {
      message.error(e?.response?.data?.detail || "保存失败");
      return false;
    } finally {
      setSaving(false);
    }
  };

  const syncNote = async () => {
    if (!note.trim()) {
      message.warning("请先填写笔记内容，再同步到笔记库");
      return;
    }
    if (!q.key) {
      message.error("这道题缺少题目编号，无法保存笔记");
      return;
    }
    setSyncing(true);
    try {
      await api.put(`/questions/${encodeURIComponent(q.key)}`, { user_note: note });
      onSaved(q.key, note);
      const t = title.trim() || q.source?.slice(0, 25) || "错题";
      await api.post("/notes", {
        title: t,
        content: `来源：${q.source || ""}\n\n${note.trim()}`,
      });
      message.success("已同步到笔记库");
    } catch (e: any) {
      message.error(e?.response?.data?.detail || "同步失败");
    } finally {
      setSyncing(false);
    }
  };

  return (
    <div id={q.key} style={{ marginBottom: 20, padding: "12px 0", borderBottom: "1px solid #eee", textAlign: "left" }}>
      <div style={{ fontSize: 14, fontWeight: 600, marginBottom: 8 }}>
        <span style={{ marginRight: 8 }}>{q.is_correct ? "✅" : "❌"}</span>第{q._gi || q._mi || "?"}题
        {q.question_format && q.question_format !== '单选' && <Tag color={q.question_format === '多选' ? 'orange' : q.question_format === '判断' ? 'cyan' : 'purple'} style={{ marginRight: 4, fontSize: 11 }}>{q.question_format}</Tag>}
        {hasNote(q) && <span style={{ fontSize: 12, color: "#999", marginLeft: 4 }}>📝</span>}
      </div>
      <div style={{ fontSize: 14, marginBottom: 8, lineHeight: 1.8 }}
        dangerouslySetInnerHTML={{ __html: (q.raw_content || "").replace(/src="\/\//g, 'src="https://') }} />
      <div style={{ marginBottom: 4 }}>{(q.raw_options || []).map((opt: string, oi: number) => {
        const isY = yours === String(oi), isC = correct === String(oi);
        const plain = (opt || "").replace(/<[^>]+>/g, "").trim();
        const isFormula = /<img/.test(opt || "");
        return (<span key={oi} style={{ display: "inline-block", margin: "2px 12px 2px 0", padding: "3px 8px", borderRadius: 4, fontSize: 13, background: isY ? (q.is_correct ? "#e8f5e9" : "#fce4ec") : "transparent", border: isC ? "1px solid #4caf50" : "1px solid transparent", fontWeight: isY ? 700 : 400 }}>
          {idxToL(oi)}. {isFormula ? <span dangerouslySetInnerHTML={{ __html: opt.replace(/src="\/\//g, 'src="https://') }} /> : plain}
          {isY ? " ←" : ""}{isC && !isY ? " ✅" : ""}
        </span>);
      })}</div>
      <div style={{ display: "flex", gap: 24, fontSize: 14, color: "#555", marginTop: 6, flexWrap: "wrap" }}>
        <span>✅ 正确：{idxToL(correct)}</span><span>🖊 你的：{idxToL(yours)}</span><span>⏱ {q.time_sec || "-"}s</span>
        {wrong && <span>📊 全站：{((q.global_ratio || 0) * 100).toFixed(0)}%</span>}
        <span style={{ cursor: "pointer", color: "#2f6fed" }} onClick={onToggle}>📝 笔记</span>
      </div>
      {open && (
        <div style={{ marginTop: 8, padding: 8, background: "#fafafa", borderRadius: 6 }}>
          <input
            placeholder="笔记标题"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            style={{ width: "100%", padding: "4px 8px", fontSize: 14, marginBottom: 4, border: "1px solid #ddd", borderRadius: 4 }}
          />
          <textarea
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="记下这道题的错因、技巧或易错点..."
            rows={3}
            style={{ width: "100%", padding: "4px 8px", fontSize: 14, border: "1px solid #ddd", borderRadius: 4 }}
          />
          <div style={{ display: "flex", gap: 8, marginTop: 8, flexWrap: "wrap" }}>
            <Button size="small" onClick={saveNote} loading={saving} disabled={syncing}>保存笔记</Button>
            <Button size="small" type="primary" onClick={syncNote} loading={syncing} disabled={saving}>同步至笔记库</Button>
          </div>
        </div>
      )}
    </div>
  );
}
