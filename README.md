# 粉笔模考复盘助手

当前版本：**v1.0.0 正式版**（2026-12-22）。v1.3.x ~ v1.9.0 均为测试版，其能力已全部包含在正式版中。

面向粉笔模考的本地复盘工具：抓取模考数据、AI 错因诊断、题型粒度统计与跨考趋势分析。支持行测 / 职测、公基、申论。电脑版（Windows）与安卓版（手机 / 平板）共用同一套 React 前端与本地 TS 后端，**数据仅保存在本机，不依赖 FastAPI 服务**。

## 快速开始（直接使用安装包）

> 安装包（`.apk` / `.exe`）已由 `.gitignore` 排除，**不随 Git 仓库上传**。若从 GitHub 克隆源码，请按下方「从源码构建」自行生成；已交付的安装包位于本地仓库根目录与 `pc-dist/`。

| 平台 | 安装包 | 使用方式 |
|------|--------|----------|
| Windows 电脑版 | `pc-dist/粉笔复盘助手-电脑版-安装包-1.0.0.exe` | 双击安装（可选安装目录，自动生成桌面与开始菜单快捷方式） |
| Windows 便携版 | `pc-dist/粉笔复盘助手-电脑版-1.0.0.exe` | 免安装，双击直接运行 |
| 安卓手机 / 平板 | `粉笔复盘助手-安卓版-v1.0.0.apk`（versionCode 13） | 传到手机安装，允许「未知来源应用」；旧版可直接覆盖安装 |

首次打开后进入「设置」完成两项配置即可使用：

1. **粉笔 Cookie**：安卓版可点「App 内登录粉笔，自动获取 Cookie」在应用内完成登录；电脑版在浏览器登录粉笔后复制 Cookie 粘贴保存。
2. **AI 模型 API Key**：设置页支持 DeepSeek、通义千问、Kimi、智谱、本地 Ollama 及任意 OpenAI 兼容接口，模型名可自由输入（默认 `https://api.deepseek.com` + `deepseek-chat`）。

设置页另提供「账号与设置备份」：用账号标识 + 备份密码生成加密备份码（AES-GCM），重装或换机时粘贴即可恢复 Cookie 与 API Key，无需重新填写。

> 电脑版安装包未做代码签名，Windows SmartScreen 可能提示「未知发布者」，选择「更多信息 → 仍要运行」即可。

## 功能

- **仪表盘**：模考次数、正确率、间隔复习提醒、最近模考与学习热力图；支持「从粉笔历史选择」一键抓取已提交模考。
- **模考复盘**：逐题浏览与答题卡定位、AI 错因诊断；点诊断前可选「整体分析：详细版（原版）/ 简洁版（说人话、一针见血）」，**风格只影响顶部整场整体分析，单题解析两版相同**；诊断记录带 `style` 标识，可重新诊断。
- **知识洞察**：模块正确率、题型粒度统计、跨考趋势、用时-正确率矩阵、矛盾分析（按考试类型独立缓存）。
- **AI 顾问**：多会话对话，结合个人备考数据。
- **视频笔记**：粘贴 B 站链接自动获取字幕；无字幕时安卓端可用本地离线语音识别生成带时间戳文字稿（支持后台运行与断点续识别）；AI 方法笔记按固定范式输出以避免截断；也支持粘贴文本或上传 `.srt / .vtt / .txt / .docx / .pdf`。
- **申论**：材料写作与 AI 批改（内容 / 结构 / 语言）+ 素材库。
- **笔记库与更新日志**：备考笔记、自定义链接、版本更新说明与升级提示。

### 平台能力差异

| 能力 | 安卓版（手机 / 平板） | Windows 电脑版 |
|------|----------------------|----------------|
| 模考抓取、复盘诊断、洞察、申论、笔记 | 支持 | 支持 |
| App 内 WebView 登录获取 Cookie | 支持 | 不支持（手动粘贴 Cookie） |
| 本地离线语音识别（后台 / 断点续识别） | 支持 | 不支持 |
| 平板布局（最短边 ≥ 600dp 左侧常驻导航 + 分栏） | 支持 | 桌面侧边栏布局 |

## 项目结构

```
├── frontend/                 # React 19 + Vite + TypeScript（三端共用）
│   ├── src/pages/            # Dashboard / ExamReview / Insights / AIChat /
│   │                         # VideoNotes / Shenlun / Notes / Changelog / Settings
│   ├── src/backend/          # 本地 TS 后端：sql.js 数据库、抓取、LLM、诊断、
│   │                         # B站字幕与本地 ASR、设置备份、版本日志
│   ├── src/components/       # Layout（手机/平板/电脑三套壳）、UpdateNotice
│   ├── src/uiTier.ts         # 设备分级与布局适配
│   └── android/              # Capacitor 7 安卓工程 + FenbiLogin / LocalAsr 原生插件
├── desktop/                  # Electron 37 桌面壳（main.cjs / preload.cjs / 打包配置）
├── pc-dist/                  # Windows 打包产物（gitignore，不入库）
├── skills/error_diagnosis.md # 错因诊断提示词
├── 安卓版使用说明.md          # 安卓端完整使用说明（v1.0.0 正式版）
├── start.bat                 # 开发期一键构建前端并启动桌面版
└── backend/ utils/ config.example.yaml  # 旧版 FastAPI 实现，仅作历史保留
```

## 从源码运行与构建（开发者）

环境：Node.js 20.19+ / 22.12+；安卓构建另需 JDK 21 与 Android SDK。

```bash
# 1. 前端依赖与构建
cd frontend
npm install
npm run build

# 2. 电脑版（开发启动 / 打包）
cd ../desktop
npm install
npm start          # 开发运行
npm run dist       # 生成安装包与便携版，产物在 pc-dist/
```

安卓版在前端构建后同步并编译：

```bash
cd frontend
npx cap sync android
cd android
./gradlew assembleRelease
```

`start.bat` 是**开发期**便利脚本（检查并构建前端、安装 Electron 后启动桌面版），不作为普通用户的启动方式。旧版 `uvicorn backend.main:app`、`config.yaml` 与 `requirements.txt` 仅作历史保留，当前运行流程不再使用。

## 数据说明

- 模考、笔记、诊断记录存于本机数据库（sql.js，浏览器回退 localStorage）；配置存 `localStorage['fenbi_app_config_v1']`。
- 数据不会自动云同步或跨版本迁移；卸载应用或清除数据前请先做好备份。
- 抓取模考与 AI 功能需联网；已抓取的题目与笔记可离线查看。
