import { useEffect, useRef, useState } from "react";
import { Input, Button, message, Tag, Spin, Card, Select, Alert, Modal } from "antd";
import { UploadOutlined, ThunderboltOutlined, SaveOutlined, DeleteOutlined, LinkOutlined, LoginOutlined, ClearOutlined, AudioOutlined, PauseOutlined } from "@ant-design/icons";
import { useNavigate } from "react-router-dom";
import { Capacitor } from "@capacitor/core";
import { marked } from "marked";
import api from "../api/client";
import { loadConfig } from "../backend/config";
import { extractTextFromFile } from "../backend/fileText";
import { analyzeVideoNotes } from "../backend/video";
import {
  fetchBiliVideo,
  fetchBiliAudioUrl,
  openBiliLogin,
  loadBiliCookie,
  saveBiliCookie,
  clearBiliCookie,
  type BiliFetchResult,
} from "../backend/bilibili";
import {
  isLocalAsrAvailable,
  isAsrModelReady,
  ensureAsrModel,
  startAsrJob,
  getAsrJob,
  getLatestAsrJob,
  pauseAsrJob,
  type AsrJobState,
} from "../backend/localAsr";

const ACCEPT = ".txt,.md,.srt,.vtt,.docx,.pdf";
const DRAFT_KEY = "fenbi_video_draft_v1";

function fmtDur(sec: number): string {
  const t = Math.max(0, Math.floor(sec || 0));
  const h = Math.floor(t / 3600);
  const m = Math.floor((t % 3600) / 60);
  const s = t % 60;
  if (h > 0) return `${h}小时${m}分`;
  return m > 0 ? `${m}分${s}秒` : `${s}秒`;
}

function loadDraft(): any {
  try {
    const raw = localStorage.getItem(DRAFT_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

export default function VideoNotes() {
  const nav = useNavigate();
  const draftRef = useRef<any>(loadDraft());
  const draft = draftRef.current || {};
  const [title, setTitle] = useState<string>(draft.title || "");
  const [url, setUrl] = useState<string>(draft.url || "");
  const [transcript, setTranscript] = useState<string>(draft.transcript || "");
  const [handout, setHandout] = useState<string>(draft.handout || "");
  const [analyzing, setAnalyzing] = useState(false);
  const [progressMsg, setProgressMsg] = useState("");
  const [result, setResult] = useState<string>(draft.result || "");
  const [saved, setSaved] = useState(false);
  const [readingFile, setReadingFile] = useState<"" | "transcript" | "handout">("");
  const transcriptFileRef = useRef<HTMLInputElement>(null);
  const handoutFileRef = useRef<HTMLInputElement>(null);
  const hasApiKey = !!loadConfig().apiKey;
  const isNative = Capacitor.isNativePlatform();
  const transcriptRef = useRef(transcript);
  useEffect(() => {
    transcriptRef.current = transcript;
  }, [transcript]);

  // 阶段 2：B站链接自动取字幕
  const [biliInput, setBiliInput] = useState<string>(draft.biliInput || "");
  const [biliCookie, setBiliCookie] = useState(loadBiliCookie());
  const [biliInfo, setBiliInfo] = useState<BiliFetchResult | null>(draft.biliInfo || null);
  const [biliFetching, setBiliFetching] = useState(false);
  const [biliProgress, setBiliProgress] = useState("");
  const [biliLoggingIn, setBiliLoggingIn] = useState(false);
  const [manualCookie, setManualCookie] = useState("");
  const [showManualCookie, setShowManualCookie] = useState(false);
  const [lastFallback, setLastFallback] = useState("");
  const [asrBusy, setAsrBusy] = useState(false);
  const [asrPercent, setAsrPercent] = useState(0);
  const [asrMsg, setAsrMsg] = useState("");
  const [asrPaused, setAsrPaused] = useState(false);
  const [asrPausedPercent, setAsrPausedPercent] = useState(0);
  const [asrAppliedJob, setAsrAppliedJob] = useState<string>(draft.asrAppliedJob || "");
  const pollTimer = useRef<number | null>(null);
  const appliedRef = useRef<string>(draft.asrAppliedJob || "");

  // 页面草稿持久化：切后台被杀 / 重启 App 后回到这里还能接着识别
  useEffect(() => {
    const t = window.setTimeout(() => {
      try {
        localStorage.setItem(
          DRAFT_KEY,
          JSON.stringify({ title, url, transcript, handout, biliInput, biliInfo, result, asrAppliedJob }),
        );
      } catch {
        /* ignore */
      }
    }, 300);
    return () => window.clearTimeout(t);
  }, [title, url, transcript, handout, biliInput, biliInfo, result, asrAppliedJob]);

  // 把新文字稿放进「字幕 / 文字稿」：已有内容时让用户选替换还是追加
  const applyTranscriptText = (text: string, label: string) => {
    const applyReplace = () => {
      setTranscript(text);
      setSaved(false);
    };
    const applyAppend = () => {
      setTranscript((prev) => (prev.trim() ? prev.trim() + "\n\n" + text : text));
      setSaved(false);
    };
    if (transcriptRef.current.trim()) {
      Modal.confirm({
        title: "文字稿已有内容",
        content: `是否用新获取的${label}（${text.length} 字）替换当前文字稿？点「追加」则保留原内容并把新内容接在后面。`,
        okText: "替换",
        cancelText: "追加",
        onOk: applyReplace,
        onCancel: applyAppend,
      });
    } else {
      applyReplace();
    }
  };

  const stopPoll = () => {
    if (pollTimer.current != null) {
      window.clearInterval(pollTimer.current);
      pollTimer.current = null;
    }
  };

  // 识别完成：把结果放进文字稿（同一任务只应用一次）
  const applyJobDone = (jobId: string, st: AsrJobState) => {
    stopPoll();
    setAsrBusy(false);
    setAsrPercent(0);
    setAsrMsg("");
    setAsrPaused(false);
    setAsrPausedPercent(0);
    if (appliedRef.current === jobId) return;
    const text = (st.text || "").trim();
    if (!text) return;
    appliedRef.current = jobId;
    setAsrAppliedJob(jobId);
    applyTranscriptText(text, "本地语音识别文字稿");
    message.success(`本地语音识别完成：${text.length} 字，已填入文字稿（无标点，可直接分析）`);
  };

  const startPolling = (jobId: string) => {
    stopPoll();
    setAsrBusy(true);
    setAsrPaused(false);
    const tick = async () => {
      const st = await getAsrJob(jobId);
      if (!st.jobId) return;
      if (st.status === "running") {
        setAsrPercent(st.percent || 0);
        setAsrMsg(st.message || "");
        return;
      }
      if (st.status === "done") {
        applyJobDone(jobId, st);
        return;
      }
      if (st.status === "paused") {
        stopPoll();
        setAsrBusy(false);
        setAsrPercent(0);
        setAsrMsg("");
        setAsrPaused(true);
        setAsrPausedPercent(st.percent || 0);
        message.info(`识别已暂停（已完成 ${st.percent || 0}%），再点按钮会从断点继续`);
        return;
      }
      if (st.status === "error") {
        stopPoll();
        setAsrBusy(false);
        setAsrPercent(0);
        setAsrMsg("");
        message.error(st.error || "本地语音识别失败");
      }
    };
    pollTimer.current = window.setInterval(tick, 1200);
    tick();
  };

  // 本地离线语音识别（任务模式）：后台运行、断点续识别
  const doLocalAsr = async () => {
    if (!biliInfo || asrBusy) return;
    const jobId = `${biliInfo.bvid}_${biliInfo.cid}`;
    setAsrBusy(true);
    setAsrPaused(false);
    setAsrPercent(0);
    setAsrMsg("准备中...");
    try {
      if (!(await isAsrModelReady())) {
        setAsrMsg("首次使用需下载中文语音模型（约 44MB）...");
        await ensureAsrModel();
      }
      const audioUrl = await fetchBiliAudioUrl(biliInfo.bvid, biliInfo.cid);
      const st = await startAsrJob(jobId, audioUrl, `https://www.bilibili.com/video/${biliInfo.bvid}`, biliInfo.title || title);
      if (st.status === "done") {
        applyJobDone(jobId, st);
        return;
      }
      setAsrPercent(st.percent || 0);
      setAsrMsg(st.message || "准备中...");
      startPolling(jobId);
    } catch (e: any) {
      setAsrBusy(false);
      setAsrPercent(0);
      setAsrMsg("");
      message.error(e?.message || "本地语音识别失败");
    }
  };

  const doPauseAsr = async () => {
    if (!biliInfo || !asrBusy) return;
    const jobId = `${biliInfo.bvid}_${biliInfo.cid}`;
    try {
      await pauseAsrJob(jobId);
      setAsrMsg("正在暂停并保存断点...");
    } catch {
      /* ignore */
    }
  };

  // 进入页面 / App 回到前台：恢复该视频的后台识别任务
  useEffect(() => {
    const initBili = draftRef.current?.biliInfo as BiliFetchResult | null;
    if (!isNative || !initBili?.bvid) return;
    const jobId = `${initBili.bvid}_${initBili.cid}`;
    let cancelled = false;
    (async () => {
      const st = await getAsrJob(jobId);
      if (cancelled) return;
      if (!st.jobId) {
        const latest = await getLatestAsrJob();
        if (!cancelled && latest.status === "running" && latest.jobId && latest.jobId !== jobId) {
          message.info("有另一个视频正在后台识别，完成后回到对应视频页面查看");
        }
        return;
      }
      if (st.status === "running") {
        setAsrPercent(st.percent || 0);
        setAsrMsg(st.message || "");
        startPolling(jobId);
      } else if (st.status === "done") {
        if (st.text) applyJobDone(jobId, st);
      } else if (st.status === "paused") {
        setAsrPaused(true);
        setAsrPausedPercent(st.percent || 0);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    return () => stopPoll();
  }, []);

  const doFetchBili = async (pageIndex = 0) => {
    if (biliFetching) return;
    if (!biliInput.trim()) {
      message.warning("请先粘贴B站视频链接、分享文案或 BV 号");
      return;
    }
    setBiliFetching(true);
    setBiliProgress("");
    try {
      const res = await fetchBiliVideo(biliInput, { pageIndex, onProgress: setBiliProgress });
      setBiliInfo(res);
      if (res.title) setTitle((prev) => res.title || prev);
      setUrl(res.url);
      if (res.hasSubtitle) {
        applyTranscriptText(res.subtitleText, "字幕");
        message.success(`已获取字幕：${res.subtitleLang}，共 ${res.subtitleText.length} 字`);
      } else {
        setHandout((prev) => {
          let base = prev.trim();
          if (lastFallback && base.includes(lastFallback)) base = base.replace(lastFallback, "").trim();
          return base ? base + "\n\n" + res.fallbackText : res.fallbackText;
        });
        setLastFallback(res.fallbackText);
        if (res.needLogin) {
          message.warning(biliCookie ? "B站登录可能已过期，未取到字幕；已用简介/章节/热评作为补充材料" : "未登录B站，未取到字幕；已用简介/章节/热评作为补充材料");
        } else {
          message.warning("该视频没有可获取的字幕；已用简介/章节/热评作为补充材料");
        }
      }
      setSaved(false);
    } catch (e: any) {
      message.error(e?.message || "获取失败，请检查链接或网络");
    }
    setBiliFetching(false);
    setBiliProgress("");
  };

  const doBiliLogin = async () => {
    if (biliLoggingIn) return;
    setBiliLoggingIn(true);
    try {
      const ck = await openBiliLogin();
      setBiliCookie(ck);
      message.success("已读取B站登录状态，重新点「获取字幕」即可");
    } catch (e: any) {
      message.error(e?.message || "登录失败");
    }
    setBiliLoggingIn(false);
  };

  const doClearBiliCookie = () => {
    clearBiliCookie();
    setBiliCookie("");
    message.success("已清除B站登录");
  };

  const saveManualCookie = () => {
    const v = manualCookie.trim();
    if (!v.includes("SESSDATA=")) {
      message.warning("请粘贴包含 SESSDATA=... 的 Cookie 内容");
      return;
    }
    saveBiliCookie(v);
    setBiliCookie(v);
    setManualCookie("");
    message.success("已保存B站 Cookie");
  };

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
      message.warning("请先到设置里填写 AI API Key");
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
        message.success(`已按范式生成方法笔记（${res.markdown.length} 字）`);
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
    setBiliInfo(null);
    setBiliInput("");
    setLastFallback("");
    setAsrPaused(false);
    setAsrPausedPercent(0);
    appliedRef.current = "";
    setAsrAppliedJob("");
    try {
      localStorage.removeItem(DRAFT_KEY);
    } catch {
      /* ignore */
    }
  };

  const asrJobId = biliInfo ? `${biliInfo.bvid}_${biliInfo.cid}` : "";
  const asrAlreadyApplied = !!asrJobId && asrAppliedJob === asrJobId;

  return (
    <div className="vn-page" style={{ maxWidth: 900 }}>
      <div className="page-head">
        <div>
          <h2>视频笔记</h2>
          <p>B站链接自动取字幕 → 没有字幕用本地语音识别（后台可续）→ AI 按固定范式提炼方法笔记</p>
        </div>
        {!hasApiKey && <Button onClick={() => nav("/settings")}>去设置 API Key</Button>}
      </div>

      <div className={`vn-layout${result || analyzing ? " has-result" : ""}`}>
        <div className="vn-main">
      <Card
        title={<span><LinkOutlined /> B站链接自动取字幕 <Tag color="blue">免费</Tag></span>}
        style={{ marginBottom: 14 }}
        extra={
          biliCookie ? (
            <Tag color="green" style={{ marginRight: 0 }}>B站已登录</Tag>
          ) : (
            <Tag color="default" style={{ marginRight: 0 }}>B站未登录</Tag>
          )
        }
      >
        <div className="fetch-row" style={{ flexWrap: "wrap" }}>
          <Input
            placeholder="粘贴B站视频链接、分享文案或 BV 号，如 https://www.bilibili.com/video/BVxxxx"
            value={biliInput}
            onChange={(e) => setBiliInput(e.target.value)}
            onPressEnter={() => doFetchBili(0)}
            allowClear
          />
          <Button type="primary" icon={<LinkOutlined />} onClick={() => doFetchBili(0)} loading={biliFetching} disabled={biliFetching || asrBusy}>
            {biliFetching ? "获取中..." : "获取字幕"}
          </Button>
        </div>

        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center", marginTop: 10 }}>
          {isNative && (
            <Button size="small" icon={<LoginOutlined />} onClick={doBiliLogin} loading={biliLoggingIn} disabled={biliFetching}>
              {biliCookie ? "重新登录B站" : "登录B站（取字幕）"}
            </Button>
          )}
          {!isNative && !showManualCookie && (
            <Button size="small" onClick={() => setShowManualCookie(true)}>手动粘贴 SESSDATA</Button>
          )}
          {isNative && !showManualCookie && (
            <Button size="small" type="link" style={{ padding: 0 }} onClick={() => setShowManualCookie(true)} disabled={biliFetching}>
              App 内登录不了？手动粘贴 Cookie
            </Button>
          )}
          {showManualCookie && (
            <>
              <Input.Password
                size="small"
                style={{ width: 280 }}
                placeholder="浏览器登录B站后复制含 SESSDATA 的 Cookie"
                value={manualCookie}
                onChange={(e) => setManualCookie(e.target.value)}
              />
              <Button size="small" onClick={saveManualCookie}>保存 Cookie</Button>
            </>
          )}
          {biliCookie && (
            <Button size="small" icon={<ClearOutlined />} onClick={doClearBiliCookie} disabled={biliFetching}>清除登录</Button>
          )}
          {biliFetching && biliProgress && (
            <span style={{ color: "var(--muted)", fontSize: 12 }}><Spin size="small" /> {biliProgress}</span>
          )}
        </div>

        {biliInfo && (
          <div style={{ marginTop: 12 }}>
            <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center", fontSize: 13 }}>
              <Tag color="blue">{biliInfo.bvid}</Tag>
              <span>{biliInfo.owner || "未知UP主"}</span>
              <span style={{ color: "var(--muted)" }}>· 时长 {fmtDur(biliInfo.duration)}</span>
              {biliInfo.hasSubtitle ? (
                <Tag color="green">字幕：{biliInfo.subtitleLang} · {biliInfo.subtitleText.length} 字</Tag>
              ) : (
                <Tag color="orange">未取到字幕</Tag>
              )}
              {biliInfo.chapters.length > 0 && <Tag color="purple">章节 {biliInfo.chapters.length} 个</Tag>}
            </div>
            {biliInfo.pages.length > 1 && (
              <div style={{ marginTop: 8, display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
                <span className="hint" style={{ margin: 0 }}>共 {biliInfo.pages.length} 个分P：</span>
                <Select
                  size="small"
                  style={{ minWidth: 220 }}
                  value={biliInfo.pageIndex}
                  disabled={biliFetching || asrBusy}
                  options={biliInfo.pages.map((p, i) => ({ value: i, label: `P${p.page} ${p.part}` }))}
                  onChange={(i) => doFetchBili(Number(i))}
                />
              </div>
            )}
            {!biliInfo.hasSubtitle && (
              <Alert
                style={{ marginTop: 10 }}
                type="warning"
                showIcon
                message={biliInfo.needLogin ? "这个视频的字幕需要登录B站才能获取" : "这个视频没有可获取的字幕"}
                description={
                  <div>
                    <div>
                      {biliInfo.needLogin
                        ? (biliCookie
                          ? "登录可能已过期：点「重新登录B站」后再点「获取字幕」。也可以直接用下方本地语音识别，不用登录。"
                          : "点「登录B站（取字幕）」在 App 内登录后再点「获取字幕」。也可以直接用下方本地语音识别，不用登录。")
                        : "UP主没有上传CC字幕，B站也还没生成AI字幕。已把简介 / 章节 / 热评填入下方「补充要点」；想要完整讲解，用下方本地语音识别。"}
                    </div>
                    {isLocalAsrAvailable() ? (
                      <div style={{ marginTop: 8 }}>
                        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
                          <Button
                            size="small"
                            type="primary"
                            ghost
                            icon={<AudioOutlined />}
                            loading={asrBusy}
                            disabled={asrBusy || biliFetching}
                            onClick={doLocalAsr}
                            style={{ whiteSpace: "normal", height: "auto", padding: "4px 10px", textAlign: "left" }}
                          >
                            {asrBusy
                              ? "本地语音识别中..."
                              : asrPaused && asrPausedPercent > 0
                                ? `继续本地语音识别（从 ${asrPausedPercent}% 继续）`
                                : "用本地语音识别生成文字稿（免费离线）"}
                          </Button>
                          {asrBusy && (
                            <Button size="small" icon={<PauseOutlined />} onClick={doPauseAsr}>
                              暂停（保留进度）
                            </Button>
                          )}
                          {asrAlreadyApplied && !asrBusy && (
                            <span className="hint" style={{ margin: 0 }}>该视频的文字稿已由本地识别生成</span>
                          )}
                        </div>
                        {asrBusy && (
                          <div className="hint" style={{ marginTop: 6 }}>
                            {asrPercent > 0 ? `${asrPercent}% · ` : ""}{asrMsg || "处理中..."}
                          </div>
                        )}
                        {!asrBusy && asrPaused && asrPausedPercent > 0 && (
                          <div className="hint" style={{ marginTop: 6 }}>
                            上次识别停在 {asrPausedPercent}%，点上方按钮从断点继续
                          </div>
                        )}
                        <div className="hint" style={{ marginTop: 4 }}>
                          首次使用会下载约 44MB 中文语音模型（仅一次）；音频解码与识别都在本机完成，不上传音频。
                          切到后台 / 锁屏会继续识别（通知栏有进度）；暂停、被中断或重启 App 后会从断点继续。识别结果无标点，可直接分析。
                        </div>
                      </div>
                    ) : (
                      <div className="hint" style={{ marginTop: 6 }}>手机 App 内还支持「本地语音识别」：没有字幕的视频也能用音频转出文字稿。</div>
                    )}
                  </div>
                }
              />
            )}
            {biliInfo.hasSubtitle && biliInfo.subtitleOptions.length > 1 && (
              <div className="hint" style={{ marginTop: 6 }}>该视频共有 {biliInfo.subtitleOptions.length} 条字幕（{biliInfo.subtitleOptions.join(" / ")}），已默认选中文。</div>
            )}
          </div>
        )}

        <div className="hint">
          全程在手机上完成、免费：字幕直接从B站获取（需在 App 内登录一次B站，仅本地保存 SESSDATA），不下载视频、不调用语音/视觉付费接口。没字幕的视频会用简介 / 章节 / 热评兜底，或用本地语音识别。
        </div>
      </Card>

      <Card title="1. 视频信息（自动填入，可修改）" style={{ marginBottom: 14 }}>
        <div className="fetch-row" style={{ flexWrap: "wrap" }}>
          <Input placeholder="视频标题（不填则用文件名）" value={title} onChange={(e) => setTitle(e.target.value)} />
          <Input placeholder="视频链接（可选，仅作为来源记录）" value={url} onChange={(e) => setUrl(e.target.value)} />
        </div>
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
          placeholder="点上方「获取字幕」自动填入；也可以把视频字幕（.srt/.vtt 可直接粘贴）或文字稿粘贴到这里，或上传 .txt / .srt / .docx / .pdf"
        />
        <div className="hint">
          当前已输入 {transcript.length} 字{transcript.trim() ? " · 含时间戳的字幕会自动转成 [mm:ss] 形式，方便 AI 标出回看时间点" : ""}
        </div>
      </Card>

      <Card
        title={<span>3. 配套讲义 / 补充要点 <Tag>可选</Tag></span>}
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
          placeholder="可选：粘贴或上传配套讲义（PDF / DOCX / TXT / MD）。也可以把视频里板书 / 图表 / 例题的关键词敲在这里；没字幕的视频，简介 / 章节 / 热评会自动填到这里"
        />
        <div className="hint">当前补充材料 {handout.length} 字 · 扫描版 PDF 无法提取文字，需要先 OCR</div>
      </Card>

      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 8 }}>
        <Button type="primary" icon={<ThunderboltOutlined />} onClick={doAnalyze} loading={analyzing} disabled={analyzing || readingFile !== "" || biliFetching || asrBusy}>
          {analyzing ? "AI 正在分析..." : "开始 AI 分析"}
        </Button>
        <Button icon={<DeleteOutlined />} onClick={clearAll} disabled={analyzing || biliFetching || asrBusy}>清空</Button>
      </div>
      <div className="hint" style={{ marginBottom: 16 }}>
        AI 按固定范式输出：最多 3 个核心方法（每个 4 步内）、2 个例题、4 个回看时间点，全文约 600~900 字；若仍被截断会自动压缩重试，不会再出现写到一半断掉。
      </div>
        </div>

        <div className="vn-side">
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
          title={`4. AI 方法笔记${result ? `（${result.length} 字）` : ""}`}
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
      </div>
    </div>
  );
}
