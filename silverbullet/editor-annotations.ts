import type { EditorView } from "@codemirror/view";
import { listComments } from "./comments";

type Client = {
	editorView?: EditorView;
	contentManager?: { isDocumentEditor(): boolean };
	isReadOnlyMode(): boolean;
};

type Comment = ReturnType<typeof listComments>[number];
type OpenEdit = (id: string, index: number, text: string, author: string, timestamp: string) => void;
type VisibleComment = {
	comment: Comment;
	rects: DOMRect[];
};

const openHighlight = "sb-document-comments";
const resolvedHighlight = "sb-document-comments-resolved";
const documentCommentAnchor = /^<!--\/?c:[A-Za-z0-9]+-->$/;
const marginGap = 12;
const cardHeight = 68;
const minimumMargin = 168;
const narrow = matchMedia("(max-width: 600px), (pointer: coarse)");
const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });
let uninstall: (() => void) | undefined;

function activeEditor() {
	// SilverBullet publishes the current client on window. All geometry is read
	// through CodeMirror's view API, without modifying the note or its content DOM.
	const client = (window as Window & { client?: Client }).client;
	return client?.contentManager?.isDocumentEditor() ? undefined : client?.editorView;
}

function editorSelector(content: HTMLElement, element: Element) {
	const parts: string[] = [];
	for (let child = element; child !== content; child = child.parentElement!) {
		const index = Array.from(child.parentElement!.children).indexOf(child);
		parts.unshift(":nth-child(" + (index + 1) + ")");
	}
	return ["#sb-main .cm-editor:has(> .dc-marker-style) .cm-content", ...parts].join(" > ");
}

function styleAnchorMarkers(view: EditorView, style: HTMLStyleElement) {
	const content = view.contentDOM;
	const anchors: string[] = [];
	const lines = new Set<Element>();
	// CodeMirror can restore attributes on its own nodes. Apply CSS from
	// outside its content DOM, using the current positions of matching spans.
	for (const marker of content.querySelectorAll(".sb-comment")) {
		if (!documentCommentAnchor.test(marker.textContent ?? "")) continue;
		anchors.push(editorSelector(content, marker) + ".sb-comment");
		const line = marker.closest(".cm-line.sb-line-comment");
		if (line) lines.add(line);
	}
	const lineSelectors = [...lines]
		.filter((line) => Array.from(line.querySelectorAll(".sb-comment")).every(
			(marker) => documentCommentAnchor.test(marker.textContent ?? ""),
		))
		.map((line) => editorSelector(content, line) + ".sb-line-comment");
	const rules: string[] = [];
	if (anchors.length) rules.push(anchors.join(",") + " { display: none; }");
	if (lineSelectors.length) {
		rules.push(lineSelectors.join(",") + " { --sb-inline-comment-indent: 0px; background-color: transparent; }");
	}
	const css = rules.join("\n");
	if (style.textContent !== css) style.textContent = css;
}

function paintHighlights(view: EditorView, comments: Comment[]) {
	const highlights = CSS.highlights;
	const open = highlights && typeof Highlight === "function" ? new Highlight() : undefined;
	const resolved = open ? new Highlight() : undefined;
	const visible: VisibleComment[] = [];
	for (const comment of comments) {
		const rects: DOMRect[] = [];
		if (!comment.range) continue;
		for (const segment of view.visibleRanges) {
			const from = Math.max(segment.from, comment.range.from);
			const to = Math.min(segment.to, comment.range.to);
			if (from >= to) continue;
			const start = view.domAtPos(from, 1);
			const end = view.domAtPos(to, -1);
			if (!view.contentDOM.contains(start.node) || !view.contentDOM.contains(end.node)) continue;
			const range = document.createRange();
			range.setStart(start.node, start.offset);
			range.setEnd(end.node, end.offset);
			if (range.collapsed) continue;
			(comment.status === "resolved" ? resolved : open)?.add(range);
			for (const rect of range.getClientRects()) {
				if (rect.width > 0 && rect.height > 0) rects.push(rect);
			}
		}
		if (rects.length) visible.push({ comment, rects });
	}
	if (open && resolved) {
		highlights.set(openHighlight, open);
		highlights.set(resolvedHighlight, resolved);
	}
	return visible;
}

function commentMetadata(comment: Comment, entry = comment.thread[0]) {
	const time = Date.parse(entry?.timestamp || comment.createdAt);
	return [entry?.author || comment.author, Number.isFinite(time) && dateFormat.format(time)].filter(Boolean).join(" · ");
}

function createCard(comment: Comment, onOpen: (id: string) => void) {
	const button = document.createElement("button");
	button.type = "button";
	button.className = "dc-margin-card";
	button.dataset.commentId = comment.id;
	button.setAttribute("aria-haspopup", "dialog");
	button.setAttribute("aria-label", `查看备注 / View comment: ${comment.quote}`);

	const header = document.createElement("span");
	header.className = "dc-comment-meta";
	header.textContent = commentMetadata(comment);
	const content = document.createElement("span");
	content.className = "dc-margin-preview";
	content.textContent = comment.thread[0]?.text || "仅高亮 / Highlight";
	button.append(header, content);
	button.addEventListener("click", () => onOpen(comment.id));
	return button;
}

function viewportBounds(view: EditorView) {
	const scroller = view.scrollDOM;
	const rect = scroller.getBoundingClientRect();
	const viewport = window.visualViewport;
	const left = Math.max(rect.left + scroller.clientLeft, viewport?.offsetLeft ?? 0);
	const top = Math.max(rect.top + scroller.clientTop, viewport?.offsetTop ?? 0);
	const right = Math.min(rect.left + scroller.clientLeft + scroller.clientWidth, (viewport?.offsetLeft ?? 0) + (viewport?.width ?? innerWidth));
	const bottom = Math.min(rect.top + scroller.clientTop + scroller.clientHeight, (viewport?.offsetTop ?? 0) + (viewport?.height ?? innerHeight));
	return { left, top, right, bottom };
}

function drawCards(view: EditorView, layer: HTMLElement, visible: VisibleComment[], onOpen: (id: string) => void) {
	const origin = view.dom.getBoundingClientRect();
	const bounds = viewportBounds(view);
	const left = view.contentDOM.getBoundingClientRect().right + marginGap;
	const width = Math.min(260, bounds.right - left - marginGap);
	if (narrow.matches || width < minimumMargin) {
		layer.replaceChildren();
		return;
	}
	const cards = new Map(
		Array.from(layer.querySelectorAll<HTMLButtonElement>("button[data-comment-id]"), (button) => [
			button.dataset.commentId,
			button,
		]),
	);
	const anchors = visible
		.map(({ comment, rects }) => ({
			comment,
			first: rects.find((rect) => rect.bottom > bounds.top && rect.top < bounds.bottom),
		}))
		.filter((anchor) => anchor.first !== undefined)
		.sort((a, b) => a.first!.top - b.first!.top);
	const lastTop = bounds.bottom - cardHeight - 4;
	let nextTop = bounds.top + 4;
	for (const { comment, first } of anchors) {
		const top = Math.max(nextTop, Math.min(first!.top, lastTop));
		if (top > lastTop) break;
		const previous = cards.get(comment.id);
		const button = previous ?? createCard(comment, onOpen);
		button.style.top = String(top - origin.top) + "px";
		button.style.width = `${width}px`;
		button.style.left = String(left - origin.left) + "px";
		if (!previous) layer.append(button);
		cards.delete(comment.id);
		nextTop = top + cardHeight + 6;
	}
	for (const button of cards.values()) button.remove();
}

function renderThread(container: HTMLElement, comment: Comment, openEdit?: OpenEdit) {
	const entries = comment.thread.map((entry, index) => {
		const row = document.createElement("div");
		row.className = "dc-thread-entry";
		const meta = document.createElement("div");
		meta.className = "dc-comment-meta";
		meta.textContent = commentMetadata(comment, entry);
		const text = document.createElement("div");
		text.className = "dc-comment-text";
		text.textContent = entry.text;
		const header = document.createElement("div");
		header.className = "dc-thread-header";
		header.append(meta);
		if (openEdit) {
			const edit = document.createElement("button");
			edit.type = "button";
			edit.className = "dc-edit-entry";
			edit.textContent = "编辑 / Edit";
			edit.addEventListener("click", () => openEdit(comment.id, index, entry.text, entry.author, entry.timestamp ?? ""));
			header.append(edit);
		}
		row.append(header, text);
		return row;
	});
	container.replaceChildren(...entries);
	if (!entries.length) container.textContent = "仅高亮 / Highlight";
	if (comment.status === "resolved") {
		const status = document.createElement("small");
		status.textContent = "已解决 / Resolved";
		container.append(status);
	}
}

function positionPopover(view: EditorView, panel: HTMLElement, rects: DOMRect[]) {
	const bounds = viewportBounds(view);
	const anchors = rects.filter((rect) => rect.bottom > bounds.top && rect.top < bounds.bottom);
	const first = anchors[0];
	const room = bounds.bottom - bounds.top - 2 * marginGap;
	if (!first || room <= 0) return false;

	const origin = view.dom.getBoundingClientRect();
	const columnRight = view.contentDOM.getBoundingClientRect().right;
	const margin = bounds.right - columnRight - 2 * marginGap;
	const beside = !narrow.matches && margin >= minimumMargin;
	const width = Math.min(300, beside ? margin : bounds.right - bounds.left - 2 * marginGap);
	if (width <= 0) return false;

	panel.style.width = String(width) + "px";
	panel.style.maxHeight = String(room) + "px";
	let left = columnRight + marginGap;
	let top = first.top;
	if (!beside) {
		left = Math.max(bounds.left + marginGap, Math.min(first.left, bounds.right - width - marginGap));
		const end = anchors[anchors.length - 1]!.bottom;
		const below = bounds.bottom - end - 2 * marginGap;
		const above = first.top - bounds.top - 2 * marginGap;
		const placeBelow = below >= panel.offsetHeight || below >= above;
		const available = placeBelow ? below : above;
		// Keep the card scrollable when the passage itself fills the viewport.
		panel.style.maxHeight = String(Math.min(room, Math.max(120, available))) + "px";
		top = placeBelow ? end + marginGap : first.top - panel.offsetHeight - marginGap;
	}
	top = Math.max(bounds.top + marginGap, Math.min(top, bounds.bottom - panel.offsetHeight - marginGap));
	panel.style.left = String(left - origin.left) + "px";
	panel.style.top = String(top - origin.top) + "px";
	return true;
}

function attach(view: EditorView, schedule: () => void, openEdit: OpenEdit) {
	const listeners = new AbortController();
	const { signal } = listeners;
	const layer = document.createElement("div");
	layer.className = "dc-margin-layer";
	const markerStyle = document.createElement("style");
	markerStyle.className = "dc-marker-style";
	const panel = document.createElement("section");
	panel.className = "dc-comment-popover";
	panel.setAttribute("role", "dialog");
	panel.setAttribute("aria-label", "备注 / Comment");
	panel.tabIndex = -1;
	panel.hidden = true;
	const body = document.createElement("div");
	const dismiss = document.createElement("button");
	dismiss.type = "button";
	dismiss.className = "dc-popover-dismiss";
	dismiss.setAttribute("aria-label", "关闭备注 / Close comment");
	dismiss.textContent = "×";
	panel.append(dismiss, body);
	view.dom.append(layer, panel, markerStyle);
	view.scrollDOM.addEventListener("scroll", schedule, { signal, passive: true });
	window.visualViewport?.addEventListener("resize", schedule, { signal });
	window.visualViewport?.addEventListener("scroll", schedule, { signal, passive: true });
	narrow.addEventListener("change", schedule, { signal });

	let visible: VisibleComment[] = [];
	let selected: Comment | undefined;
	let opener: HTMLElement | undefined;
	function updateMarginPreview() {
		for (const card of layer.querySelectorAll<HTMLElement>(".dc-margin-card")) {
			const expanded = card.dataset.commentId === selected?.id;
			card.toggleAttribute("data-expanded", expanded);
		}
	}
	function closePopover(restoreFocus = false) {
		if (!selected) return;
		selected = undefined;
		panel.hidden = true;
		updateMarginPreview();
		if (restoreFocus && opener?.isConnected) opener.focus({ preventScroll: true });
		opener = undefined;
	}
	function openPopover(id: string) {
		const match = visible.find(({ comment }) => comment.id === id);
		if (!match) return;
		const focus = document.activeElement;
		opener = focus instanceof HTMLElement && layer.contains(focus) ? focus : undefined;
		selected = match.comment;
		const readOnly = view.state.readOnly || (window as Window & { client?: Client }).client?.isReadOnlyMode();
		renderThread(body, selected, readOnly ? undefined : openEdit);
		panel.hidden = false;
		if (!positionPopover(view, panel, match.rects)) {
			closePopover();
			return;
		}
		panel.focus({ preventScroll: true });
		updateMarginPreview();
	}
	dismiss.addEventListener("click", () => closePopover(true), { signal });
	document.addEventListener("pointerdown", (event) => {
		const target = event.target;
		if (selected && target instanceof Node && !panel.contains(target) && !layer.contains(target)) closePopover();
	}, { signal, capture: true });
	panel.addEventListener("keydown", (event) => {
		if (event.key === "Escape") {
			event.preventDefault();
			closePopover(true);
		}
	}, { signal });
	let down: { id: number; x: number; y: number; time: number; touch: boolean } | undefined;
	view.contentDOM.addEventListener(
		"pointerdown",
		(event) => {
			const target = event.target instanceof Element ? event.target : null;
			const touch = event.pointerType === "touch";
			if (
				!CSS.highlights ||
				target?.closest("a, button, input, [contenteditable=false]")
			) return;
			if (!touch && (
				!event.isPrimary ||
				event.button !== 0 ||
				event.altKey ||
				event.ctrlKey ||
				event.metaKey ||
				event.shiftKey
			)) return;
			down = {
				id: event.pointerId,
				x: event.clientX,
				y: event.clientY,
				time: performance.now(),
				touch,
			};
		},
		{ signal, passive: true },
	);
	view.contentDOM.addEventListener(
		"pointercancel",
		() => {
			down = undefined;
		},
		{ signal },
	);
	view.contentDOM.addEventListener(
		"pointerup",
		(event) => {
			const start = down;
			down = undefined;
			if (!start || start.id !== event.pointerId || performance.now() - start.time > 450) return;
			const { clientX: x, clientY: y } = event;
			if (Math.hypot(x - start.x, y - start.y) > 10) return;
			const rectHit = visible.find(({ rects }) =>
				rects.some((rect) => x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom),
			)?.comment;
			// A touch can resize the viewport before the next highlight redraw.
			const position = rectHit ? null : view.posAtCoords({ x, y }, false);
			const hit = rectHit ?? (position === null ? undefined : visible.find(({ comment }) =>
				comment.range && position >= comment.range.from && position < comment.range.to,
			)?.comment);
			if (!hit) return;
			const sourceAtPress = view.state.doc;
			// Let CodeMirror finish the click or tap before checking for a selection.
			requestAnimationFrame(() => {
				if (
					signal.aborted ||
					activeEditor() !== view ||
					view.state.doc !== sourceAtPress ||
					!view.state.selection.main.empty
				)
					return;
				if (start.touch) view.contentDOM.blur();
				openPopover(hit.id);
			});
		},
		{ signal, passive: true },
	);

	const resize = new ResizeObserver(schedule);
	resize.observe(view.dom);
	resize.observe(view.contentDOM);
	let source: EditorView["state"]["doc"] | undefined;
	let comments: Comment[] = [];
	return {
		view,
		draw() {
			if (source !== view.state.doc) {
				source = view.state.doc;
				comments = listComments(source.toString());
				layer.replaceChildren();
				closePopover();
			}
			styleAnchorMarkers(view, markerStyle);
			visible = paintHighlights(view, comments);
			drawCards(view, layer, visible, openPopover);
			if (selected) {
				const match = visible.find(({ comment }) => comment === selected);
				if (!match || !positionPopover(view, panel, match.rects)) closePopover();
				else updateMarginPreview();
			}
		},
		close() {
			listeners.abort();
			resize.disconnect();
			layer.remove();
			panel.remove();
			markerStyle.remove();
			CSS.highlights?.delete(openHighlight);
			CSS.highlights?.delete(resolvedHighlight);
		},
	};
}

export function install(openEdit: OpenEdit) {
	uninstall?.();
	const workspace = document.getElementById("sb-root");
	if (!workspace) return;
	let attached: ReturnType<typeof attach> | undefined;
	let frame = 0;
	function schedule() {
		if (frame) return;
		frame = requestAnimationFrame(() => {
			frame = 0;
			const view = activeEditor();
			if (!view || !view.dom.isConnected) {
				attached?.close();
				attached = undefined;
				return;
			}
			if (view !== attached?.view) {
				attached?.close();
				attached = attach(view, schedule, openEdit);
			}
			attached.draw();
		});
	}
	const changes = new MutationObserver((records) => {
		const view = activeEditor();
		if (view !== attached?.view || records.some((record) => view?.contentDOM.contains(record.target))) schedule();
	});
	changes.observe(workspace, { subtree: true, childList: true, characterData: true });
	uninstall = () => {
		cancelAnimationFrame(frame);
		changes.disconnect();
		attached?.close();
	};
	schedule();
}
