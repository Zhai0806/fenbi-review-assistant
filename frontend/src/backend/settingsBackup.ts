// 设置备份 / 恢复（本地「账号」机制，不依赖服务器）：
// 用「账号 + 备份密码」派生 AES-GCM 密钥，把粉笔 Cookie、DeepSeek API Key、B站登录等设置
// 加密成一个备份码；重装/换机后在设置页粘贴备份码即可恢复，明文不会离开设备。
import { loadConfig, saveConfig } from "./config";
import { loadBiliCookie, saveBiliCookie, clearBiliCookie } from "./bilibili";

const PREFIX = "FBR-BACKUP1:";
const PBKDF2_ITERATIONS = 150000;

function bytesToB64Url(bytes: Uint8Array): string {
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode.apply(null, Array.from(bytes.subarray(i, i + chunk)) as any);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function b64UrlToBytes(s: string): Uint8Array {
  let t = s.trim().replace(/-/g, "+").replace(/_/g, "/");
  while (t.length % 4) t += "=";
  const bin = atob(t);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function normAccount(account: string): string {
  return account.trim().toLowerCase();
}

async function deriveKey(account: string, password: string, salt: Uint8Array): Promise<CryptoKey> {
  const enc = new TextEncoder();
  const baseKey = await crypto.subtle.importKey("raw", enc.encode(password), "PBKDF2", false, ["deriveKey"]);
  return crypto.subtle.deriveKey(
    { name: "PBKDF2", salt: salt as any, iterations: PBKDF2_ITERATIONS, hash: "SHA-256" },
    baseKey,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

export interface BackupPayload {
  v: number;
  account: string;
  savedAt: number;
  config: {
    cookie: string;
    apiKey: string;
    baseUrl: string;
    model: string;
    routecs: string;
  };
  biliCookie: string;
}

/** 把当前本机设置加密成备份码（文本） */
export async function createSettingsBackup(account: string, password: string): Promise<string> {
  const acc = normAccount(account);
  if (!acc) throw new Error("请先填写账号标识（如邮箱或手机号）");
  if (password.length < 6) throw new Error("备份密码至少 6 位");
  if (!crypto?.subtle) throw new Error("当前环境不支持加密，请升级系统 WebView");
  const cfg = loadConfig();
  const payload: BackupPayload = {
    v: 1,
    account: acc,
    savedAt: Date.now(),
    config: {
      cookie: cfg.cookie || "",
      apiKey: cfg.apiKey || "",
      baseUrl: cfg.baseUrl || "https://api.deepseek.com",
      model: cfg.model || "deepseek-chat",
      routecs: cfg.routecs || "xingce",
    },
    biliCookie: loadBiliCookie(),
  };
  if (!payload.config.cookie && !payload.config.apiKey && !payload.biliCookie) {
    throw new Error("本机还没有可备份的配置，请先保存 Cookie / API Key");
  }
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveKey(acc, password, salt);
  const plain = new TextEncoder().encode(JSON.stringify(payload));
  const cipher = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv: iv as any }, key, plain as any));
  const combined = new Uint8Array(salt.length + iv.length + cipher.length);
  combined.set(salt, 0);
  combined.set(iv, salt.length);
  combined.set(cipher, salt.length + iv.length);
  return PREFIX + bytesToB64Url(combined);
}

export interface RestoreSummary {
  apiKey: boolean;
  fenbiCookie: boolean;
  biliCookie: boolean;
  savedAt: number;
}

/** 用备份码 + 同一账号 + 备份密码恢复设置（覆盖本机设置） */
export async function restoreSettingsBackup(code: string, account: string, password: string): Promise<RestoreSummary> {
  const acc = normAccount(account);
  if (!acc) throw new Error("请填写生成备份码时用的账号标识");
  if (!password) throw new Error("请填写备份密码");
  const raw = (code || "").trim().replace(/\s+/g, "");
  if (!raw.startsWith(PREFIX)) throw new Error("备份码格式不对，应以 FBR-BACKUP1: 开头");
  if (!crypto?.subtle) throw new Error("当前环境不支持解密，请升级系统 WebView");
  let bytes: Uint8Array;
  try {
    bytes = b64UrlToBytes(raw.slice(PREFIX.length));
  } catch {
    throw new Error("备份码内容不完整，请检查是否复制全");
  }
  if (bytes.length < 16 + 12 + 2) throw new Error("备份码内容不完整");
  const salt = bytes.slice(0, 16);
  const iv = bytes.slice(16, 28);
  const cipher = bytes.slice(28);
  try {
    const key = await deriveKey(acc, password, salt);
    const plainBuf = await crypto.subtle.decrypt({ name: "AES-GCM", iv: iv as any }, key, cipher as any);
    const payload = JSON.parse(new TextDecoder().decode(plainBuf)) as BackupPayload;
    if (normAccount(payload.account || "") !== acc) {
      throw new Error("备份码与账号标识不匹配");
    }
    const c = payload.config || ({} as BackupPayload["config"]);
    saveConfig({
      cookie: String(c.cookie || ""),
      apiKey: String(c.apiKey || ""),
      baseUrl: String(c.baseUrl || "https://api.deepseek.com"),
      model: String(c.model || "deepseek-chat"),
      routecs: String(c.routecs || "xingce"),
    });
    if (payload.biliCookie) saveBiliCookie(payload.biliCookie);
    else clearBiliCookie();
    return {
      apiKey: !!c.apiKey,
      fenbiCookie: !!c.cookie,
      biliCookie: !!payload.biliCookie,
      savedAt: Number(payload.savedAt || 0),
    };
  } catch (e: any) {
    if (e?.message && /备份码与账号|不完整|格式/.test(e.message)) throw e;
    throw new Error("解密失败：账号标识或备份密码不正确，或备份码有误");
  }
}
