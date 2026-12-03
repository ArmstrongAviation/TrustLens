# TrustLens · 立信审计台

《中国与世界文明》课程小组项目。TrustLens 把“信”落实到两个可检查的问题上：企业的宣传语能从哪些原文找到依据？一段面向多语言用户的代码，哪一行可能排除部分用户？

**这个仓库可以直接克隆运行。** 法律库、人文库和检索时读取的规则目录均已随 Git 提交。第一次查看界面和检索原文可留空所有 API 密钥。

## 在本机启动

需要 **Node.js 24.15 或更新版本**及 npm。本次本机验证使用 Node.js 24.18。Windows PowerShell 在任意工作目录执行：

```powershell
git clone https://github.com/ArmstrongAviation/TrustLens.git
cd TrustLens/web
npm.cmd ci --no-audit --no-fund
npm.cmd run setup
npm.cmd run dev -- --hostname 127.0.0.1
```

macOS 或 Linux 将 `npm.cmd` 换成 `npm`。首次安装依赖需要联网。用浏览器打开 [http://localhost:3000](http://localhost:3000)，端口被占用时将 3000 换成终端显示的端口。阅读访问提示，点击 **I understand / 我已知悉**。用 `Ctrl+C` 结束服务。

## 老师可以怎样检查

1. 打开 [本机健康页](http://localhost:3000/api/health)。正常情况下 `status` 为 `healthy`，`retrieval.legal` 和 `retrieval.humanities` 分别给出两套库的版本、来源数和片段数。`providers` 另行显示模型配置情况。
2. 打开 **声明透镜 / Claim Lens**，输入 **本产品是最好的产品**。选择中国（CN）、中文，日期填 `2026-10-07`，保留企业联网和人文两个开关为关闭状态。选一个未配置密钥的模型并提交。
3. 查看 **检索预览**。本例的首个候选是 `cn_advertising_law_2021__html::art-9`，可在界面核对广告法第九条的快照原文。浏览器网络面板会看到 HTTP 503 和 `PROVIDER_NOT_CONFIGURED`，这份响应同时携带真实的本地检索结果。生成完整模型意见需要配置所选服务。
4. **代码透镜 / Code Lens** 接受代码、编程语言、产品背景和目标用户。例如输入 `return date.toLocaleDateString("en-US");`，背景填“国际学生报名系统”。配置模型后可查看语言假设、原始代码行和改进建议。无密钥时也可以运行仓库里的 UI 和接口测试。

## 自带的数据

| 资源 | 来源 | 文档 | 片段 | 用法 |
| --- | ---: | ---: | ---: | --- |
| [法律 SQLite](web/.data/retrieval/legal.sqlite) | 28 | 42 | 4,561 | 中国、美国和欧盟的规则快照，法律引文须能回到检索到的原文 |
| [人文 SQLite](web/.data/retrieval/humanities.sqlite) | 15 | 15 | 7,034 | 9 部中华经典、6 部跨文明文本，用作“信”的文化背景 |

[活动指针](web/.data/retrieval/current.json)记录库版本和计数。[国际规则目录](upload_datasest/rules/international/international_rule_catalog.csv)也是运行时依赖，即使查询中国法域，法律检索仍需读取这份 CSV。请保留克隆后的目录布局并在 `web` 目录启动。普通启动可直接使用内置 SQLite。`data:ingest` 是维护者取得完整原始输入后才需要的重建命令。

法律库保留课堂版原文件。公开人文库按同一套摄取程序重建，原课堂库中两份现代摘录（C21 乌班图、C23 圣训）只列出处，未取得可确认的公开再分发授权。公开库保留的 7,034 个片段已逐条核对编号、哈希及正文。来源与许可见 [数据说明](web/public/notices/data-sources.txt)、[人文来源表](upload_datasest/humanities_aux/source_index.csv) 和 [运行资源校验值](CHECKSUMS.sha256)。

## 源码与可选模型

- [网页与 API](web/src/app) 接收浏览器请求，区分首页、声明透镜和代码透镜。[审查流程](web/src/review)负责模型工具调用、引文校验和代码片段位置核对。
- [建库程序](web/src/ingestion)、[SQLite 表结构](web/src/contracts/db-schema.sql)和[检索程序](web/src/retrieval)实现资料准入、分块、FTS5/BM25 查询及按法域筛选。[整体架构图](web/public/architecture/system-zh.png) · [知识库架构图](web/public/architecture/knowledge-base-zh.png)
- `setup` 会创建本机 `web/.env.local`。要生成完整结果，按[配置模板](web/.env.example)填写自己可使用的服务地址、模型标识和密钥。声明审查可选 GPT 或 Grok，代码审查可选 GPT 或 Claude。示例中的模型名来自课堂配置，请以自己账户可用的名称为准。
- GPT 与 Grok 适配原生 Responses 接口，Claude 适配 Messages 接口。公开配置模板的默认地址指向相应官方服务。沿用课堂中转时应显式设置自己的端点及相匹配的凭据。企业网页搜索另有逐次开关，选用博查时需单独配置 `BOCHA_API_KEY`。修改配置后重启服务。

法律资料为固定版本的研究快照。企业网页、人文摘句和法律证据在界面上分别展示。代码审查使用静态分析。项目结果可用于课堂讨论和回查原文，正式采用意见时仍需人工复核。

## 可重复的本地检查

以下命令均在 `web/` 内执行，使用随仓库提供的数据库、合成测试夹具和模拟模型响应。

```powershell
npm.cmd test
npm.cmd run eval:retrieval
npm.cmd run lint
npm.cmd run build
npm.cmd run typecheck
npm.cmd run test:smoke
```

`npm test` 运行 1,153 项 Web 测试（含 173 项 UI 测试）。`eval:retrieval` 运行 35 条标注查询。查询成功表示程序执行完毕，评测报告单列来源和条款召回率。生产构建完成后还可运行 `npm.cmd run start -- --hostname 127.0.0.1` 检查正式服务。

## 许可证

原创程序代码使用 [MIT 许可证](LICENSE)。法规、人文文本和第三方组件各自遵循其来源条款。原始建库材料与课堂内部文件继续由小组保管，公开仓库包含网站所需的运行资源。
