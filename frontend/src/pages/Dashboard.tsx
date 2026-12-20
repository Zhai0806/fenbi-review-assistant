import { useEffect, useState } from "react";
import { Input, Button, message, Popconfirm, Modal, Spin, Empty } from "antd";
import {
  FileTextOutlined,
  CheckCircleOutlined,
  DeleteOutlined,
  HistoryOutlined,
  ThunderboltOutlined,
} from "@ant-design/icons";
import { useNavigate } from "react-router-dom";
import api from "../api/client";
import { hasCookie } from "../backend/config";
import { fmtDate } from "../backend/activity";
import ActivityHeatmap from "../components/ActivityHeatmap";

function fmtMinutes(sec: number): string {
  const m = Math.round((sec || 0) / 60);
  if (m < 60) return `${m} 分钟`;
  return `${Math.floor(m / 60)}h ${m % 60}m`;
}

function fmtHistoryTime(ms: number): string {
  if (!ms) return "";
  try {
    const d = new Date(ms);
    return `${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  } catch {
    return "";
  }
}

export default function Dashboard() {
  const [exams, setExams] = useState<any[]>([]);
  const [fetchInput, setFetchInput] = useState("");
  const [fetching, setFetching] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyList, setHistoryList] = useState<any[]>([]);
  const nav = useNavigate();

  const loadExams = () => api.get("/exams").then((r) => setExams(r.data));
  useEffect(() => {
    loadExams();
  }, []);

  const doFetch = async (inputArg?: string) => {
    if (fetching) return;
    const input = (inputArg ?? fetchInput).trim();
    if (!input) return;
    setFetching(true);
    try {
      const r = await api.post("/exams/fetch", { input });
      if (r.data.success) {
        message.success(`${r.data.exam_name?.slice(0, 30) || "模考"} — ${r.data.total_q} 题已入库`);
        loadExams();
        setFetchInput("");
        if (inputArg) setHistoryOpen(false);
      } else if (r.data.duplicate) {
        message.warning(r.data.error || "这场模考已经抓取过了");
        loadExams();
        setFetchInput("");
      } else {
        message.error(r.data.error || "抓取失败");
      }
    } catch (e: any) {
      message.error(e?.response?.data?.detail || "抓取失败");
    }
    setFetching(false);
  };

  const openHistory = async () => {
    setHistoryOpen(true);
    setHistoryLoading(true);
    try {
      const r = await api.get("/exams/history");
      setHistoryList(Array.isArray(r.data) ? r.data : []);
    } catch (e: any) {
      message.error(e?.response?.data?.detail || "获取历史模考失败");
      setHistoryList([]);
    }
    setHistoryLoading(false);
  };

  const totalQ = exams.reduce((s, e) => s + (e.total || 0), 0);
  const totalC = exams.reduce((s, e) => s + (e.correct || 0), 0);
  const totalTime = exams.reduce((s, e) => s + (e.time_sec || 0), 0);
  const acc = totalQ > 0 ? totalC / totalQ : 0;

  const hour = new Date().getHours();
  const greeting = hour < 6 ? "夜深了" : hour < 12 ? "上午好" : hour < 18 ? "下午好" : "晚上好";

  // 艾宾浩斯复习提醒
  const today = new Date();
  const reminders: any[] = [];
  [1, 3, 7, 14].forEach((day) => {
    const target = new Date(today);
    target.setDate(today.getDate() - day);
    const dateStr = fmtDate(target);
    exams.filter((e: any) => e.date === dateStr).forEach((e: any) => reminders.push({ day, exam: e }));
  });

  const cookieReady = hasCookie();
  const fetchedKeys = new Set<string>(exams.map((e: any) => e.key).filter(Boolean));

  return (
    <div>
      <div className="page-head">
        <div>
          <h2>{greeting}，备考人</h2>
          <p>
            {exams.length ? `已录入 ${exams.length} 场模考 · 继续稳住节奏` : "还没有模考记录，先抓取一场开始复盘"}
          </p>
        </div>
        {!cookieReady && (
          <Button onClick={() => nav("/settings")}>去设置 Cookie</Button>
        )}
      </div>

      <div className="stats-grid">
        <div className="stat-card">
          <div className="ico"><FileTextOutlined /></div>
          <small>模考次数</small>
          <b>{exams.length} <span className="unit">次</span></b>
        </div>
        <div className="stat-card">
          <div className="ico"><CheckCircleOutlined /></div>
          <small>正确率</small>
          <b>{(acc * 100).toFixed(1)}%</b>
        </div>
      </div>

      <div className="grid-2col">
        <div className="ant-card" style={{ padding: "16px 18px" }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12 }}>
            <h3 style={{ margin: 0 }}>抓取新模考</h3>
            <Button type="link" size="small" icon={<HistoryOutlined />} onClick={openHistory} style={{ padding: 0 }}>
              从粉笔历史选择
            </Button>
          </div>
          <div className="fetch-row">
            <Input
              placeholder="粘贴试卷 URL 或 Exam Key"
              value={fetchInput}
              onChange={(e) => setFetchInput(e.target.value)}
              onPressEnter={() => doFetch()}
            />
            <Button type="primary" icon={<ThunderboltOutlined />} onClick={() => doFetch()} loading={fetching} disabled={!fetchInput.trim()}>
              抓取
            </Button>
          </div>
          <p className="hint">支持行测 / 职测 / 公基 / 申论。手机端可直接从粉笔历史里点选，无需电脑复制。</p>
        </div>

        <div className="ant-card" style={{ padding: "16px 18px" }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 6 }}>
            <h3 style={{ margin: 0 }}>间隔复习提醒</h3>
            {reminders.length > 0 && <span className="pill amber">{reminders.length} 场</span>}
          </div>
          {reminders.length === 0 ? (
            <p className="hint" style={{ marginTop: 10 }}>暂无需要复习的考试。做完模考后会自动提醒。</p>
          ) : (
            reminders.slice(0, 4).map((x, i) => (
              <div className="review-item" key={`${x.exam.id}-${i}`}>
                <span className={`pill ${x.day === 1 ? "red" : x.day === 3 ? "amber" : "blue"}`}>第{x.day}天</span>
                <div style={{ minWidth: 0, flex: 1 }}>
                  <b>{x.exam.name?.slice(0, 22)}</b>
                  <small>{x.exam.date} · {x.exam.total} 题</small>
                </div>
                <button className="go" onClick={() => nav(`/exam/${x.exam.id}`)}>去复盘 ›</button>
              </div>
            ))
          )}
        </div>
      </div>

      <div className="ant-card" style={{ padding: "16px 18px", marginBottom: 14 }}>
        <ActivityHeatmap />
      </div>

      <div className="ant-card" style={{ padding: "16px 18px" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 6 }}>
          <h3 style={{ margin: 0 }}>最近模考</h3>
          <span style={{ fontSize: 12, color: "var(--muted)" }}>共 {exams.length} 场</span>
        </div>
        {exams.length === 0 ? (
          <Empty description="暂无模考记录" style={{ padding: "20px 0" }} />
        ) : (
          <div className="exam-list">
            {exams.map((e: any) => {
              const rate = e.total ? e.correct / e.total : 0;
              return (
                <div className="exam-row" key={e.id} onClick={() => nav(`/exam/${e.id}`)}>
                  <span className="date">{e.date}</span>
                  <div className="name">
                    {e.name}
                    <small>{e.total} 题 · {e.type}</small>
                  </div>
                  <span className={`pill ${rate >= 0.65 ? "green" : "amber"}`}>{(rate * 100).toFixed(0)}%</span>
                  <span className="time">{fmtMinutes(e.time_sec)}</span>
                  <Popconfirm
                    title="确定删除这场模考？"
                    onConfirm={(ev) => {
                      ev?.stopPropagation();
                      api.delete(`/exams/${e.id}`).then(() => {
                        loadExams();
                        message.success("已删除");
                      });
                    }}
                    onCancel={(ev) => ev?.stopPropagation()}
                    okText="删除"
                    cancelText="取消"
                  >
                    <Button
                      type="text"
                      size="small"
                      danger
                      icon={<DeleteOutlined />}
                      onClick={(ev) => ev.stopPropagation()}
                    />
                  </Popconfirm>
                </div>
              );
            })}
          </div>
        )}
      </div>

      <Modal
        open={historyOpen}
        onCancel={() => setHistoryOpen(false)}
        footer={null}
        title="从粉笔历史选择模考"
        width={520}
      >
        {historyLoading ? (
          <div style={{ textAlign: "center", padding: 30 }}><Spin /></div>
        ) : historyList.length === 0 ? (
          <Empty description="没有可复盘的历史模考（仅显示已提交的，Cookie 过期请重新登录）" />
        ) : (
          <div style={{ maxHeight: 420, overflowY: "auto" }}>
            {historyList.map((it) => {
              const done = fetchedKeys.has(it.key);
              return (
                <div
                  key={it.key}
                  onClick={() => { if (!done) doFetch(it.key); }}
                  style={{
                    display: "flex", alignItems: "center", gap: 10, padding: "10px 6px",
                    borderBottom: "1px solid var(--line)", cursor: done ? "default" : "pointer",
                    opacity: done ? 0.55 : 1,
                  }}
                >
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontWeight: 600, fontSize: 13 }}>{it.name || it.key}</div>
                    <div style={{ fontSize: 11, color: "var(--muted)", marginTop: 2 }}>
                      {it.key}{it.total ? ` · ${it.total} 题` : ""}
                    </div>
                  </div>
                  {it.time ? <span style={{ fontSize: 11, color: "var(--muted)" }}>{fmtHistoryTime(it.time)}</span> : null}
                  <Button size="small" type={done ? "default" : "primary"} disabled={done} loading={fetching && !done}>
                    {done ? "已抓取" : "抓取"}
                  </Button>
                </div>
              );
            })}
          </div>
        )}
        <p className="hint" style={{ marginTop: 12 }}>
          Cookie 失效时去「设置」点「App 内登录粉笔」重新获取即可，不用开电脑。
        </p>
      </Modal>
    </div>
  );
}
