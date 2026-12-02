---
title: 配置 Omnilight 的 REMOTE 模式
slug: remote-setup
published: 2026-12-02
description: 从 PostgreSQL、R2 和本地密钥开始，登录写作后台，再把同一套配置部署到 Cloudflare Workers。
category: 入门
tags: [Omnilight, 部署, Cloudflare]
draft: false
image: ""
---

想在浏览器里改一段文字、点发布，再去首页看到更新，就可以启用 `REMOTE` 模式。这个模式下，Cloudflare Worker 处理页面和后台请求，PostgreSQL 保存文章、发布记录与登录会话，R2 保存上传的媒体。下面先用数据库直连跑通一次发布，再配置线上 Worker。

## 1. 在 config.ts 填好服务地址

准备一个可从开发机连接的 PostgreSQL 服务，以及一个已创建并开通公开访问地址的 R2 存储桶。打开仓库根目录的 `config.ts`，把 `DEPLOYMENT_MODE` 改为 `'REMOTE'`，把 `SITE_URL` 改为读者实际访问的完整站点地址，例如 `https://blog.example.com`。生产后台也用这个地址校验请求来源。

在已有的 `REMOTE_CONFIG` 中修改以下字段。

| 配置位置 | 填写内容 |
| --- | --- |
| `database` | 首次按默认配置使用业务库 `omnilight` 和维护库 `postgres`。在 `direct` 填数据库主机、端口、用户名和 `sslMode`。首次直连时保留 `hyperdrive.enabled: false`。 |
| `r2` | `bucketName` 填已有桶名。`s3Api` 填账户的 S3 API 端点，供本地脚本访问。`publicDomain` 填读者能打开图片的公开地址，例如 `https://media.example.com`。 |
| `cloudflare` | `accountId` 填存储桶所在的 Cloudflare 账户 ID，`workerName` 填准备部署的 Worker 名称。 |

:::note[如果数据库服务商已经分配了库名]
可以提前建好目标库，再把 `database.name` 指向它。初始化脚本仍需连接 `adminDatabase` 检查目标库是否存在。仓库自带的建库 SQL 使用固定名称 `omnilight`，自定义库名时请先确认目标库已经存在。
:::

## 2. 准备本地密钥

使用 Node.js 22.12 或更高版本，在仓库根目录运行 `pnpm install --frozen-lockfile`。首次配置时，用 `cp .env.example .env` 建立本地密钥文件；已有 `.env` 的项目直接编辑原文件即可。

- `DATABASE_PASSWORD` 填 `database.direct.user` 对应的数据库密码。
- `AUTH_HASH_KEY` 填至少 32 个字符的随机密钥。可以运行 `openssl rand -hex 32` 生成，然后将输出保存到 `.env`。后面为同一站点配置 Worker 时会用到这个值。
- `R2_ACCESS_KEY_ID` 和 `R2_SECRET_ACCESS_KEY` 填该桶的 S3 凭据，供本地媒体检查、导入和导出脚本使用。线上 Worker 通过 `MEDIA_BUCKET` 绑定访问 R2。

## 3. 初始化数据库，登录并发布

```bash
pnpm db:init
pnpm auth:bootstrap
pnpm dev
```

第一条命令检查目标库并应用迁移。如果目标库需要由脚本创建，数据库账号要有建库权限。第二条命令创建 T0 管理员，终端只显示一次登录 Token，请保存到密码管理器。这个 Token 就是登录页面需要输入的凭据。

打开 `http://localhost:4321`，从导航栏进入写作后台。新建一篇文章，先保存草稿，再点击发布。用另一个浏览器窗口访问首页并打开文章，确认访客能读到刚才发布的正文。要单独验证本地脚本能否读写 R2，可以运行 `pnpm r2:check`，它会上传、读取并删除一个测试对象。

从 `FILE` 切换过来时，仓库里的 `src/content/posts/` 需要另行导入才会出现在远端后台。想保留旧文，可以先预演并查看报告，再执行实际导入。

```bash
pnpm content:migrate --source src/content/posts --dry-run --report migration-preview.json
pnpm content:migrate --source src/content/posts --report migration-report.json
```

## 4. 把站点部署到 Cloudflare Workers

确认 `SITE_URL` 与准备使用的线上域名一致，并将该域名关联到目标 Worker。使用 Wrangler 登录 Cloudflare 后，在项目根目录执行以下命令。两个 `secret put` 会分别提示输入密钥，填写与目标数据库和管理员凭据对应的值即可。

```bash
pnpm exec wrangler login
pnpm build
pnpm exec wrangler secret put AUTH_HASH_KEY
pnpm exec wrangler secret put DATABASE_PASSWORD
pnpm exec wrangler deploy
```

构建会根据 `config.ts` 生成 `wrangler.jsonc`，其中的 `MEDIA_BUCKET` 指向第一步填写的桶。部署后，用 `SITE_URL` 打开站点，登录后台并在文章中插入一张上传的图片。重新打开公开文章，确认正文能读、图片能从 `r2.publicDomain` 加载，就验证了数据库和媒体两条路径。

## 5. 按需启用 Hyperdrive 或博客问答

**Hyperdrive** 用于 Worker 到 PostgreSQL 的连接。先创建指向目标库的 Hyperdrive 配置，再把 `database.hyperdrive.enabled` 设为 `true` 并填写 `id`，重新构建部署。线上 Worker 会从 `HYPERDRIVE` 绑定取得连接串。本地的 `db:init` 和 `auth:bootstrap` 仍读取 `database.direct` 与 `.env` 中的 `DATABASE_PASSWORD`。

**博客问答** 默认关闭。需要时，将 `agent_assistant.enabled` 设为 `true`，填写 `chat`、`embedding` 的接口地址与模型名，创建与 `vectorize.indexName` 同名的 **768 维** Vectorize 索引。本地在 `.env` 填入 `CHAT_LLM_API_KEY` 与 `EMBEDDING_API_KEY`，线上把两项设为同名 Worker Secret，重新构建部署。最后用 T0 账号进入 `/admin/vectors`，为已发布文章建立索引，问答助手就有文章片段可供检索。
