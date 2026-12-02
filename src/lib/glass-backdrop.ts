import type { GlassTheme } from './liquid-glass';

// Generated wallpaper the glass refracts. Positions are fixed so every page
// shows the same backdrop; only the palette follows the theme. Soft blobs give
// the frost something to diffuse, the firmer orbs and light band give panel
// edges visible structure to bend. Keep the CSS fallback in tokens.css close
// to these colors.

interface Palette {
	base: [string, string];
	blobs: string[];
	orbs: string[];
	band: string;
}

const PALETTES: Record<GlassTheme, Palette> = {
	light: {
		base: ['#eef2fb', '#f7efe9'],
		blobs: ['#8ec5ff', '#ffb38a', '#b8a4ff', '#8fe0c9', '#ff9fb8', '#ffd98a'],
		orbs: ['rgba(91, 141, 255, 0.55)', 'rgba(255, 128, 102, 0.5)', 'rgba(132, 98, 255, 0.45)'],
		band: 'rgba(255, 255, 255, 0.75)'
	},
	dark: {
		base: ['#080a14', '#110a18'],
		blobs: ['#2346b8', '#8a2a72', '#0f6b78', '#4b2fa8', '#a3482a', '#1b7a5a'],
		orbs: ['rgba(80, 130, 255, 0.55)', 'rgba(236, 84, 140, 0.45)', 'rgba(64, 200, 190, 0.4)'],
		band: 'rgba(160, 180, 255, 0.22)'
	}
};

// x, y, radius as fractions of the canvas width/height.
const BLOB_LAYOUT: Array<[number, number, number]> = [
	[0.08, 0.12, 0.42],
	[0.86, 0.1, 0.38],
	[0.62, 0.52, 0.34],
	[0.18, 0.78, 0.4],
	[0.92, 0.84, 0.36],
	[0.42, 0.2, 0.26]
];

const ORB_LAYOUT: Array<[number, number, number]> = [
	[0.3, 0.42, 0.11],
	[0.76, 0.3, 0.08],
	[0.58, 0.86, 0.1]
];

const WIDTH = 960;
const HEIGHT = 600;
const cache = new Map<GlassTheme, HTMLCanvasElement>();

export function createGlassBackdrop(theme: GlassTheme): HTMLCanvasElement {
	const cached = cache.get(theme);
	if (cached) return cached;

	const palette = PALETTES[theme];
	const canvas = document.createElement('canvas');
	canvas.width = WIDTH;
	canvas.height = HEIGHT;
	const ctx = canvas.getContext('2d');
	if (!ctx) return canvas;

	const base = ctx.createLinearGradient(0, 0, WIDTH, HEIGHT);
	base.addColorStop(0, palette.base[0]);
	base.addColorStop(1, palette.base[1]);
	ctx.fillStyle = base;
	ctx.fillRect(0, 0, WIDTH, HEIGHT);

	BLOB_LAYOUT.forEach(([x, y, r], index) => {
		const cx = x * WIDTH;
		const cy = y * HEIGHT;
		const radius = r * WIDTH;
		const gradient = ctx.createRadialGradient(cx, cy, 0, cx, cy, radius);
		const color = palette.blobs[index % palette.blobs.length];
		gradient.addColorStop(0, color);
		gradient.addColorStop(0.45, withAlpha(color, 0.55));
		gradient.addColorStop(1, withAlpha(color, 0));
		ctx.fillStyle = gradient;
		ctx.fillRect(0, 0, WIDTH, HEIGHT);
	});

	// A diagonal light band reads as a highlight sliding across the glass.
	ctx.save();
	ctx.translate(WIDTH * 0.5, HEIGHT * 0.5);
	ctx.rotate(-0.42);
	const band = ctx.createLinearGradient(0, -70, 0, 70);
	band.addColorStop(0, 'rgba(255, 255, 255, 0)');
	band.addColorStop(0.5, palette.band);
	band.addColorStop(1, 'rgba(255, 255, 255, 0)');
	ctx.fillStyle = band;
	ctx.fillRect(-WIDTH, -70, WIDTH * 2, 140);
	ctx.restore();

	ORB_LAYOUT.forEach(([x, y, r], index) => {
		const cx = x * WIDTH;
		const cy = y * HEIGHT;
		const radius = r * WIDTH;
		const gradient = ctx.createRadialGradient(cx - radius * 0.3, cy - radius * 0.3, radius * 0.1, cx, cy, radius);
		const color = palette.orbs[index % palette.orbs.length];
		gradient.addColorStop(0, color);
		gradient.addColorStop(0.82, color);
		gradient.addColorStop(1, 'rgba(0, 0, 0, 0)');
		ctx.fillStyle = gradient;
		ctx.beginPath();
		ctx.arc(cx, cy, radius, 0, Math.PI * 2);
		ctx.fill();
	});

	cache.set(theme, canvas);
	return canvas;
}

const imageCache = new Map<string, Promise<HTMLImageElement>>();
const imageBackdrops = new Map<string, HTMLCanvasElement>();

function loadImage(url: string): Promise<HTMLImageElement> {
	let pending = imageCache.get(url);
	if (!pending) {
		pending = new Promise((resolve, reject) => {
			const image = new Image();
			// R2 serves Access-Control-Allow-Origin, so WebGL may sample it.
			image.crossOrigin = 'anonymous';
			image.decoding = 'async';
			image.onload = () => resolve(image);
			image.onerror = () => reject(new Error(`Backdrop image failed to load: ${url}`));
			// The page's CSS background already fetched this URL without CORS, and
			// the browser would reuse that cached copy (no CORS headers) for this
			// request, which then fails. A distinct URL forces a CORS fetch.
			const corsUrl = new URL(url, location.href);
			corsUrl.searchParams.set('glass', '1');
			image.src = corsUrl.href;
		});
		imageCache.set(url, pending);
	}
	return pending;
}

/**
 * Backdrop from the uploaded home background: cover-fit onto a small canvas,
 * pre-blurred (the shader's sparse taps ghost on sharp images) and dimmed for
 * the dark theme. Rejects when the image cannot be loaded or read.
 */
export async function createImageBackdrop(url: string, theme: GlassTheme): Promise<HTMLCanvasElement> {
	const cacheKey = `${theme}:${url}`;
	const cached = imageBackdrops.get(cacheKey);
	if (cached) return cached;

	const image = await loadImage(url);
	const canvas = document.createElement('canvas');
	canvas.width = WIDTH;
	canvas.height = HEIGHT;
	const ctx = canvas.getContext('2d');
	if (!ctx) throw new Error('2D canvas is unavailable.');

	const scale = Math.max(WIDTH / image.naturalWidth, HEIGHT / image.naturalHeight);
	const w = image.naturalWidth * scale;
	const h = image.naturalHeight * scale;
	ctx.drawImage(image, (WIDTH - w) / 2, (HEIGHT - h) / 2, w, h);

	// Cheap portable blur: shrink and enlarge with smoothing a few times.
	const small = document.createElement('canvas');
	small.width = WIDTH / 6;
	small.height = HEIGHT / 6;
	const smallCtx = small.getContext('2d');
	if (smallCtx) {
		smallCtx.imageSmoothingQuality = 'high';
		smallCtx.drawImage(canvas, 0, 0, small.width, small.height);
		ctx.imageSmoothingQuality = 'high';
		ctx.globalAlpha = 0.55;
		ctx.drawImage(small, 0, 0, WIDTH, HEIGHT);
		ctx.globalAlpha = 1;
	}

	if (theme === 'dark') {
		ctx.fillStyle = 'rgba(6, 8, 16, 0.52)';
		ctx.fillRect(0, 0, WIDTH, HEIGHT);
	}

	// Throws a SecurityError here if the image turned out cross-origin tainted.
	ctx.getImageData(0, 0, 1, 1);
	imageBackdrops.set(cacheKey, canvas);
	return canvas;
}

function withAlpha(hex: string, alpha: number): string {
	const value = Number.parseInt(hex.slice(1), 16);
	return `rgba(${(value >> 16) & 255}, ${(value >> 8) & 255}, ${value & 255}, ${alpha})`;
}
