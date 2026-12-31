import type * as TelegramBot from "src/telegram/bot/client";

// Incoming Bot API objects. RichText may be a string, a sequence, or a nested entity.
type RichText =
	| string
	| RichText[]
	| {
			type: string;
			text?: RichText;
			alternative_text?: string;
			expression?: string;
			url?: string;
			username?: string;
			user?: { id: number };
			email_address?: string;
			phone_number?: string;
			name?: string;
			anchor_name?: string;
			reference_name?: string;
			button?: Button;
	  };

interface Button {
	text: RichText;
	url?: string;
}

interface ListItem {
	label: string;
	value?: number;
	has_checkbox?: boolean;
	is_checked?: boolean;
	blocks: RichBlock[];
}

export interface RichBlock {
	type: string;
	text?: RichText;
	size?: number;
	language?: string;
	expression?: string;
	name?: string;
	items?: ListItem[];
	blocks?: RichBlock[];
	summary?: RichText;
	is_open?: boolean;
	credit?: RichText;
	caption?: RichText | { text: RichText; credit?: RichText };
	cells?: { text?: RichText; is_header?: boolean }[][];
	buttons?: Button[];
	location?: { latitude: number; longitude: number };
	photo?: TelegramBot.PhotoSize[];
	document?: TelegramBot.Document;
	audio?: TelegramBot.Audio;
	video?: TelegramBot.Video;
	animation?: TelegramBot.Animation;
	voice_note?: TelegramBot.Voice;
}

export interface RichMessage {
	blocks: RichBlock[];
}

type Attachment = Pick<TelegramBot.Message, "photo" | "document" | "audio" | "video" | "animation" | "voice">;

function attachment(block: RichBlock): Attachment | undefined {
	switch (block.type) {
		case "photo":
			return { photo: block.photo };
		case "document":
			return { document: block.document };
		case "audio":
			return { audio: block.audio };
		case "video":
			return { video: block.video };
		case "animation":
			return { animation: block.animation };
		case "voice_note":
			return { voice: block.voice_note };
	}
}

function fence(text: string, minimum: number) {
	const longest = (text.match(/`+/g) || []).reduce((n, run) => Math.max(n, run.length), 0);
	return "`".repeat(Math.max(minimum, longest + 1));
}

function join(parts: string[], separator = "\n\n") {
	return parts.filter(Boolean).join(separator);
}

function quote(text: string) {
	return text.replace(/^/gm, "> ");
}

function anchor(name = "") {
	return encodeURIComponent(name);
}

// The first pass collects plain text for routing and filenames without doing any I/O.
// After authorization the second pass inserts saved attachments in reading order.
const plainMessages = new WeakMap<RichMessage, ReturnType<typeof renderRichMessage>>();

export function readRichMessage(message: RichMessage) {
	let value = plainMessages.get(message);
	if (!value) {
		value = renderRichMessage(message);
		plainMessages.set(message, value);
	}
	return value;
}

export function renderRichMessage(message: RichMessage, links?: Map<RichBlock, string>) {
	const markdown = !!links;
	const attachments = new Map<RichBlock, Attachment>();
	const urls: string[] = [];

	function link(label: string, url?: string) {
		if (!url || !/^(?:https?:\/\/|tg:\/\/|mailto:|tel:|#)/i.test(url)) return label;
		if (/^https?:\/\//i.test(url)) urls.push(url);
		if (!markdown) return label || url;
		const target = url.replace(/[()\s<>"]/g, (c) =>
			c === "(" ? "%28" : c === ")" ? "%29" : encodeURIComponent(c),
		);
		return `[${label || target}](${target})`;
	}

	function button(value: Button) {
		return link(inline(value.text), value.url);
	}

	function inline(value?: RichText, formatted = markdown): string {
		if (!value) return "";
		if (typeof value === "string") return formatted ? value.replace(/([\\`*[\]<>])/g, "\\$1") : value;
		if (Array.isArray(value)) return value.map((part) => inline(part, formatted)).join("");
		if (value.type === "custom_emoji") return value.alternative_text || "";
		if (value.type === "button" && value.button) return button(value.button);
		const text = inline(value.text, formatted && value.type !== "code");
		if (value.type === "url") return link(text, value.url);
		if (value.type === "mathematical_expression")
			return formatted ? `$${value.expression}$` : value.expression || "";
		if (!formatted) return text;
		switch (value.type) {
			case "bold":
				return `**${text}**`;
			case "italic":
				return `*${text}*`;
			case "underline":
				return `<u>${text}</u>`;
			case "strikethrough":
				return `~~${text}~~`;
			case "marked":
				return `==${text}==`;
			case "subscript":
				return `<sub>${text}</sub>`;
			case "superscript":
				return `<sup>${text}</sup>`;
			case "code": {
				const ticks = fence(text, 1);
				const space = /^`|`$/.test(text) ? " " : "";
				return ticks + space + text + space + ticks;
			}
			case "mention":
				return link(text, "https://t.me/" + value.username);
			case "text_mention":
				return link(text, "tg://user?id=" + value.user?.id);
			case "phone_number":
				return link(text, "tel:" + value.phone_number);
			case "email_address":
				return link(text, "mailto:" + value.email_address);
			case "anchor":
				return `<a id="${anchor(value.name)}"></a>`;
			case "anchor_link":
				return link(text, "#" + anchor(value.anchor_name));
			case "reference_link":
				return `${text}[^${anchor(value.reference_name)}]`;
			case "reference":
				return `[^${anchor(value.name)}]: ${text}`;
			default:
				return text;
		}
	}

	function table(block: RichBlock) {
		const rows = block.cells || [];
		const width = rows.reduce((n, row) => Math.max(n, row.length), 0);
		if (!width) return "";
		const lines = rows.map((row) => {
			const cells = row.map((cell) => inline(cell.text));
			if (!markdown) return cells.join(" ");
			while (cells.length < width) cells.push("");
			return "| " + cells.map((c) => c.replace(/\|/g, "\\|").replace(/\n/g, "<br>")).join(" | ") + " |";
		});
		if (markdown) {
			if (!rows[0].some((cell) => cell.is_header)) lines.unshift("|" + " |".repeat(width));
			lines.splice(1, 0, "|" + " --- |".repeat(width));
		}
		return lines.join("\n");
	}

	function listItem(item: ListItem) {
		const body = blocks(item.blocks);
		if (!markdown) return body;
		let prefix = item.value !== undefined ? `${item.value}. ` : "- ";
		if (item.has_checkbox) prefix = item.is_checked ? "- [x] " : "- [ ] ";
		else if (item.value === undefined && item.label && !/^[•◦▪‣–—*-]$/.test(item.label))
			prefix += item.label + " ";
		return prefix + body.replace(/\n/g, "\n    ");
	}

	function render(block: RichBlock): string {
		const text = inline(block.text, markdown && block.type !== "pre");
		switch (block.type) {
			case "heading":
				return markdown ? "#".repeat(Math.min(6, Math.max(1, block.size || 1))) + " " + text : text;
			case "pre": {
				if (!markdown) return text;
				const ticks = fence(text, 3);
				return ticks + (block.language || "").replace(/[`\r\n]/g, "") + "\n" + text + "\n" + ticks;
			}
			case "divider":
				return markdown ? "---" : "";
			case "anchor":
				return markdown ? `<a id="${anchor(block.name)}"></a>` : "";
			case "mathematical_expression":
				return markdown ? `$$\n${block.expression}\n$$` : block.expression || "";
			case "list":
				return (block.items || []).map(listItem).join("\n");
			case "blockquote":
			case "expandable_blockquote":
			case "pullquote": {
				const content = join([text, blocks(block.blocks), inline(block.credit)]);
				return markdown ? quote(content) : content;
			}
			case "details": {
				const summary = inline(block.summary);
				const content = blocks(block.blocks);
				return markdown
					? quote(`[!note]${block.is_open ? "+" : "-"} ${summary}\n${content}`)
					: join([summary, content]);
			}
			case "table":
				return join([inline(block.caption as RichText), table(block)]);
			case "buttons":
				return (block.buttons || []).map(button).join(" · ");
		}
		const file = attachment(block);
		if (file) attachments.set(block, file);
		const parts = [text, blocks(block.blocks)];
		if (file) parts.push(links?.get(block) || "");
		if (block.location) {
			const { latitude, longitude } = block.location;
			parts.push(
				link(`${latitude}, ${longitude}`, `https://www.openstreetmap.org/?mlat=${latitude}&mlon=${longitude}`),
			);
		}
		const caption = block.caption;
		if (caption && typeof caption === "object" && "text" in caption && !("type" in caption)) {
			parts.push(inline(caption.text), inline(caption.credit));
		} else if (caption) parts.push(inline(caption as RichText));
		return join(parts);
	}

	function blocks(values: RichBlock[] = []): string {
		return join(values.map(render), markdown ? "\n\n" : "\n");
	}

	return { text: blocks(message.blocks).trim(), attachments, urls };
}
