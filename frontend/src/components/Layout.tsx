import brandLogo from "../assets/brand-logo.png";
import { Drawer, Button } from "antd";
import {
  DashboardOutlined,
  FileTextOutlined,
  BarChartOutlined,
  RobotOutlined,
  FormOutlined,
  EditOutlined,
  SettingOutlined,
  HistoryOutlined,
  VideoCameraOutlined,
  MenuOutlined,
} from "@ant-design/icons";
import { useNavigate, useLocation } from "react-router-dom";
import type { ReactNode } from "react";
import { useState, useEffect } from "react";
import { startActivityTracker } from "../backend/activity";
import { useUiTier } from "../uiTier";

const navItems = [
  { key: "/", label: "仪表盘", railLabel: "首页", icon: <DashboardOutlined /> },
  { key: "/exam/1", label: "模考复盘", railLabel: "复盘", icon: <FileTextOutlined /> },
  { key: "/insights", label: "知识洞察", railLabel: "洞察", icon: <BarChartOutlined /> },
  { key: "/chat", label: "AI 顾问", railLabel: "AI 顾问", icon: <RobotOutlined /> },
  { key: "/video-notes", label: "视频笔记", railLabel: "视频", icon: <VideoCameraOutlined /> },
  { key: "/shenlun", label: "申论", railLabel: "申论", icon: <EditOutlined /> },
  { key: "/notes", label: "笔记库", railLabel: "笔记", icon: <FormOutlined /> },
  { key: "/changelog", label: "更新日志", railLabel: "日志", icon: <HistoryOutlined /> },
  { key: "/settings", label: "设置", railLabel: "设置", icon: <SettingOutlined /> },
];

const bottomKeys = ["/", "/exam/1", "/insights", "/shenlun", "/chat"];
const bottomLabels: Record<string, string> = {
  "/": "首页",
  "/exam/1": "复盘",
  "/insights": "洞察",
  "/shenlun": "申论",
  "/chat": "AI",
};

export default function AppLayout({ children }: { children: ReactNode }) {
  const nav = useNavigate();
  const loc = useLocation();
  const [drawerOpen, setDrawerOpen] = useState(false);
  const tier = useUiTier();

  useEffect(() => {
    // 全局统计停留时长（用于学习热力图）
    const stop = startActivityTracker();
    return stop;
  }, []);

  const isActive = (key: string) => {
    if (key === "/") return loc.pathname === "/";
    if (key === "/exam/1") return loc.pathname.startsWith("/exam");
    return loc.pathname.startsWith(key);
  };

  const go = (key: string) => {
    nav(key);
    setDrawerOpen(false);
  };

  // ── 平板布局：左侧常驻导航栏（图标 + 短标签），内容区居中利用宽屏 ──
  if (tier === "tablet") {
    return (
      <div className="app-shell tablet">
        <aside className="rail">
          <div className="rail-brand" onClick={() => go("/")} role="button" aria-label="回到首页">
            <span className="brand-logo brand-logo-img"><img src={brandLogo} alt="" /></span>
          </div>
          <nav className="rail-nav">
            {navItems.map((it) => (
              <button
                key={it.key}
                className={isActive(it.key) ? "on" : ""}
                onClick={() => go(it.key)}
                title={it.label}
              >
                {it.icon}
                <span>{it.railLabel}</span>
              </button>
            ))}
          </nav>
        </aside>
        <main className="t-content">{children}</main>
      </div>
    );
  }

  // ── 手机布局：顶部栏 + 底部导航 + 抽屉菜单 ──
  if (tier === "phone") {
    return (
      <div className="app-shell mobile">
        <header className="m-header">
          <Button type="text" icon={<MenuOutlined />} onClick={() => setDrawerOpen(true)} aria-label="菜单" />
          <div className="m-brand" onClick={() => go("/")} style={{ cursor: "pointer" }}>
            <span className="brand-logo brand-logo-img"><img src={brandLogo} alt="" /></span>粉笔复盘
          </div>
          <Button type="text" icon={<SettingOutlined />} onClick={() => go("/settings")} aria-label="设置" />
        </header>

        <main className="m-content">{children}</main>

        <nav className="m-bottom">
          {bottomKeys.map((key) => {
            const item = navItems.find((i) => i.key === key)!;
            return (
              <button key={key} className={isActive(key) ? "on" : ""} onClick={() => go(key)}>
                {item.icon}
                <span>{bottomLabels[key]}</span>
              </button>
            );
          })}
        </nav>

        <Drawer
          placement="left"
          open={drawerOpen}
          onClose={() => setDrawerOpen(false)}
          width={220}
          styles={{ body: { padding: 0 } }}
        >
          <div className="brand" style={{ padding: "16px 16px 8px" }}>
            <span className="brand-logo brand-logo-img"><img src={brandLogo} alt="" /></span>粉笔复盘
          </div>
          <div className="drawer-menu">
            {navItems.map((it) => (
              <button key={it.key} className={isActive(it.key) ? "on" : ""} onClick={() => go(it.key)}>
                {it.icon}
                {it.label}
              </button>
            ))}
          </div>
        </Drawer>
      </div>
    );
  }

  // ── 电脑布局：完整侧边栏 ──
  return (
    <div className="app-shell desktop">
      <aside className="side">
        <div className="brand">
          <span className="brand-logo brand-logo-img"><img src={brandLogo} alt="" /></span>粉笔复盘
        </div>
        <nav className="side-nav">
          {navItems.map((it) => (
            <button key={it.key} className={isActive(it.key) ? "on" : ""} onClick={() => go(it.key)}>
              {it.icon}
              {it.label}
            </button>
          ))}
        </nav>
        <div className="side-foot">
          备考数据仅保存在本机<br />
          抓不到模考？先在「设置」里登录粉笔获取 Cookie。
        </div>
      </aside>
      <main className="main-col">{children}</main>
    </div>
  );
}
