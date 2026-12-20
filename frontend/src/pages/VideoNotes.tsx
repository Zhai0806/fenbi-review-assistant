import { useRef, useState } from "react";
import { Input, Button, message, Tag, Spin, Card } from "antd";
import { UploadOutlined, ThunderboltOutlined, SaveOutlined, DeleteOutlined } from "@ant-design/icons";
import { useNavigate } from "react-router-dom";
import { marked } from "marked";
import api from "../api/client";
import { loadConfig } from "../backend/config";
import { extractTextFromFile } from "../backend/fileText";
import { analyzeVideoNotes } from "../backend/video";

const ACCEPT = ".txt,.md,.srt,.vtt,.docx,.pdf";

export default function VideoNotes() {
  const nav = useNavigate();
  const [title, setTitle] = useState("");
  const [url, setUrl] = useState("");
  const [transcript, setTranscript] = useState("");
  const [handout, setHandout] = useState("");
  const [analyzing, setAnalyzing] = useState(false);
  const [progressMsg, setProgressMsg] = useState("");
  const [result, setResult] = useState("");
  const [saved, setSaved] = useState(false);
  const [readingFile, setReadingFile] = useState<"" | "transcript" | "handout">("");
  const transcriptFileRef = useRef<HTMLInputElement>(null);
  const handoutFileRef = useRef<HTMLInputElement>(null);
  const hasApiKey = !!loadConfig().apiKey;

  const readFile = async (file: File, target: "transcript" | "handout") => {
    setReadingFile(target);
    try {
      const text = await extractTextFromFile(file);
      if (!text.trim()) throw new Error("文件里没有提取到文字（可能是扫描版 PDF / 图片文档）");
      if (target === "transcript") {
        setTranscript((prev) => (prev.trim() ? prev.trim() + "\n\n" + text : text));
        if (!title.trim()) setTitle(file.name.replace(/\.[^.]+$/, ""));
      } else {
        setHandout((prev) => (prev.trim() ? prev.trim() + "\n\n" + text : text));
      }
      message.success(`已读取 ${file.name}（${text.length} 字）`);
      setSaved(false);
    } catch (e: any) {
      message.error(e?.message || "文件解析失败");
    }
    setReadingFile("");
  };

  const doAnalyze = async () => {
    if (analyzing) return;
    if (transcript.trim().length + handout.trim().length < 30) {
      message.warning("请先粘贴视频字幕/文字稿，或上传一份讲义文件");
      return;
    }
    if (!hasApiKey) {
      message.warning("请先到设置里填写 DeepSeek API Key");
      nav("/settings");
      return;
    }
    setAnalyzing(true);
    setResult("");
    setSaved(false);
    setProgressMsg("正在准备文字稿...");
    try {
      const res = await analyzeVideoNotes({
        title,
        url,
        transcript,
        handout,
        onProgress: (m) => setProgressMsg(m),
      });
      setResult(res.markdown);
      if (res.chunks > 0) {
        message.success(`已分析 ${res.chars} 字文字稿${res.truncated ? "（超长部分已截断）" : ""}，生成方法笔记`);
      } else {
        message.success(`已生成方法笔记（${res.chars} 字材料）`);
      }
    } catch (e: any) {
      message.error(e?.message || "分析失败，请检查 API Key 或网络");
    }
    setAnalyzing(false);
    setProgressMsg("");
  };

  const saveToNotes = async () => {
    if (!result.trim()) return;
    const noteTitle = `视频笔记：${(title || "未命名视频").slice(0, 40)}`;
    const noteContent = url.trim() ? `${result}\n\n---\n来源链接：${url.trim()}` : result;
    await api.post("/notes", { title: noteTitle, content: noteContent });
    setSaved(true);
    message.success("已保存到笔记库");
  };

  const clearAll = () => {
    setTitle(""); setUrl(""); setTranscript(""); setHandout(""); setResult(""); setSaved(false);
  };

  return (
    <div style={{ maxWidth: 900 }}>
      <div className="page-head">
        <div>
          <h2>视频笔记</h2>
          <p>阶段 1：粘贴字幕/文字稿 + 讲义 → AI 提炼考公博主的解题思路与方法卡片</p>
        </div>
        {!hasApiKey && <Button onClick={() => nav("/settings")}>去设置 API Key</Button>}
      </div>

      <Card title="1. 视频信息（可选）" style={{ marginBottom: 14 }}>
        <div className="fetch-row" style={{ flexWrap: "wrap" }}>
          <Input placeholder="视频标题（不填则用文件名）" value={title} onChange={(e) => setTitle(e.target.value)} />
          <Input placeholder="视频链接（可选，仅作为来源记录）" value={url} onChange={(e) => setUrl(e.target.value)} />
        </div>
        <p className="hint">阶段 1 不下载视频、不调用语音/视频模型，只分析你提供的字幕、文字稿或讲义文本，成本最低。</p>
      </Card>

      <Card
        title={<span>2. 字幕 / 文字稿 <Tag color="blue">必填</Tag></span>}
        style={{ marginBottom: 14 }}
        extra={
          <Button size="small" icon={<UploadOutlined />} loading={readingFile === "transcript"}
            onClick={() => transcriptFileRef.current?.click()}>
            上传文件
          </Button>
        }
      >
        <input
          ref={transcriptFileRef}
          type="file"
          accept={ACCEPT}
          style={{ display: "none" }}
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) readFile(f, "transcript");
            e.target.value = "";
          }}
        />
        <Input.TextArea
          rows={7}
          value={transcript}
          onChange={(e) => { setTranscript(e.target.value); setSaved(false); }}
          placeholder="把视频字幕（.srt/.vtt 可直接粘贴）或文字稿粘贴到这里，也可以点右上角上传 .txt / .srt / .docx / .pdf"
        />
        <div className="hint">
          当前已输入 {transcript.length} 字{transcript.trim() ? " · 含时间戳的字幕会自动转成 [mm:ss] 形式，方便 AI 标出回看时间点" : ""}
        </div>
      </Card>

      <Card
        title={<span>3. 配套讲义 / PPT / 文档 <Tag>可选</Tag></span>}
        style={{ marginBottom: 14 }}
        extra={
          <Button size="small" icon={<UploadOutlined />} loading={readingFile === "handout"}
            onClick={() => handoutFileRef.current?.click()}>
            上传讲义
          </Button>
        }
      >
        <input
          ref={handoutFileRef}
          type="file"
          accept={ACCEPT}
          style={{ display: "none" }}
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) readFile(f, "handout");
            e.target.value = "";
          }}
        />
        <Input.TextArea
          rows={4}
          value={handout}
          onChange={(e) => { setHandout(e.target.value); setSaved(false); }}
          placeholder="可选：粘贴或上传配套讲义（PDF / DOCX / TXT / MD）。图形推理、资料分析图表等只看字幕会丢画面，可以在这里补讲义文字"
        />
        <div className="hint">当前讲义 {handout.length} 字 · 扫描版 PDF 无法提取文字，需要先 OCR</div>
      </Card>

      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 16 }}>
        <Button type="primary" icon={<ThunderboltOutlined />} onClick={doAnalyze} loading={analyzing} disabled={analyzing || readingFile !== ""}>
          {analyzing ? "AI 正在分析..." : "开始 AI 分析"}
        </Button>
        <Button icon={<DeleteOutlined />} onClick={clearAll} disabled={analyzing}>清空</Button>
      </div>

      {analyzing && (
        <Card style={{ marginBottom: 14 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 10, color: "var(--muted)", fontSize: 13 }}>
            <Spin size="small" />
            <span>{progressMsg || "正在分析文字稿，请稍候..."}</span>
          </div>
        </Card>
      )}

      {result && (
        <Card
          title="4. AI 方法笔记"
          style={{ marginBottom: 14 }}
          extra={
            <Button type="primary" size="small" icon={<SaveOutlined />} onClick={saveToNotes} disabled={saved}>
              {saved ? "已保存到笔记库" : "保存到笔记库"}
            </Button>
          }
        >
          <div className="video-result" dangerouslySetInnerHTML={{ __html: marked.parse(result, { breaks: true }) as string }} />
        </Card>
      )}
    </div>
  );
}
