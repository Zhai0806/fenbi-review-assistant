import { useEffect, useState } from "react";
import { Table, Tag, Spin, Button, Tabs, message } from "antd";
import { LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, Legend } from "recharts";
import { marked } from "marked";
import api from "../api/client";

const COLORS: Record<string, string> = {
  "言语理解与表达": "#2f6fed", "数量关系": "#e53935", "判断推理": "#16a34a", "资料分析": "#f59e0b",
  "政治理论": "#8b5cf6", "常识判断": "#06b6d4", "时事政治": "#ec4899", "政治": "#6366f1",
  "经济": "#14b8a6", "管理": "#f97316", "公文": "#84cc16", "人文历史": "#a855f7",
  "科技地理": "#0ea5e9", "法律": "#ef4444", "农业农村知识": "#22c55e", "其他": "#94a3b8",
};
const FALLBACK_COLORS = ["#2f6fed", "#e53935", "#16a34a", "#f59e0b", "#8b5cf6", "#06b6d4", "#ec4899", "#14b8a6"];

// 页面级缓存：再次进入洞察时先用上次数据渲染，不闪加载态
let lastInsights: { exams: any[]; trend: any[]; contra: any } | null = null;

export default function Insights() {
  const [exams, setExams] = useState<any[]>(lastInsights?.exams || []);
  const [trendData, setTrendData] = useState<any[]>(lastInsights?.trend || []);
  const [contra, setContra] = useState<any>(lastInsights?.contra || {});
  const [loading, setLoading] = useState(!lastInsights);
  const [contraLoading, setContraLoading] = useState(false);

  const loadBase = async () => {
    try {
      const [ex, t] = await Promise.all([api.get("/exams"), api.get("/insights/exam-trend")]);
      const next = { exams: ex.data || [], trend: t.data || [], contra: lastInsights?.contra || {} };
      setExams(next.exams); setTrendData(next.trend);
      lastInsights = next;
    } catch (err) {
      console.error("Insights base load failed:", err);
    }
    setLoading(false);
  };

  const loadContra = async (force = false) => {
    setContraLoading(true);
    try {
      const c = await api.get("/insights/contradiction", force ? { params: { force: 1 } } : undefined);
      setContra(c.data || {});
      if (lastInsights) lastInsights.contra = c.data || {};
      if (force) message.success("已按最近几次模考重新分析");
    } catch (err: any) {
      if (force) message.error(err?.response?.data?.detail || "重新分析失败");
    }
    setContraLoading(false);
  };

  useEffect(() => {
    loadBase();
    loadContra(false);
  }, []);

  if (loading) return <Spin />;

  const trendMods = [...new Set<string>(
    trendData.flatMap((d: any) => Object.keys(d).filter((k) => k !== "date" && k !== "name")),
  )].filter((m) => m !== "未归类");
  const contraEntries = Object.entries(contra || {}).filter(
    ([k, v]: [string, any]) => !k.startsWith("_") && k !== "error" && v && typeof v === "object" && !v.error,
  );

  return (
    <div>
      <div className="page-head">
        <div>
          <h2>知识洞察</h2>
          <p>看近几次模考的趋势与矛盾变化</p>
        </div>
        <Button onClick={() => loadContra(true)} loading={contraLoading} size="small">重新分析最近模考</Button>
      </div>

      <Tabs
        defaultActiveKey="trend"
        items={[
          {
            key: "trend", label: "趋势追踪",
            children: <div>
              <p style={{ color: "#999", fontSize: 13, marginBottom: 8 }}>
                各模块跨考正确率变化。向上的线=进步，向下的线=退步。只统计出现≥2次的模块。
              </p>
              <ResponsiveContainer width="100%" height={350}>
                <LineChart data={trendData}>
                  <CartesianGrid strokeDasharray="3 3" />
                  <XAxis dataKey="date" tick={{ fontSize: 11 }} />
                  <YAxis domain={[0, 100]} tickFormatter={(v) => `${v}%`} />
                  <Tooltip formatter={(v: any) => `${Number(v).toFixed(0)}%`} />
                  <Legend />
                  {trendMods.map((mod, i) => {
                    if (!trendData.some((d: any) => d[mod] !== undefined && d[mod] !== null)) return null;
                    return <Line key={mod} type="monotone" dataKey={mod} stroke={COLORS[mod] || FALLBACK_COLORS[i % FALLBACK_COLORS.length]} strokeWidth={2} dot={{ r: 4 }} connectNulls />;
                  })}
                </LineChart>
              </ResponsiveContainer>
              {!trendData.length && <p style={{ color: "#999" }}>需要≥2场考试才有趋势数据</p>}
              <div style={{ marginTop: 16 }}>
                <h4 style={{ marginBottom: 8 }}>近几次模考成绩</h4>
                <Table dataSource={[...exams].slice(0, 6)} rowKey="id" size="small" pagination={false}
                  columns={[
                    { title: "日期", dataIndex: "date", width: 100 },
                    { title: "试卷", dataIndex: "name", ellipsis: true },
                    { title: "题量", dataIndex: "total", width: 60 },
                    { title: "正确率", width: 80, render: (_: any, r: any) => `${((r.correct / Math.max(r.total, 1)) * 100).toFixed(0)}%` },
                  ]} />
              </div>
            </div>,
          },
          {
            key: "contra", label: "矛盾与变化",
            children: <div>
              {contraLoading && !contraEntries.length && (
                <div style={{ textAlign: "center", padding: 50, color: "#999" }}>
                  <Spin /><div style={{ marginTop: 10 }}>正在分析近几次模考的趋势与矛盾变化...</div>
                </div>
              )}
              {!contraLoading && !contraEntries.length && (
                <div style={{ textAlign: "center", padding: 40, color: "#999" }}>
                  {contra?.error || "暂无分析结果。至少完成 AI 诊断或点右上角「重新分析最近模考」。"}
                </div>
              )}
              {contraEntries.map(([examType, data]: [string, any]) => (
                <div key={examType} style={{ marginBottom: 24, border: "1px solid var(--line)", borderRadius: 14, overflow: "hidden", background: "#fff" }}>
                  <div style={{ padding: "10px 14px", background: "#eef4ff", fontWeight: 700, display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center" }}>
                    <span>{examType} · 近{(data.recent_exams || []).length}次趋势与矛盾</span>
                    {data.latest_exam && (
                      <span style={{ fontWeight: 400, color: "#666", fontSize: 12 }}>
                        最新：{data.latest_exam.name}（{data.latest_exam.date}）{data.latest_exam.score}
                      </span>
                    )}
                    {data._cached_at && (
                      <span style={{ marginLeft: "auto", fontWeight: 400, color: "#999", fontSize: 11 }}>
                        分析于 {new Date(data._cached_at).toLocaleString()}
                      </span>
                    )}
                  </div>
                  <div style={{ padding: 14 }}>
                    {(data.recent_exams || []).length > 0 && (
                      <div style={{ marginBottom: 16 }}>
                        <h4 style={{ marginBottom: 8 }}>近几次模考走势（从早到晚）</h4>
                        <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
                          {(data.recent_exams || []).map((ed: any, i: number) => (
                            <div key={i} style={{ flex: "1 1 150px", padding: "8px 10px", background: "#f8faff", borderRadius: 10, border: "1px solid var(--line)" }}>
                              <div style={{ fontSize: 11, color: "#94a3b8" }}>{ed.date || `第${i + 1}次`}</div>
                              <div style={{ fontSize: 12, fontWeight: 600, margin: "2px 0", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }} title={ed.name}>{ed.name}</div>
                              <div style={{ fontSize: 15, fontWeight: 800, color: "var(--primary)" }}>{ed.accuracy}%</div>
                              <div style={{ fontSize: 11, color: "#64748b" }}>{ed.correct_q}/{ed.total_q} 题 · {ed.total_time_min} 分钟</div>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    {(data.contradiction_changes || []).length > 0 && (
                      <div style={{ marginBottom: 16 }}>
                        <h4 style={{ marginBottom: 8 }}>矛盾变化（●有矛盾 ○无矛盾，从左到右=从早到晚）</h4>
                        <Table dataSource={data.contradiction_changes} rowKey="模块" size="small" pagination={false} scroll={{ x: 520 }}
                          columns={[
                            { title: "模块", dataIndex: "模块", width: 96 },
                            { title: "状态", dataIndex: "状态", width: 86, render: (v: string) => (
                              <Tag color={v === "持续存在" ? "red" : v === "新出现" ? "orange" : v === "明显缓解" ? "green" : v === "已消失" ? "default" : "blue"}>{v}</Tag>
                            ) },
                            { title: "轨迹", dataIndex: "出现轨迹", width: 80, render: (v: string) => <span style={{ letterSpacing: 2, color: "#e5484d" }}>{v}</span> },
                            { title: "最近矛盾", dataIndex: "最近矛盾", width: 150 },
                            { title: "最新正确率", dataIndex: "最新正确率", width: 90, render: (v: any) => (v != null ? `${v}%` : "—") },
                            { title: "用时超支", dataIndex: "用时超支", width: 80, render: (v: any) => (v != null ? `${v}x` : "—") },
                          ]} />
                      </div>
                    )}

                    <div style={{ padding: 14, background: "#fffbf0", borderRadius: 10, marginBottom: 16, border: "1px solid #fde68a", lineHeight: 1.85 }}
                      dangerouslySetInnerHTML={{ __html: marked.parse(data.analysis || "", { breaks: true }) as string }} />

                    {(data.cascade || []).length > 0 && <div style={{ marginBottom: 16 }}>
                      <h4 style={{ color: "#e53935", marginBottom: 8 }}>最新一次连锁影响</h4>
                      {data.cascade.map((c: any, i: number) => (
                        <div key={i} style={{ padding: 8, marginBottom: 6, background: "#fff3f3", borderRadius: 6, border: "1px solid #ffcdd2" }}>
                          <div><strong>{c["超时模块"]}</strong> 超时 {c["超时倍数"]} 倍（正确率仅{c["正确率"]}%）</div>
                          <div style={{ marginTop: 4 }}>挤压了：{c["可能挤压的模块"]?.map((m: string) => <Tag key={m} color="red" style={{ marginLeft: 4 }}>{m}</Tag>)}</div>
                        </div>
                      ))}
                    </div>}

                    {(data.trends || []).length > 0 && <div style={{ marginBottom: 16 }}>
                      <h4 style={{ marginBottom: 8 }}>各模块近几次变化</h4>
                      {data.trends.map((t: any, i: number) => (
                        <div key={i} style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 8, marginBottom: 4, padding: "4px 8px", background: "#fafafa", borderRadius: 4 }}>
                          <strong style={{ width: 96 }}>{t["模块"]}</strong>
                          <span style={{ flex: 1, minWidth: 160, fontSize: 12, color: "#666" }}>{(t["趋势"] || []).map((p: any) => `${p["考试"]} ${p["正确率"]}%`).join(" → ")}</span>
                          <Tag color={t["方向"] === "↑提升" ? "green" : t["方向"] === "↓下降" ? "red" : "default"}>{t["方向"]} {t["变化"]}%</Tag>
                        </div>
                      ))}
                    </div>}

                    {data.qtype_detail && data.qtype_detail.length > 0 && <div style={{ marginBottom: 16 }}>
                      <h4 style={{ marginBottom: 8 }}>最新一次题型粒度</h4>
                      <Table dataSource={data.qtype_detail} rowKey={(r: any) => r["模块"] + r["题型"]} size="small" pagination={false} scroll={{ x: 520 }}
                        columns={[
                          { title: "模块", dataIndex: "模块", width: 100 },
                          { title: "题型", dataIndex: "题型", width: 100 },
                          { title: "题数", dataIndex: "题数", width: 50 },
                          { title: "你的", dataIndex: "你的正确率", width: 60, render: (v: number) => `${v}%` },
                          { title: "全站", dataIndex: "全站正确率", width: 60, render: (v: any) => (v != null ? `${v}%` : "?") },
                          { title: "判定", dataIndex: "判定", width: 80, render: (v: string) => <Tag color={v === "个人弱" ? "red" : v === "题目难" ? "orange" : "default"}>{v}</Tag> },
                        ]} />
                    </div>}

                    {data.timing_matrix && data.timing_matrix.length > 0 && <div>
                      <h4 style={{ marginBottom: 8 }}>最新一次用时-正确率矩阵</h4>
                      <Table dataSource={data.timing_matrix} rowKey="模块" size="small" pagination={false} scroll={{ x: 520 }}
                        columns={[
                          { title: "#", dataIndex: "序号", width: 40 },
                          { title: "模块", dataIndex: "模块", width: 100 },
                          { title: "题数", dataIndex: "题数", width: 50 },
                          { title: "正确率", dataIndex: "正确率", width: 70, render: (v: number) => `${v}%` },
                          { title: "平均用时", dataIndex: "平均用时秒", width: 70, render: (v: number) => `${v}秒` },
                          { title: "预算", dataIndex: "预算秒", width: 60, render: (v: number) => `${v}秒` },
                          { title: "超支", dataIndex: "超支比例", width: 70, render: (v: number) => <span style={{ color: v > 1.3 ? "#e53935" : v > 1.1 ? "#ff9800" : "#4caf50" }}>{v.toFixed(1)}x</span> },
                        ]} />
                    </div>}
                  </div>
                </div>
              ))}
            </div>,
          },
        ]}
      />
    </div>
  );
}
