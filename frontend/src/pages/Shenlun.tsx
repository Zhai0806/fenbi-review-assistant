import { useEffect, useState } from "react";
import { Card, Tabs, Select, Input, Button, message, Tag, Space } from "antd";
import { useNavigate } from "react-router-dom";
import api from "../api/client";
import { hasCookie, hasApiKey } from "../backend/config";

function stripHtml(html: string) {
  return html?.replace(/<[^>]+>/g, "") || "";
}

export default function Shenlun() {
  const nav = useNavigate();
  const [exams, setExams] = useState<any[]>([]);
  const [examId, setExamId] = useState<number | null>(null);
  const [questions, setQuestions] = useState<any[]>([]);
  const [materials, setMaterials] = useState<any[]>([]);
  const [fetchKey, setFetchKey] = useState("");
  const [fetching, setFetching] = useState(false);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [evalResults, setEvalResults] = useState<Record<number, any>>({});
  const [evaluating, setEvaluating] = useState<Record<number, boolean>>({});
  const [phrases, setPhrases] = useState<any[]>([]);
  const [phraseText, setPhraseText] = useState("");
  const [phraseTag, setPhraseTag] = useState("");
  const [phraseCat, setPhraseCat] = useState("金句");
  const cookieReady = hasCookie();

  useEffect(() => {
    api.get("/shenlun/exams").then((r) => setExams(r.data));
    api.get("/shenlun/phrases").then((r) => setPhrases(r.data || []));
  }, []);

  const loadExam = (id: number) => {
    setExamId(id);
    api.get(`/shenlun/exams/${id}`).then((r) => {
      setQuestions(r.data.questions || []);
      setMaterials(r.data.materials || []);
      setAnswers(r.data.answers || {});
      setEvalResults({});
    });
  };

  const doFetch = async () => {
    if (!fetchKey.trim() || fetching) return;
    setFetching(true);
    try {
      // 链接里的 examKey / paperId / checkId 由后端自动解析；Exam Key 单独粘贴也可
      const r = await api.post("/shenlun/fetch", { exam_input: fetchKey.trim() });
      if (r.data.success) {
        message.success(r.data.exam_name);
        setFetchKey("");
        api.get("/shenlun/exams").then((res) => {
          setExams(res.data);
          if (r.data.saved_id) loadExam(r.data.saved_id);
        });
      } else {
        message.error(r.data.error || "抓取失败");
      }
    } catch (e: any) {
      message.error(e?.response?.data?.detail || "抓取失败");
    }
    setFetching(false);
  };

  const saveAnswer = async (qid: number) => {
    try {
      await api.post("/shenlun/answers", { question_id: qid, answer_text: answers[qid] || "" });
      message.success("已保存作答");
    } catch (e: any) {
      message.error(e?.response?.data?.detail || "保存失败");
    }
  };

  const evaluate = async (q: any) => {
    if (!hasApiKey()) {
      message.warning("请先到「设置」填写 DeepSeek API Key，才能使用 AI 批改");
      nav("/settings");
      return;
    }
    if (!(answers[q.id] || "").trim()) {
      message.warning("请先作答，再使用 AI 批改");
      return;
    }
    setEvaluating((prev) => ({ ...prev, [q.id]: true }));
    try {
      const matText = materials.filter((m: any) => (q._material_idxs || []).includes(m.fenbi_id)).map((m: any) => stripHtml(m.content).slice(0, 500)).join("\n");
      const r = await api.post("/shenlun/evaluate", { question_id: q.id, question: stripHtml(q.content), answer: answers[q.id] || "", materials: matText, question_type: q.question_type, score: String(q.score), word_limit: q.word_limit });
      const ev = r.data || {};
      setEvalResults((prev) => ({ ...prev, [q.id]: ev }));
      if (ev.total_score === 0 && String(ev.comments || "").startsWith("批改失败")) {
        message.warning(ev.comments);
      }
    } catch (e: any) {
      message.error(e?.response?.data?.detail || "批改失败");
    }
    setEvaluating((prev) => ({ ...prev, [q.id]: false }));
  };

  const savePhrase = async () => {
    if (!phraseText.trim()) {
      message.warning("请先填写素材内容");
      return;
    }
    try {
      await api.post("/shenlun/phrases", { content: phraseText.trim(), tag: phraseTag.trim(), category: phraseCat });
      message.success("已收藏");
      setPhraseText(""); setPhraseTag("");
      api.get("/shenlun/phrases").then((r) => setPhrases(r.data || []));
    } catch (e: any) {
      message.error(e?.response?.data?.detail || "收藏失败");
    }
  };

  const delPhrase = async (id: number) => {
    try {
      await api.delete(`/shenlun/phrases/${id}`);
      api.get("/shenlun/phrases").then((r) => setPhrases(r.data || []));
      message.success("已删除");
    } catch (e: any) {
      message.error(e?.response?.data?.detail || "删除失败");
    }
  };

  return (
    <div>
      <div className="page-head"><div><h2>申论</h2><p>真题练习 · AI 批改 · 素材库</p></div></div>
      <Tabs items={[
        {
          key: "practice", label: "真题练习",
          children: <div>
            <div className="ant-card" style={{ padding: "14px 16px", marginBottom: 14 }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap", marginBottom: 10 }}>
                <h3 style={{ margin: 0 }}>抓取申论真题</h3>
                {!cookieReady && <Button size="small" onClick={() => nav("/settings")}>去设置 Cookie</Button>}
              </div>
              <div className="fetch-row" style={{ flexWrap: "wrap" }}>
                <Input
                  placeholder="粘贴申论试卷链接（或 Exam Key）"
                  value={fetchKey}
                  onChange={(e) => setFetchKey(e.target.value)}
                  onPressEnter={doFetch}
                />
                <Button type="primary" onClick={doFetch} loading={fetching} disabled={!fetchKey.trim()}>抓取</Button>
              </div>
              <p className="hint">
                手机操作：在粉笔 App 里打开申论试卷 → 右上角分享 → 复制链接 → 直接粘贴到这里，自动解析 examKey / paperId / checkId，无需电脑。
              </p>
            </div>

            <Select placeholder="选择已抓取的申论试卷" style={{ width: "100%" }}
              value={examId} onChange={loadExam}
              options={exams.map((e: any) => ({ value: e.id, label: `${e.name?.slice(0, 30)} (${e.date})` }))} />

            {questions.map((q: any) => {
              const qMats = materials.filter((m: any) => (q._material_idxs || []).includes(m.fenbi_id));
              const ev = evalResults[q.id];
              return (
                <Card key={q.id} style={{ marginTop: 12 }} title={`${q.question_number} - ${q.question_type} (${q.score}分, ${q.word_limit}字)`}>
                  {qMats.map((m: any) => <div key={m.id}><div dangerouslySetInnerHTML={{ __html: m.content?.slice(0, 3000) }} style={{ background: "#f9f9f9", padding: 12, borderRadius: 8, marginBottom: 8, maxHeight: 200, overflow: "auto" }} /></div>)}
                  <div dangerouslySetInnerHTML={{ __html: q.content }} style={{ marginTop: 8 }} />
                  <Input.TextArea rows={6} placeholder="在此作答..." value={answers[q.id] || ""}
                    onChange={(e) => setAnswers({ ...answers, [q.id]: e.target.value })} style={{ marginTop: 8 }} />
                  <Space style={{ marginTop: 8 }} wrap>
                    <Button onClick={() => saveAnswer(q.id)}>保存</Button>
                    <Button type="primary" loading={!!evaluating[q.id]} onClick={() => evaluate(q)}>AI 批改</Button>
                  </Space>
                  {ev && <Card size="small" style={{ marginTop: 8 }}>
                    <p><Tag color="blue">总评 {ev.total_score}/100</Tag></p>
                    <p>内容 {ev.content_score} | 结构 {ev.structure_score} | 语言 {ev.language_score}</p>
                    <p>点评：{ev.comments}</p>
                    <p>改进：{ev.improvement}</p>
                  </Card>}
                </Card>
              );
            })}
          </div>
        },
        {
          key: "phrases", label: "素材库",
          children: <div>
            <Space direction="vertical" style={{ marginBottom: 8, width: "100%" }}>
              <Input placeholder="内容" value={phraseText} onChange={(e) => setPhraseText(e.target.value)} />
              <Input placeholder="标签" value={phraseTag} onChange={(e) => setPhraseTag(e.target.value)} />
              <Select value={phraseCat} onChange={setPhraseCat} options={["金句", "模板", "规范表述", "领导人讲话", "名言"].map((s) => ({ value: s, label: s }))} style={{ width: "100%" }} />
              <Button onClick={savePhrase} block>收藏</Button>
            </Space>
            {phrases.map((p: any) => (
              <Card key={p.id} size="small" style={{ marginBottom: 8 }}
                extra={<Button size="small" danger type="text" onClick={() => delPhrase(p.id)}>删除</Button>}>
                <Tag>{p.category}</Tag> {p.tag && <Tag color="blue">{p.tag}</Tag>} {p.content}
              </Card>
            ))}
          </div>
        },
      ]} />
    </div>
  );
}
