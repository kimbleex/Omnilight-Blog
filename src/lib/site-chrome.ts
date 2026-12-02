import type { SiteCopy, SiteLocale } from '../config/site';
import { renderSearchResults, type SearchResult } from './search-ui';
import type { AssistantController } from '../islands/AssistantEntry';

interface LoginResponse {
	detail?: string;
	code?: string;
	capabilities?: string[];
}


interface SearchResponse {
	items?: SearchResult[];
}

interface AssistantConfig {
	copy: SiteCopy['chrome']['assistant'];
	locale: SiteLocale;
}

type ProtectedCapability = 'posts:write' | 'ai:use';
type AssistantModule = typeof import('../islands/AssistantEntry');

interface ReactRefreshRuntime {
	injectIntoGlobalHook(target: Window): void;
}

type ReactRefreshWindow = Window & {
	$RefreshReg$?: (...args: unknown[]) => void;
	$RefreshSig$?: () => <Value>(value: Value) => Value;
};

const WRITE_CAPABILITY: ProtectedCapability = 'posts:write';
const AI_CAPABILITY: ProtectedCapability = 'ai:use';
const ASSISTANT_RETRY_STORAGE_KEY = 'omnilight_assistant_retry';
let reactRefreshPromise: Promise<void> | null = null;

export function initializeSiteChrome(): void {
	document.querySelectorAll<HTMLElement>('[data-site-chrome]').forEach((root) => {
		if (root.dataset.initialized === 'true') return;
		root.dataset.initialized = 'true';
		setupSiteChrome(root);
	});
}

function setupSiteChrome(root: HTMLElement): void {
	const locale = requiredData(root, 'locale') as SiteLocale;
	const localeCookie = requiredData(root, 'localeCookie');
	const themeStorageKey = requiredData(root, 'themeStorageKey');
	const writePath = requiredData(root, 'writePath');
	let canWrite = root.dataset.canWrite === 'true';
	let assistantAuthorized = root.dataset.canUseAi === 'true';

	const menuTriggers = new Map<string, HTMLButtonElement>();
	const menus = new Map<string, HTMLElement>();
	root.querySelectorAll<HTMLButtonElement>('[data-menu-trigger]').forEach((button) => {
		if (button.dataset.menuTrigger) menuTriggers.set(button.dataset.menuTrigger, button);
	});
	root.querySelectorAll<HTMLElement>('[data-menu]').forEach((menu) => {
		if (menu.dataset.menu) menus.set(menu.dataset.menu, menu);
	});

	const searchTrigger = requiredElement<HTMLButtonElement>(root, '[data-search-trigger]');
	const searchDialog = requiredElement<HTMLDialogElement>(root, '[data-search-dialog]');
	const searchInput = requiredElement<HTMLInputElement>(root, '[data-search-input]');
	const searchForm = requiredElement<HTMLFormElement>(root, '[data-search-form]');
	const searchSpinner = requiredElement<SVGElement>(root, '[data-search-spinner]');
	const searchResults = requiredElement<HTMLElement>(root, '[data-search-results]');
	const searchStatus = requiredElement<HTMLElement>(root, '[data-search-status]');
	let searchTimer: number | null = null;
	let searchRequest: AbortController | null = null;

	const authDialog = requiredElement<HTMLDialogElement>(root, '[data-auth-dialog]');
	const authForm = requiredElement<HTMLFormElement>(root, '[data-auth-form]');
	const authToken = requiredElement<HTMLInputElement>(root, '[data-auth-token]');
	const authDisplayName = requiredElement<HTMLElement>(root, '[data-auth-display-name]');
	const authDisplayNameInput = requiredElement<HTMLInputElement>(root, '[data-auth-display-name-input]');
	const authError = requiredElement<HTMLElement>(root, '[data-auth-error]');
	const authClose = requiredElement<HTMLButtonElement>(root, '[data-auth-close]');
	const authCancel = requiredElement<HTMLButtonElement>(root, '[data-auth-cancel]');
	const authSubmit = requiredElement<HTMLButtonElement>(root, '[data-auth-submit]');
	const authSpinner = requiredElement<SVGElement>(root, '[data-auth-spinner]');
	const authArrow = requiredElement<SVGElement>(root, '[data-auth-arrow]');
	let authBusy = false;
	let needsDisplayName = false;
	let authReturnTo = writePath;
	let requiredCapability: ProtectedCapability = WRITE_CAPABILITY;
	let afterAuth: (() => void) | null = null;

	let closeAssistant = () => {};

	const closeMenus = (except?: string) => {
		for (const [name, menu] of menus) {
			if (name === except) continue;
			menu.hidden = true;
			menuTriggers.get(name)?.setAttribute('aria-expanded', 'false');
		}
	};

	const setMenuOpen = (name: string, open: boolean, focusFirst = false) => {
		const menu = menus.get(name);
		const trigger = menuTriggers.get(name);
		if (!menu || !trigger) return;
		closeMenus(open ? name : undefined);
		closeAssistant();
		menu.hidden = !open;
		trigger.setAttribute('aria-expanded', String(open));
		if (open && focusFirst) {
			requestAnimationFrame(() => menu.querySelector<HTMLElement>('[role^="menuitem"]')?.focus());
		}
	};

	for (const [name, trigger] of menuTriggers) {
		trigger.addEventListener('click', () => {
			setMenuOpen(name, menus.get(name)?.hasAttribute('hidden') ?? true);
		});
		trigger.addEventListener('keydown', (event) => {
			if (event.key !== 'ArrowDown') return;
			event.preventDefault();
			setMenuOpen(name, true, true);
		});
	}
	root.querySelectorAll<HTMLElement>('[data-menu] a').forEach((link) => {
		link.addEventListener('click', () => closeMenus());
	});

	requiredElement<HTMLButtonElement>(root, '[data-theme-toggle]').addEventListener('click', () => {
		const current = document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light';
		const next = current === 'dark' ? 'light' : 'dark';
		document.documentElement.dataset.theme = next;
		try {
			window.localStorage.setItem(themeStorageKey, next);
		} catch {
			// The selected theme still applies for this page when storage is unavailable.
		}
	});

	root.querySelectorAll<HTMLButtonElement>('[data-locale-option]').forEach((button) => {
		button.addEventListener('click', () => {
			const nextLocale = button.dataset.localeOption;
			if (!nextLocale || nextLocale === locale) {
				closeMenus();
				return;
			}
			const secure = window.location.protocol === 'https:' ? '; Secure' : '';
			document.cookie = `${localeCookie}=${encodeURIComponent(nextLocale)}; Path=/; Max-Age=31536000; SameSite=Lax${secure}`;
			window.location.reload();
		});
	});

	const setSearchBusy = (busy: boolean) => {
		searchSpinner.toggleAttribute('hidden', !busy);
		searchResults.setAttribute('aria-busy', String(busy));
	};
	const resetSearchResults = () => {
		searchRequest?.abort();
		searchRequest = null;
		if (searchTimer !== null) window.clearTimeout(searchTimer);
		searchTimer = null;
		searchResults.replaceChildren(searchStatus);
		searchStatus.hidden = true;
		searchStatus.classList.remove('is-error');
		setSearchBusy(false);
	};
	const showSearchStatus = (message: string, error = false) => {
		searchResults.replaceChildren(searchStatus);
		searchStatus.textContent = message;
		searchStatus.hidden = false;
		searchStatus.classList.toggle('is-error', error);
	};
	const runSearch = async (query: string, controller: AbortController) => {
		setSearchBusy(true);
		searchStatus.hidden = true;
		try {
			const response = await fetch(`/api/search?q=${encodeURIComponent(query)}`, {
				headers: { accept: 'application/json' },
				signal: controller.signal
			});
			if (!response.ok) throw new Error('Search request failed.');
			const payload = await response.json() as SearchResponse;
			if (controller.signal.aborted) return;
			const items = Array.isArray(payload.items) ? payload.items : [];
			if (items.length === 0) {
				showSearchStatus(searchResults.dataset.emptyMessage ?? '');
				return;
			}
			renderSearchResults(searchResults, searchStatus, items, query, locale);
		} catch (error) {
			if (error instanceof DOMException && error.name === 'AbortError') return;
			showSearchStatus(searchResults.dataset.errorMessage ?? '', true);
		} finally {
			if (!controller.signal.aborted) setSearchBusy(false);
		}
	};
	const openSearch = () => {
		closeMenus();
		closeAssistant();
		if (!searchDialog.open) searchDialog.showModal();
		requestAnimationFrame(() => searchInput.focus());
	};
	const clearSearch = () => {
		searchInput.value = '';
		resetSearchResults();
	};
	const closeSearch = () => {
		if (searchDialog.open) searchDialog.close();
		clearSearch();
	};

	searchTrigger.addEventListener('click', openSearch);
	requiredElement<HTMLButtonElement>(root, '[data-search-close]').addEventListener('click', closeSearch);
	searchForm.addEventListener('submit', (event) => event.preventDefault());
	searchDialog.addEventListener('click', (event) => {
		if (event.target === searchDialog) closeSearch();
	});
	searchDialog.addEventListener('close', clearSearch);
	searchInput.addEventListener('input', () => {
		const query = searchInput.value.trim();
		resetSearchResults();
		if (!query) return;
		searchTimer = window.setTimeout(() => {
			const controller = new AbortController();
			searchRequest = controller;
			void runSearch(query, controller);
		}, 220);
	});

	const setDisplayNameRequired = (required: boolean) => {
		needsDisplayName = required;
		authDisplayName.hidden = !required;
		authDisplayNameInput.disabled = !required;
		authDisplayNameInput.required = required;
	};
	const setAuthBusy = (busy: boolean) => {
		authBusy = busy;
		authClose.disabled = busy;
		authCancel.disabled = busy;
		authSubmit.disabled = busy;
		authSpinner.toggleAttribute('hidden', !busy);
		authArrow.toggleAttribute('hidden', busy);
	};
	const openAuth = (
		returnTo = writePath,
		capability: ProtectedCapability = WRITE_CAPABILITY,
		after: (() => void) | null = null
	) => {
		authReturnTo = safeReturnTo(returnTo, writePath);
		requiredCapability = capability;
		afterAuth = after;
		closeMenus();
		authError.textContent = '';
		setDisplayNameRequired(false);
		if (!authDialog.open) authDialog.showModal();
		requestAnimationFrame(() => authToken.focus());
	};
	const closeAuth = () => {
		if (!authBusy && authDialog.open) authDialog.close();
	};

	authClose.addEventListener('click', closeAuth);
	authCancel.addEventListener('click', closeAuth);
	authDialog.addEventListener('click', (event) => {
		if (event.target === authDialog) closeAuth();
	});
	authDialog.addEventListener('cancel', (event) => {
		if (authBusy) event.preventDefault();
	});
	authDialog.addEventListener('close', () => {
		authError.textContent = '';
		setDisplayNameRequired(false);
		afterAuth = null;
		authForm.reset();
	});
	authForm.addEventListener('submit', async (event) => {
		event.preventDefault();
		if (authBusy) return;
		const formData = new FormData(authForm);
		setAuthBusy(true);
		authError.textContent = '';

		try {
			const response = await fetch('/api/auth/login', {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				credentials: 'same-origin',
				body: JSON.stringify({
					token: formData.get('token'),
					...(needsDisplayName ? { displayName: formData.get('displayName') } : {})
				})
			});
			const result = await readLoginResponse(response);

			if (!response.ok) {
				if (result.code === 'display_name_required') {
					setDisplayNameRequired(true);
					authError.textContent = '';
					requestAnimationFrame(() => authDisplayNameInput.focus());
					return;
				}
				authError.textContent = result.detail ?? authError.dataset.invalidToken ?? '';
				return;
			}

			const capabilities = new Set(result.capabilities ?? []);
			if (!capabilities.has(requiredCapability)) {
				authError.textContent = authError.dataset.insufficientPermission ?? '';
				return;
			}

			canWrite = capabilities.has(WRITE_CAPABILITY);
			assistantAuthorized = capabilities.has(AI_CAPABILITY);
			root.dataset.canWrite = String(canWrite);
			root.dataset.canUseAi = String(assistantAuthorized);
			const callback = afterAuth;
			afterAuth = null;
			authDialog.close();
			if (callback) callback();
			else window.location.assign(authReturnTo);
		} catch {
			authError.textContent = authError.dataset.networkError ?? '';
		} finally {
			setAuthBusy(false);
		}
	});

	if (root.querySelector('[data-assistant-trigger]')) {
		const assistantTrigger = requiredElement<HTMLButtonElement>(root, '[data-assistant-trigger]');
		const assistantHost = requiredElement<HTMLElement>(root, '#site-assistant-host');
		const assistantLoadingPanel = requiredElement<HTMLElement>(root, '#site-assistant-loading-panel');
		const assistantLoadingMessage = requiredElement<HTMLElement>(root, '[data-assistant-loading-message]');
		const assistantLoadingSpinner = requiredElement<SVGElement>(root, '[data-assistant-loading-spinner]');
		const assistantRetry = requiredElement<HTMLButtonElement>(root, '[data-assistant-retry]');
		const assistantConfig = readAssistantConfig(root);
		let assistantController: AssistantController | null = null;
		let assistantModulePromise: Promise<AssistantModule> | null = null;
		let assistantMountPromise: Promise<void> | null = null;
		let assistantLoadingTimer: number | null = null;
		let assistantDesiredOpen = false;

		closeAssistant = () => {
			assistantDesiredOpen = false;
			if (assistantLoadingTimer !== null) window.clearTimeout(assistantLoadingTimer);
			assistantLoadingTimer = null;
			assistantLoadingPanel.hidden = true;
			assistantTrigger.removeAttribute('aria-busy');
			assistantTrigger.setAttribute('aria-expanded', 'false');
			assistantController?.close();
		};
		const showAssistantLoading = (error = false) => {
			assistantLoadingMessage.textContent = error
				? assistantLoadingMessage.dataset.errorMessage ?? assistantConfig.copy.loadError
				: assistantLoadingMessage.dataset.loadingMessage ?? assistantConfig.copy.loading;
			assistantLoadingSpinner.toggleAttribute('hidden', error);
			assistantRetry.hidden = !error;
			assistantLoadingPanel.hidden = false;
			assistantTrigger.setAttribute('aria-expanded', 'true');
		};
		const loadAssistantModule = (): Promise<AssistantModule> => {
			if (!assistantModulePromise) {
				assistantModulePromise = prepareReactRefresh()
					.then(() => import('../islands/AssistantEntry'))
					.catch((error: unknown) => {
						assistantModulePromise = null;
						throw error;
					});
			}
			return assistantModulePromise;
		};
		const ensureAssistantMounted = (): Promise<void> => {
			if (assistantController) return Promise.resolve();
			if (!assistantMountPromise) {
				assistantMountPromise = loadAssistantModule()
					.then((module) => {
						if (assistantController) return;
						assistantController = module.mountAssistant(assistantHost, {
							copy: assistantConfig.copy,
							locale: assistantConfig.locale,
							initiallyOpen: assistantDesiredOpen,
							onAuthorizationRequired: () => {
								assistantAuthorized = false;
								root.dataset.canUseAi = 'false';
								openAuth(window.location.href, AI_CAPABILITY, () => assistantController?.open());
							},
							onOpenChange: (open) => {
								assistantDesiredOpen = open;
								assistantTrigger.setAttribute('aria-expanded', String(open));
							}
						});
					})
					.finally(() => {
						assistantMountPromise = null;
					});
			}
			return assistantMountPromise;
		};
		const loadAndOpenAssistant = async () => {
			assistantDesiredOpen = true;
			assistantTrigger.setAttribute('aria-expanded', 'true');
			assistantTrigger.setAttribute('aria-busy', 'true');
			if (assistantLoadingTimer !== null) window.clearTimeout(assistantLoadingTimer);
			assistantLoadingTimer = window.setTimeout(() => {
				if (assistantDesiredOpen && !assistantController) showAssistantLoading();
			}, 120);

			try {
				await ensureAssistantMounted();
				if (assistantDesiredOpen) assistantController?.open();
				assistantLoadingPanel.hidden = true;
			} catch (error) {
				console.error('Assistant module failed to load.', error);
				if (assistantDesiredOpen) showAssistantLoading(true);
			} finally {
				if (assistantLoadingTimer !== null) window.clearTimeout(assistantLoadingTimer);
				assistantLoadingTimer = null;
				assistantTrigger.removeAttribute('aria-busy');
			}
		};
		const requestAssistant = () => {
			closeMenus();
			if (assistantController) {
				assistantController.toggle();
				return;
			}
			if (assistantDesiredOpen) {
				closeAssistant();
				return;
			}
			if (!assistantAuthorized) {
				openAuth(window.location.href, AI_CAPABILITY, () => void loadAndOpenAssistant());
				return;
			}
			void loadAndOpenAssistant();
		};

		assistantTrigger.addEventListener('click', requestAssistant);
		requiredElement<HTMLButtonElement>(root, '[data-assistant-loading-close]').addEventListener('click', closeAssistant);
		assistantRetry.addEventListener('click', () => {
			rememberAssistantRetry();
			window.location.reload();
		});
		assistantTrigger.addEventListener('pointerenter', (event) => {
			if (event.pointerType !== 'mouse' || !assistantAuthorized || !allowsIntentPreload()) return;
			void loadAssistantModule().catch(() => undefined);
		});
		assistantTrigger.addEventListener('focus', () => {
			if (!assistantAuthorized || !allowsIntentPreload()) return;
			void loadAssistantModule().catch(() => undefined);
		});
		assistantTrigger.addEventListener('pointerdown', () => {
			if (!assistantAuthorized) return;
			void loadAssistantModule().catch(() => undefined);
		});

		if (consumeAssistantRetry()) requestAssistant();
	}

	document.addEventListener('click', (event) => {
		const target = event.target;
		if (!(target instanceof Element)) return;
		const action = target.closest<HTMLElement>('[data-requires-auth]');
		if (!action) return;
		const capability = action.dataset.capability === AI_CAPABILITY
			? AI_CAPABILITY
			: WRITE_CAPABILITY;
		if (capability === WRITE_CAPABILITY && canWrite) return;
		if (capability === AI_CAPABILITY && assistantAuthorized) return;
		event.preventDefault();
		openAuth(action instanceof HTMLAnchorElement ? action.href : writePath, capability);
	});
	document.addEventListener('pointerdown', (event) => {
		if (!(event.target instanceof Node)) return;
		for (const control of root.querySelectorAll<HTMLElement>('[data-menu-control]')) {
			if (control.contains(event.target)) return;
		}
		closeMenus();
	});
	document.addEventListener('keydown', (event) => {
		if (event.key !== 'Escape') return;
		closeMenus();
		closeAssistant();
	});

	const url = new URL(window.location.href);
	if (url.searchParams.get('auth') === 'required') {
		const returnTo = url.searchParams.get('returnTo') ?? writePath;
		openAuth(returnTo, returnTo.startsWith('/assistant') ? AI_CAPABILITY : WRITE_CAPABILITY);
		url.searchParams.delete('auth');
		url.searchParams.delete('returnTo');
		window.history.replaceState({}, '', `${url.pathname}${url.search}${url.hash}`);
	}
}

async function readLoginResponse(response: Response): Promise<LoginResponse> {
	try {
		return await response.json() as LoginResponse;
	} catch {
		return {};
	}
}

function readAssistantConfig(root: HTMLElement): AssistantConfig {
	const element = requiredElement<HTMLScriptElement>(root, '[data-assistant-config]');
	return JSON.parse(element.textContent ?? '') as AssistantConfig;
}

function safeReturnTo(value: string, fallback: string): string {
	try {
		const target = new URL(value, window.location.origin);
		if (
			target.origin !== window.location.origin ||
			(!target.pathname.startsWith('/admin') && !target.pathname.startsWith('/assistant'))
		) return fallback;
		return `${target.pathname}${target.search}${target.hash}`;
	} catch {
		return fallback;
	}
}

function allowsIntentPreload(): boolean {
	const connection = (navigator as Navigator & {
		connection?: { saveData?: boolean; effectiveType?: string };
	}).connection;
	if (connection?.saveData) return false;
	return connection?.effectiveType !== 'slow-2g' && connection?.effectiveType !== '2g';
}

function prepareReactRefresh(): Promise<void> {
	if (!import.meta.env.DEV) return Promise.resolve();
	const refreshWindow = window as ReactRefreshWindow;
	if (refreshWindow.$RefreshReg$ && refreshWindow.$RefreshSig$) return Promise.resolve();
	if (!reactRefreshPromise) {
		const runtimeUrl = '/@react-refresh';
		reactRefreshPromise = import(/* @vite-ignore */ runtimeUrl)
			.then((module: ReactRefreshRuntime) => {
				module.injectIntoGlobalHook(window);
				refreshWindow.$RefreshReg$ = () => undefined;
				refreshWindow.$RefreshSig$ = () => <Value>(value: Value) => value;
			})
			.catch((error: unknown) => {
				reactRefreshPromise = null;
				throw error;
			});
	}
	return reactRefreshPromise;
}

function rememberAssistantRetry(): void {
	try {
		window.sessionStorage.setItem(ASSISTANT_RETRY_STORAGE_KEY, 'true');
	} catch {
		// Reload still gives the browser a fresh module map when storage is unavailable.
	}
}

function consumeAssistantRetry(): boolean {
	try {
		const shouldRetry = window.sessionStorage.getItem(ASSISTANT_RETRY_STORAGE_KEY) === 'true';
		window.sessionStorage.removeItem(ASSISTANT_RETRY_STORAGE_KEY);
		return shouldRetry;
	} catch {
		return false;
	}
}

function requiredData(element: HTMLElement, name: string): string {
	const value = element.dataset[name];
	if (!value) throw new Error(`Site chrome is missing data-${name}.`);
	return value;
}

function requiredElement<T extends Element>(root: Element | Document, selector: string): T {
	const element = root.querySelector<T>(selector);
	if (!element) throw new Error(`Site chrome is missing ${selector}.`);
	return element;
}
