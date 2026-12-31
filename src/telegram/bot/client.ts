import { Bot } from "node-telegram-bot-api";
import type * as Api from "node-telegram-bot-api";
import type { RichMessage } from "./message/richMessage";

export type {
	Animation,
	Audio,
	Chat,
	Document,
	MessageEntity,
	PhotoSize,
	User,
	Video,
	Voice,
} from "node-telegram-bot-api";
export type ChatType = Api.Chat["type"];
export type MessageEntityType = Api.MessageEntity["type"];

// The note templates and MTProto importer also use normalized forwarding fields.
export type Message = Omit<Api.Message, "rich_message"> & {
	rich_message?: RichMessage;
	forward_from?: Api.User;
	forward_from_chat?: Api.Chat;
	forward_from_message_id?: number;
	forward_signature?: string;
	forward_sender_name?: string;
	forward_date?: number;
};

export type SendMessageOptions = Omit<Api.SendMessageParams, "chat_id" | "text">;

export class SyncBot extends Bot {
	polling?: Promise<void>;

	constructor(private readonly token: string) {
		// A lost response must not resend a message. Long polling has its own retry loop.
		super(token, { maxRetries: 0 });
	}

	sendMessage(chatId: number, text: string, options?: SendMessageOptions) {
		return this.api.sendMessage({ chat_id: chatId, text, ...options });
	}

	deleteMessage(chatId: number, messageId: number) {
		return this.api.deleteMessage({ chat_id: chatId, message_id: messageId });
	}

	async download(fileId: string) {
		const { file_path: path } = await this.api.getFile({ file_id: fileId });
		if (!path) throw new Error("Missing Telegram file path");
		const response = await fetch(`https://api.telegram.org/file/bot${this.token}/${path}`, {
			redirect: "error",
		});
		if (!response.ok || !response.body) throw new Error(`Telegram file download failed (${response.status})`);
		return { path, stream: response.body };
	}
}
