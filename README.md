# Agent Effort · 工时量化仪

零额外 Token 消耗的 Antigravity 插件：在每轮对话结束时通过 `Stop` Hook 自动解析轨迹，把 AI 完成的工程活动折算为**人类等价工时（估算区间）**，并提供可玩性十足的段位预设切换。

## 功能亮点
- **零额外 Token**：不注入常驻规则，不额外调用模型。
- **段位预设**：🐣 新手菜鸟 / 🧑‍💻 普通工程师 / 🧠 高级工程师 / ⚡ 大神 / 🎛️ 自定义（拖动滑块实时预览倍率，松开滑块后保存并重算历史）。
- **防虚高多维估算**：只基于可观测工程行为（编码增删与文件权重衰减、阅读去重调研、命令执行与排障闭环、写作与封顶思考、子代理调度），不拿原始 `input_tokens` / `cache_read_tokens` 瞎换算。
- **双视图看板**：`aux_pane` 与 `global` 入口默认打开全局总览（展示每日趋势与 Top 5 高光对话），可一键切换至「当前对话」查看逐轮拆解。
- **开箱即有历史数据**：首次打开自动扫描本地 `~/.gemini/antigravity/brain/` 历史对话。

## 开发与本地安装
```powershell
npm install
npm test
npm run typecheck
npm run build
npm run install:local
```

安装后在 Antigravity 面板的 `+` 菜单或左侧栏找到 **Agent Effort** 即可打开。

UI 快速调试可在运行 MCP Server 时设置环境变量 `AGENT_EFFORT_APP_HTML` 指向自定义 HTML 文件。

## 隐私说明
- 全程 100% 本地运行，不向任何外部地址发送数据。
- 存储文件 `${PLUGIN_DATA}/stats.json` 仅保留数值指标、文件类别与可选问题预览（前 40 字，可在面板设置关闭），不保存代码正文、`thinking` 原文或工具输出全文。
