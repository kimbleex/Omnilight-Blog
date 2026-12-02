export const supportedLocales = ['zh-CN', 'en'] as const;

export type SiteLocale = (typeof supportedLocales)[number];
export type DeploymentMode = 'REMOTE' | 'FILE';

export interface RemoteConfig {
	database: {
		name: string;
		adminDatabase: string;
		hyperdrive: { enabled: boolean; id: string };
		direct: { host: string; port: number; user: string; sslMode: 'require' | 'disable' };
	};
	r2: { bucketName: string; s3Api: string; publicDomain: string };
	agent_assistant: {
		enabled: boolean;
		embedding: { apiUrl: string; model: string; dimensions: 768 };
		chat: { apiUrl: string; model: string };
		vectorize: { indexName: string; remote: boolean };
		rateLimit: { namespaceId: string; limit: number; period: 10 | 60 };
	};
	cloudflare: {
		accountId: string;
		workerName: string;
		loginRateLimit: { namespaceId: string; limit: number; period: 10 | 60 };
	};
}

export interface SiteBaseConfig extends Pick<SiteConfig, 'defaultLocale' | 'defaultTheme'> {
	title: string;
	favicon: string;
	avatar: string;
	avatarAlt: string;
	background: string | null;
}

export interface GiscusConfig {
	enabled: boolean;
	repo: `${string}/${string}`;
	repoId: string;
	category: string;
	categoryId: string;
	mapping: 'pathname' | 'url' | 'title' | 'og:title';
}

export interface SiteCopy {
	languageName: string;
	metaDescription: string;
	chrome: {
		homeLabel: string;
		archiveLabel: string;
		categoriesLabel: string;
		tagsLabel: string;
		aboutLabel: string;
		friendsLabel: string;
		moreLabel: string;
		searchLabel: string;
		searchTitle: string;
		searchPlaceholder: string;
		searchEmpty: string;
		searchError: string;
		assistant: {
			label: string;
			title: string;
			description: string;
			welcome: string;
			placeholder: string;
			sendLabel: string;
			stopLabel: string;
			newChatLabel: string;
			closeLabel: string;
			loading: string;
			loadError: string;
			retry: string;
			retrieving: string;
			sources: string;
			error: string;
			stopped: string;
			authenticationRequired: string;
			rateLimited: string;
			suggestions: string[];
		};
		navigationLabel: string;
		writeLabel: string;
		themeLabel: string;
		languageLabel: string;
		languageMenuLabel: string;
		authTitle: string;
		authDescription: string;
		tokenLabel: string;
		tokenPlaceholder: string;
		displayNameLabel: string;
		displayNamePlaceholder: string;
		cancel: string;
		continue: string;
		invalidToken: string;
		insufficientPermission: string;
		networkError: string;
		closeLabel: string;
	};
	home: {
		eyebrow: string;
		introduction: string;
		latestPosts: string;
		articleCount: string;
		empty: string;
		newer: string;
		older: string;
		defaultCategory: string;
		readArticle: string;
		wordCount: string;
		readingTime: string;
	};
	taxonomy: {
		categoriesTitle: string;
		tagsTitle: string;
		categoriesDescription: string;
		tagsDescription: string;
		allCategories: string;
		allTags: string;
	};
	article: {
		allPosts: string;
		contents: string;
		noContents: string;
		previousPost: string;
		nextPost: string;
		comments: string;
		notFoundTitle: string;
		backHome: string;
	};
	footer: {
		note: string;
	};
}

export interface SiteConfig {
	defaultLocale: SiteLocale;
	defaultTheme: 'light' | 'dark' | 'system';
	localeCookie: string;
	themeStorageKey: string;
	writePath: string;
	comments: GiscusConfig;
	copy: Record<SiteLocale, SiteCopy>;
}

