import type * as TelegramBot from "src/telegram/bot/client";
import { LinkifyIt } from "linkify-it";
import TelegramSyncPlugin from "src/main";
import { Topic } from "src/settings/Settings";
import { readRichMessage } from "./richMessage";

export function normalizeMessage(msg: TelegramBot.Message): TelegramBot.Message {
	const result = { ...msg };
	const origin = msg.forward_origin;
	if (origin) {
		result.forward_date = origin.date;
		switch (origin.type) {
			case "channel":
				if (!("chat" in origin)) break;
				result.forward_from_chat = origin.chat;
				result.forward_from_message_id = origin.message_id;
				result.forward_signature = origin.author_signature;
				break;
			case "chat":
				if (!("sender_chat" in origin)) break;
				result.forward_from_chat = origin.sender_chat;
				result.forward_signature = origin.author_signature;
				break;
			case "user":
				if (!("sender_user" in origin)) break;
				result.forward_from = origin.sender_user;
				break;
			case "hidden_user":
				if (!("sender_user_name" in origin)) break;
				result.forward_sender_name = origin.sender_user_name;
		}
	}
	if (msg.rich_message) {
		result.text = readRichMessage(msg.rich_message).text || msg.text || msg.caption || "Telegram post";
	}
	return result;
}

const fileTypes = ["photo", "animation", "video", "voice", "document", "audio", "video_note"];

export function getForwardFromName(msg: TelegramBot.Message): string {
	let forwardFromName = "";

	if (msg.forward_from || msg.forward_from_chat || msg.forward_sender_name || msg.from) {
		if (msg.forward_from) {
			forwardFromName =
				msg.forward_from.first_name + (msg.forward_from.last_name ? " " + msg.forward_from.last_name : "");
		} else if (msg.forward_from_chat) {
			forwardFromName =
				(msg.forward_from_chat.title || msg.forward_from_chat.username || "") +
				(msg.forward_signature ? ` (${msg.forward_signature})` : "");
		} else if (msg.forward_sender_name) {
			forwardFromName = msg.forward_sender_name;
		} else if (msg.from) {
			forwardFromName = msg.from.first_name + (msg.from.last_name ? " " + msg.from.last_name : "");
		}
	}

	return forwardFromName;
}

export function getForwardFromLink(msg: TelegramBot.Message): string {
	const name = getForwardFromName(msg).replace(/([\\[\]])/g, "\\$1");
	if (msg.forward_from_chat) {
		const chat = msg.forward_from_chat;
		const post = msg.forward_from_message_id;
		const path =
			chat.username || (post && String(chat.id).startsWith("-100") ? "c/" + String(chat.id).slice(4) : "");
		return path ? `[${name}](https://t.me/${path}${post ? "/" + post : ""})` : name;
	}
	if (msg.forward_sender_name) return name;
	const user = msg.forward_from || msg.from;
	return user?.username ? `[${name}](https://t.me/${user.username})` : name;
}

export function getUserLink(msg: TelegramBot.Message): string {
	if (!msg.from) return "";
	const from_id = msg.from.id < 0 ? msg.from.id.toString().slice(4) : msg.from.id.toString();
	const username = msg.from.username || "no_username_" + from_id;
	const fullName = `${msg.from.first_name} ${msg.from.last_name || ""}`.trim();
	return `[${fullName}](https://t.me/${username})`;
}

export function getChatName(msg: TelegramBot.Message, botUser?: TelegramBot.User): string {
	let chatName = "";
	if (botUser?.username && msg.chat.id == msg.from?.id) {
		chatName = `${botUser.first_name} ${botUser.last_name || ""}`.trim() || botUser.username;
	} else if (msg.chat.type == "private") {
		chatName = `${msg.chat.first_name} ${msg.chat.last_name || ""}`.trim();
	} else {
		chatName = msg.chat.title || msg.chat.type + msg.chat.id;
	}
	return chatName;
}

export function getChatId(msg: TelegramBot.Message, botUser?: TelegramBot.User): string {
	let chatId = "";
	if (botUser?.username && msg.chat.id == msg.from?.id) {
		chatId = botUser.id.toString();
	} else {
		chatId = msg.chat.id.toString();
	}
	return chatId;
}

export function getChatLink(msg: TelegramBot.Message, botUser?: TelegramBot.User): string {
	let userName = "";
	if (botUser?.username && msg.chat.id == msg.from?.id) {
		userName = botUser?.username;
	} else if (msg.chat.type == "private") {
		const chat_id = msg.chat.id < 0 ? msg.chat.id.toString().slice(4) : msg.chat.id.toString();
		userName = msg.chat.username || "no_username_" + chat_id;
	} else {
		const threadId = msg.chat.is_forum
			? msg.message_thread_id || msg.reply_to_message?.message_thread_id || "1"
			: "";
		const chatId = msg.chat.id < 0 ? msg.chat.id.toString().slice(4) : msg.chat.id.toString();
		userName = msg.chat.username || `c/${chatId}/${threadId}/${msg.message_id}`;
		userName = userName.replace(/\/\//g, "/"); // because threadId can be empty
	}
	const chatName = getChatName(msg, botUser);
	const chatLink = `[${chatName}](https://t.me/${userName})`;
	return chatLink;
}

export function getUrl(msg: TelegramBot.Message, num = 1, lookInCaptions = true): string {
	if (msg.rich_message) {
		const url = readRichMessage(msg.rich_message).urls[num - 1];
		if (url) return url;
	}
	const text = (msg.text || "") + (lookInCaptions && msg.caption ? msg.caption : "");
	if (!text) return "";

	const linkify = new LinkifyIt();
	const matches = linkify.match(text);
	return matches?.[num - 1]?.url || "";
}

export function getHashtag(msg: TelegramBot.Message, num = 1, lookInCaptions = true): string {
	const text = (msg.text || "") + (lookInCaptions && msg.caption ? msg.caption : "");
	if (!text) return "";

	const hashtags = text.match(/#[\p{L}\p{N}_]+/gu) || [];
	return hashtags[num - 1]?.replace("#", "") || "";
}

export function getInlineUrls(msg: TelegramBot.Message): string {
	let urls = "";
	if (!msg.reply_markup?.inline_keyboard || msg.reply_markup.inline_keyboard.length == 0) return "";
	msg.reply_markup.inline_keyboard.forEach((buttonsGroup) => {
		buttonsGroup.forEach((button) => {
			if (button.url) {
				urls += `[${button.text}](${button.url})\n`;
			}
		});
	});
	return urls.trimEnd();
}

export function getTopicId(msg: TelegramBot.Message): number | undefined {
	return (msg.chat.is_forum && (msg.message_thread_id || msg.reply_to_message?.message_thread_id || 1)) || undefined;
}

export async function getTopic(
	plugin: TelegramSyncPlugin,
	msg: TelegramBot.Message,
	throwError = true,
): Promise<Topic | undefined> {
	if (!msg.chat.is_forum) return undefined;

	const reply = msg.reply_to_message;
	const topicId = getTopicId(msg) || 1;
	let topic = plugin.settings.topicNames.find((tn) => tn.chatId == msg.chat.id && tn.topicId == topicId);
	if (!topic && reply?.forum_topic_created?.name) {
		topic = {
			name: reply?.forum_topic_created?.name,
			chatId: msg.chat.id,
			topicId: topicId,
		};
		plugin.settings.topicNames.push(topic);
		await plugin.saveSettings();
	}
	if (!topic && throwError) {
		throw new Error(
			"Telegram bot has a limitation to get topic names. if the topic name displays incorrect, set the name manually using bot command `/topicName NAME`",
		);
	}
	return topic;
}

export async function getTopicLink(plugin: TelegramSyncPlugin, msg: TelegramBot.Message): Promise<string> {
	if (!msg.chat.is_forum) return "";
	const topic = await getTopic(plugin, msg);
	if (!topic) return "";
	const chatId = topic.chatId < 0 ? topic.chatId.toString().slice(4) : topic.chatId.toString();
	const path = (msg.chat.username || `c/${chatId}`) + `/${topic.topicId}`;
	return `[${topic.name}](https://t.me/${path})`;
}

export function getReplyMessageId(msg: TelegramBot.Message): string {
	const reply = msg.reply_to_message;
	if (reply && reply.message_thread_id != reply.message_id) {
		return reply.message_id.toString();
	}
	return "";
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function getFileObject(msg: TelegramBot.Message): { fileType: string; fileObject?: any } {
	for (const fileType of fileTypes) {
		// eslint-disable-next-line @typescript-eslint/no-explicit-any
		if ((msg as any)[fileType]) {
			// eslint-disable-next-line @typescript-eslint/no-explicit-any
			return { fileType: fileType, fileObject: (msg as any)[fileType] };
		}
	}
	return { fileType: "undefined", fileObject: undefined };
}
