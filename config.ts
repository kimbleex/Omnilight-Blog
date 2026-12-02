import type { DeploymentMode, GiscusConfig, RemoteConfig, SiteBaseConfig } from './src/config/types';

// 部署模式：
// FILE 表示将本地 Markdown 构建为静态站点；博客目录在 src/content/posts 
// REMOTE 表示使用 数据库等后端 服务；额外支持Agent问答、在线文章增删改查/向量化、资源库管理、在线友链管理；
export const DEPLOYMENT_MODE: DeploymentMode = 'FILE';

// 站点URL，主要用于生成RSS和Sitemap的网址前缀以及博客内容的地址
export const SITE_URL = 'https://example.com';

// REMOTE 模式常规配置；开发和构建时自动生成 wrangler.jsonc。
// 常规配置统一以此文件为准；.env 只存密钥，修改后需重启开发服务或重新构建部署。
// 密钥请放在 .env / Worker Secret，不要直接写入此文件（此文件也被前端引用）：
// DATABASE_PASSWORD、AUTH_HASH_KEY；启用助手另需 EMBEDDING_API_KEY、CHAT_LLM_API_KEY。
// 本地 R2 操作另需 R2_ACCESS_KEY_ID、R2_SECRET_ACCESS_KEY；CLI 部署可使用 CLOUDFLARE_API_TOKEN。
export const REMOTE_CONFIG: RemoteConfig = {
	database: {
		name: 'omnilight', // db:init 创建的数据库名称
		adminDatabase: 'postgres', // 建库时连接的维护数据库，使用相同账号和密码
		hyperdrive: {
			enabled: false,
			id: '' // 启用时必须填写 Cloudflare Hyperdrive ID
		},
		// 关闭 Hyperdrive 后使用直连；本地脚本也使用此配置。
		// 密码放在 .env / Worker Secret 的 DATABASE_PASSWORD 中。
		direct: {
			host: '', // 数据库链接地址例如 db.example.com
			port: 5432,
			user: '',
			sslMode: 'require' // require / disable
		}
	},
	r2: {
		bucketName: 'omnilight',
		s3Api: 'https://ACCOUNT_ID.r2.cloudflarestorage.com', // 替换为自己的 R2 S3 API 地址
		publicDomain: 'https://images.example.com'
	},
	agent_assistant: {
		enabled: false, // 关闭后隐藏助手和向量管理，并停用相关 API 与绑定
		embedding: {
			apiUrl: 'https://WORKSPACE_ID.cn-beijing.maas.aliyuncs.com/compatible-mode/v1',
			model: 'qwen3.7-text-embedding-flash',
			dimensions: 768 // 必须与 Vectorize 索引维度一致，当前仅支持 768
		},
		chat: {
			apiUrl: 'https://api.deepseek.com',
			model: 'deepseek-flash'
		},
		vectorize: {
			indexName: 'omnilight-rag-v2', // 需先创建 768 维索引
			remote: true // 本地开发连接远端索引
		},
		rateLimit: { namespaceId: '1002', limit: 20, period: 60 }
	},
	cloudflare: {
		accountId: '', // Cloudflare 账号 ID
		workerName: 'omnilight',
		loginRateLimit: { namespaceId: '1001', limit: 5, period: 60 },
	}
};

//站点基本配置；图片路径均相对于public目录；关于自定义文案国际化请修改 src/i18n/site-copy.ts
export const SITE_BASE_CONFIG: SiteBaseConfig = {
	title: 'Omnilight', //站点的标题
	favicon: '/favicon.svg', // 浏览器标签页图标路径，相对于 public 目录，支持 SVG、PNG、ICO 等格式
	avatar: '/favicon.svg', // 站点的头像图片路径 相对于 public 目录
	avatarAlt: 'Avatar', // 站点头像的替代文本
	background: null, // 站点背景图片路径 相对于 public 目录
	defaultLocale: 'zh-CN', // 默认界面语言：zh-CN / en
	defaultTheme: 'light' // 默认主题：light / dark
};

// 友链配置 请在 `src/content/friends.json` 中进行配置；按数组顺序展示
// 配置的示例见上述文件

// Giscus 评论配置，主题和语言跟随站点设置
// 具体配置参考https://giscus.app/zh-CN；映射关系选pathname，分类选General，其他配置保持默认即可；
export const GISCUS_CONFIG: GiscusConfig = {
	enabled: false, // 是否启用评论
	repo: 'username/reponame', // GitHub 仓库：用户名/仓库名
	repoId: '', // Giscus 仓库 ID
	category: 'General', // 讨论分类名称
	categoryId: '', // 讨论分类 ID
	mapping: 'pathname', // 评论与文章的关联方式：pathname / url / title / og:title

};
