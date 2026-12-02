# Omnilight

Omnilight 是一个基于 Astro 的 Markdown 博客系统，支持本地文件静态构建和 Cloudflare Workers + PostgreSQL 两种部署模式。两种模式共用公开页面与 Markdown 渲染器；远端模式的 React 用于管理端和按需加载的 AI 助手。

## 当前状态

已完成：

- PostgreSQL + Drizzle 数据结构、迁移与本地初始化。
- Cloudflare R2 S3 连接、对象读写删除、媒体 hash 去重和旧博客迁移。
- T0/T1 Token 登录、可撤销会话、权限能力、CSRF、限流和审计日志。
- 公开首页、归档、搜索、About、友链、RSS、sitemap 与文章详情页，只读取已发布内容。
- 管理概览、文章列表、筛选、新建、编辑、发布、撤回和软删除。
- R2 资源管理、文章与页面引用关系、未绑定资源筛选和安全删除。
- CodeMirror 6 Markdown 编辑器、格式工具栏、分栏预览和草稿自动保存。
- GFM、标题目录、稳定锚点、HTML 清理和发布时 Shiki 代码高亮。
- 文章分类、标签、修订快照、Slug 重定向和乐观并发控制。
- 数据库驱动的站点身份与友链配置、中文/英文界面和可持久化的黑白主题。
- 受保护操作按需弹出 Token 鉴权，不使用独立登录页面。
- Cloudflare 请求级数据库连接生命周期，兼容 Workerd 的 I/O 隔离。
- T0 手动管理的 768 维 Markdown 分块、Gemini Embedding 与 Vectorize 索引。
- 导航栏内的 T1/T0 Agent 助手、按需调用的 RAG 工具、SSE 流式回答与文章段落引用。

本地文件模式支持构建时生成文章、分页、分类、标签、归档、RSS、sitemap 和浏览器全文搜索。

## 本地运行

要求 Node.js 22.12+ 和 pnpm。在根目录 `config.ts` 中选择部署模式：

```ts
export const DEPLOYMENT_MODE: DeploymentMode = 'FILE'; // FILE / REMOTE
export const SITE_URL = 'https://blog.example.com';
```

`FILE` 是纯静态基础版，无需 `.env`、PostgreSQL、Hyperdrive、R2 或 Vectorize：

```sh
pnpm install
pnpm dev
pnpm build
pnpm preview
```

部署整个 `dist/` 目录即可，无需 Worker。文章固定放在 `src/content/posts/<目录>/index.md`，图片、视频等资源放在同一篇文章的 `images/`、`videos/` 等子目录，正文使用相对路径。完整 frontmatter 示例见 `src/content/README.md`。

使用 Cloudflare Workers 自动部署时，构建命令填写 `pnpm build`，部署命令填写 `pnpm wrangler deploy`。FILE 构建会自动生成仅包含静态资源的 `wrangler.jsonc`，使用 `REMOTE_CONFIG.cloudflare.workerName` 和可选的 `accountId` 指定部署目标，无需配置数据库等远端服务。切换模式后需重新构建；FILE 模式也会清理之前 REMOTE 构建留下的 Wrangler 部署重定向。

构建只发布非草稿、未删除、发布时间已到的文章，且只复制这些文章引用的附件和封面。`_deleted/`、其他以下划线或点开头的目录不参与构建。缺失资源、重复 slug、分类标签 slug 冲突或非法日期会使构建失败。未来文章需在到达发布时间后重新构建才会公开。

`SITE_BASE_CONFIG` 配置本地站点标题、头像和背景；其中 `favicon` 指定浏览器标签页图标，例如 `/favicon.svg`，文件放在 `public/` 下，支持 SVG、PNG、ICO 等格式。标签页图标配置同时用于 FILE 和 REMOTE 的前台与后台。About 读取 `src/content/pages/about.md`，友链读取 `src/content/friends.json`。界面使用 `SITE_BASE_CONFIG.defaultLocale`，主题切换和 Giscus 评论保留。Cookie 语言切换仅用于远端模式。

本地搜索首次使用时读取 `/search-index.json`，在浏览器中匹配标题、正文、分类和标签，支持中文和多个关键词。索引只包含公开文章。FILE 没有后台、登录、网页文章管理或 Agent 路由，也不会打包对应的客户端功能。文章通过修改源文件后重新构建发布。关键词检索可以替代向量召回，但 Agent 仍需模型接口和服务端，因此基础版不提供 Agent。

`pnpm build` 会检查公开 JavaScript 体积，并在 FILE 下校验文章与搜索索引一致、私有路由未生成、附件范围正确及页面本地链接有效。

使用远端版本时将 `DEPLOYMENT_MODE` 改为 `'REMOTE'`，在 `config.ts` 的 `REMOTE_CONFIG` 中填写 R2、模型接口和 Cloudflare 资源配置，在 `.env` 中填写密钥，然后运行：

```sh
pnpm install
cp .env.example .env
pnpm db:init
pnpm auth:bootstrap
pnpm dev
```

`auth:bootstrap` 只显示一次 T0 登录 Token。打开 `http://localhost:4321/`，点击顶部的写作图标后在弹窗中输入 Token。鉴权只根据 Token 对应的角色和能力判断，不限制客户端 IP。

旧媒体域名可通过 `LEGACY_MEDIA_ORIGIN=https://legacy.example.com pnpm content:rewrite-legacy-videos --dry-run` 指定。

## R2 与旧博客迁移

本地迁移的 Bucket 名称、S3 API 地址和公开域名统一在 `config.ts` 的 `REMOTE_CONFIG.r2` 中配置；`.env` 只需填写 `R2_ACCESS_KEY_ID` 和 `R2_SECRET_ACCESS_KEY`。先用下面的命令验证 Bucket、上传、下载、公开 URL 和删除权限：

```sh
pnpm r2:check
```

旧博客迁移默认读取 `../old-blog/src/content/posts`。建议先执行 dry-run，报告会写入指定的 JSON 文件：

```sh
pnpm content:migrate --dry-run --report /tmp/omnilight-migration-report.json
pnpm content:migrate --report migration-report.json
```

媒体按内容 SHA-256 去重，使用 `media/{image|video|file}/{hash 前两位}/{hash}.{扩展名}` 作为 R2 key，并保留原始 MIME 类型和长期 immutable 缓存。Markdown 中的本地媒体引用会改写成 `R2_DOMAIN` URL；外部链接保留原地址。迁移只写入 PostgreSQL 和 R2，不会自动调用 Embedding；迁移后可在 T0 的向量库页面逐篇处理公开文章。重复执行迁移时已存在的 slug 会跳过，已存在的资源按 hash 复用。

T0 在 Web 编辑器中可以选择、粘贴或拖入图片。图片会先按内容哈希上传到 R2 并写入 `assets` 表，然后以永久公开 URL 插入 Markdown；单张图片最大 15 MB，支持 PNG、JPEG、WebP、GIF 和 AVIF。

文章或 About 保存时会从 Markdown 中提取 R2 对象键，并在 `post_assets` 或 `site_page_assets` 中同步引用关系。友链使用本地头像时通过 `friend_links.avatar_asset_id` 直接引用资源。`/admin/assets` 可以查看每个资源关联的文章、页面或友链并筛选未绑定资源；只有引用数为零的资源才能从管理页删除，删除操作会同时移除 R2 对象并软删除数据库记录。

迁移报告会记录缺失资源、外部媒体链接和被 Markdown sanitizer 清理的危险 HTML；报告不包含任何 R2 凭据。

可以从当前数据库和 R2 还原本地博客目录：

```sh
pnpm content:export
pnpm content:export --output restored-blogs/manual-backup
```

导出使用 `.env` 中的 `DATABASE_PASSWORD`、R2 密钥以及 `config.ts` 中的数据库与 R2 配置，只读取远端数据。默认写入 `restored-blogs/<时间戳>/`，指定的目标目录必须不存在。每篇文章按 slug 创建目录，包含带 YAML frontmatter 的 `index.md` 和 `images/`；视频和其他附件分别放在 `videos/` 和 `files/`，R2 引用改成相对路径。包含已发布文章和草稿，软删除文章单独放在 `_deleted/` 中。共享资源会复制到每篇文章目录，下载时校验数据库记录中的大小和 SHA-256。

`source-snapshot.json` 保留文章、资源、分类、标签和关联的原始记录，`export-report.json` 记录导出结果及缺失或校验失败的资源。存在资源问题时命令以非零状态退出，未成功下载的引用保留原地址。导出还原数据库当前保存的正文和元数据，无法恢复迁移前未存入数据库的字段、原目录结构或原始排版；外站资源不下载。`restored-blogs/` 已加入 Git 忽略规则。

REMOTE 模式通过 Hyperdrive 或原生 PostgreSQL 连接数据库：`REMOTE_CONFIG.database.hyperdrive.enabled` 为 `true` 时使用 Hyperdrive，且必须填写 `id`；为 `false` 时使用 `database.direct` 加 `DATABASE_PASSWORD` 直连。生产直连时将 `DATABASE_PASSWORD` 配置为 Worker Secret；本地脚本使用 `.env` 中的密码。

基础密钥：

```dotenv
DATABASE_PASSWORD=YOUR_POSTGRES_PASSWORD
AUTH_HASH_KEY=GENERATE_AT_LEAST_32_RANDOM_CHARACTERS
```

## REMOTE 配置入口

`config.ts` 的 `REMOTE_CONFIG` 集中管理以下常规配置，`config_example.ts` 提供可复制的示例：

| 配置 | 用途 |
| --- | --- |
| `database` | 数据库名称、Hyperdrive 开关与 ID、原生 PostgreSQL 直连信息 |
| `r2` | Bucket 名称、S3 API 地址、资源公开域名 |
| `agent_assistant` | 助手开关、Embedding、Chat、Vectorize 索引及聊天限流 |
| `cloudflare` | Worker 名称与登录限流 |

`agent_assistant.enabled: false` 会隐藏前台聊天入口和后台向量库入口，相关页面与 API 返回 404；文章操作不再调用向量服务。生成的 Worker 配置也会移除 Vectorize、聊天限流与模型变量，此时不需要 AI 密钥。已有向量数据会保留，重新启用后可在向量库管理页检查并更新索引。

`database.hyperdrive.enabled: true` 时必须填写 `id`，运行时缺失 Binding 会报错；关闭后忽略残留的 Hyperdrive Binding，改用直连。原生连接示例：

```ts
database: {
    name: 'omnilight',
    adminDatabase: 'postgres',
    hyperdrive: { enabled: false, id: '' },
    direct: { host: 'db.example.com', port: 5432, user: 'blog', sslMode: 'require' }
}
```

将密码写入 `.env` / Worker Secret 的 `DATABASE_PASSWORD`。本地数据库脚本始终使用直连，不依赖 Hyperdrive；`db:init` 使用同一套账号和密码连接 `database.adminDatabase`（默认 `postgres`）并创建 `database.name`，因此该账号需要建库权限。无需填写 `DATABASE_URL` 或 `DATABASE_ADMIN_URL`。

站点域名继续使用同文件的 `SITE_URL`。`pnpm dev`、`pnpm build` 和 `pnpm preview` 根据 FILE / REMOTE 模式自动将配置同步到 `wrangler.jsonc`；也可运行 `pnpm config:sync` 手动同步。`wrangler.jsonc` 为生成文件，不要直接修改。直接使用 Wrangler 命令前先同步配置；配置变更后重启开发服务，生产环境重新构建部署。同步只生成配置，不会创建 Cloudflare 资源，Bucket、Hyperdrive 和 Vectorize 索引需预先创建。

`.env` 仅保存密钥：

- `DATABASE_PASSWORD`：本地脚本与生产原生直连需要。
- `AUTH_HASH_KEY`：认证需要，至少 32 字符。
- `R2_ACCESS_KEY_ID`、`R2_SECRET_ACCESS_KEY`：本地 R2 操作需要，生产 R2 使用 Worker Binding。
- `EMBEDDING_API_KEY`、`CHAT_LLM_API_KEY`：启用助手时需要。
- `CLOUDFLARE_API_TOKEN`：可选的 CLI 认证凭据，使用 `wrangler login` 时可省略。

常规配置统一读取 `config.ts`，旧的 `.env` 地址、模型名、完整数据库连接串及 `EMBEDDING_*_ALI` 不再覆盖配置。本地鉴权地址内部默认使用 `http://localhost:4321`，生产使用 `SITE_URL`；Cloudflare 账号 ID 放在 `REMOTE_CONFIG.cloudflare.accountId`。`config.ts` 被前端引用，不要填写密码或 API Key。

## 路由

| 路径 | 用途 | 权限 |
| --- | --- | --- |
| `/` | 已发布文章列表 | 公开 |
| `/posts/:slug` | 文章正文与目录 | 公开 |
| `/archive` | 按年份浏览已发布文章 | 公开 |
| `/about` | 关于页面 | 公开 |
| `/friends` | 友链页面 | 公开 |
| `/rss.xml` | 最近 50 篇已发布文章的 RSS 订阅 | 公开 |
| `/sitemap.xml` | 公开页面与全部已发布文章的站点地图 | 公开 |
| `/robots.txt` | 拒绝所有爬虫抓取 | 公开 |
| `/admin` | 内容概览 | T0 |
| `/admin/posts` | 文章管理 | T0 |
| `/admin/posts/new` | 新建文章 | T0 |
| `/admin/posts/:id` | Markdown 编辑器 | T0 |
| `/admin/assets` | R2 资源与内容引用管理 | T0 |
| `/admin/friends` | 友链、头像来源、排序和展示状态管理 | T0 |
| `/admin/site` | 站点标题、头像和管理端身份配置 | T0 |
| `/admin/access` | T1 与 Token 管理 | T0 |
| `/api/assistant/chat` | Agent 按需检索公开文章并流式回答 | T1/T0 |

所有 `/api/admin/*` 写操作同时受 T0 会话、能力检查和同源请求校验保护。浏览器预览不会直接入库；保存时服务端重新解析并清理 Markdown。

## 页面配置

REMOTE 模式的 `site_configs` 保存站点标题、头像及管理端身份，可在 `/admin/site` 修改并即时生效；FILE 模式从 `config.ts` 的 `SITE_BASE_CONFIG` 读取。根目录的 `config.ts` 使用逐项配置：

```ts
export const SITE_BASE_CONFIG: SiteBaseConfig = {
	title: 'Omnilight',
	favicon: '/favicon.svg',
	avatar: '/favicon.svg',
	avatarAlt: 'Avatar',
	background: null,
	defaultLocale: 'zh-CN',
	defaultTheme: 'system'
};
export const GISCUS_CONFIG: GiscusConfig = {
	enabled: true,
	repo: 'username/reponame',
	repoId: '',
	category: 'General',
	categoryId: '',
	mapping: 'pathname',
};
```

配置值保留 TypeScript 类型：字符串加引号，开关使用 `true` / `false`。这里保存默认语言、默认主题和评论配置，修改后需要重新构建部署。`SITE_BASE_CONFIG.defaultTheme` 支持 `light`（亮色）、`dark`（暗色）和 `system`（跟随系统），同时适用于前台和后台；用户已保存的主题选择优先，没有有效记录或浏览器存储不可用时采用默认主题。写作入口固定跳转到 `/admin`；语言 Cookie 名称和主题存储键固定在内部配置中。配置会被前端引用，请勿填写 API Key、数据库密码等密钥；密钥继续通过 `.env` 或 Worker Secret 配置。

中英文文案统一在 `src/i18n/site-copy.ts` 修改，包括界面翻译、站点描述、首页介绍、页脚，以及助手名称、介绍、欢迎语和示例问题。Giscus 评论配置统一放在 `config.ts` 的 `GISCUS_CONFIG`，主题和语言跟随站点设置。评论按配置的映射方式查找 Discussion；使用 `pathname` 时，讨论标题应与当前文章路径对应。内部配置组装位于 `src/config/site.ts`。

`friend_links` 保存友链内容、排序和展示状态。头像可以填写完整 HTTP(S) 图片链接，也可以在 `/admin/friends` 上传到 R2；本地头像会进入现有资源引用统计。

## 向量索引

发布和更新发布只保存 PostgreSQL 公开快照，不调用 Embedding 或 Vectorize，页面会立即更新。T0 可在 `/admin/vectors` 查看所有公开文章的向量状态，按文章手动执行首次向量化、过期更新、重新向量化或删除向量。

文章工作版本保存在 `posts`，访客只读取 `post_publications` 公开快照。`posts.indexing_status` 记录可持久化的索引结果，`indexed_version` 记录最后成功写入 Vectorize 的公开版本。公开版本或 Embedding 模型变化时，管理页显示“已过期”；“处理中”只在发起操作的页面中临时展示，避免 Worker 请求中断后留下永久卡住的数据库状态。向量化失败不影响公开页面，重新操作时会复用同模型下 Vectorize 中已经存在的分块，只补齐缺失向量；模型变化时会重算全部分块。取消发布或删除文章仍会清理已有向量。

生产环境使用同一个 Astro Worker 的 `RAG_INDEX` Binding。`EMBEDDING_API_URL`、`EMBEDDING_MODEL_NAME` 和 768 维配置由 `config.ts` 的 `REMOTE_CONFIG.agent_assistant.embedding` 自动同步到 `wrangler.jsonc`，部署时将 `EMBEDDING_API_KEY` 配为 Worker Secret 即可。项目不使用 Queue、Cron 或独立索引 Worker。模型迁移时可用 `scripts/backfill-ali-vectors.ts` 从公开快照生成 NDJSON，再写入新的 Vectorize 索引。

## Agent Chat

顶部导航栏的聊天按钮会按需展开助手面板；未登录时复用站内 Token 弹窗，T1 和 T0 均可使用且不会跳转页面。每个问题先生成 query embedding，再从 Vectorize 召回候选，随后用 PostgreSQL 严格校验当前公开版本并读取片段正文。模型回答通过 SSE 增量返回，最终附带文章标题、命中段落和站内链接；没有可靠片段时不会让模型凭空回答。生产 Worker 默认按已登录用户限制为每分钟 20 次（可在 `agent_assistant.rateLimit` 修改），不按来源 IP 限制。

本地和生产的 URL 与模型名统一使用 `config.ts` 的 `REMOTE_CONFIG.agent_assistant.chat`。`CHAT_LLM_API_KEY` 本地放在 `.env`，生产环境必须单独写入 Worker Secret：

```sh
pnpm wrangler secret put EMBEDDING_API_KEY
pnpm wrangler secret put CHAT_LLM_API_KEY
```

聊天模型会先判断问题是否需要博客资料：普通对话可直接回答；涉及博客、作者、文章或归档技术经验时，模型通过 `search_blog` 工具生成独立语义查询和期望引用数，再执行 Embedding、Vectorize 检索与 PostgreSQL 回查。工具只返回已由 T0 手动标记为“已是最新”的公开文章；草稿、过期向量、删除内容和未来发布时间的文章都会被排除。

## 验证命令

```sh
pnpm typecheck
pnpm test
pnpm build
pnpm db:check
```

`pnpm build` 会同时检查公开页首屏 JavaScript 的静态依赖图；gzip 总量超过 20 KiB 时构建失败。AI 助手及其 React 运行时属于用户触发后的动态依赖，不计入首屏预算。

数据库迁移和 Drizzle 快照位于 `src/server/db/sql/`，整体设计记录见 `design.md`。

## 许可证

MIT，见 `LICENSE`。
