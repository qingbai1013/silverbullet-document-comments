import { formatRelativeTime } from "../src/ui/card-format";
import { isImeComposing } from "../src/util/dom";
import type { listComments } from "./comments";

type Comment = ReturnType<typeof listComments>[number];
export type Snapshot = { page: string; source: string };
export type Selection = { from: number; to: number; text: string };
type Target =
	| { mode: "create"; selection: Selection }
	| { mode: "reply"; id: string }
	| { mode: "delete"; id: string; index: number }
	| { mode: "edit"; id: string; index: number; text: string };
export type Save = (
	form: HTMLFormElement,
	draft: Snapshot & Target & { applied?: string },
	value: string,
) => Promise<string | undefined>;

const icons = {
	edit: "M15 5l4 4M4 20l4-1L21 6a2.83 2.83 0 0 0-4-4L4 15l-1 5z",
	delete: "M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7M14 10v7",
	cancel: "M6 6l12 12M6 18L18 6",
	save: "M5 12l4 4L19 6",
};

function button(icon: keyof typeof icons, label: string) {
	const element = document.createElement("button");
	element.type = "button";
	element.className = "dc-icon dc-" + icon;
	element.title = label;
	element.setAttribute("aria-label", label);
	const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
	svg.setAttribute("viewBox", "0 0 24 24");
	svg.setAttribute("aria-hidden", "true");
	const path = document.createElementNS(svg.namespaceURI, "path");
	path.setAttribute("d", icons[icon]);
	svg.append(path);
	element.append(svg);
	return element;
}

export function composer(
	snapshot: Snapshot,
	target: Exclude<Target, { mode: "delete" }>,
	save: Save,
	onCancel: () => void,
	onSaved: () => void,
) {
	const draft = { ...snapshot, ...target };
	const reply = target.mode === "reply";
	const form = document.createElement("form");
	form.className = reply ? "dc-reply-form" : "dc-edit-form";
	const input = document.createElement("textarea");
	input.className = "dc-edit-input";
	input.rows = reply ? 1 : 2;
	input.placeholder = reply ? "回复…" : "添加备注…";
	input.setAttribute("aria-label", reply ? "回复 / Reply" : "备注内容 / Comment text");
	if (target.mode === "edit") input.value = target.text;
	const feedback = document.createElement("div");
	feedback.className = "dc-edit-error";
	feedback.setAttribute("role", "alert");
	form.append(input, feedback);
	let composing = false;
	let finished = false;

	function cancel() {
		if (finished || input.readOnly) return;
		// Removing the focused card can itself fire blur.
		finished = true;
		onCancel();
	}
	if (reply) {
		function saveOnLeave() {
			if (composing || finished || input.readOnly || !form.isConnected || form.closest("[hidden]")) return;
			if (!input.value.trim()) {
				input.value = "";
				form.removeAttribute("data-dirty");
				feedback.textContent = "";
				return;
			}
			form.requestSubmit();
		}
		input.addEventListener("compositionstart", () => {
			composing = true;
		});
		input.addEventListener("compositionend", () => {
			composing = false;
			// Some input methods commit the candidate after the blur event.
			queueMicrotask(() => {
				if (document.activeElement !== input) saveOnLeave();
			});
		});
		input.addEventListener("blur", saveOnLeave);
	} else {
		const actions = document.createElement("div");
		actions.className = "dc-edit-actions";
		const discard = button("cancel", "取消 / Cancel");
		discard.addEventListener("click", cancel);
		const submit = button("save", "保存 / Save");
		submit.type = "submit";
		actions.append(discard, submit);
		form.append(actions);
	}

	function focus() {
		input.focus({ preventScroll: true });
		input.setSelectionRange(input.value.length, input.value.length);
	}
	input.addEventListener("input", () => {
		feedback.textContent = "";
		form.toggleAttribute("data-dirty", input.value !== (target.mode === "edit" ? target.text : ""));
	});
	form.addEventListener("keydown", (event) => {
		event.stopPropagation();
		if (composing || isImeComposing(event)) return;
		if (event.key === "Escape") {
			event.preventDefault();
			cancel();
		} else if (event.target === input && event.key === "Enter" && !event.shiftKey) {
			event.preventDefault();
			form.requestSubmit();
		}
	});
	form.addEventListener("submit", async (event) => {
		event.preventDefault();
		if (finished || composing || input.readOnly || !form.isConnected) return;
		if (!input.value.trim()) {
			if (reply) return;
			feedback.textContent = "备注不能为空";
			focus();
			return;
		}
		feedback.textContent = "";
		input.readOnly = true;
		for (const action of form.querySelectorAll("button")) action.disabled = true;
		let error;
		try {
			error = await save(form, draft, input.value.trim());
		} catch {
			error = "保存失败，请重试。 / Save failed. Try again.";
		}
		input.readOnly = false;
		for (const action of form.querySelectorAll("button")) action.disabled = false;
		if (!form.isConnected) return;
		if (error) {
			feedback.textContent = error;
			if (!reply) focus();
		} else {
			finished = true;
			onSaved();
		}
	});
	return { form, focus };
}

function confirmDeletion(
	trigger: HTMLButtonElement,
	comment: Comment,
	index: number,
	snapshot: Snapshot,
	save: Save,
	refresh?: () => void,
) {
	const row = trigger.closest(".dc-thread-entry")!;
	// Freeze the page and index at the moment the user picks this particular entry.
	const draft = { ...snapshot, mode: "delete" as const, id: comment.id, index };
	const form = document.createElement("form");
	form.className = "dc-delete-form";
	form.setAttribute("aria-label", "确认删除 / Confirm deletion");
	const question = document.createElement("div");
	question.textContent =
		comment.thread.length === 1 && comment.range ? "删除最后一条并移除高亮？原文会保留。" : "只删除这条留言？";
	const feedback = document.createElement("div");
	feedback.className = "dc-edit-error";
	feedback.setAttribute("role", "alert");
	const actions = document.createElement("div");
	actions.className = "dc-edit-actions";
	const cancel = document.createElement("button");
	cancel.type = "button";
	cancel.textContent = "取消";
	const confirm = document.createElement("button");
	confirm.type = "submit";
	confirm.textContent = "删除";
	actions.append(cancel, confirm);
	form.append(question, feedback, actions);
	function dismiss() {
		if (confirm.disabled) return;
		form.remove();
		trigger.focus({ preventScroll: true });
	}
	cancel.addEventListener("click", dismiss);
	form.addEventListener("keydown", (event) => {
		event.stopPropagation();
		if (event.key === "Escape") {
			event.preventDefault();
			dismiss();
		}
	});
	form.addEventListener("submit", async (event) => {
		event.preventDefault();
		if (confirm.disabled || !form.isConnected) return;
		cancel.disabled = confirm.disabled = true;
		feedback.textContent = "";
		let error;
		try {
			error = await save(form, draft, comment.thread[index]!.text);
		} catch {
			error = "保存失败，请重试。 / Save failed. Try again.";
		}
		if (!form.isConnected) return;
		if (error) {
			feedback.textContent = error;
			cancel.disabled = confirm.disabled = false;
		} else {
			// The page panel re-renders on edit. Margin cards and popovers
			// have their own refresh callback.
			refresh?.();
		}
	});
	row.append(form);
	cancel.focus({ preventScroll: true });
	form.scrollIntoView({ block: "nearest" });
}

// Margin cards and popovers include a reply field. The page panel uses
// the same entry editor without adding a composer to every index item.
export function thread(comment: Comment, snapshot: Snapshot, save?: Save, refresh?: () => void) {
	const container = document.createElement("div");
	container.className = "dc-thread";
	const items = Array.isArray(comment.thread) ? comment.thread : [];
	for (const [index, entry] of items.entries()) {
		const row = document.createElement("div");
		row.className = "dc-thread-entry";
		const meta = document.createElement("div");
		meta.className = "dc-comment-meta";
		const author = document.createElement("strong");
		author.textContent = entry.author || comment.author;
		const time = document.createElement("time");
		time.dateTime = entry.timestamp || comment.createdAt;
		time.textContent = formatRelativeTime(time.dateTime);
		if (time.textContent) time.title = new Date(time.dateTime).toLocaleString();
		meta.append(author, time);
		const text = document.createElement("div");
		text.className = "dc-comment-text";
		text.textContent = entry.text;
		row.append(meta, text);
		if (save) {
			const actions = document.createElement("div");
			actions.className = "dc-entry-actions";
			const edit = button("edit", "编辑 / Edit");
			const remove = button("delete", "删除这条留言 / Delete entry");
			const busy = () => container.querySelector(".dc-edit-form, .dc-delete-form, .dc-reply-form[data-dirty]");
			remove.addEventListener("click", () => {
				if (!busy()) confirmDeletion(remove, comment, index, snapshot, save, refresh);
			});
			edit.addEventListener("click", () => {
				if (busy()) return;
				const restore = () => {
					form.replaceWith(text);
					edit.focus({ preventScroll: true });
				};
				const { form, focus } = composer(
					snapshot,
					{ mode: "edit", id: comment.id, index, text: entry.text },
					save,
					restore,
					refresh ?? restore,
				);
				text.replaceWith(form);
				focus();
			});
			actions.append(edit, remove);
			row.append(actions);
		}
		container.append(row);
	}
	if (!items.length) container.textContent = "仅高亮 / Highlight";
	if (comment.status === "resolved") {
		const status = document.createElement("small");
		status.textContent = "已解决 / Resolved";
		container.append(status);
	} else if (save && refresh) {
		const { form } = composer(snapshot, { mode: "reply", id: comment.id }, save, refresh, refresh);
		container.append(form);
	}
	return container;
}
