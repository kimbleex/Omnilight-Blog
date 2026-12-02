import {
	defaultKeymap,
	history,
	historyKeymap,
	indentWithTab
} from '@codemirror/commands';
import {
	bracketMatching,
	defaultHighlightStyle,
	foldGutter,
	indentOnInput,
	syntaxHighlighting
} from '@codemirror/language';
import { markdown } from '@codemirror/lang-markdown';
import { EditorSelection, EditorState } from '@codemirror/state';
import { highlightSelectionMatches, searchKeymap } from '@codemirror/search';
import {
	drawSelection,
	dropCursor,
	EditorView,
	highlightActiveLineGutter,
	highlightSpecialChars,
	keymap,
	lineNumbers
} from '@codemirror/view';
import {
	AlertCircle,
	ArrowLeft,
	Bold,
	Check,
	ChevronDown,
	Code2,
	Columns2,
	Eye,
	Heading2,
	Heading3,
	Heading4,
	ImagePlus,
	Italic,
	Link,
	List,
	ListOrdered,
	LoaderCircle,
	PanelLeft,
	Quote,
	RotateCcw,
	Save,
	Send,
	Trash2
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';

import type { PostDetail, PostState } from '../server/posts/types';
import type { TocEntry } from '../server/db/schema';
import type { SitePageDetail } from '../server/pages/types';
import type { TaxonomyOptions } from '../server/taxonomies/types';
import MarkdownPreviewWorker from '../workers/markdown-preview.worker?worker';
import '../styles/editor.css';

interface EditableSitePage extends SitePageDetail {
	title: string;
	publicPath: string;
}

interface Props {
	initialPost?: PostDetail | null;
	initialPage?: EditableSitePage;
	taxonomyOptions?: TaxonomyOptions;
}

interface FormState {
	title: string;
	slug: string;
	excerpt: string;
	category: string;
	tags: string[];
	contentMd: string;
	status: PostState;
}

interface ImageUploadResponse {
	asset?: {
		url: string;
		originalName: string;
	};
	detail?: string;
}

type EditorMode = 'write' | 'split' | 'preview';
type SaveState = 'saved' | 'dirty' | 'saving' | 'publishing' | 'error' | 'conflict';

const emptyForm: FormState = {
	title: '',
	slug: '',
	excerpt: '',
	category: '',
	tags: [],
	contentMd: '',
	status: 'draft'
};

const AUTO_SAVE_DEBOUNCE_MS = 3_000;
const AUTO_SAVE_MIN_INTERVAL_MS = 15_000;

export default function PostEditor({
	initialPost = null,
	initialPage,
	taxonomyOptions = { categories: [], tags: [] }
}: Props) {
	const pageMode = Boolean(initialPage);
	const initialForm = initialPage
		? formFromSitePage(initialPage)
		: initialPost
			? formFromPost(initialPost)
			: emptyForm;
	const [form, setForm] = useState<FormState>(initialForm);
	const formRef = useRef(form);
	formRef.current = form;
	const [postId, setPostId] = useState(initialPost?.id ?? null);
	const initialVersion = initialPage?.contentVersion ?? initialPost?.contentVersion ?? null;
	const versionRef = useRef(initialVersion);
	const [version, setVersion] = useState(initialVersion);
	const [mode, setMode] = useState<EditorMode>('split');
	const [saveState, setSaveState] = useState<SaveState>('saved');
	const [message, setMessage] = useState('');
	// Keep the SSR and first browser render deterministic; local time is added after hydration.
	const [hydrated, setHydrated] = useState(false);
	const initialUpdatedAt = initialPage?.updatedAt ?? initialPost?.updatedAt ?? null;
	const [savedAt, setSavedAt] = useState<Date | null>(
		initialUpdatedAt ? new Date(initialUpdatedAt) : null
	);
	const [previewHtml, setPreviewHtml] = useState(initialPage?.contentHtml ?? initialPost?.contentHtml ?? '');
	const [previewToc, setPreviewToc] = useState<TocEntry[]>(initialPage?.toc ?? initialPost?.toc ?? []);
	const [previewBusy, setPreviewBusy] = useState(false);
	const [uploadingImages, setUploadingImages] = useState(0);
	const [slugTouched, setSlugTouched] = useState(Boolean(initialPost));
	const savedSignature = useRef(signature(initialForm));
	const saving = useRef(false);
	const automaticSaveBlocked = useRef(false);
	const lastAutomaticSaveAt = useRef(0);
	const editRevision = useRef(0);
	const uploadsInFlight = useRef(0);
	const editorView = useRef<EditorView | null>(null);
	const imageInputRef = useRef<HTMLInputElement | null>(null);
	const worker = useRef<Worker | null>(null);
	const previewSequence = useRef(0);
	const categoryMenu = useRef<HTMLDetailsElement | null>(null);

	const formSignature = signature(form);
	const dirty = formSignature !== savedSignature.current;
	const words = useMemo(() => countWords(form.contentMd), [form.contentMd]);

	useEffect(() => {
		setHydrated(true);
	}, []);

	useEffect(() => {
		if (
			!dirty ||
			saveState === 'saving' ||
			saveState === 'publishing' ||
			saveState === 'conflict' ||
			saveState === 'error'
		) return;
		if (saveState !== 'dirty') setSaveState('dirty');
	}, [dirty, saveState]);

	useEffect(() => {
		if (import.meta.env.DEV) return;

		const markdownWorker = new MarkdownPreviewWorker();
		worker.current = markdownWorker;
		markdownWorker.addEventListener('message', (event: MessageEvent<{
			id: number;
			html: string;
			toc: TocEntry[];
			error?: string;
		}>) => {
			if (event.data.id !== previewSequence.current) return;
			setPreviewBusy(false);
			if (!event.data.error) {
				setPreviewHtml(event.data.html);
				setPreviewToc(event.data.toc);
			}
		});
		markdownWorker.addEventListener('error', () => {
			if (worker.current !== markdownWorker) return;
			worker.current = null;
			markdownWorker.terminate();
			const id = previewSequence.current + 1;
			previewSequence.current = id;
			void updatePreviewFromServer(formRef.current.contentMd, id);
		});

		return () => markdownWorker.terminate();
	}, []);

	useEffect(() => {
		const timeout = window.setTimeout(() => {
			const id = previewSequence.current + 1;
			previewSequence.current = id;
			setPreviewBusy(true);
			if (worker.current) worker.current.postMessage({ id, markdown: form.contentMd });
			else void updatePreviewFromServer(form.contentMd, id);
		}, 160);
		return () => window.clearTimeout(timeout);
	}, [form.contentMd]);

	async function updatePreviewFromServer(markdown: string, id: number): Promise<void> {
		try {
			const response = await fetch('/api/admin/markdown/preview', {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({ contentMd: markdown })
			});
			const result = (await response.json()) as { html?: string; toc?: TocEntry[] };
			if (id !== previewSequence.current || !response.ok) return;
			setPreviewHtml(result.html ?? '');
			setPreviewToc(result.toc ?? []);
		} finally {
			if (id === previewSequence.current) setPreviewBusy(false);
		}
	}

	useEffect(() => {
		if (
			!dirty ||
			form.status !== 'draft' ||
			!form.title.trim() ||
			saving.current ||
			uploadsInFlight.current > 0 ||
			saveState === 'conflict' ||
			saveState === 'error' ||
			automaticSaveBlocked.current
		) return;

		const elapsed = Date.now() - lastAutomaticSaveAt.current;
		const delay = Math.max(AUTO_SAVE_DEBOUNCE_MS, AUTO_SAVE_MIN_INTERVAL_MS - elapsed);
		const timeout = window.setTimeout(() => void persist('draft', true), delay);
		return () => window.clearTimeout(timeout);
	}, [dirty, formSignature, form.status, form.title, saveState, uploadingImages]);

	async function persist(
		nextStatus: PostState,
		automatic = false
	): Promise<PostDetail | null> {
		if (saving.current || saveState === 'conflict') return null;
		if (uploadsInFlight.current > 0) {
			if (!automatic) setMessage('请等待图片上传完成后再保存。');
			return null;
		}
		if (automatic) {
			if (automaticSaveBlocked.current || formRef.current.status !== 'draft') return null;
			const elapsed = Date.now() - lastAutomaticSaveAt.current;
			if (elapsed < AUTO_SAVE_MIN_INTERVAL_MS) return null;
			lastAutomaticSaveAt.current = Date.now();
		}
		if (initialPage) {
			await persistSitePage(initialPage, automatic);
			return null;
		}
		if (!formRef.current.title.trim()) {
			setMessage('请先填写标题。');
			setSaveState('error');
			return null;
		}

		saving.current = true;
		setSaveState('saving');
		setMessage('');
		const snapshot = { ...formRef.current, status: nextStatus };
		const requestEditRevision = editRevision.current;
		const payload = payloadFromForm(snapshot);

		try {
			const response = await fetch(postId ? `/api/admin/posts/${postId}` : '/api/admin/posts', {
				method: postId ? 'PATCH' : 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify(
					postId ? { ...payload, contentVersion: versionRef.current } : payload
				)
			});
			const result = (await response.json()) as { post?: PostDetail; detail?: string };

			if (!response.ok || !result.post) {
				if (response.status === 409) {
					setSaveState('conflict');
					setMessage(result.detail ?? '保存失败，文章内容已在其他地方更新，请重新载入。');
				} else {
					const editedDuringSave = editRevision.current !== requestEditRevision;
					if (automatic && !editedDuringSave) automaticSaveBlocked.current = true;
					setSaveState(editedDuringSave ? 'dirty' : 'error');
					setMessage(
						automatic
							? automaticSaveFailureMessage(result.detail ?? '保存失败。', editedDuringSave)
							: result.detail ?? '保存失败。'
					);
				}
				return null;
			}

			const savedPost = result.post;
			const returnedForm = formFromPost(savedPost);
			const unchangedDuringSave = signature(formRef.current) === signature({
				...snapshot,
				status: formRef.current.status
			});

			setPostId(savedPost.id);
			versionRef.current = savedPost.contentVersion;
			setVersion(savedPost.contentVersion);
			setSavedAt(new Date(savedPost.updatedAt));
			savedSignature.current = signature(returnedForm);
			setForm((current) =>
				unchangedDuringSave
					? returnedForm
					: { ...current, status: savedPost.status, slug: current.slug || savedPost.slug }
			);
			setSlugTouched(true);
			setSaveState(unchangedDuringSave ? 'saved' : 'dirty');
			automaticSaveBlocked.current = false;

			if (!postId) {
				window.history.replaceState({}, '', `/admin/posts/${savedPost.id}`);
			}
			if (!automatic && nextStatus === 'published') setMessage('工作稿已保存。');
			if (!automatic && nextStatus === 'draft' && snapshot.status !== form.status) {
				setMessage('文章已转为草稿。');
			}
			return savedPost;
		} catch {
			const editedDuringSave = editRevision.current !== requestEditRevision;
			if (automatic && !editedDuringSave) automaticSaveBlocked.current = true;
			setSaveState(editedDuringSave ? 'dirty' : 'error');
			setMessage(
				automatic
					? automaticSaveFailureMessage('网络连接失败。', editedDuringSave)
					: '网络连接失败，请稍后重试。'
			);
			return null;
		} finally {
			saving.current = false;
		}
	}

	async function publishPost(): Promise<void> {
		if (saving.current || saveState === 'conflict') return;
		const wasPublished = formRef.current.status === 'published';
		const savedPost = await persist('published');
		if (!savedPost) return;

		saving.current = true;
		setSaveState('publishing');
		setMessage('正在发布文章。');
		const requestSignature = signature(formRef.current);

		try {
			const response = await fetch(`/api/admin/posts/${savedPost.id}/publish`, {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({ contentVersion: savedPost.contentVersion })
			});
			const result = (await response.json()) as {
				post?: PostDetail;
				detail?: string;
			};

			if (!response.ok || !result.post) {
				setSaveState(response.status === 409 ? 'conflict' : 'error');
				setMessage(
					result.detail ??
					(wasPublished
						? '发布失败，线上仍保留上一个成功版本。'
						: '发布失败，工作稿已保存，文章仍为草稿。')
				);
				return;
			}

			const publishedPost = result.post;
			const returnedForm = formFromPost(publishedPost);
			const unchangedDuringPublish = signature(formRef.current) === requestSignature;
			versionRef.current = publishedPost.contentVersion;
			setVersion(publishedPost.contentVersion);
			setSavedAt(new Date(publishedPost.updatedAt));
			savedSignature.current = signature(returnedForm);
			setForm((current) =>
				unchangedDuringPublish ? returnedForm : { ...current, status: 'published' }
			);
			setSaveState(unchangedDuringPublish ? 'saved' : 'dirty');
			setMessage('文章已发布。');
		} catch {
			setSaveState('error');
			setMessage(
				wasPublished
					? '发布请求失败，线上仍保留上一个成功版本。'
					: '发布请求失败，工作稿已保存，文章仍为草稿。'
			);
		} finally {
			saving.current = false;
		}
	}

	async function persistSitePage(page: EditableSitePage, automatic: boolean): Promise<void> {
		if (versionRef.current === null) return;

		saving.current = true;
		setSaveState('saving');
		setMessage('');
		const snapshot = { ...formRef.current };
		const requestEditRevision = editRevision.current;

		try {
			const response = await fetch(`/api/admin/pages/${page.key}`, {
				method: 'PATCH',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({
					contentMd: snapshot.contentMd,
					contentVersion: versionRef.current
				})
			});
			const result = (await response.json()) as { page?: SitePageDetail; detail?: string };

			if (!response.ok || !result.page) {
				if (response.status === 409) {
					setSaveState('conflict');
					setMessage(result.detail ?? '保存失败，页面内容已在其他地方更新，请重新载入。');
				} else {
					const editedDuringSave = editRevision.current !== requestEditRevision;
					if (automatic && !editedDuringSave) automaticSaveBlocked.current = true;
					setSaveState(editedDuringSave ? 'dirty' : 'error');
					setMessage(
						automatic
							? automaticSaveFailureMessage(result.detail ?? '保存失败。', editedDuringSave)
							: result.detail ?? '保存失败。'
					);
				}
				return;
			}

			const returnedForm = formFromSitePage({ ...result.page, title: page.title, publicPath: page.publicPath });
			const unchangedDuringSave = signature(formRef.current) === signature(snapshot);
			versionRef.current = result.page.contentVersion;
			setVersion(result.page.contentVersion);
			setSavedAt(result.page.updatedAt ? new Date(result.page.updatedAt) : new Date());
			savedSignature.current = signature(returnedForm);
			setForm((current) => unchangedDuringSave ? returnedForm : current);
			setSaveState(unchangedDuringSave ? 'saved' : 'dirty');
			automaticSaveBlocked.current = false;
			if (!automatic) setMessage('About 页面已保存并立即生效。');
		} catch {
			const editedDuringSave = editRevision.current !== requestEditRevision;
			if (automatic && !editedDuringSave) automaticSaveBlocked.current = true;
			setSaveState(editedDuringSave ? 'dirty' : 'error');
			setMessage(
				automatic
					? automaticSaveFailureMessage('网络连接失败。', editedDuringSave)
					: '网络连接失败，请稍后重试。'
			);
		} finally {
			saving.current = false;
		}
	}

	async function removePost() {
		if (!postId || versionRef.current === null) return;
		if (!window.confirm('删除这篇文章？此操作会将文章移出公开页面。')) return;

		setSaveState('saving');
		try {
			const response = await fetch(`/api/admin/posts/${postId}`, {
				method: 'DELETE',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({ contentVersion: versionRef.current })
			});
			if (!response.ok) {
				const problem = (await response.json()) as { detail?: string };
				setMessage(problem.detail ?? '删除失败。');
				setSaveState(response.status === 409 ? 'conflict' : 'error');
				return;
			}
			window.location.assign('/admin/posts');
		} catch {
			setSaveState('error');
			setMessage('网络连接失败，请稍后重试。');
		}
	}

	function updateTitle(value: string) {
		markUserEdit();
		setForm((current) => ({
			...current,
			title: value,
			slug: slugTouched ? current.slug : slugify(value)
		}));
	}

	function updateField<K extends keyof FormState>(key: K, value: FormState[K]) {
		markUserEdit();
		setForm((current) => ({ ...current, [key]: value }));
	}

	function markUserEdit() {
		editRevision.current += 1;
		automaticSaveBlocked.current = false;
		if (saveState !== 'conflict') setMessage('');
		setSaveState((current) => current === 'error' ? 'dirty' : current);
	}

	function selectCategory(name: string) {
		updateField('category', name);
		categoryMenu.current?.removeAttribute('open');
	}

	function toggleTag(name: string) {
		const selected = formRef.current.tags.includes(name);
		if (!selected && formRef.current.tags.length >= 12) {
			setMessage('一篇文章最多选择 12 个标签。');
			return;
		}
		updateField(
			'tags',
			selected
				? formRef.current.tags.filter((tag) => tag !== name)
				: [...formRef.current.tags, name]
		);
	}

	function format(kind: FormatKind) {
		const view = editorView.current;
		if (!view) return;
		applyFormat(view, kind);
		view.focus();
	}

	function selectImages() {
		imageInputRef.current?.click();
	}

	function uploadImages(
		files: File[],
		view = editorView.current,
		from = view?.state.selection.main.from,
		to = view?.state.selection.main.to
	) {
		if (!view || from === undefined || to === undefined) return;
		const images = files.filter(isPotentialImageFile).slice(0, 12);
		if (images.length === 0) {
			setMessage('请选择 PNG、JPEG、WebP、GIF 或 AVIF 图片。');
			return;
		}

		const placeholders = insertImagePlaceholders(view, images, from, to);
		uploadsInFlight.current += images.length;
		setUploadingImages(uploadsInFlight.current);
		setMessage('');

		void Promise.allSettled(images.map(async (file, index) => {
			try {
				const asset = await uploadImage(file);
				replaceEditorMarker(view, placeholders[index], imageMarkdown(file.name, asset.url));
			} catch (error) {
				replaceEditorMarker(view, placeholders[index], '');
				setMessage(error instanceof Error ? error.message : '图片上传失败，请稍后重试。');
			} finally {
				uploadsInFlight.current = Math.max(0, uploadsInFlight.current - 1);
				setUploadingImages(uploadsInFlight.current);
			}
		}));
	}

	async function uploadImage(file: File): Promise<NonNullable<ImageUploadResponse['asset']>> {
		const formData = new FormData();
		formData.set('file', file, file.name);
		const response = await fetch('/api/admin/assets/images', {
			method: 'POST',
			body: formData
		});
		let result: ImageUploadResponse = {};
		try {
			result = await response.json() as ImageUploadResponse;
		} catch {
			// The generic failure below covers malformed upstream responses.
		}
		if (!response.ok || !result.asset) {
			throw new Error(result.detail ?? `图片 ${file.name || ''} 上传失败。`);
		}
		return result.asset;
	}

	return (
		<div className={`post-editor${pageMode ? ' page-editor' : ''}`}>
			<header className="editor-commandbar">
				<div className="editor-commandbar-start">
					<a className="icon-button" href={pageMode ? '/admin' : '/admin/posts'} aria-label={pageMode ? '返回管理概览' : '返回文章列表'} title={pageMode ? '返回管理概览' : '返回文章列表'}>
						<ArrowLeft size={18} />
					</a>
					{initialPage && <strong className="editor-page-name">{initialPage.title}</strong>}
					<div className={`save-indicator ${saveState}`} aria-live="polite">
						<SaveStateIcon state={saveState} />
						<span>{saveLabel(saveState, savedAt, hydrated, pageMode)}</span>
					</div>
				</div>
				<div className="editor-commandbar-actions">
					{initialPage ? (
						<a
							className="icon-button"
							href={initialPage.publicPath}
							target="_blank"
							rel="noreferrer"
							aria-label="查看 About 页面"
							title="查看 About 页面"
						>
							<Eye size={18} />
						</a>
					) : form.status === 'published' && postId && (
						<a
							className="icon-button"
							href={`/posts/${form.slug}`}
							target="_blank"
							rel="noreferrer"
							aria-label="查看文章"
							title="查看文章"
						>
							<Eye size={18} />
						</a>
					)}
					<button className="secondary-button editor-save-button" type="button" onClick={() => void persist(form.status)} disabled={saveState === 'saving' || saveState === 'publishing' || uploadingImages > 0 || !dirty}>
						<Save size={16} />
						<span>保存</span>
					</button>
					{!pageMode && <button className="primary-button editor-publish-button" type="button" onClick={() => void publishPost()} disabled={saveState === 'saving' || saveState === 'publishing' || uploadingImages > 0}>
						{saveState === 'publishing' ? <LoaderCircle className="spin" size={16} /> : <Send size={16} />}
						<span>{saveState === 'publishing' ? '发布中' : form.status === 'published' ? '更新发布' : '发布'}</span>
					</button>}
					{!pageMode && postId && (
						<details className="editor-more">
							<summary className="icon-button" aria-label="更多操作" title="更多操作"><ChevronDown size={18} /></summary>
							<div className="editor-menu">
								{form.status === 'published' && (
									<button type="button" onClick={() => void persist('draft')}><RotateCcw size={15} />转为草稿</button>
								)}
								<button className="danger-menu-item" type="button" onClick={() => void removePost()}><Trash2 size={15} />删除文章</button>
							</div>
						</details>
					)}
				</div>
			</header>

			{message && (
				<div className={`editor-notice ${saveState === 'conflict' ? 'conflict' : ''}`} role="alert">
					<AlertCircle size={17} />
					<span>{message}</span>
					{saveState === 'conflict' && <button type="button" onClick={() => window.location.reload()}>重新载入</button>}
				</div>
			)}

			{!pageMode && <section className="editor-metadata" aria-label="文章信息">
				<input
					className="editor-title-input"
					value={form.title}
					onChange={(event) => updateTitle(event.target.value)}
					placeholder="文章标题"
					maxLength={180}
					aria-label="文章标题"
				/>
				<div className="editor-meta-grid">
					<label>
						<span>Slug</span>
						<input value={form.slug} onChange={(event) => { setSlugTouched(true); updateField('slug', event.target.value); }} maxLength={180} />
					</label>
					<div className="editor-taxonomy-field">
						<span>分类</span>
						<details className="editor-taxonomy-select" ref={categoryMenu}>
							<summary>
								<span>{form.category || '未分类'}</span>
								<ChevronDown size={15} />
							</summary>
							<div className="editor-taxonomy-menu" role="listbox" aria-label="选择分类">
								<button className={!form.category ? 'is-selected' : ''} type="button" role="option" aria-selected={!form.category} onClick={() => selectCategory('')}>未分类</button>
								{taxonomyOptions.categories.map((category) => (
									<button key={category.id} className={form.category === category.name ? 'is-selected' : ''} type="button" role="option" aria-selected={form.category === category.name} onClick={() => selectCategory(category.name)}>{category.name}</button>
								))}
								{taxonomyOptions.categories.length === 0 && <a href="/admin/taxonomies">还没有分类，前往新增</a>}
							</div>
						</details>
					</div>
					<div className="editor-taxonomy-field">
						<span>标签</span>
						<details className="editor-taxonomy-select editor-tag-select">
							<summary>
								<span>{tagSelectionLabel(form.tags)}</span>
								<ChevronDown size={15} />
							</summary>
							<div className="editor-taxonomy-menu" aria-label="选择标签">
								{taxonomyOptions.tags.map((tag) => (
									<label key={tag.id} className={form.tags.includes(tag.name) ? 'is-selected' : ''}>
										<input type="checkbox" checked={form.tags.includes(tag.name)} onChange={() => toggleTag(tag.name)} />
										<span>{tag.name}</span>
									</label>
								))}
								{taxonomyOptions.tags.length === 0 && <a href="/admin/taxonomies">还没有标签，前往新增</a>}
							</div>
						</details>
					</div>
				</div>
				<label className="editor-excerpt-field">
					<span>摘要</span>
					<textarea value={form.excerpt} onChange={(event) => updateField('excerpt', event.target.value)} maxLength={500} rows={2} placeholder="留空时不显示摘要" />
					<small>{form.excerpt.length}/500</small>
				</label>
			</section>}

			<div className="editor-toolbar-shell">
				<div className="markdown-toolbar" aria-label="Markdown 格式">
					<div className="heading-tools" role="group" aria-label="标题级别">
						<ToolButton label="二级标题" onClick={() => format('heading2')}><Heading2 size={17} /></ToolButton>
						<ToolButton label="三级标题" onClick={() => format('heading3')}><Heading3 size={17} /></ToolButton>
						<ToolButton label="四级标题" onClick={() => format('heading4')}><Heading4 size={17} /></ToolButton>
					</div>
					<ToolButton label="粗体" onClick={() => format('bold')}><Bold size={17} /></ToolButton>
					<ToolButton label="斜体" onClick={() => format('italic')}><Italic size={17} /></ToolButton>
					<span className="toolbar-divider" />
					<ToolButton label="链接" onClick={() => format('link')}><Link size={17} /></ToolButton>
					<ToolButton label="上传图片" onClick={selectImages} disabled={uploadingImages > 0}><ImagePlus size={17} /></ToolButton>
					<input
						ref={imageInputRef}
						className="editor-image-input"
						type="file"
						accept="image/png,image/jpeg,image/webp,image/gif,image/avif"
						multiple
						onChange={(event) => {
							uploadImages(Array.from(event.currentTarget.files ?? []));
							event.currentTarget.value = '';
						}}
					/>
					<ToolButton label="引用" onClick={() => format('quote')}><Quote size={17} /></ToolButton>
					<ToolButton label="行内代码" onClick={() => format('code')}><Code2 size={17} /></ToolButton>
					<ToolButton label="无序列表" onClick={() => format('list')}><List size={17} /></ToolButton>
					<ToolButton label="有序列表" onClick={() => format('orderedList')}><ListOrdered size={17} /></ToolButton>
					{uploadingImages > 0 && (
						<span className="image-upload-status" role="status">
							<LoaderCircle className="spin" size={14} />
							上传 {uploadingImages} 张图片
						</span>
					)}
				</div>
				<div className="editor-mode-switch" aria-label="编辑器视图">
					<ModeButton active={mode === 'write'} label="编辑" onClick={() => setMode('write')}><PanelLeft size={15} /></ModeButton>
					<ModeButton active={mode === 'split'} label="分栏" onClick={() => setMode('split')}><Columns2 size={15} /></ModeButton>
					<ModeButton active={mode === 'preview'} label="预览" onClick={() => setMode('preview')}><Eye size={15} /></ModeButton>
				</div>
			</div>

			<section className="editor-workspace" data-mode={mode}>
				<div className="editor-pane write-pane">
					<MarkdownCodeEditor
						value={form.contentMd}
						onChange={(value) => updateField('contentMd', value)}
						viewRef={editorView}
						onSave={() => void persist(formRef.current.status)}
						onImages={uploadImages}
					/>
					<footer className="pane-footer"><span>{words} 字</span><span>{form.contentMd.split('\n').length} 行</span>{version !== null && <span>v{version}</span>}</footer>
				</div>
				<div className="editor-pane preview-pane">
					<div className="preview-pane-header"><span>预览</span>{previewBusy && <LoaderCircle className="spin" size={14} />}</div>
					<div className="markdown-body editor-preview">
						{previewHtml ? <div dangerouslySetInnerHTML={{ __html: previewHtml }} /> : <p className="preview-empty">暂无预览</p>}
					</div>
					<footer className="pane-footer"><span>{flattenToc(previewToc).length} 个章节</span></footer>
				</div>
			</section>
		</div>
	);
}

function MarkdownCodeEditor({
	value,
	onChange,
	viewRef,
	onSave,
	onImages
}: {
	value: string;
	onChange: (value: string) => void;
	viewRef: { current: EditorView | null };
	onSave: () => void;
	onImages: (files: File[], view: EditorView, from: number, to: number) => void;
}) {
	const host = useRef<HTMLDivElement | null>(null);
	const changeHandler = useRef(onChange);
	const saveHandler = useRef(onSave);
	const imageHandler = useRef(onImages);
	changeHandler.current = onChange;
	saveHandler.current = onSave;
	imageHandler.current = onImages;

	useEffect(() => {
		if (!host.current) return;
		const view = new EditorView({
			parent: host.current,
			state: EditorState.create({
				doc: value,
				extensions: [
					lineNumbers(),
					highlightActiveLineGutter(),
					highlightSpecialChars(),
					history(),
					foldGutter(),
					drawSelection(),
					dropCursor(),
					EditorState.allowMultipleSelections.of(true),
					indentOnInput(),
					syntaxHighlighting(defaultHighlightStyle, { fallback: true }),
					bracketMatching(),
					highlightSelectionMatches(),
					markdown(),
					EditorView.lineWrapping,
					EditorView.domEventHandlers({
						paste: (event, editor) => {
							const files = imageFilesFromTransfer(event.clipboardData);
							if (files.length === 0) return false;
							event.preventDefault();
							const selection = editor.state.selection.main;
							imageHandler.current(files, editor, selection.from, selection.to);
							return true;
						},
						dragover: (event) => {
							if (imageFilesFromTransfer(event.dataTransfer).length === 0) return false;
							event.preventDefault();
							if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy';
							return true;
						},
						drop: (event, editor) => {
							const files = imageFilesFromTransfer(event.dataTransfer);
							if (files.length === 0) return false;
							event.preventDefault();
							const position = editor.posAtCoords({ x: event.clientX, y: event.clientY }) ?? editor.state.selection.main.from;
							imageHandler.current(files, editor, position, position);
							return true;
						}
					}),
					EditorView.updateListener.of((update) => {
						if (update.docChanged) changeHandler.current(update.state.doc.toString());
					}),
					keymap.of([
						{ key: 'Mod-s', run: () => { saveHandler.current(); return true; } },
						indentWithTab,
						...defaultKeymap,
						...searchKeymap,
						...historyKeymap
					]),
					EditorView.theme({
						'&': { height: '100%' },
						'.cm-scroller': { overflow: 'auto', fontFamily: 'var(--font-mono)' },
						'.cm-content': { padding: '22px 10px 100px', caretColor: 'var(--accent)' },
						'.cm-line': { padding: '0 16px', lineHeight: '1.75' },
						'.cm-gutters': { background: 'transparent', borderRight: '1px solid var(--row-divider)', color: 'var(--faint)' },
						'.cm-activeLine, .cm-activeLineGutter': { background: 'var(--accent-soft)' },
						'.cm-cursor': { borderLeftColor: 'var(--accent)' },
						'&.cm-focused': { outline: 'none' }
					})
				]
			})
		});
		viewRef.current = view;
		return () => {
			viewRef.current = null;
			view.destroy();
		};
	}, []);

	return <div className="codemirror-host" ref={host} />;
}

type FormatKind = 'heading2' | 'heading3' | 'heading4' | 'bold' | 'italic' | 'link' | 'quote' | 'code' | 'list' | 'orderedList';

function applyFormat(view: EditorView, kind: FormatKind) {
	const selection = view.state.selection.main;
	const selected = view.state.sliceDoc(selection.from, selection.to);
	const wrappers: Partial<Record<FormatKind, [string, string, string]>> = {
		bold: ['**', '**', '粗体文字'],
		italic: ['*', '*', '斜体文字'],
		code: ['`', '`', '代码'],
		link: ['[', '](https://)', '链接文字']
	};
	const wrapper = wrappers[kind];

	if (wrapper) {
		const content = selected || wrapper[2];
		const insert = `${wrapper[0]}${content}${wrapper[1]}`;
		view.dispatch({
			changes: { from: selection.from, to: selection.to, insert },
			selection: EditorSelection.cursor(selection.from + wrapper[0].length + content.length),
			scrollIntoView: true
		});
		return;
	}
	if (kind === 'heading2' || kind === 'heading3' || kind === 'heading4') {
		const depth = Number(kind.at(-1));
		const prefix = `${'#'.repeat(depth)} `;
		const from = view.state.doc.lineAt(selection.from).from;
		const to = view.state.doc.lineAt(selection.to).to;
		const block = view.state.sliceDoc(from, to);
		const insert = block
			.split('\n')
			.map((line) => `${prefix}${line.replace(/^\s{0,3}#{1,6}\s+/u, '')}`)
			.join('\n');
		view.dispatch({
			changes: { from, to, insert },
			selection: EditorSelection.cursor(from + insert.length),
			scrollIntoView: true
		});
		return;
	}

	const prefixes: Partial<Record<FormatKind, string>> = {
		quote: '> ',
		list: '- ',
		orderedList: '1. '
	};
	const prefix = prefixes[kind];
	if (!prefix) return;
	const from = view.state.doc.lineAt(selection.from).from;
	const to = view.state.doc.lineAt(selection.to).to;
	const block = view.state.sliceDoc(from, to);
	const insert = block.split('\n').map((line) => `${prefix}${line}`).join('\n');
	view.dispatch({ changes: { from, to, insert }, selection: EditorSelection.cursor(from + insert.length) });
}

function ToolButton({ label, onClick, children, disabled = false }: { label: string; onClick: () => void; children: React.ReactNode; disabled?: boolean }) {
	return <button className="icon-button" type="button" aria-label={label} title={label} onClick={onClick} disabled={disabled}>{children}</button>;
}

function ModeButton({ active, label, onClick, children }: { active: boolean; label: string; onClick: () => void; children: React.ReactNode }) {
	return <button type="button" className={active ? 'active' : ''} aria-pressed={active} onClick={onClick}>{children}<span>{label}</span></button>;
}

function SaveStateIcon({ state }: { state: SaveState }) {
	if (state === 'saving' || state === 'publishing') return <LoaderCircle className="spin" size={15} />;
	if (state === 'error' || state === 'conflict') return <AlertCircle size={15} />;
	return <Check size={15} />;
}

function saveLabel(state: SaveState, savedAt: Date | null, hydrated: boolean, pageMode: boolean): string {
	if (state === 'saving') return '保存中';
	if (state === 'publishing') return '发布中';
	if (state === 'dirty') return '未保存';
	if (state === 'conflict') return '存在冲突';
	if (state === 'error') return '保存失败';
	if (!savedAt) return pageMode ? '尚未写入数据库' : '新文章';
	if (!hydrated) return '已保存';
	return `已保存 ${savedAt.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })}`;
}

function automaticSaveFailureMessage(detail: string, editedDuringSave: boolean): string {
	return editedDuringSave
		? `${detail} 当前修改尚未保存。`
		: `${detail} 自动保存已暂停，请手动保存或继续编辑后重试。`;
}

function formFromSitePage(page: EditableSitePage): FormState {
	return {
		title: page.title,
		slug: page.key,
		excerpt: '',
		category: '',
		tags: [],
		contentMd: page.contentMd,
		status: 'published'
	};
}

function formFromPost(post: PostDetail): FormState {
	return {
		title: post.title,
		slug: post.slug,
		excerpt: post.excerpt ?? '',
		category: post.category ?? '',
		tags: post.tags,
		contentMd: post.contentMd,
		status: post.status
	};
}

function payloadFromForm(form: FormState) {
	return {
		title: form.title,
		slug: form.slug,
		excerpt: form.excerpt.trim() || null,
		category: form.category.trim() || null,
		tags: form.tags,
		contentMd: form.contentMd,
		status: form.status
	};
}

function signature(form: FormState): string {
	return JSON.stringify(payloadFromForm(form));
}

function tagSelectionLabel(tags: string[]): string {
	if (tags.length === 0) return '未选择标签';
	if (tags.length <= 2) return tags.join('、');
	return `${tags.slice(0, 2).join('、')} 等 ${tags.length} 个`;
}

function slugify(value: string): string {
	return value.normalize('NFKC').toLocaleLowerCase('en-US').replace(/[^\p{Letter}\p{Number}]+/gu, '-').replace(/^-+|-+$/g, '').slice(0, 160);
}

function countWords(value: string): number {
	const cjk = value.match(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/gu)?.length ?? 0;
	const words = value.replace(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/gu, ' ').match(/[\p{Letter}\p{Number}]+/gu)?.length ?? 0;
	return cjk + words;
}

function flattenToc(entries: TocEntry[]): TocEntry[] {
	return entries.flatMap((entry) => [entry, ...flattenToc(entry.children ?? [])]);
}

function imageFilesFromTransfer(transfer: DataTransfer | null): File[] {
	if (!transfer) return [];
	const files = Array.from(transfer.files);
	if (files.length > 0) return files.filter(isPotentialImageFile).slice(0, 12);
	return Array.from(transfer.items)
		.filter((item) => item.kind === 'file')
		.map((item) => item.getAsFile())
		.filter((file): file is File => file !== null)
		.filter(isPotentialImageFile)
		.slice(0, 12);
}

function isPotentialImageFile(file: File): boolean {
	return file.type.startsWith('image/') || /\.(?:avif|gif|jpe?g|png|webp)$/iu.test(file.name);
}

function insertImagePlaceholders(
	view: EditorView,
	files: File[],
	from: number,
	to: number
): string[] {
	const placeholders = files.map(() => `<!-- omnilight-image-upload:${crypto.randomUUID()} -->`);
	const before = from > 0 && view.state.sliceDoc(from - 1, from) !== '\n' ? '\n\n' : '';
	const after = to < view.state.doc.length && view.state.sliceDoc(to, to + 1) !== '\n' ? '\n\n' : '';
	const content = `${before}${placeholders.join('\n\n')}${after}`;
	view.dispatch({
		changes: { from, to, insert: content },
		selection: EditorSelection.cursor(from + content.length),
		scrollIntoView: true
	});
	return placeholders;
}

function replaceEditorMarker(view: EditorView, marker: string, replacement: string): void {
	const position = view.state.doc.toString().indexOf(marker);
	if (position < 0) return;
	view.dispatch({ changes: { from: position, to: position + marker.length, insert: replacement } });
}

function imageMarkdown(filename: string, url: string): string {
	const basename = filename.replace(/\.[^.]+$/u, '').trim();
	const alt = (basename && !/^(?:image|pasted-image)$/iu.test(basename) ? basename : '图片')
		.replace(/\\/gu, '\\\\')
		.replace(/\]/gu, '\\]');
	return `![${alt}](${url})`;
}
