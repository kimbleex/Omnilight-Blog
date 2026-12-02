let openControl: HTMLElement | null = null;
let controlId = 0;
let listenersRegistered = false;

export function enhanceCustomSelects(root?: ParentNode): void {
	if (typeof document === 'undefined') return;
	registerGlobalListeners();
	const target = root ?? document;
	const selects = target.querySelectorAll('select') as unknown as NodeListOf<HTMLSelectElement>;
	selects.forEach((select) => {
		if (select.dataset.customSelectEnhanced === 'true') return;
		enhanceSelect(select);
	});
}

function enhanceSelect(select: HTMLSelectElement): void {
	const parent = select.parentElement;
	if (!parent) return;

	const control = document.createElement('div');
	control.className = 'select-control';
	control.dataset.customSelectEnhanced = 'true';

	const trigger = document.createElement('button');
	trigger.className = 'select-trigger';
	trigger.type = 'button';
	trigger.setAttribute('aria-haspopup', 'listbox');
	trigger.setAttribute('aria-expanded', 'false');
	trigger.setAttribute('aria-label', selectLabel(select));

	const menu = document.createElement('div');
	menu.className = 'select-menu';
	// The top layer escapes glass panels' stacking contexts and fixed-position
	// containing blocks, including those inside modal dialogs.
	if (typeof menu.showPopover === 'function') menu.popover = 'manual';
	menu.hidden = true;
	menu.setAttribute('role', 'listbox');
	menu.id = `${select.id || select.name || 'select'}-menu-${++controlId}`;
	trigger.setAttribute('aria-controls', menu.id);

	const optionButtons: HTMLButtonElement[] = [];
	const options = select.querySelectorAll('option') as unknown as NodeListOf<HTMLOptionElement>;
	options.forEach((option, index) => {
		const optionButton = document.createElement('button');
		optionButton.className = 'select-option';
		optionButton.type = 'button';
		optionButton.dataset.value = option.value;
		optionButton.dataset.index = String(index);
		optionButton.disabled = option.disabled;
		optionButton.setAttribute('role', 'option');
		optionButton.innerHTML = '<span class="select-option-check" aria-hidden="true"></span><span class="select-option-label"></span>';
		const label = optionButton.querySelector('.select-option-label') as HTMLElement | null;
		if (label) label.textContent = option.textContent?.trim() ?? option.value;
		optionButtons.push(optionButton);
		menu.appendChild(optionButton);
	});

	parent.insertBefore(control, select);
	control.appendChild(select);
	control.appendChild(trigger);
	control.appendChild(menu);
	select.dataset.customSelectEnhanced = 'true';
	select.tabIndex = -1;
	select.setAttribute('aria-hidden', 'true');

	const syncFromSelect = () => {
		const selected = select.selectedOptions[0];
		trigger.textContent = selected?.textContent?.trim() ?? '';
		trigger.appendChild(createChevron());
		optionButtons.forEach((button) => {
			const isSelected = button.dataset.value === select.value;
			button.setAttribute('aria-selected', String(isSelected));
		});
	};

	const close = (restoreFocus = false) => {
		if (menu.popover) menu.hidePopover();
		if (!menu.hidden) menu.hidden = true;
		trigger.setAttribute('aria-expanded', 'false');
		control.classList.remove('is-open');
		menu.removeAttribute('data-placement');
		menu.style.removeProperty('top');
		menu.style.removeProperty('left');
		menu.style.removeProperty('width');
		menu.style.removeProperty('max-height');
		control.closest('dialog')?.classList.remove('has-select-open');
		if (openControl === control) openControl = null;
		if (restoreFocus) trigger.focus();
	};

	const open = (focusSelected = true) => {
		if (openControl && openControl !== control) {
			openControl.dispatchEvent(new CustomEvent('custom-select-close'));
		}
		openControl = control;
		menu.hidden = false;
		if (menu.popover) menu.showPopover();
		trigger.setAttribute('aria-expanded', 'true');
		control.classList.add('is-open');
		control.closest('dialog')?.classList.add('has-select-open');
		setMenuPosition(menu, trigger, optionButtons.length);
		if (focusSelected) {
			const selectedButton = optionButtons.find((button) => button.getAttribute('aria-selected') === 'true');
			selectedButton?.focus();
		}
	};

	const selectOption = (optionButton: HTMLButtonElement, moveFocus = true) => {
		if (optionButton.disabled) return;
		select.value = optionButton.dataset.value ?? '';
		select.dispatchEvent(new Event('input', { bubbles: true }));
		select.dispatchEvent(new Event('change', { bubbles: true }));
		syncFromSelect();
		close(moveFocus);
	};

	trigger.addEventListener('click', () => {
		if (menu.hidden) open();
		else close();
	});

	trigger.addEventListener('keydown', (event) => {
		if (event.key === 'ArrowDown' || event.key === 'ArrowUp' || event.key === 'Enter' || event.key === ' ') {
			event.preventDefault();
			open();
			if (event.key === 'ArrowDown' || event.key === 'ArrowUp') moveOption(event.key === 'ArrowDown' ? 1 : -1);
		}
	});

	optionButtons.forEach((optionButton) => {
		optionButton.addEventListener('click', () => selectOption(optionButton));
		optionButton.addEventListener('keydown', (event) => {
			if (event.key === 'Escape') {
				event.preventDefault();
				close(true);
				return;
			}
			if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
				event.preventDefault();
				moveOption(event.key === 'ArrowDown' ? 1 : -1);
				return;
			}
			if (event.key === 'Home' || event.key === 'End') {
				event.preventDefault();
				const next = enabledOptions()[event.key === 'Home' ? 0 : -1];
				next?.focus();
			}
		});
	});

	control.addEventListener('custom-select-close', (event) => {
		const restoreFocus = event instanceof CustomEvent && event.detail?.restoreFocus === true;
		close(restoreFocus);
	});
	select.addEventListener('change', syncFromSelect);
	select.form?.addEventListener('reset', () => queueMicrotask(syncFromSelect));
	syncFromSelect();
}

function moveOption(delta: number): void {
	if (!openControl) return;
	const options = [...openControl.querySelectorAll('.select-option:not(:disabled)')] as HTMLButtonElement[];
	if (options.length === 0) return;
	const currentIndex = options.indexOf(document.activeElement as HTMLButtonElement);
	const nextIndex = currentIndex < 0
		? delta > 0 ? 0 : options.length - 1
		: Math.min(options.length - 1, Math.max(0, currentIndex + delta));
	options[nextIndex]?.focus();
}

function enabledOptions(): HTMLButtonElement[] {
	return openControl
		? [...openControl.querySelectorAll('.select-option:not(:disabled)')] as HTMLButtonElement[]
		: [];
}

function setMenuPosition(menu: HTMLElement, trigger: HTMLElement, optionCount: number): void {
	const rect = trigger.getBoundingClientRect();
	const gap = 8;
	const estimatedHeight = Math.min(optionCount * 42 + 12, 280);
	const spaceBelow = window.innerHeight - rect.bottom - gap - 8;
	const spaceAbove = rect.top - gap - 8;
	const openAbove = spaceBelow < estimatedHeight && spaceAbove > spaceBelow;
	const availableSpace = Math.max(96, openAbove ? spaceAbove : spaceBelow);
	const top = openAbove
		? Math.max(8, rect.top - Math.min(estimatedHeight, availableSpace) - gap)
		: Math.min(window.innerHeight - 8, rect.bottom + gap);
	const left = Math.min(Math.max(8, rect.left), Math.max(8, window.innerWidth - rect.width - 8));

	menu.style.top = `${top}px`;
	menu.style.left = `${left}px`;
	menu.style.width = `${rect.width}px`;
	menu.style.maxHeight = `${Math.min(280, availableSpace)}px`;
	menu.dataset.placement = openAbove ? 'top' : 'bottom';
}

function selectLabel(select: HTMLSelectElement): string {
	const label = select.labels?.[0]?.textContent?.trim();
	return label || select.name || '选择';
}

function createChevron(): HTMLElement {
	const chevron = document.createElement('span');
	chevron.className = 'select-chevron';
	chevron.setAttribute('aria-hidden', 'true');
	return chevron;
}

function registerGlobalListeners(): void {
	if (listenersRegistered) return;
	listenersRegistered = true;
	document.addEventListener('pointerdown', (event) => {
		if (openControl && !openControl.contains(event.target as Node)) {
			openControl.dispatchEvent(new CustomEvent('custom-select-close', { detail: { restoreFocus: true } }));
		}
	});

	window.addEventListener('resize', () => {
		if (openControl) openControl.dispatchEvent(new CustomEvent('custom-select-close'));
	});
	window.addEventListener('scroll', (event) => {
		if (!openControl) return;
		const menu = openControl.querySelector<HTMLElement>('.select-menu');
		const trigger = openControl.querySelector<HTMLElement>('.select-trigger');
		if (!menu || !trigger || (event.target instanceof Node && menu.contains(event.target))) return;
		setMenuPosition(menu, trigger, menu.querySelectorAll('.select-option').length);
	}, true);
}
