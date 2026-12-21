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

      <div
        style={{
          marginBottom: 14,
          padding: "10px 14px",
          borderRadius: 10,
          background: "#fff7e6",
          border: "1px solid #ffd591",
          color: "#ad6800",
          fontSize: 13,
          lineHeight: 1.8,
        }}
      >
        正式版尚未发布：以下 v1.3.x ~ v1.9.0 全部为<strong>测试版</strong>，仅用于迭代验证，后续版本会攒够改动并确认后再发布。
      </div>

      {VERSIONS.map((v) => (
        <div key={v.version} className="ant-card" style={{ padding: "18px 20px", marginBottom: 14 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 12, flexWrap: "wrap" }}>
            <h3 style={{ margin: 0, fontSize: 17 }}>{v.version}</h3>
            <Tag color={v.stage === "test" ? "orange" : "blue"}>{v.badge}</Tag>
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
