// 学习活跃度记录（GitHub 风格热力图）：每日停留时长 + 签到 + 补签卡
// 全部数据存 localStorage，不上传服务器

export interface ActivityState {
  /** 每个自然日累计停留秒数，key = YYYY-MM-DD */
  seconds: Record<string, number>;
  /** 每个自然日签到记录：1 = 当日签到，2 = 补签 */
  checkins: Record<string, number>;
  /** 补签卡余额 */
  coins: number;
}

const KEY = "fenbi_activity_v1";
const EVENT = "fenbi-activity-updated";
const DEFAULT_COINS = 3;

/** 停留时长达到各级绿块的阈值（分钟） */
export const LEVEL_MINUTES = [1, 15, 30, 60];
export const LEVEL_COLORS = ["#ebedf0", "#9be9a8", "#40c463", "#30a14e", "#216e39"];
export const MAKEUP_WINDOW_DAYS = 30;

export function fmtDate(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

export function todayStr(): string {
  return fmtDate(new Date());
}

/** a - b 相差的自然日数（按本地日期计算） */
export function diffDays(a: string, b: string): number {
  const [ay, am, ad] = a.split("-").map(Number);
  const [by, bm, bd] = b.split("-").map(Number);
  const ta = new Date(ay, am - 1, ad).getTime();
  const tb = new Date(by, bm - 1, bd).getTime();
  return Math.round((ta - tb) / 86400000);
}

export function loadActivity(): ActivityState {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) {
      const p = JSON.parse(raw);
      return {
        seconds: p?.seconds && typeof p.seconds === "object" ? p.seconds : {},
        checkins: p?.checkins && typeof p.checkins === "object" ? p.checkins : {},
        coins: typeof p?.coins === "number" ? p.coins : DEFAULT_COINS,
      };
    }
  } catch {
    /* ignore */
  }
  return { seconds: {}, checkins: {}, coins: DEFAULT_COINS };
}

function saveActivity(s: ActivityState): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(s));
  } catch {
    /* ignore */
  }
  try {
    window.dispatchEvent(new CustomEvent(EVENT));
  } catch {
    /* ignore */
  }
}

/** 当天是否算"有活动"（签到或停留满 1 分钟） */
export function isActiveDay(s: ActivityState, date: string): boolean {
  return !!s.checkins[date] || (s.seconds[date] || 0) >= 60;
}

/** 0=无活动 1=签到/1分钟 2=15分钟 3=30分钟 4=60分钟 */
export function dayLevel(s: ActivityState, date: string): number {
  const sec = s.seconds[date] || 0;
  const checked = !!s.checkins[date];
  if (sec >= 60 * 60) return 4;
  if (sec >= 30 * 60) return 3;
  if (sec >= 15 * 60) return 2;
  if (checked || sec >= 60) return 1;
  return 0;
}

export function levelLabel(level: number): string {
  switch (level) {
    case 4: return "深度学习（≥60分钟）";
    case 3: return "认真学（≥30分钟）";
    case 2: return "有学习（≥15分钟）";
    case 1: return "已打卡（签到/≥1分钟）";
    default: return "无学习记录";
  }
}

/** 累加停留时长（秒），由后台计时器调用 */
export function addActiveSeconds(deltaSec: number): void {
  if (!(deltaSec > 0)) return;
  const s = loadActivity();
  const t = todayStr();
  s.seconds[t] = (s.seconds[t] || 0) + Math.round(deltaSec);
  saveActivity(s);
}

/** 今日签到：每天一次，签到使当天至少亮 1 级，并奖励 1 张补签卡 */
export function checkInToday(): { ok: boolean; msg: string } {
  const s = loadActivity();
  const t = todayStr();
  if (s.checkins[t] === 1) return { ok: false, msg: "今天已经签到过了" };
  s.checkins[t] = 1;
  s.coins = (s.coins || 0) + 1;
  saveActivity(s);
  return { ok: true, msg: "签到成功，获得 1 张补签卡" };
}

/** 某天是否可以补签：过去 30 天内、不是今天、当天没有活动 */
export function canMakeup(s: ActivityState, date: string): boolean {
  const t = todayStr();
  const d = diffDays(t, date);
  if (d <= 0 || d > MAKEUP_WINDOW_DAYS) return false;
  return !isActiveDay(s, date);
}

/** 消耗 1 张补签卡补签指定日期 */
export function makeupDay(date: string): { ok: boolean; msg: string } {
  const s = loadActivity();
  if (s.checkins[date]) return { ok: false, msg: "这一天已经有记录了" };
  if (!canMakeup(s, date)) return { ok: false, msg: `只能补签过去 ${MAKEUP_WINDOW_DAYS} 天内的空白日期` };
  if ((s.coins || 0) <= 0) return { ok: false, msg: "补签卡不足，明天签到可以获得 1 张" };
  s.checkins[date] = 2;
  s.coins = (s.coins || 0) - 1;
  saveActivity(s);
  return { ok: true, msg: `已补签 ${date}` };
}

/** 连续活跃天数（从今天往前数，今天还没活动则从昨天开始数） */
export function currentStreak(s: ActivityState): number {
  const cur = new Date();
  if (!isActiveDay(s, fmtDate(cur))) cur.setDate(cur.getDate() - 1);
  let n = 0;
  for (let i = 0; i < 400; i++) {
    const d = new Date(cur);
    d.setDate(cur.getDate() - i);
    if (!isActiveDay(s, fmtDate(d))) break;
    n += 1;
  }
  return n;
}

/** 累计活跃天数与累计停留时长（秒） */
export function totalStats(s: ActivityState): { activeDays: number; totalSec: number } {
  const all = new Set<string>([...Object.keys(s.checkins), ...Object.keys(s.seconds)]);
  let activeDays = 0;
  for (const d of all) if (isActiveDay(s, d)) activeDays += 1;
  const totalSec = Object.values(s.seconds).reduce((a, b) => a + (Number(b) || 0), 0);
  return { activeDays, totalSec };
}

let trackerStarted = false;

/**
 * 启动停留时长追踪（App 全局只启动一次）。
 * 仅在页面可见时按真实时间差累计，切后台 / 锁屏期间不计时。
 * 返回停止函数。
 */
export function startActivityTracker(): () => void {
  if (trackerStarted || typeof window === "undefined") return () => {};
  trackerStarted = true;
  let last = Date.now();
  let pending = 0;

  const tick = () => {
    const now = Date.now();
    const raw = (now - last) / 1000;
    last = now;
    if (document.visibilityState !== "visible") return;
    // 单次最多计 60 秒，避免休眠恢复后的时间跳变
    const delta = Math.min(raw, 60);
    if (delta > 0) {
      pending += delta;
      if (pending >= 10) {
        addActiveSeconds(pending);
        pending = 0;
      }
    }
  };

  const timer = window.setInterval(tick, 10000);
  const onVisibility = () => {
    if (document.visibilityState === "visible") {
      last = Date.now();
    } else {
      tick();
      if (pending > 0) {
        addActiveSeconds(pending);
        pending = 0;
      }
    }
  };
  document.addEventListener("visibilitychange", onVisibility);

  return () => {
    tick();
    if (pending > 0) addActiveSeconds(pending);
    window.clearInterval(timer);
    document.removeEventListener("visibilitychange", onVisibility);
    trackerStarted = false;
  };
}

export const ACTIVITY_EVENT = EVENT;
