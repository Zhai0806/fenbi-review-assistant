// 应用配置：粉笔 Cookie + DeepSeek API Key，存 localStorage（App 内设置页填写）

export interface AppConfig {
  cookie: string;
  apiKey: string;
  baseUrl: string;
  model: string;
  routecs: string;
}

const CFG_KEY = "fenbi_app_config_v1";

const DEFAULTS: AppConfig = {
  cookie: "",
  apiKey: "",
  baseUrl: "https://api.deepseek.com",
  model: "deepseek-chat",
  routecs: "xingce",
};

export function loadConfig(): AppConfig {
  try {
    const raw = localStorage.getItem(CFG_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      return { ...DEFAULTS, ...parsed };
    }
  } catch {
    /* ignore */
  }
  return { ...DEFAULTS };
}

export function saveConfig(cfg: Partial<AppConfig>): AppConfig {
  const next = { ...loadConfig(), ...cfg };
  try {
    localStorage.setItem(CFG_KEY, JSON.stringify(next));
  } catch {
    /* ignore */
  }
  return next;
}

export function hasConfig(): boolean {
  const c = loadConfig();
  return !!(c.cookie && c.apiKey);
}

export function hasCookie(): boolean {
  return !!loadConfig().cookie;
}

export function hasApiKey(): boolean {
  return !!loadConfig().apiKey;
}

// 粉笔通用请求参数（对应原 config.yaml 的 fenbi 段）
export function fenbiParams(extra: Record<string, string> = {}, routecs?: string): Record<string, string> {
  const cfg = loadConfig();
  return {
    routecs: routecs || cfg.routecs || "xingce",
    kav: "125",
    av: "127",
    hav: "125",
    app: "web",
    apcid: "0",
    deviceId: "",
    gav: "2",
    ...extra,
  };
}

// 粉笔请求头（含 Cookie）
export function fenbiHeaders(): Record<string, string> {
  const cfg = loadConfig();
  return {
    priority: "u=1, i",
    accept: "application/json, text/plain, */*",
    "accept-language": "zh-CN,zh;q=0.9,en;q=0.8",
    origin: "https://spa.fenbi.com",
    referer: "https://spa.fenbi.com/",
    "user-agent":
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/149.0.0.0 Safari/537.36",
    cookie: cfg.cookie || "",
  };
}
