import { siteConfig, supportedLocales, type SiteLocale } from '../config/site';

export function resolveSiteLocale(value: string | undefined): SiteLocale {
	return supportedLocales.includes(value as SiteLocale)
		? (value as SiteLocale)
		: siteConfig.defaultLocale;
}

export function getSiteCopy(locale: SiteLocale) {
	return siteConfig.copy[locale];
}
