import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';

import type { SiteCopy, SiteLocale } from '../config/site';
import AssistantPanel from './AssistantPanel';

export interface AssistantController {
	open(): void;
	close(): void;
	toggle(): void;
	isOpen(): boolean;
}

interface AssistantMountOptions {
	copy: SiteCopy['chrome']['assistant'];
	locale: SiteLocale;
	initiallyOpen: boolean;
	onAuthorizationRequired: () => void;
	onOpenChange: (open: boolean) => void;
}

export function mountAssistant(
	container: HTMLElement,
	options: AssistantMountOptions
): AssistantController {
	const root = createRoot(container);
	let open = options.initiallyOpen;

	const render = () => {
		flushSync(() => {
			root.render(
				<AssistantPanel
					open={open}
					copy={options.copy}
					locale={options.locale}
					onClose={() => setOpen(false)}
					onAuthorizationRequired={options.onAuthorizationRequired}
				/>
			);
		});
	};
	const setOpen = (next: boolean) => {
		if (open === next) return;
		open = next;
		render();
		options.onOpenChange(open);
	};

	render();
	options.onOpenChange(open);

	return {
		open: () => setOpen(true),
		close: () => setOpen(false),
		toggle: () => setOpen(!open),
		isOpen: () => open
	};
}
