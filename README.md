# Omnilight

Omnilight 是一个基于 Astro 的 Markdown 博客框架。默认的 `FILE` 模式从本地 Markdown 生成静态站点。需要在浏览器里写作、管理媒体或提供博客问答时，可以切换到 `REMOTE` 模式。

| | `FILE`（默认） | `REMOTE` |
| --- | --- | --- |
| 写文章 | 编辑 Markdown，重新构建后发布 | 在网页编辑器中保存草稿、预览和发布 |
| 内容来源 | 仓库中的文章、附件、关于页和友链 | PostgreSQL 保存内容，Cloudflare R2 保存媒体 |
| 部署 | 将 `dist/` 上传到静态托管服务 | Astro 服务端部署到 Cloudflare Workers |
| 阅读体验 | 文章目录、归档、分类、标签、RSS、站点地图和浏览器全文搜索 | 同样的公开页面，另可启用需要登录的博客问答 |

## 本地运行

安装 Node.js 22.12 或更高版本以及 pnpm，在项目根目录运行以下命令。默认配置即可预览示例文章，无需准备数据库或密钥。

```sh
pnpm install --frozen-lockfile
pnpm dev
```

打开终端显示的本地地址（通常是 `http://localhost:4321`）。要检查实际发布效果，先运行 `pnpm build`，再用 `pnpm preview` 预览构建产物。

## 写第一篇文章

在 `src/content/posts/` 下为文章新建一个目录，并在其中创建 `index.md`。可以直接从仓库里的[示例文章](src/content/posts/welcome/index.md)开始。

```markdown
---
title: 我的第一篇文章
slug: first-post
published: 2025-01-01
category: 随笔
tags: [Markdown]
draft: false
---

正文从这里开始。
```

这篇文章的地址是 `/posts/first-post`。图片和视频可以放在同一目录的子目录，例如在正文里用 `![配图](./images/cover.png)` 引用图片。构建会复制已发布文章用到的附件和封面。草稿、已删除文章和未来发布的文章会从页面、RSS 和搜索索引中排除。定时文章需要在发布日期到达后再构建一次。

| 想修改的内容 | 位置 |
| --- | --- |
| 域名、标题、头像、图标、背景、默认语言和主题 | [config.ts](config.ts) 中的 `SITE_URL` 与 `SITE_BASE_CONFIG`。发布前把 `SITE_URL` 改成自己的域名，RSS 和站点地图会使用它生成链接 |
| 关于页面和友链 | [about.md](src/content/pages/about.md) 和 [friends.json](src/content/friends.json) |
| 首页介绍、页脚、界面翻译和助手文案 | [site-copy.ts](src/i18n/site-copy.ts) |
| 公共图片 | 放在 `public/` 中，配置时使用 `/文件名`，例如 `/favicon.svg` |
| 评论 | 在 `GISCUS_CONFIG` 中启用 Giscus，填写自己的 GitHub Discussions 仓库和分类 ID |

公开版默认使用简体中文和亮色主题，Giscus 评论关闭。主题支持 `light`、`dark` 和 `system`。FILE 站点在构建时确定界面语言，REMOTE 站点支持通过 Cookie 切换语言。

## 部署静态站点

运行 `pnpm build`，将整个 `dist/` 发布到静态托管服务。构建同时校验公开页面的首屏 JavaScript 体积、文章与搜索索引的一致性、附件范围和页面的本地链接。随附的 `public/robots.txt` 允许爬虫抓取公开页面。

如果使用 Cloudflare Workers 托管静态资源，先在 `REMOTE_CONFIG.cloudflare.workerName` 中填写 Worker 名称，再执行 `pnpm build` 和 `pnpm exec wrangler deploy`。Astro 按当前模式生成 `wrangler.jsonc`，也可用 `pnpm config:sync` 手动生成。

## 使用远端后台

1. 在 `config.ts` 中把 `DEPLOYMENT_MODE` 改为 `'REMOTE'`，填写 `SITE_URL`、`REMOTE_CONFIG.database`、`r2` 和 `cloudflare`。准备 PostgreSQL 数据库服务和 R2 Bucket，配置媒体公开地址。本地初始化脚本使用 `database.direct` 连接 PostgreSQL。生产 Worker 可以直连，也可以启用 Hyperdrive 并填写绑定 ID。
2. 运行 `cp .env.example .env`。填写 `DATABASE_PASSWORD` 和至少 32 个字符的随机 `AUTH_HASH_KEY`。本地脚本操作 R2 时还需要 `R2_ACCESS_KEY_ID` 和 `R2_SECRET_ACCESS_KEY`。
3. 运行 `pnpm db:init` 初始化数据库并应用迁移，再运行 `pnpm auth:bootstrap` 创建管理员凭据。保存 T0 登录 Token，终端只显示一次。
4. 运行 `pnpm dev`，打开站点，点击导航栏的写作入口并输入 Token。T0 可在后台管理文章、关于页、分类标签、媒体、友链、站点设置和访问凭据。

部署前设置 Worker Secret `AUTH_HASH_KEY`。生产直连 PostgreSQL 时还需设置 `DATABASE_PASSWORD`。生产媒体操作使用 R2 Binding。运行 `pnpm build` 后使用 `pnpm exec wrangler deploy` 部署。配置同步只生成绑定声明，绑定对应的云资源需要提前创建。

### 博客问答与向量索引

当前 `config.ts` 默认关闭 `REMOTE_CONFIG.agent_assistant.enabled`。启用时在 `config.ts` 中填写聊天与 Embedding 接口的地址和模型名，在 `.env` 中设置 `CHAT_LLM_API_KEY` 和 `EMBEDDING_API_KEY`，并准备与配置同名的 **768 维** Vectorize 索引。生产环境将两个 API Key 配为 Worker Secret。

发布文章后，T0 可在 `/admin/vectors` 手动创建或更新该文章的索引。T0 和 T1 用户都可以打开问答面板。模型需要引用博客资料时，通过 `search_blog` 检索已索引的公开文章，校验公开版本后返回片段和文章链接。聊天回复以流式方式显示。

### 导入和导出文章

```sh
# 检查 R2 对象的上传、读取与删除
pnpm r2:check

# 先预演并检查报告，再导入指定目录中的旧文章与附件
pnpm content:migrate --source ../old-blog/src/content/posts --dry-run --report migration-report-preview.json
pnpm content:migrate --source ../old-blog/src/content/posts --report migration-report.json

# 从 PostgreSQL 和 R2 导出到一个尚不存在的目录
pnpm content:export --output restored-blogs/manual-backup
```

导出包含已发布文章、草稿、软删除文章、附件和原始记录快照。`restored-blogs/` 已加入 Git 忽略规则。要迁移旧媒体域名的视频链接，可用 `LEGACY_MEDIA_ORIGIN=https://legacy.example.com pnpm content:rewrite-legacy-videos --dry-run` 预览替换结果。

## 开发验证

| 命令 | 用途 |
| --- | --- |
| `pnpm typecheck` | 检查 Astro 和 TypeScript 类型 |
| `pnpm exec vitest run --exclude '**/*.integration.test.ts'` | 运行不依赖 PostgreSQL 的测试 |
| `pnpm test` | 运行完整测试，包括需要已初始化 PostgreSQL 的集成测试。请使用独立测试库 |
| `pnpm db:check` | 检查 Drizzle 迁移并运行数据库结构测试 |
| `pnpm build` | 构建当前部署模式，并执行对应的产物检查 |

## 许可证

[MIT License](LICENSE)

## 社区 

[LINUX DO](https://linux.do)