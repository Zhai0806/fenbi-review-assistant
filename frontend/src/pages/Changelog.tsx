import { Tag } from "antd";
import { useEffect, useState } from "react";

const VERSIONS = [
  {
    version: "v1.5.0",
    date: "2026-12-20",
    badge: "当前版本",
    groups: [
      {
        title: "新增：视频笔记（阶段 1）",
        items: [
          "新增「视频笔记」入口：粘贴视频字幕/文字稿，或上传 .txt / .srt / .vtt / .docx / .pdf 文件，AI 提炼考公博主的解题思路",
          "支持补充配套讲义/文档（PDF / DOCX 等），缓解只看字幕时图形、图表信息缺失的问题",
          "输出结构化方法卡片：适用题型、识别信号、解题步骤、例题应用、口诀、易错点、建议回看时间点",
          "分析结果可一键保存到笔记库；长文字稿自动分段提取再汇总",
          "字幕/文字稿中的时间轴自动转为 [mm:ss]，便于定位回看视频",
        ],
      },
      {
        title: "新增：学习热力图",
        items: [
          "仪表盘新增 GitHub 风格学习热力图：最近 53 周每日活跃一眼看清",
          "App 停留满 1 分钟自动点亮，满 15 / 30 / 60 分钟颜色逐级加深；也可每天手动签到直接点亮",
          "新增签到与补签机制：每日签到 +1 张补签卡，点击过去 30 天内空白格可消耗 1 张补签卡补签（补签格带橙色角标）",
          "统计连续活跃天数、累计活跃天数与累计学习时长",
        ],
      },
      {
        title: "修复与自检",
        items: [
          "修复复盘页「笔记」「保存」「同步至笔记库」点击无反馈的问题：补齐成功/失败提示、空内容提醒与即时刷新",
          "修复申论素材库首次进入不加载、已保存作答重新打开不回填的问题；AI 批改增加加载态与未配置提示；素材支持删除",
          "AI 顾问新建对话改为弹窗输入（不再依赖 WebView 不支持的 prompt），移除无效的取消发送按钮",
          "修复仪表盘复习提醒日期按 UTC 计算导致的时区偏差",
          "修复资料分析中无材料归属题目在复盘页不显示的问题",
          "移除笔记库里无数据的「报告」标签页，页面更名为「笔记库」",
          "AI 顾问首次使用无会话时自动创建会话再发送；全局启用中文语言包（确认弹窗等不再显示英文按钮）",
        ],
      },
    ],
  },
  {
    version: "v1.4.0",
    date: "2026-12-20",
    badge: "已发布",
    groups: [
      {
        title: "全新界面",
        items: [
          "启用方案 A「清爽蓝白」主题：PC 侧边栏 + 手机底部导航，卡片化与圆角设计",
          "适配 Android 15 安全区 / 灵动岛，整体字号与间距调整",
          "知识洞察精简为「趋势追踪」「矛盾与变化」两个页面，移除考试对比与总览",
          "移除错题本模块；仪表盘只保留「模考次数」「正确率」",
          "新增「更新日志」页面（本页面）",
        ],
      },
      {
        title: "手机端独立抓取",
        items: [
          "新增 App 内粉笔网页登录，自动读取 Cookie，无需电脑",
          "修复粉笔网页 http 跳转导致的明文流量报错",
          "新增「从粉笔历史选择模考」，自动拉取历史列表并点选抓取",
          "修复历史接口参数与字段映射；自动过滤未提交模考；修正 Cookie 过期误报",
          "同一份模考按 examKey 去重，已抓取的会置灰显示「已抓取」",
          "申论抓取适配移动端：粘贴试卷链接即可自动解析 examKey / paperId / checkId",
        ],
      },
      {
        title: "复盘与洞察",
        items: [
          "修复复盘页答题卡点击定位错误（补齐题目 key）",
          "修复诊断界面只显示总诊断、不显示详细题目诊断的问题",
          "复盘页图片 / 表格 / 公式自适应屏幕宽度，答题卡悬浮按钮避开底部导航",
          "取消逻辑模块与知识模块区分，所有模块合并展示",
          "补齐模块与题型关键词分类，并自动重归类历史数据，不再出现「未归类」",
          "知识洞察改为分析近几次模考的趋势与矛盾演变（持续存在 / 新出现 / 再次出现 / 缓解 / 消失）",
          "矛盾分析增加本地缓存，再次进入无需重复加载；支持「重新分析最近模考」",
        ],
      },
    ],
  },
  {
    version: "v1.3.x",
    date: "2026-12-20",
    badge: "已归档",
    groups: [
      {
        title: "早期版本",
        items: [
          "修复抓取模考时的 e.indexOf 报错 / 参数不合法问题",
          "修复 App 内登录页 ERR_CLEARTEXT_NOT_PERMITTED",
          "新增模考历史列表与 App 内 WebView 登录能力",
        ],
      },
    ],
  },
];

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
