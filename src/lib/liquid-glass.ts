// Liquid glass renderer, adapted from the liquid-glass skill (glass.js) for a
// scrolling blog page. One fixed full-viewport WebGL canvas draws the page as a
// frosted sheet over a generated wallpaper; every visible [data-glass] element
// becomes a clearer lens that bends the wallpaper at its edges. The pointer
// carries a pool of liquid light that panel edges reach out to, and clicks
// send ripples across the glass.
//
// Differences from the desktop original: the backdrop is a canvas generated in
// the page (no host window / screen coordinates), panels are re-scanned on DOM
// changes and culled to the viewport, and scrolling redraws at full frame rate
// so lenses stay attached to their elements.

export type GlassTheme = 'light' | 'dark';

const MAX_PANELS = 12;
const FRAME_INTERVAL = 1000 / 30;
const THEME_LERP_MS = 400;
const SHEET_WARP = 0.12;
const SHEET_BLUR_CSS = 8.0;
const PANEL_WARP = 0.3;
const PANEL_BLUR_CSS = 2.5;
// Liquid light under the pointer: a chain of soft gaussian fields, each
// chasing the one before it, so the glow pools into a soft spot at rest and
// smears into a tapering tail while moving. There is no outline or rim; it
// only bends and saturates the glass. Sizes in css px, follow times in ms.
const TRAIL = 5;
const TRAIL_SIGMA = [44, 37, 31, 26, 21];
const TRAIL_WEIGHT = [1, 0.82, 0.66, 0.52, 0.4];
const TRAIL_FOLLOW = [34, 58, 76, 94, 112];
const LIQUID_IDLE = 0.2;       // energy at rest; movement raises it toward 1
const LIQUID_SPEED = 1 / 1400; // px/s -> energy
const LIQUID_LENS = 0.42;      // magnification strength of the field
// Near a panel edge the glass reaches toward the liquid (smooth SDF union
// with small circles on the trail); leaving pulls a thinning strand that
// snaps once the trail is out of NECK_RANGE.
const NECK_RATIO = 0.4;
const NECK_MERGE = 30;
const NECK_RANGE = 70;
// Clear water drop riding on the liquid light: a head circle at the pointer
// and a tail circle on an underdamped spring, smoothly unioned. Round at
// rest, a teardrop while moving, with a little wobble when it stops.
const WATER_RADIUS = 10;
const WATER_FOLLOW = 16;       // ms, head easing toward the pointer
const WATER_STIFFNESS = 420;
const WATER_DAMPING = 20;      // below critical (2 * sqrt(420) ≈ 41): wobbles
const WATER_MAX_STRETCH = 1.6; // tail distance in head radii
// Click ripples: rings spreading from the click like a stone in water.
const MAX_RIPPLES = 4;
const RIPPLE_SPEED = 300;      // px/s
const RIPPLE_LIFE = 1.6;       // s
const RIPPLE_WAVELENGTH = 34;  // px
const RIPPLE_WIDTH = 42;       // px, width of the ring packet
const RIPPLE_PUSH = 7;         // px, refraction displacement at the crest

const VERT_SRC = `
attribute vec2 aPos;
void main() {
    gl_Position = vec4(aPos, 0.0, 1.0);
}`;

// mediump is fp16 on Apple GPUs and produces concentric ripples through the
// lens warp, so highp is required whenever it is available.
const FRAG_SRC = `
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif

#define MAX_PANELS ${MAX_PANELS}

uniform sampler2D uTex;
uniform vec2 uRes;          // canvas size, physical px
uniform float uDpr;
uniform vec2 uScreen;       // viewport size, css px
uniform float uImgAspect;   // backdrop aspect (w/h)
uniform vec4 uSheetTint;    // rgb + amount
uniform vec4 uPanelTint;    // rgb + amount
uniform float uRim;
uniform float uShadow;      // panel shadow darkening
uniform int uPanelCount;
uniform vec4 uPanelRect[MAX_PANELS];    // center.xy, halfSize.xy (physical, y-up)
uniform vec4 uPanelParams[MAX_PANELS];  // radius, warp, highlight, blur css px
uniform vec4 uTrail[${TRAIL}];          // liquid trail: css pos (y-down), sigma css, weight
uniform vec4 uLiquid;                   // visibility, energy, press, unused
uniform vec4 uGlow;                     // glow tint rgb + additive light amount
uniform vec4 uRipple[${MAX_RIPPLES}];   // css pos (y-down), age s, strength (0 = unused)
uniform vec4 uWaterA;                   // drop head: css pos (y-down), radius, visibility
uniform vec4 uWaterB;                   // drop tail: css pos (y-down), radius, unused

float sdRoundRect(vec2 p, vec2 halfSize, float r) {
    vec2 q = abs(p) - halfSize + r;
    return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r;
}

float smin(float a, float b, float k) {
    float h = clamp(0.5 + 0.5 * (b - a) / k, 0.0, 1.0);
    return mix(b, a, h) - k * h * (1.0 - h);
}

// Liquid field at a css position: normalized gaussian sum over the trail
// (1.0 at the center of a resting pool). disp gets the magnifying pull.
float liquidField(vec2 cssPos, out vec2 disp) {
    float field = 0.0;
    float total = 0.0;
    disp = vec2(0.0);
    for (int i = 0; i < ${TRAIL}; i++) {
        vec2 d = cssPos - uTrail[i].xy;
        float s = uTrail[i].z;
        float g = uTrail[i].w * exp(-dot(d, d) / (2.0 * s * s));
        field += g;
        disp -= d * g;
        total += uTrail[i].w;
    }
    field /= total;
    disp /= total;
    return field;
}

// Small circles along the trail in physical px (y-up), smoothly unioned:
// the shape the glass edge reaches for.
float sdNeck(vec2 fragPx) {
    float sd = 1e5;
    float r = uLiquid.x * (0.6 + 0.4 * uLiquid.y) * ${NECK_RATIO.toFixed(2)} * uDpr;
    for (int i = 0; i < ${TRAIL}; i++) {
        vec2 c = vec2(uTrail[i].x * uDpr, uRes.y - uTrail[i].y * uDpr);
        float d = length(fragPx - c) - uTrail[i].z * r;
        sd = i == 0 ? d : smin(sd, d, 14.0 * uDpr);
    }
    return sd;
}

// Water drop distance in css px: head and tail circles, smoothly unioned.
float sdWater(vec2 cssPos) {
    float a = length(cssPos - uWaterA.xy) - uWaterA.z;
    float b = length(cssPos - uWaterB.xy) - uWaterB.z;
    return smin(a, b, max(uWaterA.z * 0.9, 0.001));
}

// Click ripples: a decaying ring packet spreading outward. Returns the
// refraction displacement (css) and the wave slope for shading in slope.
vec2 rippleField(vec2 cssPos, out float slope) {
    vec2 disp = vec2(0.0);
    slope = 0.0;
    for (int i = 0; i < ${MAX_RIPPLES}; i++) {
        float strength = uRipple[i].w;
        if (strength <= 0.0) continue;
        float age = uRipple[i].z;
        vec2 d = cssPos - uRipple[i].xy;
        float dist = length(d);
        float behind = age * ${RIPPLE_SPEED.toFixed(1)} - dist;
        if (behind < -12.0) continue;
        // x * x, not pow(): pow is undefined for negative bases in GLSL.
        float lag = behind / ${RIPPLE_WIDTH.toFixed(1)} - 0.6;
        float env = exp(-lag * lag * 2.0)
            * strength * (1.0 - age / ${RIPPLE_LIFE.toFixed(2)})
            / (1.0 + dist / 160.0);
        float phase = behind * 6.2832 / ${RIPPLE_WAVELENGTH.toFixed(1)};
        vec2 dir = d / max(dist, 0.001);
        disp += dir * sin(phase) * env * ${RIPPLE_PUSH.toFixed(1)};
        slope += cos(phase) * env;
    }
    return disp;
}

float dither(vec2 p) {
    return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453) - 0.5;
}

// Viewport uv -> backdrop uv with cover fit.
vec2 coverUv(vec2 suv) {
    float sa = uScreen.x / uScreen.y;
    vec2 s = sa > uImgAspect ? vec2(1.0, uImgAspect / sa) : vec2(sa / uImgAspect, 1.0);
    return (suv - 0.5) * s + 0.5;
}

vec3 sampleWall(vec2 cssPos, float blurCss) {
    vec2 suv = cssPos / uScreen;
    vec2 st = vec2(blurCss) / uScreen;
    vec3 acc = vec3(0.0);
    for (int x = -1; x <= 1; x++) {
        for (int y = -1; y <= 1; y++) {
            acc += texture2D(uTex, coverUv(suv + vec2(float(x), float(y)) * st)).rgb;
        }
    }
    return acc / 9.0;
}

void main() {
    vec2 fragPx = gl_FragCoord.xy;
    vec2 cssPos = vec2(fragPx.x, uRes.y - fragPx.y) / uDpr; // css px, y-down
    vec2 halfRes = uRes * 0.5;
    float sdSheet = sdRoundRect(fragPx - halfRes, halfRes, 0.0);

    // Liquid light and click ripples bend every sample on the page, sheet and
    // panels alike, so they stay visible over cards.
    vec2 liquidDisp;
    float field = liquidField(cssPos, liquidDisp) * uLiquid.x;
    float lens = ${LIQUID_LENS.toFixed(2)} * (0.55 + 0.45 * uLiquid.y) * (1.0 + 0.5 * uLiquid.z);
    float slope;
    vec2 rippleDisp = rippleField(cssPos, slope);
    vec2 bend = liquidDisp * uLiquid.x * lens + rippleDisp;

    // Page sheet: gentle lens warp near the viewport edge + frost.
    vec2 cssCenter = halfRes / uDpr;
    float innerS = clamp(-sdSheet / (26.0 * uDpr), 0.0, 1.0);
    float profS = (1.0 - innerS) * (1.0 - innerS);
    vec2 warpedS = cssCenter + (cssPos - cssCenter) * (1.0 - ${SHEET_WARP.toFixed(3)} * profS);
    vec3 col = sampleWall(warpedS + bend, ${SHEET_BLUR_CSS.toFixed(1)});
    col = mix(col, uSheetTint.rgb, uSheetTint.a);

    // Soft panel shadow, cast a little downward.
    float sdCast = 1e5;
    for (int i = 0; i < MAX_PANELS; i++) {
        if (i >= uPanelCount) break;
        vec2 cp = fragPx - uPanelRect[i].xy + vec2(0.0, 6.0 * uDpr);
        sdCast = min(sdCast, sdRoundRect(cp, uPanelRect[i].zw, uPanelParams[i].x));
    }
    col *= 1.0 - uShadow * smoothstep(18.0 * uDpr, -4.0 * uDpr, sdCast);

    float sdN = uLiquid.x > 0.01 ? sdNeck(fragPx) : 1e5;
    float neckK = ${NECK_MERGE.toFixed(1)} * uDpr;

    // Panels: thicker glass with stronger warp, extra tint and a rim light.
    // Near the liquid the panel edge reaches out to it (uPanelParams.w is the
    // per-panel reach, 0..1) and the bridge stays soft, without a rim.
    for (int i = 0; i < MAX_PANELS; i++) {
        if (i >= uPanelCount) break;

        vec2 center = uPanelRect[i].xy;
        vec2 halfSize = uPanelRect[i].zw;
        vec2 p = fragPx - center;
        float sdPanel = sdRoundRect(p, halfSize, uPanelParams[i].x);
        float reach = uPanelParams[i].w;
        float sd = reach > 0.001
            ? smin(sdPanel, sdN + (1.0 - reach) * 160.0 * uDpr, neckK)
            : sdPanel;
        if (sd < 3.0 * uDpr) {
            // 0 on the panel, 1 out on the bridge toward the liquid.
            float bridge = smoothstep(0.0, 10.0 * uDpr, sdPanel);
            float aa = mix(0.75, 2.5 * uDpr, bridge);
            float body = smoothstep(aa, -aa, sd) * mix(1.0, 0.7, bridge);
            float highlight = uPanelParams[i].z;

            float edgeZone = min(min(halfSize.x, halfSize.y), 26.0 * uDpr) + 6.0 * uDpr;
            float inner = clamp(-sd / edgeZone, 0.0, 1.0);
            float prof = (1.0 - inner) * (1.0 - inner);
            float warp = uPanelParams[i].y * (1.0 + 0.6 * highlight) * prof;

            vec2 cCss = vec2(center.x, uRes.y - center.y) / uDpr;
            vec2 warped = cCss + (cssPos - cCss) * (1.0 - warp);

            vec3 glass = sampleWall(warped + bend * 1.25, ${PANEL_BLUR_CSS.toFixed(1)});
            glass = mix(glass, uSheetTint.rgb, uSheetTint.a * 0.6);
            glass = mix(glass, uPanelTint.rgb, uPanelTint.a);

            float rim = smoothstep(-2.5, -0.6, sd) * smoothstep(0.75, -0.2, sd);
            float topBias = 0.5 + 0.5 * clamp(p.y / max(halfSize.y, 1.0), -1.0, 1.0);
            glass += vec3(1.0) * rim * uRim * (0.4 + 0.6 * topBias) * (1.0 - bridge);

            col = mix(col, glass, body);
        }
    }

    // The light itself: no outline, just a soft pool that lifts and
    // saturates the glass, tinted by what is behind it.
    float glow = smoothstep(0.04, 0.9, field) * (0.35 + 0.65 * uLiquid.y);
    float luma = dot(col, vec3(0.299, 0.587, 0.114));
    col = mix(col, mix(vec3(luma), col, 1.35), glow);
    col += uGlow.rgb * uGlow.a * glow * glow;

    // Ripple crests catch the light; troughs darken slightly.
    col += vec3(slope * 0.06);

    // Water drop: a tiny ball lens. It shows the backdrop magnified and
    // flipped, darkens toward its edge where light bends away, gathers a
    // caustic on the side opposite the light, and carries one sharp glint.
    // No outline is drawn; the edge is only refraction.
    if (uWaterA.w > 0.01) {
        float R = max(uWaterA.z, 0.5);
        float sw = sdWater(cssPos);
        float shadowD = sdWater(cssPos - vec2(1.5, 3.5));
        col *= 1.0 - 0.1 * uWaterA.w * smoothstep(5.0, -3.0, shadowD);
        if (sw < 1.5) {
            float e = 0.75;
            vec2 g = vec2(sdWater(cssPos + vec2(e, 0.0)) - sdWater(cssPos - vec2(e, 0.0)),
                          sdWater(cssPos + vec2(0.0, e)) - sdWater(cssPos - vec2(0.0, e)));
            vec2 n = g / max(length(g), 0.0001);      // outward, css y-down
            float t = 1.0 - clamp(-sw / R, 0.0, 1.0); // 0 center, 1 edge
            vec2 refr = cssPos - n * R * 2.2 * t * sqrt(t) + bend;
            vec3 water = sampleWall(refr, 0.8);
            water = mix(water, uSheetTint.rgb, uSheetTint.a * 0.45);
            float wl = dot(water, vec3(0.299, 0.587, 0.114));
            water = mix(vec3(wl), water, 1.25) + 0.03;
            water *= 1.0 - 0.3 * smoothstep(0.6, 1.0, t);
            float caustic = smoothstep(0.45, 0.92, t) * (1.0 - smoothstep(0.92, 1.0, t))
                * max(dot(n, vec2(0.52, 0.85)), 0.0);
            water += mix(vec3(1.0), uGlow.rgb, 0.5) * caustic * 0.3;
            vec2 glint = uWaterA.xy + vec2(-0.34, -0.4) * R;
            water += vec3(0.95) * smoothstep(R * 0.3, R * 0.07, length(cssPos - glint));
            vec2 glint2 = uWaterA.xy + vec2(0.3, 0.36) * R;
            water += vec3(0.3) * smoothstep(R * 0.13, R * 0.03, length(cssPos - glint2));
            col = mix(col, water, smoothstep(1.0, -1.0, sw) * uWaterA.w);
        }
    }

    col += dither(fragPx) / 255.0;
    col = clamp(col, 0.0, 1.0);
    gl_FragColor = vec4(col, 1.0);
}`;

// Flattened theme vector: sheetTint rgba, panelTint rgba, rim, shadow,
// liquid glow rgb + additive amount.
// With no CSS hairline on panels, the rim alone defines their edges.
const THEMES: Record<GlassTheme, number[]> = {
	light: [1.0, 1.0, 1.0, 0.34, 1.0, 1.0, 1.0, 0.3, 0.34, 0.07, 1.0, 0.96, 0.9, 0.1],
	dark: [0.05, 0.055, 0.075, 0.42, 0.09, 0.095, 0.12, 0.34, 0.16, 0.2, 0.55, 0.66, 1.0, 0.2]
};

const UNIFORM_NAMES = [
	'uTex', 'uRes', 'uDpr', 'uScreen', 'uImgAspect', 'uSheetTint', 'uPanelTint',
	'uRim', 'uShadow', 'uPanelCount', 'uPanelRect[0]', 'uPanelParams[0]', 'uTrail[0]', 'uLiquid', 'uGlow', 'uRipple[0]', 'uWaterA', 'uWaterB'
] as const;

type UniformName = (typeof UNIFORM_NAMES)[number];

interface Panel {
	el: HTMLElement;
	strength: number;
	radius: number;
}

interface Highlight {
	current: number;
	target: number;
}

const state = {
	gl: null as WebGLRenderingContext | null,
	canvas: null as HTMLCanvasElement | null,
	program: null as { prog: WebGLProgram; uniforms: Record<UniformName, WebGLUniformLocation | null>; aPos: number } | null,
	quad: null as WebGLBuffer | null,
	tex: null as WebGLTexture | null,
	backdrop: null as TexImageSource | null,
	imgAspect: 1,
	panels: [] as Panel[],
	highlights: new WeakMap<HTMLElement, Highlight>(),
	themeCurrent: THEMES.light.slice(),
	themeTarget: THEMES.light.slice(),
	// Liquid light: pointer target, trail points chasing it, eased
	// visibility / energy (speed) / press.
	liquid: {
		x: 0,
		y: 0,
		placed: false,
		trail: Array.from({ length: TRAIL }, () => ({ x: 0, y: 0 })),
		visible: 0,
		targetVisible: 0,
		energy: LIQUID_IDLE,
		press: 0,
		targetPress: 0
	},
	// Water drop: head eases to the pointer, tail hangs on a spring behind it.
	water: { hx: 0, hy: 0, tx: 0, ty: 0, vx: 0, vy: 0 },
	ripples: [] as Array<{ x: number; y: number; born: number; strength: number }>,
	trailData: new Float32Array(TRAIL * 4),
	rippleData: new Float32Array(MAX_RIPPLES * 4),
	fastUntil: 0,
	dpr: 1,
	lastFrame: 0,
	rafId: 0,
	pendingFrames: 30,
	scrollUntil: 0,
	contextLost: false,
	rectData: new Float32Array(MAX_PANELS * 4),
	paramData: new Float32Array(MAX_PANELS * 4)
};

// The render loop parks itself when nothing is animating; markDirty wakes it
// up. Idle cost is therefore zero (no rAF ticks at all).
function markDirty(frames = 2): void {
	state.pendingFrames = Math.max(state.pendingFrames, frames);
	if (!state.rafId && !document.hidden && state.gl && !state.contextLost) {
		state.rafId = requestAnimationFrame(render);
	}
}

// Moves the trail toward the pointer (each point chases the one before it)
// and eases visibility, speed energy and press. Returns true while moving.
function stepLiquid(dt: number): boolean {
	const l = state.liquid;
	if (!l.placed) return false;
	const head = l.trail[0];
	const prevX = head.x;
	const prevY = head.y;
	let moving = false;
	let leadX = l.x;
	let leadY = l.y;
	for (let i = 0; i < TRAIL; i++) {
		const point = l.trail[i];
		const k = 1 - Math.exp(-dt / TRAIL_FOLLOW[i]);
		point.x += (leadX - point.x) * k;
		point.y += (leadY - point.y) * k;
		if (Math.abs(leadX - point.x) > 0.3 || Math.abs(leadY - point.y) > 0.3) moving = true;
		leadX = point.x;
		leadY = point.y;
	}
	const speed = Math.hypot(head.x - prevX, head.y - prevY) / Math.max(dt / 1000, 0.001);
	const targetEnergy = Math.min(1, LIQUID_IDLE + speed * LIQUID_SPEED);
	// Energy rises fast and drains slowly, like a sloshing pool settling.
	const ke = 1 - Math.exp(-dt / (targetEnergy > l.energy ? 60 : 420));
	l.energy += (targetEnergy - l.energy) * ke;
	const kv = 1 - Math.exp(-dt / 140);
	l.visible += (l.targetVisible - l.visible) * kv;
	l.press += (l.targetPress - l.press) * kv;
	return moving ||
		Math.abs(targetEnergy - l.energy) > 0.004 ||
		Math.abs(l.targetVisible - l.visible) > 0.004 ||
		Math.abs(l.targetPress - l.press) > 0.004;
}

// Integrates the water drop; returns true while it is still moving.
function stepWater(dt: number): boolean {
	const w = state.water;
	const l = state.liquid;
	if (!l.placed) return false;
	const k = 1 - Math.exp(-dt / WATER_FOLLOW);
	w.hx += (l.x - w.hx) * k;
	w.hy += (l.y - w.hy) * k;
	const steps = Math.max(1, Math.ceil(dt / 8));
	const h = dt / 1000 / steps;
	for (let i = 0; i < steps; i++) {
		w.vx += ((w.hx - w.tx) * WATER_STIFFNESS - w.vx * WATER_DAMPING) * h;
		w.vy += ((w.hy - w.ty) * WATER_STIFFNESS - w.vy * WATER_DAMPING) * h;
		w.tx += w.vx * h;
		w.ty += w.vy * h;
	}
	// Surface tension: the tail never drifts further than a short teardrop.
	const max = WATER_RADIUS * WATER_MAX_STRETCH;
	const dx = w.tx - w.hx;
	const dy = w.ty - w.hy;
	const dist = Math.hypot(dx, dy);
	if (dist > max) {
		w.tx = w.hx + (dx / dist) * max;
		w.ty = w.hy + (dy / dist) * max;
	}
	return Math.abs(l.x - w.hx) > 0.2 || Math.abs(l.y - w.hy) > 0.2 ||
		dist > 0.2 || Math.hypot(w.vx, w.vy) > 3;
}

// Ages click ripples into the uniform array; returns true while any is alive.
function stepRipples(now: number): boolean {
	state.ripples = state.ripples.filter((ripple) => (now - ripple.born) / 1000 < RIPPLE_LIFE);
	state.rippleData.fill(0);
	state.ripples.forEach((ripple, index) => {
		const i = index * 4;
		state.rippleData[i] = ripple.x;
		state.rippleData[i + 1] = ripple.y;
		state.rippleData[i + 2] = (now - ripple.born) / 1000;
		state.rippleData[i + 3] = ripple.strength;
	});
	return state.ripples.length > 0;
}

function addRipple(x: number, y: number): void {
	if (state.ripples.length >= MAX_RIPPLES) state.ripples.shift();
	state.ripples.push({ x, y, born: performance.now(), strength: 1 });
	state.fastUntil = performance.now() + RIPPLE_LIFE * 1000;
	markDirty(4);
}

// How far each panel reaches toward the liquid: 1 when any trail point
// touches its edge, 0 beyond NECK_RANGE. Trail points lag behind, so the
// strand keeps stretching after the pointer leaves, then snaps.
function panelReach(rect: DOMRect): number {
	const l = state.liquid;
	if (l.visible < 0.01) return 0;
	let nearest = Infinity;
	for (const point of l.trail) {
		const dx = Math.max(rect.left - point.x, 0, point.x - rect.right);
		const dy = Math.max(rect.top - point.y, 0, point.y - rect.bottom);
		nearest = Math.min(nearest, Math.hypot(dx, dy));
	}
	const t = Math.min(1, Math.max(0, 1 - nearest / NECK_RANGE));
	return t * t * (3 - 2 * t) * l.visible;
}

function fallbackToCSS(): void {
	document.documentElement.classList.add('no-webgl');
	document.documentElement.classList.remove('has-webgl');
	if (state.canvas) state.canvas.style.display = 'none';
	if (state.rafId) cancelAnimationFrame(state.rafId);
	state.rafId = 0;
}

function compile(gl: WebGLRenderingContext, type: number, src: string): WebGLShader | null {
	const shader = gl.createShader(type);
	if (!shader) return null;
	gl.shaderSource(shader, src);
	gl.compileShader(shader);
	if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
		console.error('Glass shader error:', gl.getShaderInfoLog(shader));
		gl.deleteShader(shader);
		return null;
	}
	return shader;
}

function initGL(canvas: HTMLCanvasElement): boolean {
	const gl = canvas.getContext('webgl', {
		alpha: false,
		depth: false,
		stencil: false,
		antialias: false,
		preserveDrawingBuffer: false
	});
	if (!gl) return false;
	// Guaranteed minimum is 16; panels, trail and ripples need about 50.
	if (gl.getParameter(gl.MAX_FRAGMENT_UNIFORM_VECTORS) < 64) return false;
	state.gl = gl;

	const vs = compile(gl, gl.VERTEX_SHADER, VERT_SRC);
	const fs = compile(gl, gl.FRAGMENT_SHADER, FRAG_SRC);
	const prog = gl.createProgram();
	if (!vs || !fs || !prog) return false;
	gl.attachShader(prog, vs);
	gl.attachShader(prog, fs);
	gl.linkProgram(prog);
	if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
		console.error('Glass program link error:', gl.getProgramInfoLog(prog));
		return false;
	}
	const uniforms = {} as Record<UniformName, WebGLUniformLocation | null>;
	for (const name of UNIFORM_NAMES) uniforms[name] = gl.getUniformLocation(prog, name);
	state.program = { prog, uniforms, aPos: gl.getAttribLocation(prog, 'aPos') };

	state.quad = gl.createBuffer();
	gl.bindBuffer(gl.ARRAY_BUFFER, state.quad);
	gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);

	state.tex = gl.createTexture();
	gl.bindTexture(gl.TEXTURE_2D, state.tex);
	gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
	gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
	gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
	gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
	if (state.backdrop) uploadBackdrop(state.backdrop);
	return true;
}

function uploadBackdrop(source: TexImageSource): void {
	const gl = state.gl;
	if (!gl) return;
	gl.bindTexture(gl.TEXTURE_2D, state.tex);
	gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
	const { width, height } = source as { width: number; height: number };
	state.imgAspect = width > 0 && height > 0 ? width / height : 1;
	markDirty(3);
}

function resizeCanvas(): void {
	const canvas = state.canvas!;
	const dpr = Math.min(window.devicePixelRatio || 1, 2);
	const w = Math.max(1, Math.round(window.innerWidth * dpr));
	const h = Math.max(1, Math.round(window.innerHeight * dpr));
	if (canvas.width === w && canvas.height === h && state.dpr === dpr) return;
	state.dpr = dpr;
	canvas.width = w;
	canvas.height = h;
	markDirty(2);
}

// Panels are re-scanned whenever the DOM changes (search results, assistant,
// comments iframe). Hover listeners are attached once per element.
function scanPanels(): void {
	state.panels = Array.from(document.querySelectorAll<HTMLElement>('[data-glass]')).map((el) => ({
		el,
		strength: parseFloat(el.dataset.glassStrength ?? '1') || 1,
		radius: parseFloat(getComputedStyle(el).borderTopLeftRadius) || 0
	}));

	for (const { el } of state.panels) {
		if (!el.hasAttribute('data-glass-hot') || state.highlights.has(el)) continue;
		const h: Highlight = { current: 0, target: 0 };
		state.highlights.set(el, h);
		const set = (value: number) => {
			h.target = value;
			markDirty(30);
		};
		el.addEventListener('pointerenter', () => set(0.6));
		el.addEventListener('pointerleave', () => set(0));
		el.addEventListener('pointerdown', () => set(1));
		el.addEventListener('pointerup', () => set(0.6));
		el.addEventListener('pointercancel', () => set(0));
	}
	markDirty(3);
}

function refreshRadii(): void {
	for (const panel of state.panels) {
		panel.radius = parseFloat(getComputedStyle(panel.el).borderTopLeftRadius) || 0;
	}
}

// Rects are read every rendered frame so scrolling, hover transforms and
// layout shifts track for free. Only panels intersecting the viewport count
// toward the MAX_PANELS uniform budget.
function updatePanelUniforms(dt: number): number {
	const { dpr, rectData, paramData } = state;
	const canvasH = state.canvas!.height;
	const viewH = window.innerHeight;
	const viewW = window.innerWidth;
	const smooth = 1 - Math.exp(-dt / 90);
	let count = 0;
	let animating = false;

	for (const panel of state.panels) {
		if (count >= MAX_PANELS) break;
		const rect = panel.el.getBoundingClientRect();
		if (rect.width < 2 || rect.height < 2) continue;
		if (rect.bottom < 0 || rect.top > viewH || rect.right < 0 || rect.left > viewW) continue;

		const h = state.highlights.get(panel.el);
		if (h) {
			h.current += (h.target - h.current) * smooth;
			if (Math.abs(h.target - h.current) > 0.002) animating = true;
		}

		const i = count * 4;
		rectData[i] = (rect.left + rect.width / 2) * dpr;
		rectData[i + 1] = canvasH - (rect.top + rect.height / 2) * dpr;
		rectData[i + 2] = (rect.width / 2) * dpr;
		rectData[i + 3] = (rect.height / 2) * dpr;
		paramData[i] = Math.min(panel.radius * dpr, rectData[i + 2], rectData[i + 3]);
		paramData[i + 1] = PANEL_WARP * panel.strength;
		paramData[i + 2] = h ? h.current : 0;
		paramData[i + 3] = panelReach(rect);
		count++;
	}
	if (animating) markDirty(2);
	return count;
}

function lerpTheme(dt: number): void {
	const k = 1 - Math.exp(-dt / (THEME_LERP_MS / 4));
	const cur = state.themeCurrent;
	const tgt = state.themeTarget;
	let animating = false;
	for (let i = 0; i < cur.length; i++) {
		cur[i] += (tgt[i] - cur[i]) * k;
		if (Math.abs(tgt[i] - cur[i]) > 0.003) animating = true;
	}
	if (animating) markDirty(2);
}

function render(now: number): void {
	if (state.pendingFrames <= 0) {
		state.rafId = 0;
		return;
	}
	state.rafId = requestAnimationFrame(render);
	const elapsed = now - state.lastFrame;
	// While scrolling, draw every frame so lenses stay glued to their
	// elements; otherwise throttle to 30fps.
	if (elapsed < FRAME_INTERVAL && now > state.scrollUntil && now > state.fastUntil) return;
	state.pendingFrames--;
	const dt = Math.min(elapsed, 100);
	state.lastFrame = now;

	const gl = state.gl!;
	const program = state.program!;
	resizeCanvas();
	lerpTheme(dt);
	if (stepLiquid(dt)) {
		// The liquid is drawn every frame while it moves; at 30fps it stutters.
		state.fastUntil = Math.max(state.fastUntil, now + 120);
		markDirty(2);
	}
	if (stepWater(dt)) {
		state.fastUntil = Math.max(state.fastUntil, now + 120);
		markDirty(2);
	}
	if (stepRipples(now)) markDirty(2);

	const panelCount = updatePanelUniforms(dt);
	const c = state.themeCurrent;

	gl.viewport(0, 0, state.canvas!.width, state.canvas!.height);
	gl.useProgram(program.prog);
	gl.bindBuffer(gl.ARRAY_BUFFER, state.quad);
	gl.enableVertexAttribArray(program.aPos);
	gl.vertexAttribPointer(program.aPos, 2, gl.FLOAT, false, 0, 0);

	const u = program.uniforms;
	gl.activeTexture(gl.TEXTURE0);
	gl.bindTexture(gl.TEXTURE_2D, state.tex);
	gl.uniform1i(u.uTex, 0);
	gl.uniform2f(u.uRes, state.canvas!.width, state.canvas!.height);
	gl.uniform1f(u.uDpr, state.dpr);
	gl.uniform2f(u.uScreen, window.innerWidth, window.innerHeight);
	gl.uniform1f(u.uImgAspect, state.imgAspect);
	gl.uniform4f(u.uSheetTint, c[0], c[1], c[2], c[3]);
	gl.uniform4f(u.uPanelTint, c[4], c[5], c[6], c[7]);
	gl.uniform1f(u.uRim, c[8]);
	gl.uniform1f(u.uShadow, c[9]);
	gl.uniform1i(u.uPanelCount, panelCount);
	gl.uniform4fv(u['uPanelRect[0]'], state.rectData);
	gl.uniform4fv(u['uPanelParams[0]'], state.paramData);
	const l = state.liquid;
	l.trail.forEach((point, index) => {
		const i = index * 4;
		state.trailData[i] = point.x;
		state.trailData[i + 1] = point.y;
		state.trailData[i + 2] = TRAIL_SIGMA[index] * (1 - 0.18 * l.press);
		state.trailData[i + 3] = TRAIL_WEIGHT[index];
	});
	gl.uniform4fv(u['uTrail[0]'], state.trailData);
	gl.uniform4f(u.uLiquid, l.visible, l.energy, l.press, 0);
	gl.uniform4f(u.uGlow, c[10], c[11], c[12], c[13]);
	gl.uniform4fv(u['uRipple[0]'], state.rippleData);
	// The tail is a little smaller, so a moving drop tapers like a teardrop;
	// pressing squashes the drop slightly.
	const w = state.water;
	const radius = WATER_RADIUS * (1 - 0.15 * l.press) * Math.min(1, l.visible * 1.4);
	gl.uniform4f(u.uWaterA, w.hx, w.hy, radius, l.visible);
	gl.uniform4f(u.uWaterB, w.tx, w.ty, radius * 0.72, 0);
	gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
}

function start(): void {
	if (state.rafId) cancelAnimationFrame(state.rafId);
	state.rafId = 0;
	state.lastFrame = 0;
	markDirty(5);
}

export interface LiquidGlassOptions {
	theme: GlassTheme;
	backdrop: TexImageSource;
	/** Skip the pointer liquid and click ripples (reduced motion). */
	staticPointer?: boolean;
}

export function initLiquidGlass(canvas: HTMLCanvasElement, options: LiquidGlassOptions): boolean {
	state.canvas = canvas;
	state.backdrop = options.backdrop;
	state.themeCurrent = THEMES[options.theme].slice();
	state.themeTarget = THEMES[options.theme].slice();
	if (!initGL(canvas)) {
		fallbackToCSS();
		return false;
	}
	document.documentElement.classList.add('has-webgl');

	resizeCanvas();
	scanPanels();

	let scanQueued = false;
	new MutationObserver(() => {
		if (scanQueued) return;
		scanQueued = true;
		requestAnimationFrame(() => {
			scanQueued = false;
			scanPanels();
		});
	}).observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['data-glass', 'hidden', 'open'] });

	new ResizeObserver(() => {
		refreshRadii();
		markDirty(3);
	}).observe(document.body);

	window.addEventListener('resize', () => {
		resizeCanvas();
		refreshRadii();
		markDirty(5);
	});
	window.addEventListener('scroll', () => {
		state.scrollUntil = performance.now() + 160;
		markDirty(12);
	}, { passive: true });

	if (!options.staticPointer) {
		const l = state.liquid;
		const track = (event: PointerEvent) => {
			l.x = event.clientX;
			l.y = event.clientY;
			if (!l.placed || l.visible < 0.02) {
				// Appear where the pointer is instead of flowing in from the edge.
				for (const point of l.trail) {
					point.x = l.x;
					point.y = l.y;
				}
				Object.assign(state.water, { hx: l.x, hy: l.y, tx: l.x, ty: l.y, vx: 0, vy: 0 });
				l.placed = true;
			}
			l.targetVisible = 1;
			state.fastUntil = Math.max(state.fastUntil, performance.now() + 120);
			markDirty(15);
		};
		// pointerover catches the pointer coming back from an iframe or another
		// window, where no pointermove reaches this document.
		window.addEventListener('pointermove', (event) => {
			if (event.pointerType !== 'touch') track(event);
		}, { passive: true });
		window.addEventListener('pointerover', (event) => {
			if (event.pointerType !== 'touch') track(event);
		}, { passive: true });
		window.addEventListener('pointerdown', (event) => {
			if (event.button !== 0) return;
			addRipple(event.clientX, event.clientY);
			if (event.pointerType === 'touch') return;
			track(event);
			l.targetPress = 1;
			// The pool sloshes on impact.
			l.energy = 1;
			markDirty(30);
		}, { passive: true });
		const lift = () => {
			l.targetPress = 0;
			markDirty(30);
		};
		window.addEventListener('pointerup', lift, { passive: true });
		window.addEventListener('pointercancel', lift, { passive: true });
		const release = () => {
			l.targetVisible = 0;
			l.targetPress = 0;
			markDirty(40);
		};
		// Only a pointer leaving the window hides the light; leaving into an
		// element of this page keeps it.
		document.addEventListener('pointerout', (event) => {
			if (!event.relatedTarget) release();
		});
		window.addEventListener('blur', release);
	}

	document.addEventListener('visibilitychange', () => {
		if (document.hidden) {
			cancelAnimationFrame(state.rafId);
			state.rafId = 0;
		} else if (!state.contextLost) {
			start();
		}
	});

	canvas.addEventListener('webglcontextlost', (event) => {
		event.preventDefault();
		state.contextLost = true;
		cancelAnimationFrame(state.rafId);
		state.rafId = 0;
	});
	canvas.addEventListener('webglcontextrestored', () => {
		state.contextLost = false;
		if (initGL(canvas)) start();
		else fallbackToCSS();
	});

	start();
	return true;
}

/** Lerps the glass tints toward the theme and swaps the backdrop texture. */
export function setGlassTheme(theme: GlassTheme, backdrop: TexImageSource): void {
	state.themeTarget = THEMES[theme].slice();
	state.backdrop = backdrop;
	uploadBackdrop(backdrop);
	markDirty(30);
}
