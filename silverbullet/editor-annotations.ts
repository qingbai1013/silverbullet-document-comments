import type { EditorView } from "@codemirror/view";
import { listComments } from "./comments";
import { composer, thread, type Save, type Selection, type Snapshot } from "./inline-editor";

export { thread };

type Client = {
	currentName(): string;
	editorView?: EditorView;
	contentManager?: { isDocumentEditor(): boolean };
	isReadOnlyMode(): boolean;
};

type Comment = ReturnType<typeof listComments>[number];
type VisibleComment = {
	comment: Comment;
	rects: DOMRect[];
};

const openHighlight = "sb-document-comments";
const resolvedHighlight = "sb-document-comments-resolved";
const documentCommentAnchor = /^<!--\/?c:[A-Za-z0-9]+-->$/;
const marginGap = 12;
const cardWidth = 288;
const cardHeight = 68;
const minimumMargin = 168;
const narrow = matchMedia("(max-width: 600px), (pointer: coarse)");
const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });
let addToSelection: ((snapshot: Snapshot, selection: Selection) => boolean) | undefined;

export function addComment(snapshot: Snapshot, selection: Selection) {
	return addToSelection?.(snapshot, selection) ?? false;
}

let uninstall: (() => void) | undefined;

function currentClient() {
	return (window as Window & { client?: Client }).client;
}

function activeEditor() {
	// SilverBullet publishes the current client on window. All geometry is read
	// through CodeMirror's view API, without modifying the note or its content DOM.
	const client = currentClient();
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
	const width = Math.min(cardWidth, bounds.right - left - marginGap);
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

type Anchor = Pick<DOMRect, "top" | "bottom" | "left">;

function positionPopover(view: EditorView, panel: HTMLElement, rects: Anchor[]) {
	const bounds = viewportBounds(view);
	const anchors = rects.filter((rect) => rect.bottom > bounds.top && rect.top < bounds.bottom);
	const first = anchors[0];
	const room = bounds.bottom - bounds.top - 2 * marginGap;
	if (!first || room <= 0) return false;

	const origin = view.dom.getBoundingClientRect();
	const columnRight = view.contentDOM.getBoundingClientRect().right;
	const margin = bounds.right - columnRight - 2 * marginGap;
	const beside = !narrow.matches && margin >= minimumMargin;
	const width = Math.min(cardWidth, beside ? margin : bounds.right - bounds.left - 2 * marginGap);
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

function attach(view: EditorView, schedule: () => void, save: Save) {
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
	let creation: Selection | undefined;
	let page = "";
	function composing() {
		return panel.querySelector(".dc-edit-form, .dc-reply-form[data-dirty]");
	}
	function updateMarginPreview() {
		for (const card of layer.querySelectorAll<HTMLElement>(".dc-margin-card")) {
			const expanded = card.dataset.commentId === selected?.id;
			card.toggleAttribute("data-expanded", expanded);
		}
	}
	function closePopover(restoreFocus = false) {
		if (panel.hidden) return;
		selected = undefined;
		creation = undefined;
		body.replaceChildren();
		panel.hidden = true;
		updateMarginPreview();
		if (restoreFocus && opener?.isConnected) opener.focus({ preventScroll: true });
		opener = undefined;
	}
	function refreshThread() {
		const id = selected?.id;
		closePopover();
		schedule();
		if (id) requestAnimationFrame(() => {
			if (!signal.aborted && panel.hidden) openPopover(id);
		});
	}
	function openPopover(id: string) {
		const match = visible.find(({ comment }) => comment.id === id);
		if (!match || composing() || source !== view.state.doc) return;
		const client = currentClient();
		if (!client) return;
		const focus = document.activeElement;
		opener = focus instanceof HTMLElement && layer.contains(focus) ? focus : undefined;
		selected = match.comment;
		page = client.currentName();
		const readOnly = view.state.readOnly || client.isReadOnlyMode();
		const snapshot = { page, source: view.state.doc.toString() };
		body.replaceChildren(thread(selected, snapshot, readOnly ? undefined : save, refreshThread));
		panel.hidden = false;
		if (!positionPopover(view, panel, match.rects)) {
			closePopover();
			return;
		}
		panel.focus({ preventScroll: true });
		updateMarginPreview();
	}
	function selectionAnchors({ from, to }: Selection) {
		const anchors: Anchor[] = [];
		for (const segment of view.visibleRanges) {
			if (segment.to < from || segment.from > to) continue;
			for (const offset of [Math.max(from, segment.from), Math.min(to, segment.to)]) {
				const point = view.coordsAtPos(offset);
				if (point) anchors.push(point);
			}
		}
		return anchors;
	}
	function openNew(snapshot: Snapshot, selection: Selection) {
		if (view.state.readOnly || snapshot.page !== currentClient()?.currentName() ||
			snapshot.source !== view.state.doc.toString()) return false;
		if (composing()) {
			panel.querySelector("textarea")?.focus();
			return true;
		}
		const anchors = selectionAnchors(selection);
		closePopover();
		page = snapshot.page;
		creation = selection;
		const finish = () => {
			closePopover();
			view.focus();
		};
		const { form, focus } = composer(snapshot, { mode: "create", selection }, save, finish, finish);
		body.replaceChildren(form);
		panel.hidden = false;
		if (!positionPopover(view, panel, anchors)) {
			closePopover();
			return false;
		}
		focus();
		return true;
	}
	dismiss.addEventListener("click", () => closePopover(true), { signal });
	document.addEventListener("pointerdown", (event) => {
		const target = event.target;
		if (!panel.hidden && !composing() && target instanceof Node && !panel.contains(target) && !layer.contains(target)) closePopover();
	}, { signal, capture: true });
	panel.addEventListener("keydown", (event) => {
		if (event.key === "Escape" && !composing()) {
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
	resize.observe(body);
	let source: EditorView["state"]["doc"] | undefined;
	let comments: Comment[] = [];
	return {
		view,
		openNew,
		draw() {
			if (source !== view.state.doc) {
				source = view.state.doc;
				comments = listComments(source.toString());
				layer.replaceChildren();
				if (!composing()) closePopover();
			}
			styleAnchorMarkers(view, markerStyle);
			visible = paintHighlights(view, comments);
			drawCards(view, layer, visible, openPopover);
			if (panel.hidden) return;
			if (page !== currentClient()?.currentName()) {
				closePopover();
				return;
			}
			const match = visible.find(({ comment }) => comment.id === selected?.id);
			// After a concurrent change, keep the draft for copying, but never
			// restore a stale thread once editing ends.
			if (selected && !composing() && match?.comment !== selected) {
				closePopover();
				return;
			}
			const anchors = creation ? selectionAnchors(creation) : match?.rects ?? [];
			if (!positionPopover(view, panel, anchors) && !composing()) closePopover();
			else updateMarginPreview();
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

export function install(save: Save) {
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
				attached = attach(view, schedule, save);
			}
			attached.draw();
		});
	}
	const changes = new MutationObserver((records) => {
		const view = activeEditor();
		if (view !== attached?.view || records.some((record) => view?.contentDOM.contains(record.target))) schedule();
	});
	changes.observe(workspace, { subtree: true, childList: true, characterData: true });
	addToSelection = (snapshot, selection) => attached?.openNew(snapshot, selection) ?? false;
	uninstall = () => {
		addToSelection = undefined;
		cancelAnimationFrame(frame);
		changes.disconnect();
		attached?.close();
	};
	schedule();
}
