import { Tag } from "antd";
import { useEffect, useState } from "react";
import { VERSIONS } from "../backend/changelogData";

export default function Changelog() {
  const [latest] = useState(VERSIONS[0]);

  useEffect(() => {
    document.title = "更新日志 - 粉笔复盘助手";
  }, []);

  return (
    <div style={{ maxWidth: 820 }}>
      <div className="page-head">
        <div>
          <h2>更新日志</h2>
          <p>最新版本 {latest.version} · {latest.date}</p>
        </div>
      </div>

      {VERSIONS.map((v) => (
        <div key={v.version} className="ant-card" style={{ padding: "18px 20px", marginBottom: 14 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 12, flexWrap: "wrap" }}>
            <h3 style={{ margin: 0, fontSize: 17 }}>{v.version}</h3>
            <Tag color={v.badge === "当前版本" ? "blue" : "default"}>{v.badge}</Tag>
            <span style={{ color: "var(--muted)", fontSize: 12 }}>{v.date}</span>
          </div>
          {v.groups.map((g) => (
            <div key={g.title} style={{ marginBottom: 14 }}>
              <div style={{ fontWeight: 700, fontSize: 13, marginBottom: 6, color: "var(--primary)" }}>{g.title}</div>
              <ul style={{ margin: 0, paddingLeft: 18, color: "#475569", fontSize: 13, lineHeight: 1.9 }}>
                {g.items.map((it, i) => <li key={i}>{it}</li>)}
              </ul>
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}
