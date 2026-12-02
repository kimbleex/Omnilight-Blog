import { createGlassBackdrop, createImageBackdrop } from './glass-backdrop';
import { initLiquidGlass, setGlassTheme, type GlassTheme } from './liquid-glass';

function currentTheme(): GlassTheme {
	return document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light';
}

export function initializePublicGlass(): void {
	const canvas = document.querySelector<HTMLCanvasElement>('#glass-canvas');
	if (!canvas) return;
	// Set by SiteLayout when a home background is configured in the admin.
	const backgroundUrl = document.documentElement.dataset.siteBackground || null;

	let theme = currentTheme();
	const ready = initLiquidGlass(canvas, {
		theme,
		backdrop: createGlassBackdrop(theme),
		staticPointer: matchMedia('(prefers-reduced-motion: reduce)').matches
	});
	if (!ready) return;

	// Start on the generated wallpaper, then swap to the uploaded image once
	// it has loaded; on failure the generated wallpaper stays.
	const applyBackdrop = (target: GlassTheme) => {
		if (!backgroundUrl) {
			setGlassTheme(target, createGlassBackdrop(target));
			return;
		}
		createImageBackdrop(backgroundUrl, target)
			.then((backdrop) => {
				if (theme === target) setGlassTheme(target, backdrop);
			})
			.catch((error: unknown) => {
				// The canvas covers the CSS background, so say why it fell back.
				console.warn('Liquid glass: home background unavailable, using the generated wallpaper.', error);
				if (theme === target) setGlassTheme(target, createGlassBackdrop(target));
			});
	};
	if (backgroundUrl) applyBackdrop(theme);

	// The theme toggle only flips data-theme on <html>; follow it from here so
	// the chrome controller stays unaware of the renderer.
	new MutationObserver(() => {
		const next = currentTheme();
		if (next === theme) return;
		theme = next;
		applyBackdrop(next);
	}).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
}
