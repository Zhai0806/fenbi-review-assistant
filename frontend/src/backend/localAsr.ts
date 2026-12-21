// 本地离线语音识别（原生插件 LocalAsr，Vosk）：没有字幕的视频 → 下载音频 → 手机本地识别成文字稿
import { Capacitor, registerPlugin, type PluginListenerHandle } from "@capacitor/core";

const LocalAsr = registerPlugin<any>("LocalAsr");

export interface AsrProgress {
  stage: string;
  percent: number;
  message: string;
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
    cb({ stage: String(data?.stage || ""), percent: Number(data?.percent || 0), message: String(data?.message || "") });
  });
}

export async function ensureAsrModel(): Promise<void> {
  if (!isLocalAsrAvailable()) throw new Error("本地语音识别仅在手机 App 内可用");
  await LocalAsr.ensureModel({});
}

export async function transcribeAudioUrl(url: string, referer: string): Promise<{ text: string; lines: number }> {
  if (!isLocalAsrAvailable()) throw new Error("本地语音识别仅在手机 App 内可用");
  const res = await LocalAsr.transcribe({ url, referer });
  return { text: String(res?.text || ""), lines: Number(res?.lines || 0) };
}
