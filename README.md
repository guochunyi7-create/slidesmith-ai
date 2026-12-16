# SlideSmith · AI 演示工坊

一个运行在 [Anna staging 平台](https://staging.anna.partners) 上的 Anna App：用户写下主题与目标，AI 一次生成完整演示文稿，随后可逐页编辑并导出真正的 `.pptx` / HTML 文件。

## 产品设计

**目标用户**：需要快速产出汇报、提案、路演材料的职场人、学生和创作者。他们真正缺的不是模板，而是把零散想法组织成有说服力的叙事结构。

**核心流程**：简报 → AI 生成全稿 → 逐页编辑 → 导出。

- **简报**：主题/素材、受众、汇报目标、语气、视觉风格、语言、页数（3–16）。
- **AI 生成全稿**：一次调用 Anna 宿主 LLM，返回严格 JSON 的叙事结构；包含封面、正文、金句/数据页和结尾，以及每页演讲者备注。
- **编辑**：6 种版式（封面/要点/左右分栏/数据强调/金句/结尾）、标题副标题要点备注实时编辑、页面增删复制排序、缩略图导航、5 套配色。
- **导出**：`PptxGenJS` 在浏览器本地生成标准 16:9 PPTX（含演讲者备注），另可导出自包含 HTML 演示稿或打印为 PDF。
- **持久化**：`anna.storage` 自动保存草稿；支持 `entry_payload`，可从聊天中 `#slidesmith-ai` 传入主题直接打开工作台。
- **额度策略**：全稿只调用一次 `llm.complete`（`maxTokens` 按页数计算，3–16 页约 1690–3800）；单页润色按需调用一次小请求（800 tokens）。不调用图片/视频/音频生成，避免不必要消耗。界面显示每次调用的 CU 消耗。

## 技术方案

- Anna App schema 4，**纯 UI bundle**，无 Executa（不需要用户 Agent 在线，安装即可用）。
- iframe 内通过官方 SDK `AnnaAppRuntime.connect()` 调用宿主 API：`llm.complete`、`storage.*`、`upload.inline`、`window.*`。
- 静态 SPA，无构建步骤；PPTX 导出依赖（JSZip + PptxGenJS）已内置在 `bundle/vendor/`，不请求任何外部域名。
- 遵循宿主 light/dark 主题；CSP 零外链。

## 本地运行

```bash
npm i -g @anna-ai/cli
# uv 需要在 PATH 中，否则 anna-app dev 无法启动 Python bridge
anna-app validate --strict
anna-app dev --mock-llm fixtures/mock-llm.jsonl
```

打开 `http://localhost:5180/`。`fixtures/mock-llm.jsonl` 提供离线演示数据，不消耗额度。

真实模型调试（需先在 staging 登录并拥有 App）：

```bash
anna-app login --host https://staging.anna.partners
anna-app dev
```

## 发布到 Anna staging

```bash
anna-app account set-handle <your-handle> --host https://staging.anna.partners
anna-app login --host https://staging.anna.partners
anna-app apps push --account https://staging.anna.partners
anna-app apps cut 1.0.0 --account https://staging.anna.partners
anna-app apps submit-review --account https://staging.anna.partners
# 管理员批准后：
anna-app apps release 1.0.0 --account https://staging.anna.partners
```

发布前确认 `anna-app validate --strict` 通过、bundle 已上传且 `bundle/finalize` 状态为 `bundle_ready`。

## 本地验证记录

使用 `anna-app dev --mock-llm fixtures/mock-llm.jsonl` + Chrome 自动化完成端到端验证：

- 生成 4 页演示稿，标题与要点正确渲染，缩略图同步；
- 翻页、AI 润色本页、删除、新增页面均正常；
- 草稿写入 `storage.set` 并触发 `runtime_state_synced`；
- 导出 PPTX 生成 83,508 字节的有效 ZIP/PPTX blob；HTML 导出正常。

## 真实平台测试记录

- 在 staging 登录真实账号并完成开发者激活（handle `chunyiguo`），通过 `anna-app dev` 连接真实宿主 LLM。
- 以 3 页简报生成演示稿成功，模型 `anthropic/claude-sonnet-5`，输入 448 tokens / 输出 439 tokens，消耗 **4.56 CU**。
- 过程中修复了显式 `thinking:false` 与强制推理模型不兼容的问题（现在不传该参数，由宿主按模型能力决定）。
- 已通过 CLI 上传 bundle（5 个文件，409.3 KB）、cut 版本 `0.1.0`（version_id 1012）并提交审核；当前状态 `pending_review`，待平台管理员批准后即可 `apps release 0.1.0` 上线。
