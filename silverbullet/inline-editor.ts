import { formatRelativeTime } from "../src/ui/card-format";
import { isImeComposing } from "../src/util/dom";
import type { listComments } from "./comments";

type Comment = ReturnType<typeof listComments>[number];
export type Snapshot = { page: string; source: string };
export type Selection = { from: number; to: number; text: string };
type Target =
	| { mode: "create"; selection: Selection }
	| { mode: "reply"; id: string }
	| { mode: "edit"; id: string; index: number; text: string };
export type Save = (form: HTMLFormElement, draft: Snapshot & Target, value: string) => Promise<string | undefined>;

const icons = {
	edit: "M15 5l4 4M4 20l4-1L21 6a2.83 2.83 0 0 0-4-4L4 15l-1 5z",
	cancel: "M6 6l12 12M6 18L18 6",
	save: "M5 12l4 4L19 6",
	send: "M12 20V4M5 11l7-7 7 7",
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

export function composer(snapshot: Snapshot, target: Target, save: Save, onCancel: () => void, onSaved: () => void) {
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
	const actions = document.createElement("div");
	actions.className = "dc-edit-actions";
	const cancel = button("cancel", "取消 / Cancel");
	const submit = reply ? button("send", "发送 / Send") : button("save", "保存 / Save");
	submit.type = "submit";
	if (!reply) actions.append(cancel);
	actions.append(submit);
	form.append(input, feedback, actions);

	function focus() {
		input.focus({ preventScroll: true });
		input.setSelectionRange(input.value.length, input.value.length);
	}
	input.addEventListener("input", () => {
		feedback.textContent = "";
		form.toggleAttribute("data-dirty", input.value !== (target.mode === "edit" ? target.text : ""));
	});
	cancel.addEventListener("click", onCancel);
	form.addEventListener("keydown", (event) => {
		event.stopPropagation();
		if (isImeComposing(event)) return;
		if (event.key === "Escape") {
			event.preventDefault();
			if (!submit.disabled) onCancel();
		} else if (event.target === input && event.key === "Enter" && !event.shiftKey) {
			event.preventDefault();
			form.requestSubmit();
		}
	});
	form.addEventListener("submit", async (event) => {
		event.preventDefault();
		if (submit.disabled || !form.isConnected) return;
		if (!input.value.trim()) {
			feedback.textContent = reply ? "回复不能为空" : "备注不能为空";
			focus();
			return;
		}
		feedback.textContent = "";
		submit.disabled = cancel.disabled = input.readOnly = true;
		let error;
		try {
			error = await save(form, draft, input.value.trim());
		} catch {
			error = "保存失败，请重试。 / Save failed. Try again.";
		}
		submit.disabled = cancel.disabled = input.readOnly = false;
		if (!form.isConnected) return;
		if (error) {
			feedback.textContent = error;
			focus();
		} else {
			onSaved();
		}
	});
	return { form, focus };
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
			const edit = button("edit", "编辑 / Edit");
			edit.addEventListener("click", () => {
				if (container.querySelector(".dc-edit-form")) return;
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
			row.append(edit);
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
