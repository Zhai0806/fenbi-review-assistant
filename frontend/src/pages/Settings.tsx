import { useEffect, useState } from "react";
import { Card, Input, Button, Select, message, Typography, Alert } from "antd";
import { LoginOutlined, SaveOutlined, KeyOutlined, CopyOutlined, CloudUploadOutlined } from "@ant-design/icons";
import { loadConfig, saveConfig, hasConfig } from "../backend/config";
import { openFenbiLogin } from "../backend/login";
import { createSettingsBackup, restoreSettingsBackup } from "../backend/settingsBackup";

async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    /* fall through */
  }
  try {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand("copy");
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

export default function Settings() {
  const [cookie, setCookie] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [baseUrl, setBaseUrl] = useState("https://api.deepseek.com");
  const [model, setModel] = useState("deepseek-chat");
  const [saved, setSaved] = useState(false);
  const [loggingIn, setLoggingIn] = useState(false);

  // 账号与设置备份
  const [account, setAccount] = useState("");
  const [backupPwd, setBackupPwd] = useState("");
  const [backupCode, setBackupCode] = useState("");
  const [restoreCode, setRestoreCode] = useState("");
  const [generating, setGenerating] = useState(false);
  const [restoring, setRestoring] = useState(false);

  const refreshFields = () => {
    const c = loadConfig();
    setCookie(c.cookie || "");
    setApiKey(c.apiKey || "");
    setBaseUrl(c.baseUrl || "https://api.deepseek.com");
    setModel(c.model || "deepseek-chat");
    setSaved(hasConfig());
  };

  useEffect(() => {
    refreshFields();
    try {
      setAccount(localStorage.getItem("fenbi_backup_account_v1") || "");
    } catch {
      /* ignore */
    }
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

  const genBackup = async () => {
    if (generating) return;
    setGenerating(true);
    try {
      // 先把输入框里还没点保存的配置一起存掉，避免备份的是旧值
      saveConfig({ cookie: cookie.trim(), apiKey: apiKey.trim(), baseUrl: baseUrl.trim(), model });
      setSaved(hasConfig());
      const code = await createSettingsBackup(account, backupPwd);
      setBackupCode(code);
      try {
        localStorage.setItem("fenbi_backup_account_v1", account.trim());
      } catch {
        /* ignore */
      }
      const ok = await copyText(code);
      message.success(ok ? "备份码已生成并复制，请保存到自己的备忘录 / 文件传输助手" : "备份码已生成，请手动复制保存");
    } catch (e: any) {
      message.error(e?.message || "生成备份码失败");
    }
    setGenerating(false);
  };

  const doRestore = async () => {
    if (restoring) return;
    if (!restoreCode.trim()) {
      message.warning("请先粘贴备份码");
      return;
    }
    setRestoring(true);
    try {
      const res = await restoreSettingsBackup(restoreCode, account, backupPwd);
      try {
        localStorage.setItem("fenbi_backup_account_v1", account.trim());
      } catch {
        /* ignore */
      }
      refreshFields();
      const parts: string[] = [];
      if (res.fenbiCookie) parts.push("粉笔 Cookie");
      if (res.apiKey) parts.push("DeepSeek API Key");
      if (res.biliCookie) parts.push("B站登录");
      message.success(`恢复成功：${parts.length ? parts.join("、") : "配置为空"}`);
      setRestoreCode("");
      setBackupCode("");
    } catch (e: any) {
      message.error(e?.message || "恢复失败");
    }
    setRestoring(false);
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

      <Button type="primary" block icon={<SaveOutlined />} onClick={save} style={{ marginBottom: 14 }}>
        {saved ? "更新配置" : "保存配置"}
      </Button>
      {!saved && (
        <Typography.Paragraph type="warning" style={{ marginTop: 10, fontSize: 12.5 }}>
          提示：配置 Cookie 后才能抓取模考，配置 API Key 后才能使用 AI 诊断 / 顾问 / 申论批改。
        </Typography.Paragraph>
      )}

      <Card
        title={<span><KeyOutlined /> 账号与设置备份 <span style={{ fontWeight: 400, fontSize: 12, color: "var(--muted)" }}>重装 / 换机一键恢复</span></span>}
        style={{ marginBottom: 14 }}
      >
        <Alert
          type="info"
          showIcon
          style={{ marginBottom: 12 }}
          message="本地账号：配置不上传服务器"
          description={
            <span style={{ fontSize: 12.5 }}>
              用一个「账号标识 + 备份密码」把粉笔 Cookie、DeepSeek API Key、B站登录加密成一个备份码。
              备份码本身是密文，可放心存到微信文件传输助手 / 备忘录；以后重装或换手机，在这里粘贴备份码并输入同样的账号和密码，就能恢复所有设置。
              系统备份开着时，同签名覆盖安装也会自动带上原配置。
            </span>
          }
        />
        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          <Input
            value={account}
            onChange={(e) => setAccount(e.target.value)}
            placeholder="账号标识（如邮箱或手机号，仅用于加密和匹配备份码）"
            allowClear
          />
          <Input.Password
            value={backupPwd}
            onChange={(e) => setBackupPwd(e.target.value)}
            placeholder="备份密码（至少 6 位，请牢记，忘了无法解密）"
          />
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <Button type="primary" icon={<CloudUploadOutlined />} loading={generating} onClick={genBackup}>
              生成备份码（并复制）
            </Button>
            {backupCode && (
              <Button
                icon={<CopyOutlined />}
                onClick={async () => {
                  const ok = await copyText(backupCode);
                  message.success(ok ? "已复制备份码" : "复制失败，请长按文本框手动复制");
                }}
              >
                再次复制
              </Button>
            )}
          </div>
          {backupCode && (
            <Input.TextArea
              rows={3}
              value={backupCode}
              readOnly
              onFocus={(e) => e.currentTarget.select()}
              style={{ fontFamily: "monospace", fontSize: 11.5 }}
            />
          )}
          <Input.TextArea
            rows={3}
            value={restoreCode}
            onChange={(e) => setRestoreCode(e.target.value)}
            placeholder="重装 / 换机后：把之前保存的备份码粘贴到这里（以 FBR-BACKUP1: 开头）"
            style={{ fontFamily: "monospace", fontSize: 11.5 }}
          />
          <Button icon={<KeyOutlined />} loading={restoring} onClick={doRestore}>
            从备份码恢复设置
          </Button>
          <div className="hint">
            恢复会覆盖本机的 Cookie / API Key / B站登录；上面的「账号标识」和「备份密码」要与生成备份码时一致。
          </div>
        </div>
      </Card>
    </div>
  );
}
