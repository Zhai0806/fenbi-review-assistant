import { useEffect, useState } from "react";
import { Card, Input, Button, Select, message, Typography } from "antd";
import { LoginOutlined, SaveOutlined } from "@ant-design/icons";
import { loadConfig, saveConfig, hasConfig } from "../backend/config";
import { openFenbiLogin } from "../backend/login";

export default function Settings() {
  const [cookie, setCookie] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [baseUrl, setBaseUrl] = useState("https://api.deepseek.com");
  const [model, setModel] = useState("deepseek-chat");
  const [saved, setSaved] = useState(false);
  const [loggingIn, setLoggingIn] = useState(false);

  useEffect(() => {
    const c = loadConfig();
    setCookie(c.cookie || "");
    setApiKey(c.apiKey || "");
    setBaseUrl(c.baseUrl || "https://api.deepseek.com");
    setModel(c.model || "deepseek-chat");
    setSaved(hasConfig());
  }, []);

  const save = () => {
    saveConfig({ cookie: cookie.trim(), apiKey: apiKey.trim(), baseUrl: baseUrl.trim(), model });
    message.success("配置已保存");
    setSaved(hasConfig());
  };

  const loginFenbi = async () => {
    setLoggingIn(true);
    try {
      const ck = await openFenbiLogin();
      if (!ck) throw new Error("未获取到 Cookie，请先在打开的页面里完成粉笔登录");
      setCookie(ck);
      saveConfig({ cookie: ck });
      setSaved(hasConfig());
      message.success("已获取并保存粉笔 Cookie");
    } catch (e: any) {
      message.error(e?.message || "获取 Cookie 失败");
    }
    setLoggingIn(false);
  };

  return (
    <div style={{ maxWidth: 680 }}>
      <div className="page-head">
        <div>
          <h2>设置</h2>
          <p>配置只保存在本机 App 内，不会上传任何服务器</p>
        </div>
      </div>

      <Card title="粉笔网 Cookie" style={{ marginBottom: 14 }}>
        <Typography.Paragraph type="secondary" style={{ fontSize: 12.5, marginTop: 0 }}>
          方式一（推荐）：点下面按钮，在 App 内登录粉笔网页，自动抓取 Cookie。<br />
          方式二：从浏览器登录粉笔后 F12 → 应用 → Cookie 复制完整字符串粘贴到下方。
        </Typography.Paragraph>
        <Button
          icon={<LoginOutlined />}
          onClick={loginFenbi}
          loading={loggingIn}
          block
          style={{ marginBottom: 10 }}
        >
          App 内登录粉笔，自动获取 Cookie
        </Button>
        <Input.TextArea
          rows={4}
          value={cookie}
          onChange={(e) => setCookie(e.target.value)}
          placeholder="sid=...; userid=..."
        />
      </Card>

      <Card title="DeepSeek AI" style={{ marginBottom: 14 }}>
        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          <Input
            value={apiKey}
            onChange={(e) => setApiKey(e.target.value)}
            placeholder="sk-...  API Key"
            type="password"
          />
          <Input
            value={baseUrl}
            onChange={(e) => setBaseUrl(e.target.value)}
            placeholder="https://api.deepseek.com"
          />
          <Select
            value={model}
            onChange={setModel}
            options={[
              { value: "deepseek-chat", label: "deepseek-chat（V3，快+便宜）" },
              { value: "deepseek-reasoner", label: "deepseek-reasoner（推理增强）" },
            ]}
          />
        </div>
      </Card>

      <Button type="primary" block icon={<SaveOutlined />} onClick={save}>
        {saved ? "更新配置" : "保存配置"}
      </Button>
      {!saved && (
        <Typography.Paragraph type="warning" style={{ marginTop: 10, fontSize: 12.5 }}>
          提示：配置 Cookie 后才能抓取模考，配置 API Key 后才能使用 AI 诊断 / 顾问 / 申论批改。
        </Typography.Paragraph>
      )}
    </div>
  );
}
