# Agent Effort · 工时量化仪

零额外 Token 消耗的 Antigravity 插件：在每轮对话结束时通过 `Stop` Hook 自动解析轨迹，把 AI 完成的工程活动折算为**人类等价工时（估算区间）**与**等价工资**，并提供可玩性十足的段位预设切换。

## 功能亮点
- **零额外 Token**：不注入常驻规则，不额外调用模型。
- **段位预设**：🐣 新手菜鸟 / 🧑‍💻 普通工程师 / 🧠 高级工程师 / ⚡ 大神 / 🎛️ 自定义（拖动滑块实时重算历史）。
- **等价工资估算**：可按 5 个级别手动配置日薪（¥ / 人日，8 小时），Hero 卡片、Top 5 榜单与逐轮明细同步折算。
- **防虚高多维估算**：只基于可观测工程行为（编码增删与文件权重衰减、阅读去重调研、命令执行与排障闭环、写作与封顶思考、子代理调度），不拿原始 `input_tokens` / `cache_read_tokens` 瞎换算。
- **仿 Antigravity 左侧对话栏**：无原生下拉框，支持搜索、默认隐藏 0 轮内部会话、双栏独立滚动，以及按**时间 / 工时**正倒序切换。
- **标题自动同步**：优先读取 Antigravity 原生侧边栏标题，回退到 Smart Title 的 `metadata.json` 与首句提问摘要。
- **开箱即有历史数据**：首次打开自动扫描本地 `~/.gemini/antigravity/brain/` 历史对话。

## 安装方法（其他 Antigravity 用户）

前置要求：**Node.js >= 22**（运行时零 `node_modules` 依赖）。

### 方式一：下载 Release 压缩包（推荐，免构建）
1. 前往 [Releases](https://github.com/reese1v1/agent-effort/releases/latest) 下载 `agent-effort-v0.1.0.zip`。
2. 解压到你的 Antigravity 全局插件目录，确保目录名为 `agent-effort`（其下直接包含 `plugin.json`、`hooks.json`、`mcp_config.json`、`assets/`、`server/`）：
   - **Windows (PowerShell)**：
     ```powershell
     Expand-Archive -Path .\agent-effort-v0.1.0.zip -DestinationPath "$env:USERPROFILE\.gemini\config\plugins\agent-effort" -Force
     ```
   - **macOS / Linux**：
     ```bash
     mkdir -p ~/.gemini/config/plugins/agent-effort
     unzip -o agent-effort-v0.1.0.zip -d ~/.gemini/config/plugins/agent-effort
     ```
3. 刷新界面或重启 Antigravity，在右侧 `+` 菜单或左侧全局栏打开 **Agent Effort** 即可使用。

### 方式二：从源码克隆并安装
```bash
git clone https://github.com/reese1v1/agent-effort.git
cd agent-effort
npm install
npm test
npm run build
npm run install:local
```

### 升级与卸载
- **升级**：重新解压新版本覆盖插件目录（或 `git pull && npm run build && npm run install:local`）。历史统计和日薪设置存放在 `${PLUGIN_DATA}`，不会被覆盖。
- **卸载**：在 Antigravity **Plugins / Customizations** 页面禁用或卸载 `Agent Effort`（或直接删除 `~/.gemini/config/plugins/agent-effort` 目录）。

## 隐私说明
- 全程 100% 本地运行，不向任何外部地址发送数据。
- 存储文件 `${PLUGIN_DATA}/stats.json` 仅保留数值指标、文件类别与可选问题预览（前 40 字，可在面板设置关闭），不保存代码正文、`thinking` 原文或工具输出全文。

## 调试与开发
```bash
npm test
npm run typecheck
npm run build
```
UI 快速调试可在运行 MCP Server 时设置环境变量 `AGENT_EFFORT_APP_HTML` 指向自定义 HTML 文件。

## License
[MIT](./LICENSE)
