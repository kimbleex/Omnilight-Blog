import * as settings from '../../config';
import { defaultSiteCopy } from '../i18n/site-copy';
import type { SiteConfig } from './types';

export { supportedLocales } from './types';
export type { SiteCopy, SiteLocale } from './types';

export const siteConfig: SiteConfig = {
	defaultLocale: settings.SITE_BASE_CONFIG.defaultLocale,
	defaultTheme: settings.SITE_BASE_CONFIG.defaultTheme,
	localeCookie: 'omnilight_locale',
	themeStorageKey: 'omnilight_theme',
	writePath: '/admin',
	comments: settings.GISCUS_CONFIG,
	copy: defaultSiteCopy
};
