import { useEffect, useMemo, useRef, useState } from "react";
import { Button, Modal, Tag, message } from "antd";
import { CheckCircleOutlined } from "@ant-design/icons";
import {
  ACTIVITY_EVENT,
  LEVEL_COLORS,
  LEVEL_MINUTES,
  MAKEUP_WINDOW_DAYS,
  canMakeup,
  checkInToday,
  currentStreak,
  dayLevel,
  fmtDate,
  levelLabel,
  loadActivity,
  makeupDay,
  todayStr,
  totalStats,
  type ActivityState,
} from "../backend/activity";

const WEEKS = 53;

function fmtDuration(sec: number): string {
  const m = Math.round((sec || 0) / 60);
  if (m < 60) return `${m} 分钟`;
  return `${Math.floor(m / 60)} 小时 ${m % 60} 分钟`;
}

export default function ActivityHeatmap() {
  const [state, setState] = useState<ActivityState>(() => loadActivity());
  const [selected, setSelected] = useState<string>(() => todayStr());
  const [makeupTarget, setMakeupTarget] = useState<string>("");
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handler = () => setState(loadActivity());
    window.addEventListener(ACTIVITY_EVENT, handler);
    return () => window.removeEventListener(ACTIVITY_EVENT, handler);
  }, []);

  // 默认滚动到最右侧（最近日期）
  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollLeft = el.scrollWidth;
  }, []);

  const today = todayStr();

  const { weeks, monthLabels } = useMemo(() => {
    const now = new Date();
    const dow = (now.getDay() + 6) % 7; // 周一=0
    const thisMonday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - dow);
    const start = new Date(thisMonday);
    start.setDate(start.getDate() - (WEEKS - 1) * 7);

    const cols: { key: string; date: Date; future: boolean }[][] = [];
    for (let w = 0; w < WEEKS; w++) {
      const col: { key: string; date: Date; future: boolean }[] = [];
      for (let d = 0; d < 7; d++) {
        const dt = new Date(start.getFullYear(), start.getMonth(), start.getDate() + w * 7 + d);
        const key = fmtDate(dt);
        col.push({ key, date: dt, future: key > today });
      }
      cols.push(col);
    }
    const labels: string[] = [];
    for (let w = 0; w < WEEKS; w++) {
      const first = cols[w][0].date;
      const prev = w > 0 ? cols[w - 1][0].date : null;
      if (!prev || prev.getMonth() !== first.getMonth()) {
        labels.push(`${first.getMonth() + 1}月`);
      } else {
        labels.push("");
      }
    }
    return { weeks: cols, monthLabels: labels };
  }, [today]);

  const streak = currentStreak(state);
  const { activeDays, totalSec } = totalStats(state);
  const checkedToday = !!state.checkins[today];
  const coins = state.coins || 0;

  const doCheckIn = () => {
    const r = checkInToday();
    if (r.ok) {
      message.success(r.msg);
      setSelected(todayStr());
    } else {
      message.info(r.msg);
    }
  };

  const onCellClick = (key: string, future: boolean) => {
    if (future) return;
    setSelected(key);
    if (canMakeup(state, key)) setMakeupTarget(key);
  };

  const confirmMakeup = () => {
    const r = makeupDay(makeupTarget);
    if (r.ok) message.success(r.msg);
    else message.warning(r.msg);
    setMakeupTarget("");
  };

  // 选中日期详情
  const selSec = state.seconds[selected] || 0;
  const selCheck = state.checkins[selected] || 0;
  const selLevel = dayLevel(state, selected);
  const selectedDateObj = new Date(Number(selected.slice(0, 4)), Number(selected.slice(5, 7)) - 1, Number(selected.slice(8, 10)));
  const selectedLabel = `${selectedDateObj.getMonth() + 1}月${selectedDateObj.getDate()}日`;

  return (
    <div>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, flexWrap: "wrap", marginBottom: 8 }}>
        <div>
          <h3 style={{ margin: 0, fontSize: 15 }}>学习热力图</h3>
          <div style={{ fontSize: 12, color: "var(--muted)", marginTop: 3 }}>
            连续活跃 <b style={{ color: "var(--primary)" }}>{streak}</b> 天 · 累计活跃 {activeDays} 天 · 共学习 {fmtDuration(totalSec)}
          </div>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          <Tag color="green" style={{ margin: 0 }}>补签卡 x {coins}</Tag>
          <Button
            type={checkedToday ? "default" : "primary"}
            size="small"
            icon={<CheckCircleOutlined />}
            disabled={checkedToday}
            onClick={doCheckIn}
          >
            {checkedToday ? "今日已签到" : "今日签到"}
          </Button>
        </div>
      </div>

      <div className="hm-scroll" ref={scrollRef}>
        <div className="hm-inner">
          <div className="hm-months">
            <span className="hm-weekdays-spacer" />
            {monthLabels.map((m, i) => (
              <span key={i} className="hm-month">{m}</span>
            ))}
          </div>
          <div className="hm-body">
            <div className="hm-weekdays">
              {["一", "", "三", "", "五", "", "日"].map((w, i) => (
                <span key={i}>{w}</span>
              ))}
            </div>
            <div className="hm-weeks">
              {weeks.map((col, ci) => (
                <div key={ci} className="hm-week">
                  {col.map((cell) => {
                    if (cell.future) return <span key={cell.key} className="hm-cell-wrap" />;
                    const lv = dayLevel(state, cell.key);
                    const makeup = state.checkins[cell.key] === 2;
                    const makeupable = !makeup && canMakeup(state, cell.key);
                    const sec = state.seconds[cell.key] || 0;
                    let tip = `${cell.key} · ${levelLabel(lv)}`;
                    if (sec >= 60) tip += ` · 停留 ${Math.round(sec / 60)} 分钟`;
                    if (makeup) tip += " · 已补签";
                    else if (state.checkins[cell.key] === 1) tip += " · 已签到";
                    else if (makeupable) tip += " · 点击可补签";
                    return (
                      <span key={cell.key} className="hm-cell-wrap">
                        <button
                          type="button"
                          className={`hm-cell lv${lv}${makeup ? " makeup" : ""}${selected === cell.key ? " sel" : ""}${makeupable ? " makeupable" : ""}`}
                          style={{ background: LEVEL_COLORS[lv] }}
                          title={tip}
                          aria-label={tip}
                          onClick={() => onCellClick(cell.key, cell.future)}
                        />
                      </span>
                    );
                  })}
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>

      <div className="hm-foot">
        <span className="hm-detail">
          {selectedLabel}：{levelLabel(selLevel)}
          {selSec >= 60 ? ` · 停留 ${Math.round(selSec / 60)} 分钟` : ""}
          {selCheck === 2 ? " · 补签" : selCheck === 1 ? " · 已签到" : ""}
        </span>
        <span className="hm-legend">
          少
          {LEVEL_COLORS.map((c, i) => (
            <i key={i} style={{ background: c }} />
          ))}
          多
        </span>
      </div>
      <div className="hint" style={{ marginTop: 6 }}>
        每天停留满 1 分钟自动点亮，满 {LEVEL_MINUTES[1]} / {LEVEL_MINUTES[2]} / {LEVEL_MINUTES[3]} 分钟颜色逐级加深；或每天手动签到直接点亮。点击过去 {MAKEUP_WINDOW_DAYS} 天内的空白格可消耗 1 张补签卡补签。
      </div>

      <Modal
        open={!!makeupTarget}
        title="补签"
        okText="消耗 1 张补签卡"
        cancelText="取消"
        onOk={confirmMakeup}
        onCancel={() => setMakeupTarget("")}
      >
        <p style={{ margin: "8px 0" }}>
          确定补签 <b>{makeupTarget}</b> 吗？
        </p>
        <p style={{ color: "var(--muted)", fontSize: 12.5 }}>
          将消耗 1 张补签卡（当前剩余 {coins} 张），补签后该天记为已打卡。
        </p>
      </Modal>
    </div>
  );
}
