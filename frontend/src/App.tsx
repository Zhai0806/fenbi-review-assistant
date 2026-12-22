import { HashRouter, Routes, Route } from "react-router-dom";
import { ConfigProvider, theme } from "antd";
import zhCN from "antd/locale/zh_CN";
import AppLayout from "./components/Layout";
import Dashboard from "./pages/Dashboard";
import ExamReview from "./pages/ExamReview";
import Insights from "./pages/Insights";
import AIChat from "./pages/AIChat";
import Notes from "./pages/Notes";
import Shenlun from "./pages/Shenlun";
import Settings from "./pages/Settings";
import Changelog from "./pages/Changelog";
import VideoNotes from "./pages/VideoNotes";
import UpdateNotice from "./components/UpdateNotice";
import { useUiTier } from "./uiTier";

export default function App() {
  const tier = useUiTier();
  // 平板：字号与控件高度放大一档，更适合触控和远距离阅读
  const isTablet = tier === "tablet";
  return (
    <ConfigProvider
      locale={zhCN}
      theme={{
        algorithm: theme.defaultAlgorithm,
        token: {
          colorPrimary: "#2f6fed",
          colorInfo: "#2f6fed",
          colorSuccess: "#16a34a",
          colorError: "#e5484d",
          colorWarning: "#b45309",
          colorText: "#1e293b",
          colorTextSecondary: "#64748b",
          colorBorder: "#e6ebf5",
          colorBorderSecondary: "#e6ebf5",
          colorBgLayout: "#f4f6fb",
          borderRadius: isTablet ? 12 : 10,
          fontSize: isTablet ? 15 : 13,
          controlHeight: isTablet ? 42 : 34,
        },
        components: {
          Card: { borderRadiusLG: 16, borderRadiusSM: 14 },
          Button: { borderRadius: 10 },
          Modal: { borderRadiusLG: 18 },
          Statistic: { contentFontSize: 20, titleFontSize: 12 },
        },
      }}
    >
      <HashRouter>
        <AppLayout>
          <Routes>
            <Route path="/" element={<Dashboard />} />
            <Route path="/exam/:id" element={<ExamReview />} />
            <Route path="/insights" element={<Insights />} />
            <Route path="/chat" element={<AIChat />} />
            <Route path="/notes" element={<Notes />} />
            <Route path="/shenlun" element={<Shenlun />} />
            <Route path="/settings" element={<Settings />} />
            <Route path="/video-notes" element={<VideoNotes />} />
            <Route path="/changelog" element={<Changelog />} />
          </Routes>
        </AppLayout>
        <UpdateNotice />
      </HashRouter>
    </ConfigProvider>
  );
}
