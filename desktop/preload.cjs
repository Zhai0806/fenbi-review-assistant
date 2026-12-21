// 预加载脚本：只向页面暴露一个受限的 HTTP 代理接口
const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("fenbiDesktop", {
  isDesktop: true,
  httpRequest: (req) => ipcRenderer.invoke("fenbi:http", req),
});
