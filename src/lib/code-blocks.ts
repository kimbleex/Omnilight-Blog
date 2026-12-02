// Progressive enhancement also covers stored HTML, without rerendering old posts.
export function initializeCodeBlocks(): void {
	const english = document.documentElement.lang.startsWith('en');
	const copy = english
		? { copy: 'Copy', copied: 'Copied', error: 'Failed', failed: 'Copy failed — try again', collapse: 'Collapse', expand: 'Expand', code: 'Code', lines: 'lines' }
		: { copy: '复制', copied: '已复制', error: '复制失败', failed: '复制失败，请重试', collapse: '折叠', expand: '展开', code: '代码', lines: '行' };
	let sequence = 0;

	function enhance(root: ParentNode): void {
		for (const pre of root.querySelectorAll<HTMLPreElement>('.markdown-body pre')) {
			if (pre.closest('.code-block')) continue;
			const code = pre.querySelector('code');
			if (!code) continue;
			const languageClass = [...code.classList, ...pre.classList].find((name) => name.startsWith('language-'));
			const language = pre.dataset.language || languageClass?.slice(9) || copy.code;
			const lineCount = (code.textContent ?? '').replace(/\n$/u, '').split('\n').length;
			const block = document.createElement('div');
			block.className = 'code-block';
			// The article already uses the shared WebGL sheet. Floating assistant
			// messages and admin previews use their containing surface instead.
			if (pre.closest('.article-body, .static-page-content')) {
				block.dataset.glass = '';
				block.dataset.glassStrength = '0.35';
			}
			const toolbar = document.createElement('div');
			toolbar.className = 'code-block-toolbar';
			const caption = document.createElement('span');
			caption.className = 'code-block-caption';
			const languageLabel = document.createElement('span');
			languageLabel.className = 'code-block-language';
			languageLabel.textContent = language;
			const lines = document.createElement('span');
			lines.className = 'code-block-lines';
			lines.textContent = `${lineCount} ${copy.lines}`;
			caption.appendChild(languageLabel);
			caption.appendChild(lines);
			const actions = document.createElement('div');
			actions.className = 'code-block-actions';
			const toggle = document.createElement('button');
			toggle.type = 'button';
			toggle.className = 'code-block-toggle';
			toggle.textContent = copy.collapse;
			toggle.setAttribute('aria-expanded', 'true');
			// Don't overwrite any existing anchor used by incoming links.
			if (!pre.id) {
				let id: string;
				do { id = `code-content-${++sequence}`; } while (document.getElementById(id));
				pre.id = id;
			}
			toggle.setAttribute('aria-controls', pre.id);
			const copyButton = document.createElement('button');
			copyButton.type = 'button';
			copyButton.className = 'code-block-copy';
			copyButton.textContent = copy.copy;
			const status = document.createElement('span');
			status.className = 'code-block-status';
			status.setAttribute('role', 'status');
			actions.appendChild(toggle);
			actions.appendChild(copyButton);
			actions.appendChild(status);
			toolbar.appendChild(caption);
			toolbar.appendChild(actions);
			pre.parentNode!.insertBefore(block, pre);
			block.appendChild(toolbar);
			block.appendChild(pre);
			pre.tabIndex = 0;
			pre.setAttribute('aria-label', language);
			toggle.addEventListener('click', () => {
				pre.hidden = !pre.hidden;
				toggle.setAttribute('aria-expanded', String(!pre.hidden));
				toggle.textContent = pre.hidden ? copy.expand : copy.collapse;
			});
			let resetTimer: ReturnType<typeof setTimeout>;
			let copying = false;
			copyButton.addEventListener('click', async () => {
				if (copying) return;
				copying = true;
				clearTimeout(resetTimer);
				copyButton.setAttribute('aria-busy', 'true');
				try {
					// textContent preserves indentation and newlines, even when collapsed.
					await writeClipboard(code.textContent ?? '');
					copyButton.textContent = copy.copied;
					copyButton.dataset.copied = '';
					status.textContent = copy.copied;
				} catch {
					copyButton.textContent = copy.error;
					status.textContent = copy.failed;
					copyButton.title = copy.failed;
				} finally {
					copying = false;
					copyButton.removeAttribute('aria-busy');
					resetTimer = setTimeout(() => {
						copyButton.textContent = copy.copy;
						delete copyButton.dataset.copied;
						copyButton.removeAttribute('title');
						status.textContent = '';
					}, 2200);
				}
			});
		}
	}

	enhance(document);
	// Editor previews and assistant responses insert Markdown after page load.
	new MutationObserver((records) => {
		if (records.some((record) => [...record.addedNodes].some((node) =>
			node instanceof Element && (node.matches('pre') || node.querySelector('pre'))
		))) enhance(document);
	}).observe(document.body, { childList: true, subtree: true });
}

async function writeClipboard(text: string): Promise<void> {
	if (navigator.clipboard?.writeText) {
		try {
			await navigator.clipboard.writeText(text);
			return;
		} catch {
			// Older browsers and denied clipboard permissions can use selection.
		}
	}
	const active = document.activeElement;
	const selection = document.getSelection();
	const ranges = selection ? Array.from({ length: selection.rangeCount }, (_, index) => selection.getRangeAt(index).cloneRange()) : [];
	const textarea = document.createElement('textarea');
	textarea.value = text;
	textarea.style.cssText = 'position:fixed;inset:0 auto auto 0;opacity:0;pointer-events:none';
	textarea.setAttribute('readonly', '');
	document.body.appendChild(textarea);
	try {
		textarea.select();
		if (!document.execCommand('copy')) throw new Error('Copy unavailable');
	} finally {
		textarea.remove();
		if (active instanceof HTMLElement) active.focus({ preventScroll: true });
		selection?.removeAllRanges();
		for (const range of ranges) selection?.addRange(range);
	}
}
