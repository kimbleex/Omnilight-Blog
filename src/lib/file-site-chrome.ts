import type { SiteLocale } from '../config/types';
import { searchFileIndex, type FileSearchEntry } from './file-search';
import { renderSearchResults } from './search-ui';

let indexPromise: Promise<FileSearchEntry[]> | undefined;

function getSearchIndex(): Promise<FileSearchEntry[]> {
	return indexPromise ??= fetch('/search-index.json')
		.then(async (response) => {
			if (!response.ok) throw new Error('Search index request failed.');
			return await response.json() as FileSearchEntry[];
		})
		.catch((error: unknown) => {
			indexPromise = undefined;
			throw error;
		});
}

export function initializeSiteChrome(): void {
	document.querySelectorAll<HTMLElement>('[data-site-chrome]').forEach((root) => {
		if (root.dataset.initialized === 'true') return;
		root.dataset.initialized = 'true';
		const menus = root.querySelectorAll<HTMLElement>('[data-menu]');
		const triggers = root.querySelectorAll<HTMLButtonElement>('[data-menu-trigger]');
		const closeMenus = () => {
			menus.forEach((menu) => { menu.hidden = true; });
			triggers.forEach((trigger) => trigger.setAttribute('aria-expanded', 'false'));
		};
		triggers.forEach((trigger) => {
			const open = (focus: boolean) => {
				const menu = root.querySelector<HTMLElement>(`[data-menu="${trigger.dataset.menuTrigger}"]`);
				if (!menu) return;
				const wasHidden = menu.hidden;
				closeMenus();
				menu.hidden = !wasHidden;
				trigger.setAttribute('aria-expanded', String(wasHidden));
				if (wasHidden && focus) menu.querySelector<HTMLElement>('a, button')?.focus();
			};
			trigger.addEventListener('click', () => open(false));
			trigger.addEventListener('keydown', (event) => {
				if (event.key !== 'ArrowDown') return;
				event.preventDefault();
				open(true);
			});
		});
		root.querySelector('[data-theme-toggle]')?.addEventListener('click', () => {
			const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
			document.documentElement.dataset.theme = next;
			try { localStorage.setItem(root.dataset.themeStorageKey!, next); } catch {}
		});
		const dialog = root.querySelector<HTMLDialogElement>('[data-search-dialog]')!;
		const input = root.querySelector<HTMLInputElement>('[data-search-input]')!;
		const results = root.querySelector<HTMLElement>('[data-search-results]')!;
		const status = root.querySelector<HTMLElement>('[data-search-status]')!;
		const spinner = root.querySelector<SVGElement>('[data-search-spinner]')!;
		let timer: number | undefined;
		let generation = 0;
		const busy = (value: boolean) => {
			spinner.toggleAttribute('hidden', !value);
			results.setAttribute('aria-busy', String(value));
		};
		const reset = () => {
			generation += 1;
			window.clearTimeout(timer);
			results.replaceChildren(status);
			status.hidden = true;
			status.classList.remove('is-error');
			busy(false);
		};
		root.querySelector('[data-search-trigger]')?.addEventListener('click', () => {
			closeMenus();
			dialog.showModal();
			input.focus();
		});
		root.querySelector('[data-search-close]')?.addEventListener('click', () => dialog.close());
		dialog.addEventListener('click', (event) => { if (event.target === dialog) dialog.close(); });
		dialog.addEventListener('close', () => { input.value = ''; reset(); });
		root.querySelector('[data-search-form]')?.addEventListener('submit', (event) => event.preventDefault());
		input.addEventListener('input', () => {
			reset();
			const query = input.value.trim();
			if (!query) return;
			const requestGeneration = generation;
			timer = window.setTimeout(async () => {
				busy(true);
				try {
					const items = searchFileIndex(await getSearchIndex(), query);
					if (requestGeneration !== generation) return;
					if (items.length) {
						renderSearchResults(results, status, items, query, root.dataset.locale as SiteLocale);
					} else {
						status.textContent = results.dataset.emptyMessage ?? '';
						status.hidden = false;
					}
				} catch {
					if (requestGeneration !== generation) return;
					status.textContent = results.dataset.errorMessage ?? '';
					status.classList.add('is-error');
					status.hidden = false;
				} finally {
					if (requestGeneration === generation) busy(false);
				}
			}, 180);
		});
		document.addEventListener('pointerdown', (event) => {
			if (!(event.target instanceof Element) || event.target.closest('[data-menu-control]')) return;
			closeMenus();
		});
		document.addEventListener('keydown', (event) => { if (event.key === 'Escape') closeMenus(); });
	});
}
