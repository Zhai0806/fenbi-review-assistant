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

const navItems = [
  { key: "/", label: "仪表盘", icon: <DashboardOutlined /> },
  { key: "/exam/1", label: "模考复盘", icon: <FileTextOutlined /> },
  { key: "/insights", label: "知识洞察", icon: <BarChartOutlined /> },
  { key: "/chat", label: "AI 顾问", icon: <RobotOutlined /> },
  { key: "/video-notes", label: "视频笔记", icon: <VideoCameraOutlined /> },
  { key: "/shenlun", label: "申论", icon: <EditOutlined /> },
  { key: "/notes", label: "笔记库", icon: <FormOutlined /> },
  { key: "/changelog", label: "更新日志", icon: <HistoryOutlined /> },
  { key: "/settings", label: "设置", icon: <SettingOutlined /> },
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
  const [isMobile, setIsMobile] = useState(false);

  useEffect(() => {
    // 全局统计停留时长（用于学习热力图）
    const stop = startActivityTracker();
    return stop;
  }, []);

  useEffect(() => {
    const check = () => setIsMobile(window.innerWidth < 860);
    check();
    window.addEventListener("resize", check);
    return () => window.removeEventListener("resize", check);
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

  if (isMobile) {
    return (
      <div className="app-shell mobile">
        <header className="m-header">
          <Button type="text" icon={<MenuOutlined />} onClick={() => setDrawerOpen(true)} aria-label="菜单" />
          <div className="m-brand" onClick={() => go("/")} style={{ cursor: "pointer" }}>
            <span className="brand-logo">粉</span>粉笔复盘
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
            <span className="brand-logo">粉</span>粉笔复盘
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

  return (
    <div className="app-shell">
      <aside className="side">
        <div className="brand">
          <span className="brand-logo">粉</span>粉笔复盘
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
