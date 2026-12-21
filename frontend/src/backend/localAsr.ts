// 本地离线语音识别（原生插件 LocalAsr，Vosk）：没有字幕的视频 → 下载音频 → 手机本地识别成文字稿
// v1.9.0：改为任务（job）模式 —— 支持后台运行、暂停、断点续识别、重进页面后查询结果
import { Capacitor, registerPlugin, type PluginListenerHandle } from "@capacitor/core";

const LocalAsr = registerPlugin<any>("LocalAsr");

export interface AsrProgress {
  jobId?: string;
  stage: string;
  percent: number;
  message: string;
}

export type AsrJobStatus = "running" | "paused" | "done" | "error" | "";

export interface AsrJobState {
  jobId: string;
  status: AsrJobStatus;
  percent: number;
  message: string;
  text: string;
  error: string;
  lines: number;
  hasCheckpoint?: boolean;
}

export function isLocalAsrAvailable(): boolean {
  try {
    return Capacitor.isNativePlatform();
  } catch {
    return false;
  }
}

export async function isAsrModelReady(): Promise<boolean> {
  try {
    const r = await LocalAsr.isModelReady();
    return !!r?.ready;
  } catch {
    return false;
  }
}

export async function addAsrProgressListener(cb: (p: AsrProgress) => void): Promise<PluginListenerHandle> {
  return LocalAsr.addListener("progress", (data: any) => {
    cb({
      jobId: data?.jobId ? String(data.jobId) : undefined,
      stage: String(data?.stage || ""),
      percent: Number(data?.percent || 0),
      message: String(data?.message || ""),
    });
  });
}

export async function ensureAsrModel(): Promise<void> {
  if (!isLocalAsrAvailable()) throw new Error("本地语音识别仅在手机 App 内可用");
  await LocalAsr.ensureModel({});
}

function normalizeJob(r: any): AsrJobState {
  return {
    jobId: String(r?.jobId || ""),
    status: String(r?.status || "") as AsrJobStatus,
    percent: Number(r?.percent || 0),
    message: String(r?.message || ""),
    text: String(r?.text || ""),
    error: String(r?.error || ""),
    lines: Number(r?.lines || 0),
    hasCheckpoint: !!r?.hasCheckpoint,
  };
}

/** 开始（或从断点继续）识别任务，立即返回；用 getAsrJob 轮询进度与结果 */
export async function startAsrJob(jobId: string, url: string, referer: string, title = ""): Promise<AsrJobState> {
  if (!isLocalAsrAvailable()) throw new Error("本地语音识别仅在手机 App 内可用");
  const res = await LocalAsr.startJob({ jobId, url, referer, title });
  return normalizeJob(res);
}

export async function getAsrJob(jobId: string): Promise<AsrJobState> {
  if (!isLocalAsrAvailable()) return normalizeJob({});
  try {
    const res = await LocalAsr.getJob({ jobId });
    return normalizeJob(res);
  } catch {
    return normalizeJob({});
  }
}

export async function getLatestAsrJob(): Promise<AsrJobState> {
  if (!isLocalAsrAvailable()) return normalizeJob({});
  try {
    const res = await LocalAsr.getLatestJob({});
    return normalizeJob(res);
  } catch {
    return normalizeJob({});
  }
}

export async function pauseAsrJob(jobId: string): Promise<AsrJobState> {
  if (!isLocalAsrAvailable()) return normalizeJob({});
  try {
    const res = await LocalAsr.pauseJob({ jobId });
    return normalizeJob(res);
  } catch {
    return normalizeJob({});
  }
}

export async function discardAsrJob(jobId: string): Promise<void> {
  if (!isLocalAsrAvailable()) return;
  try {
    await LocalAsr.discardJob({ jobId });
  } catch {
    /* ignore */
  }
}
