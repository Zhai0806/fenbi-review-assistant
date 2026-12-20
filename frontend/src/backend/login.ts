// App 内登录粉笔抓 Cookie（原生 WebView 插件）
import { registerPlugin, Capacitor } from "@capacitor/core";

const FenbiLogin = registerPlugin<any>("FenbiLogin");

export async function openFenbiLogin(): Promise<string> {
  if (!Capacitor.isNativePlatform()) {
    throw new Error("此功能仅在手机 App 内可用，请手动粘贴 Cookie");
  }
  const res = await FenbiLogin.openLogin();
  if (res?.error) throw new Error(res.error);
  return res?.cookie || "";
}
