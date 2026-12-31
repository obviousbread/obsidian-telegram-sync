import type * as TelegramBot from "src/telegram/bot/client";

const mediaExtension =
	/\.(mp4|m4v|mov|webm|mkv|avi|mpeg|mpg|wmv|flv|f4v|vob|ogv|3gp|3g2|mts|m2ts|mp3|mp2|mpa|mpga|m4a|m4b|wav|ogg|oga|opus|aac|flac|wma|aif|aiff|aifc|amr|ac3|alac|caf|mka|weba|au|snd|m2v|m4p|ape|dts|mid|midi)$/i;

export function isAudioVideo(msg: TelegramBot.Message): boolean {
	if (msg.video || msg.audio || msg.voice || msg.video_note || msg.animation) return true;
	const mime = msg.document?.mime_type?.trim().toLowerCase() || "";
	return (
		/^(audio|video)\//.test(mime) ||
		mime === "application/ogg" ||
		mediaExtension.test(msg.document?.file_name?.trim() || "")
	);
}
