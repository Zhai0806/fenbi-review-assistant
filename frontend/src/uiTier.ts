// 设备形态判定：phone（手机竖屏/横屏）/ tablet（平板）/ desktop（电脑版与宽屏浏览器）
// 平板以 Android 标准的 sw600dp 为界：最短边 ≥ 600 CSS px 视为平板。
import { useEffect, useState } from "react";
import { Capacitor } from "@capacitor/core";

export type UiTier = "phone" | "tablet" | "desktop";

export function detectUiTier(): UiTier {
  if (typeof window === "undefined") return "desktop";
  const w = window.innerWidth;
  const h = window.innerHeight;
  // 电脑桌面版（Electron）：按窗口宽度在手机布局 / 侧边栏布局间切换
  if ((window as any).fenbiDesktop) return w < 860 ? "phone" : "desktop";
  // 安卓 App：最短边 ≥ 600dp 视为平板（8 寸及以上平板、折叠屏展开态）
  if (Capacitor.isNativePlatform()) {
    return Math.min(w, h) >= 600 ? "tablet" : "phone";
  }
  // 普通浏览器：沿用原来的宽度断点
  return w < 860 ? "phone" : "desktop";
}

export function applyTierToDocument(tier: UiTier): void {
  if (typeof document === "undefined") return;
  document.documentElement.setAttribute("data-device", tier);
}

// 监听窗口尺寸 / 横竖屏变化（平板旋转、分屏、电脑窗口缩放）
export function useUiTier(): UiTier {
  const [tier, setTier] = useState<UiTier>(() => detectUiTier());
  useEffect(() => {
    const sync = () => {
      const next = detectUiTier();
      setTier((prev) => (prev === next ? prev : next));
      applyTierToDocument(next);
    };
    sync();
    window.addEventListener("resize", sync);
    window.addEventListener("orientationchange", sync);
    return () => {
      window.removeEventListener("resize", sync);
      window.removeEventListener("orientationchange", sync);
    };
  }, []);
  return tier;
}
