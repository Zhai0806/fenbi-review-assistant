// B站视频信息 / 字幕获取（纯手机、免费）：粘贴链接 → 自动取标题、简介、字幕（需 App 内登录B站）
import { Capacitor, registerPlugin } from "@capacitor/core";
import { md5 } from "js-md5";
import { httpGetJson, httpGetText } from "./http";

// WBI 签名（B站新版接口 x/player/wbi/v2 需要）：旧接口 x/player/v2 会返回空字幕甚至别的视频的字幕
const MIXIN_TAB = [
  46, 47, 18, 2, 53, 8, 23, 32, 15, 50, 10, 31, 58, 3, 45, 35,
  27, 43, 5, 49, 33, 9, 42, 19, 29, 28, 14, 39, 12, 38, 41, 13,
  37, 48, 7, 16, 24, 55, 40, 61, 26, 17, 0, 1, 60, 51, 30, 4,
  22, 25, 54, 21, 56, 59, 6, 63, 57, 62, 11, 36, 20, 34, 44, 52,
];

function getMixinKey(orig: string): string {
  return MIXIN_TAB.map((i) => orig[i] || "").join("").slice(0, 32);
}

function signWbi(params: Record<string, string>, imgKey: string, subKey: string): Record<string, string> {
  const p: Record<string, string> = { ...params, wts: String(Math.floor(Date.now() / 1000)) };
  const query = Object.keys(p)
    .sort()
    .map((k) => `${encodeURIComponent(k)}=${encodeURIComponent(p[k].replace(/[!'()*]/g, ""))}`)
    .join("&");
  return { ...p, w_rid: md5(query + getMixinKey(imgKey + subKey)) };
}

// B站 AI 字幕的 URL 路径以「aid+cid」开头（如 /ai_subtitle/prod/717875053406399928...json），
// 用它校验字幕确实属于当前视频，防止接口抽风返回别的视频的字幕。
function subtitleMatchesVideo(url: string, aid: number, cid: number): boolean {
  if (!/ai_subtitle/i.test(url)) return true;
  const base = (url.split("/").pop() || "").split("?")[0];
  const m = base.match(/^\d{15,}/);
  if (!m) return true;
  const digits = m[0];
  const a = String(aid);
  const c = String(cid);
  return digits.startsWith(a) && digits.slice(a.length).startsWith(c);
}

const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";

const COOKIE_KEY = "fenbi_bili_cookie_v1";

export function loadBiliCookie(): string {
  try {
    return localStorage.getItem(COOKIE_KEY) || "";
  } catch {
    return "";
  }
}

export function saveBiliCookie(cookie: string) {
  const v = (cookie || "").trim();
  if (v) localStorage.setItem(COOKIE_KEY, v);
}

export function clearBiliCookie() {
  localStorage.removeItem(COOKIE_KEY);
}

// App 内打开B站网页登录，读取 SESSDATA（原生插件 FenbiLogin 支持 target=bilibili）
const NativeLogin = registerPlugin<any>("FenbiLogin");

export async function openBiliLogin(): Promise<string> {
  if (!Capacitor.isNativePlatform()) {
    throw new Error("App 内登录仅在手机端可用；电脑浏览器预览请手动粘贴 SESSDATA");
  }
  const res = await NativeLogin.openLogin({ target: "bilibili" });
  if (res?.error) throw new Error(res.error);
  const cookie = String(res?.cookie || "");
  if (!/SESSDATA=/.test(cookie)) throw new Error("还没有检测到B站登录（SESSDATA），请先完成B站登录");
  // 只保留取字幕需要的字段，避免把无关 Cookie 存太多
  const keep: string[] = [];
  for (const part of cookie.split(";")) {
    const p = part.trim();
    if (/^(SESSDATA|bili_jct|DedeUserID|buvid3)=/.test(p)) keep.push(p);
  }
  const cleaned = keep.length ? keep.join("; ") : cookie;
  saveBiliCookie(cleaned);
  return cleaned;
}

// 从链接 / 分享文案 / BV 号中提取 BV 号；短链（b23.tv）会尝试解析
export function parseBvid(input: string): string {
  const text = String(input || "").trim();
  const hit = text.match(/BV[0-9A-Za-z]{10}/);
  return hit ? hit[0] : "";
}

export interface BiliPage {
  cid: number;
  page: number;
  part: string;
  duration: number;
}

export interface BiliFetchResult {
  bvid: string;
  title: string;
  url: string;
  owner: string;
  duration: number;
  desc: string;
  cid: number;
  pages: BiliPage[];
  pageIndex: number;
  hasSubtitle: boolean;
  subtitleLang: string;
  subtitleText: string;
  subtitleOptions: string[];
  chapters: string[];
  comments: string;
  needLogin: boolean;
  fallbackText: string;
}

function fmtTime(sec: number): string {
  const t = Math.max(0, Math.floor(sec || 0));
  const h = Math.floor(t / 3600);
  const m = Math.floor((t % 3600) / 60);
  const s = t % 60;
  const ss = String(s).padStart(2, "0");
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${ss}` : `${String(m).padStart(2, "0")}:${ss}`;
}

function stripEm(s: string): string {
  return String(s || "").replace(/<[^>]+>/g, "").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").trim();
}

async function resolveBvid(input: string): Promise<string> {
  const direct = parseBvid(input);
  if (direct) return direct;
  const urlHit = String(input || "").match(/https?:\/\/[^\s"'，。]+/);
  if (urlHit && /(b23\.tv|bili2233\.cn|bili22\.cn|bilibili\.com)/i.test(urlHit[0])) {
    // 短链会重定向到视频页，直接读页面 HTML 里的 BV 号
    const page = await httpGetText(urlHit[0], {
      headers: { "User-Agent": UA },
      timeoutMs: 15000,
    });
    const m = String(page || "").match(/BV[0-9A-Za-z]{10}/);
    if (m) return m[0];
  }
  throw new Error("没识别到 B站 BV 号，请粘贴完整视频链接（如 https://www.bilibili.com/video/BVxxxx）或分享文案");
}

interface RawSub {
  lan: string;
  lan_doc: string;
  subtitle_url: string;
}

async function fetchSubtitleText(url: string, headers: Record<string, string>): Promise<string> {
  let u = url || "";
  if (u.startsWith("//")) u = "https:" + u;
  const data = await httpGetJson(u, { headers });
  const body = data?.body;
  if (!Array.isArray(body) || !body.length) return "";
  const lines: string[] = [];
  for (const item of body) {
    const content = String(item?.content || "").replace(/\s+/g, " ").trim();
    if (!content) continue;
    lines.push(`[${fmtTime(Number(item?.from || 0))}] ${content}`);
  }
  return lines.join("\n");
}

// 取音频流地址（本地语音识别用）：优先最低码率音频（约 64kbps，体积最小且足够识别），匿名也能取到
export async function fetchBiliAudioUrl(bvid: string, cid: number): Promise<string> {
  const cookie = loadBiliCookie();
  const headers: Record<string, string> = {
    "User-Agent": UA,
    Referer: `https://www.bilibili.com/video/${bvid}`,
    Origin: "https://www.bilibili.com",
    ...(cookie ? { Cookie: cookie } : {}),
  };
  const res = await httpGetJson("https://api.bilibili.com/x/player/playurl", {
    params: { bvid, cid: String(cid), fnval: "16", qn: "16", fourk: "1" },
    headers,
    timeoutMs: 20000,
  });
  if (!res || res.code !== 0) {
    throw new Error(res?.message ? `获取音频地址失败：${res.message}` : "获取音频地址失败（网络异常）");
  }
  const audios: any[] = Array.isArray(res?.data?.dash?.audio) ? res.data.dash.audio : [];
  if (!audios.length) throw new Error("没有拿到音频流（可能是付费 / 大会员专享视频）");
  audios.sort((a, b) => Number(a?.bandwidth || 0) - Number(b?.bandwidth || 0));
  const url = String(audios[0]?.baseUrl || audios[0]?.base_url || "");
  if (!url) throw new Error("音频流地址为空");
  return url;
}

export async function fetchBiliVideo(
  input: string,
  opts: { pageIndex?: number; onProgress?: (msg: string) => void } = {},
): Promise<BiliFetchResult> {
  const progress = opts.onProgress || (() => {});
  progress("正在识别视频链接...");
  const bvid = await resolveBvid(input);
  const referer = `https://www.bilibili.com/video/${bvid}`;
  const baseHeaders: Record<string, string> = {
    "User-Agent": UA,
    Referer: referer,
    Origin: "https://www.bilibili.com",
  };

  progress("正在获取视频信息...");
  const view = await httpGetJson("https://api.bilibili.com/x/web-interface/view", {
    params: { bvid },
    headers: baseHeaders,
    timeoutMs: 20000,
  });
  if (!view || view.code !== 0 || !view.data) {
    throw new Error(
      view?.message
        ? `获取视频信息失败：${view.message}`
        : "网络请求失败（电脑浏览器预览受跨站限制，请在手机 App 内使用）",
    );
  }
  const vd = view.data;
  const pages: BiliPage[] = Array.isArray(vd.pages) && vd.pages.length
    ? vd.pages.map((p: any, i: number) => ({
        cid: Number(p.cid),
        page: Number(p.page || i + 1),
        part: String(p.part || `P${i + 1}`),
        duration: Number(p.duration || 0),
      }))
    : [{ cid: Number(vd.cid), page: 1, part: "P1", duration: Number(vd.duration || 0) }];
  const pageIndex = Math.min(Math.max(0, opts.pageIndex || 0), pages.length - 1);
  const cid = pages[pageIndex].cid;
  const title = stripEm(vd.title || "");
  const desc = stripEm(vd.desc || "").replace(/^-$/, "");
  const duration = Number(vd.duration || pages[pageIndex].duration || 0);
  const owner = String(vd.owner?.name || "");

  const cookie = loadBiliCookie();
  const headers: Record<string, string> = cookie ? { ...baseHeaders, Cookie: cookie } : { ...baseHeaders };

  // 字幕列表 + 章节看点（未登录时字幕列表为空，且 need_login_subtitle=true）
  // 优先用 wbi 签名接口；旧接口 x/player/v2 实测会返回空或被风控塞入别的视频的字幕
  progress("正在检查字幕...");
  let pd: any = null;
  try {
    const nav = await httpGetJson("https://api.bilibili.com/x/web-interface/nav", {
      headers: baseHeaders,
      timeoutMs: 15000,
    });
    const wbiImg = nav?.data?.wbi_img;
    if (wbiImg?.img_url && wbiImg?.sub_url) {
      const imgKey = String(wbiImg.img_url).split("/").pop()!.split(".")[0];
      const subKey = String(wbiImg.sub_url).split("/").pop()!.split(".")[0];
      const signed = signWbi({ bvid, cid: String(cid) }, imgKey, subKey);
      const wbiRes = await httpGetJson("https://api.bilibili.com/x/player/wbi/v2", {
        params: signed,
        headers,
        timeoutMs: 20000,
      });
      if (wbiRes?.code === 0 && wbiRes.data) pd = wbiRes.data;
    }
  } catch {
    pd = null;
  }
  if (!pd) {
    const player = await httpGetJson("https://api.bilibili.com/x/player/v2", {
      params: { bvid, cid: String(cid) },
      headers,
      timeoutMs: 20000,
    });
    pd = player?.data || {};
  }
  const allSubs: RawSub[] = (Array.isArray(pd?.subtitle?.subtitles) ? pd.subtitle.subtitles : []).filter(
    (s: RawSub) => s && s.subtitle_url,
  );
  const rawSubs: RawSub[] = allSubs.filter((s) => subtitleMatchesVideo(s.subtitle_url, Number(vd.aid), cid));
  const needLogin = allSubs.length === 0 && (!!pd.need_login_subtitle || !cookie);

  const subtitleOptions = rawSubs.map((s) => s.lan_doc || s.lan || "字幕");
  let subtitleLang = "";
  let subtitleText = "";
  if (rawSubs.length) {
    const pick =
      rawSubs.find((s) => s.lan === "zh-CN" && !/ai/i.test(s.lan)) ||
      rawSubs.find((s) => s.lan === "zh-Hans") ||
      rawSubs.find((s) => /^zh/i.test(s.lan)) ||
      rawSubs.find((s) => /^ai-zh/i.test(s.lan)) ||
      rawSubs[0];
    progress(`正在下载字幕（${pick.lan_doc || pick.lan}）...`);
    try {
      subtitleText = await fetchSubtitleText(pick.subtitle_url, headers);
      subtitleLang = pick.lan_doc || pick.lan || "字幕";
    } catch {
      subtitleText = "";
    }
  }

  const chapters: string[] = [];
  const points = Array.isArray(pd?.view_points) ? pd.view_points : [];
  for (const pt of points) {
    const c = stripEm(pt?.content || "");
    if (c) chapters.push(`[${fmtTime(Number(pt?.from || 0))}] ${c}`);
  }

  // 没有字幕时：用简介 + 章节 + 热评（可能含课代表总结）拼一份辅助材料
  let comments = "";
  if (!subtitleText) {
    progress("正在获取热门评论作为补充材料...");
    try {
      const rep = await httpGetJson("https://api.bilibili.com/x/v2/reply", {
        params: { type: "1", oid: String(vd.aid), sort: "2", ps: "20", pn: "1" },
        headers,
        timeoutMs: 15000,
      });
      const list: any[] = Array.isArray(rep?.data?.replies) ? rep.data.replies : [];
      const picked: string[] = [];
      for (const r of list) {
        const msg = stripEm(r?.content?.message || "").replace(/\s+/g, " ");
        if (msg.length < 15) continue;
        if (/^(回复|转发|点赞|关注|一键三连|来了|前排|打卡)/.test(msg) && msg.length < 30) continue;
        picked.push(msg.length > 300 ? msg.slice(0, 300) + "..." : msg);
        if (picked.length >= 12) break;
      }
      comments = picked.map((m, i) => `${i + 1}. ${m}`).join("\n");
    } catch {
      comments = "";
    }
  }

  const hasSubtitle = !!subtitleText;
  let fallbackText = "";
  if (!hasSubtitle) {
    const blocks: string[] = [];
    blocks.push("【无字幕·辅助材料】");
    blocks.push(
      needLogin
        ? cookie
          ? "说明：B站登录已过期，无法获取该视频字幕。以下内容来自视频简介、章节和热门评论，不含老师口述的完整讲解，方法细节可能不全。"
          : "说明：未登录B站，无法获取该视频字幕。以下内容来自视频简介、章节和热门评论，不含老师口述的完整讲解，方法细节可能不全。"
        : "说明：该视频没有可获取的字幕（UP主未上传CC字幕，或AI字幕尚未生成）。以下内容来自视频简介、章节和热门评论，不含老师口述的完整讲解，方法细节可能不全。",
    );
    if (desc) blocks.push(`\n【视频简介】\n${desc}`);
    if (chapters.length) blocks.push(`\n【视频章节】\n${chapters.join("\n")}`);
    if (comments) blocks.push(`\n【热门评论（可能含课代表总结，未经核实）】\n${comments}`);
    blocks.push("\n（建议：回看视频时把板书 / 图表 / 例题的关键词补充到“配套讲义 / 补充要点”里再分析）");
    fallbackText = blocks.join("\n");
  }

  return {
    bvid,
    title,
    url: `https://www.bilibili.com/video/${bvid}${pages.length > 1 && pageIndex > 0 ? `?p=${pageIndex + 1}` : ""}`,
    owner,
    duration,
    desc,
    cid,
    pages,
    pageIndex,
    hasSubtitle,
    subtitleLang,
    subtitleText,
    subtitleOptions,
    chapters,
    comments,
    needLogin,
    fallbackText,
  };
}
