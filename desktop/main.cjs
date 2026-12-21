// 粉笔复盘助手 · 电脑版（Electron 主进程）
// 作用：
// 1) 用 app:// 协议加载打包好的前端页面（origin 固定，localStorage / IndexedDB 持久化稳定）
// 2) 通过 IPC 代理所有 HTTP 请求（绕开浏览器 CORS，且不受 file:// 限制）
// 3) 拦截外链到系统浏览器

const { app, BrowserWindow, Menu, ipcMain, protocol, shell, net } = require("electron");
const path = require("path");
const fs = require("fs");
const { pathToFileURL } = require("url");

const DEV_URL = process.env.FENBI_DEV_URL || "";
const SMOKE_TEST = process.env.FENBI_SMOKE_TEST === "1";
const isDev = !!DEV_URL;

let webRoot = "";
if (isDev) {
  webRoot = path.join(__dirname, "..", "frontend", "dist");
} else if (app.isPackaged) {
  webRoot = path.join(process.resourcesPath, "web");
} else {
  webRoot = path.join(__dirname, "..", "frontend", "dist");
}

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".wasm": "application/wasm",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".ico": "image/x-icon",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf",
  ".txt": "text/plain; charset=utf-8",
};

protocol.registerSchemesAsPrivileged([
  {
    scheme: "app",
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
      stream: true,
    },
  },
]);

function registerAppProtocol() {
  const root = path.resolve(webRoot);
  protocol.handle("app", async (request) => {
    try {
      const u = new URL(request.url);
      let rel = decodeURIComponent(u.pathname || "/");
      if (!rel || rel === "/") rel = "/index.html";
      const file = path.resolve(path.join(root, rel));
      if (file !== root && !file.startsWith(root + path.sep)) {
        return new Response("Forbidden", { status: 403 });
      }
      if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) {
        return new Response("Not found: " + rel, { status: 404 });
      }
      const data = await fs.promises.readFile(file);
      const type = MIME[path.extname(file).toLowerCase()] || "application/octet-stream";
      return new Response(data, { status: 200, headers: { "content-type": type } });
    } catch (e) {
      return new Response(String(e && e.message ? e.message : e), { status: 500 });
    }
  });
}

// IPC：代理 HTTP 请求（等价于安卓端 CapacitorHttp 的作用）
ipcMain.handle("fenbi:http", async (_event, req) => {
  try {
    const { url, method = "GET", params, headers = {}, data, timeoutMs = 30000 } = req || {};
    if (!url) return { status: 0, text: "" };

    let full = String(url);
    if (params && typeof params === "object") {
      const usp = new URLSearchParams();
      for (const k of Object.keys(params)) {
        const v = params[k];
        if (v !== undefined && v !== null && v !== "") usp.append(k, String(v));
      }
      const qs = usp.toString();
      if (qs) full += (full.includes("?") ? "&" : "?") + qs;
    }

    const reqHeaders = {};
    for (const k of Object.keys(headers || {})) {
      reqHeaders[k] = String(headers[k]);
    }

    const init = { method, headers: reqHeaders };
    if (data !== undefined && data !== null) {
      // 调用方有时直接传 JSON 字符串，有时传对象；统一成请求体字符串
      const body = typeof data === "string" ? data : JSON.stringify(data);
      init.body = body;
      if (!Object.keys(reqHeaders).some((k) => k.toLowerCase() === "content-type")) {
        reqHeaders["content-type"] = "application/json";
      }
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), Math.max(1000, Number(timeoutMs) || 30000));
    init.signal = controller.signal;

    let resp;
    try {
      resp = await net.fetch(full, init);
    } finally {
      clearTimeout(timer);
    }
    const text = await resp.text();
    return { status: resp.status, text };
  } catch (e) {
    return { status: 0, text: "", error: String((e && e.message) || e) };
  }
});

let mainWindow = null;

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 860,
    minWidth: 980,
    minHeight: 640,
    title: "粉笔复盘助手",
    icon: path.join(__dirname, "icon.ico"),
    autoHideMenuBar: true,
    backgroundColor: "#f4f6fb",
    show: false,
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      spellcheck: false,
    },
  });

  Menu.setApplicationMenu(null);
  mainWindow.setMenuBarVisibility(false);

  // 外链交给系统浏览器
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) shell.openExternal(url);
    return { action: "deny" };
  });

  // F12 打开开发者工具，Ctrl+R 刷新
  mainWindow.webContents.on("before-input-event", (event, input) => {
    if (input.type !== "keyDown") return;
    if (input.key === "F12") {
      mainWindow.webContents.toggleDevTools();
      event.preventDefault();
    }
  });

  mainWindow.once("ready-to-show", () => {
    if (!SMOKE_TEST) mainWindow.show();
  });

  if (SMOKE_TEST) {
    mainWindow.webContents.on("did-finish-load", async () => {
      try {
        const info = await mainWindow.webContents.executeJavaScript(
          `(async () => {
            const title = document.title;
            const rootText = (document.getElementById('root')?.innerText || '').slice(0, 120);
            let sqlOk = false;
            try {
              const r = await fetch('/sql-wasm.wasm');
              sqlOk = r.ok && (await r.arrayBuffer()).byteLength > 100000;
            } catch (e) {}
            let netStatus = -1;
            try {
              const nr = await window.fenbiDesktop.httpRequest({
                url: 'https://api.deepseek.com/chat/completions',
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                data: JSON.stringify({ model: 'deepseek-chat', messages: [{ role: 'user', content: 'ping' }], max_tokens: 1 }),
                timeoutMs: 15000,
              });
              netStatus = nr.status;
            } catch (e) { netStatus = -2; }
            return { title, rootText, sqlOk, netStatus, href: location.href, bridge: !!(window.fenbiDesktop && window.fenbiDesktop.httpRequest) };
          })()`,
        );
        console.log("SMOKE_RESULT:" + JSON.stringify(info));
        const shot = process.env.FENBI_SMOKE_SHOT;
        if (shot) {
          await mainWindow.webContents.executeJavaScript(`(() => {
            document.querySelectorAll('.ant-modal button').forEach((b) => { if ((b.innerText || '').includes('知道了')) b.click(); });
            location.hash = '#/settings';
          })()`);
          await new Promise((r) => setTimeout(r, 1500));
          const routeInfo = await mainWindow.webContents.executeJavaScript(`({ hash: location.hash, text: (document.getElementById('root')?.innerText || '').slice(0, 300) })`);
          console.log("SMOKE_ROUTE:" + JSON.stringify(routeInfo));
          const img = await mainWindow.webContents.capturePage();
          fs.writeFileSync(shot, img.toPNG());
          console.log("SMOKE_SHOT_SAVED:" + shot);
        }
      } catch (e) {
        console.log("SMOKE_ERROR:" + String(e));
      }
      setTimeout(() => app.quit(), 300);
    });
    mainWindow.webContents.on("did-fail-load", (_e, code, desc, url) => {
      console.log("SMOKE_LOAD_FAIL:" + code + " " + desc + " " + url);
      app.quit();
    });
  }

  if (DEV_URL) mainWindow.loadURL(DEV_URL);
  else mainWindow.loadURL("app://fenbi/index.html");
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on("second-instance", () => {
    if (!mainWindow) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
  });

  app.whenReady().then(() => {
    registerAppProtocol();
    createWindow();
    app.on("activate", () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
  });

  app.on("window-all-closed", () => {
    if (process.platform !== "darwin") app.quit();
  });
}
