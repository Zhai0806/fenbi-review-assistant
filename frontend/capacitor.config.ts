import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.fenbi.review',
  appName: '粉笔复盘助手',
  webDir: 'dist',
  android: {
    // 处理 Android 15 边到边（edge-to-edge）：给 WebView 加系统栏/刘海安全边距，避免顶部被灵动岛遮挡
    adjustMarginsForEdgeToEdge: 'force'
  }
};

export default config;
