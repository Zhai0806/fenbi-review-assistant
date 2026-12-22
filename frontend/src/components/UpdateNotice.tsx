import { useState } from "react";
import { Modal, Button, Tag } from "antd";
import { useNavigate } from "react-router-dom";
import { APP_VERSION, VERSIONS } from "../backend/changelogData";

const SEEN_KEY = "fenbi_seen_version_v1";

/**
 * 安装 / 升级后首次打开 App 时弹出的更新小窗。
 * 记录在 localStorage（随 App 升级保留），同一版本只弹一次。
 */
export default function UpdateNotice() {
  const nav = useNavigate();
  const [open, setOpen] = useState<boolean>(() => {
    try {
      return localStorage.getItem(SEEN_KEY) !== APP_VERSION;
    } catch {
      return false;
    }
  });

  const latest = VERSIONS[0];
  if (!latest) return null;

  const markSeen = () => {
    try {
      localStorage.setItem(SEEN_KEY, APP_VERSION);
    } catch {
      /* ignore */
    }
    setOpen(false);
  };

  const openChangelog = () => {
    markSeen();
    nav("/changelog");
  };

  return (
    <Modal
      open={open}
      onCancel={markSeen}
      centered
      width={480}
      title={
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <span>更新到 {latest.version}</span>
          <Tag color="blue" style={{ margin: 0 }}>发现新内容</Tag>
          <Tag color={latest.stage === "official" ? "blue" : "orange"} style={{ margin: 0 }}>
            {latest.stage === "official" ? "正式版" : "测试版"}
          </Tag>
        </div>
      }
      footer={[
        <Button key="all" onClick={openChangelog}>查看完整更新日志</Button>,
        <Button key="ok" type="primary" onClick={markSeen}>知道了</Button>,
      ]}
    >
      <div style={{ color: "#64748b", fontSize: 12, marginBottom: 10 }}>
        当前版本 v{APP_VERSION} · {latest.stage === "official" ? "正式版" : "测试版"} · {latest.date}
      </div>
      <div style={{ maxHeight: "46vh", overflowY: "auto", paddingRight: 4 }}>
        {latest.groups.map((g) => (
          <div key={g.title} style={{ marginBottom: 12 }}>
            <div style={{ fontWeight: 700, fontSize: 13, color: "var(--primary)", marginBottom: 4 }}>{g.title}</div>
            <ul style={{ margin: 0, paddingLeft: 18, color: "#475569", fontSize: 13, lineHeight: 1.85 }}>
              {g.items.map((it, i) => (
                <li key={i}>{it}</li>
              ))}
            </ul>
          </div>
        ))}
      </div>
    </Modal>
  );
}
