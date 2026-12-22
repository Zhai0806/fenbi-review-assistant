// HTTP 请求封装：原生环境走 CapacitorHttp（绕过 CORS），浏览器开发回退 fetch

import { CapacitorHttp } from "@capacitor/core";

const isNative = (): boolean => {
  try {
    return !!(window as any).Capacitor?.isNativePlatform?.();
  } catch {
    return false;
  }
};

function buildQuery(params?: Record<string, string>): string {
  if (!params) return "";
  const usp = new URLSearchParams();
  for (const k of Object.keys(params)) {
    const v = params[k];
    if (v !== undefined && v !== null && v !== "") usp.append(k, String(v));
  }
  const s = usp.toString();
  return s ? "?" + s : "";
}

// 电脑桌面版（Electron）通过 preload 暴露的 IPC 桥发起请求，绕开浏览器 CORS
function desktopBridge(): ((req: any) => Promise<{ status: number; text: string }>) | null {
  try {
    const b = (window as any).fenbiDesktop;
    return b && typeof b.httpRequest === "function" ? b.httpRequest.bind(b) : null;
  } catch {
    return null;
  }
}

export interface HttpOpts {
  params?: Record<string, string>;
  headers?: Record<string, string>;
  data?: unknown;
  responseType?: "json" | "text";
  timeoutMs?: number;
}

// 原生层（CapacitorHttp）有个特性：只要响应头 Content-Type 含 application/json，
// 无论 responseType 传什么都会返回已解析的对象。这里统一归一化，避免调用方按字符串处理时报错。
function normalizeText(data: any): string {
  if (typeof data === "string") return data;
  if (data === null || data === undefined) return "";
  try {
    return JSON.stringify(data);
  } catch {
    return String(data);
  }
}

function normalizeJson(data: any): any {
  if (typeof data === "string") {
    try {
      return JSON.parse(data);
    } catch {
      return null;
    }
  }
  return data;
}

// 返回：responseType=json 时返回解析后的对象；text 时返回字符串；失败返回 null
export async function httpRequest(
  url: string,
  method: "GET" | "POST",
  opts: HttpOpts = {},
): Promise<any> {
  const responseType = opts.responseType || "json";
  const timeout = opts.timeoutMs || 30000;

  const desktop = desktopBridge();
  if (desktop) {
    try {
      const res = await desktop({
        url,
        method,
        params: opts.params || {},
        headers: opts.headers || {},
        data: opts.data,
        timeoutMs: timeout,
      });
      if (!res || res.status < 200 || res.status >= 300) return null;
      return responseType === "text" ? normalizeText(res.text) : normalizeJson(res.text);
    } catch {
      return null;
    }
  }

  if (isNative()) {
    try {
      const res = await CapacitorHttp.request({
        url,
        method,
        params: opts.params || {},
        headers: opts.headers || {},
        data: opts.data as any,
        responseType: responseType === "json" ? "json" : "text",
        connectTimeout: timeout,
        readTimeout: timeout,
      });
      if (res.status >= 200 && res.status < 300) {
        return responseType === "text" ? normalizeText(res.data) : normalizeJson(res.data);
      }
      return null;
    } catch {
      return null;
    }
  }

  // 浏览器回退
  try {
    const full = url + buildQuery(opts.params);
    const init: RequestInit = {
      method,
      headers: opts.headers || {},
    };
    if (opts.data !== undefined) {
      init.headers = { ...(init.headers as any), "content-type": "application/json" };
      // 调用方有时已经传了 JSON 字符串，避免二次 stringify
      init.body = typeof opts.data === "string" ? opts.data : JSON.stringify(opts.data);
    }
    const resp = await fetch(full, init);
    if (!resp.ok) return null;
    if (responseType === "text") return await resp.text();
    return await resp.json();
  } catch {
    return null;
  }
}

export async function httpGetJson(url: string, opts: HttpOpts = {}): Promise<any> {
  return httpRequest(url, "GET", { ...opts, responseType: "json" });
}

export async function httpGetText(url: string, opts: HttpOpts = {}): Promise<string> {
  return httpRequest(url, "GET", { ...opts, responseType: "text" });
}

export async function httpPostJson(url: string, data: unknown, opts: HttpOpts = {}): Promise<any> {
  return httpRequest(url, "POST", { ...opts, data, responseType: "json" });
}
