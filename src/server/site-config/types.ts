export interface SiteIdentity {
	title: string;
	avatar: string;
	avatarAssetId: string | null;
	avatarAlt: string;
	adminTitle: string;
	adminName: string;
	/** Home background image URL; null uses the generated wallpaper. */
	background: string | null;
	backgroundAssetId: string | null;
	updatedAt: string;
}
