import { TelegramApiError } from "node-telegram-bot-api";
import { SyncBot, Message } from "./client";
import TelegramSyncPlugin from "src/main";
import { _1sec, displayAndLog } from "src/utils/logUtils";
import { handleMessage } from "./message/handlers";
import { reconnect } from "../user/user";
import { enqueue, enqueueByCondition } from "src/utils/queues";

// Initialize the Telegram bot and set up message handling
export async function connect(plugin: TelegramSyncPlugin) {
	if (plugin.checkingUserConnection) return;
	plugin.checkingBotConnection = true;
	try {
		await disconnect(plugin);

		if (!plugin.settings.botToken) {
			displayAndLog(plugin, "Telegram bot token is empty.\n\nSyncing is disabled.");
			plugin.checkingBotConnection = false;
			return;
		}
		const bot = new SyncBot(await enqueue(plugin, plugin.getBotToken));
		plugin.bot = bot;
		registerMessages(plugin, bot);
		await bot.init();
		if (plugin.bot !== bot) return;
		plugin.botUser = bot.botInfo;
		plugin.lastPollingErrors = [];
		// In SDK v2 the polling promise settles only after shutdown or a fatal error.
		bot.polling = bot
			.startPolling(undefined, {
				onError: (error) => handlePollingError(plugin, error),
			})
			.catch((error) => {
				if (plugin.bot === bot) plugin.setBotStatus("disconnected", error);
			});
		plugin.setBotStatus("connected");
		plugin.time4processOldMessages = true;
	} catch (error) {
		if (!plugin.bot || !plugin.bot.isRunning()) {
			plugin.setBotStatus("disconnected", error);
		}
	} finally {
		plugin.checkingBotConnection = false;
	}
}

// Stop the bot polling
export async function disconnect(plugin: TelegramSyncPlugin) {
	try {
		const bot = plugin.bot;
		if (bot) {
			bot.stop();
			await bot.polling;
			await bot.close();
		}
	} finally {
		plugin.bot = undefined;
		plugin.botUser = undefined;
		plugin.setBotStatus("disconnected");
	}
}

export function registerMessages(plugin: TelegramSyncPlugin, bot: SyncBot) {
	bot.on(["message", "edited_message", "channel_post"], async (context) => {
		const message = context.message ?? context.editedMessage ?? context.channelPost;
		if (!message) return;
		const parallel = plugin.settings.parallelMessageProcessing;
		const pending = enqueueByCondition(!parallel, handleMessage, plugin, message, !!context.channelPost);
		if (parallel) void pending.catch((error) => console.error("Telegram Sync", error));
		else await pending;
	});
}

function handlePollingError(plugin: TelegramSyncPlugin, error: unknown) {
	const code = error instanceof TelegramApiError ? error.errorCode : undefined;
	const pollingError = code === 409 ? "twoBotInstances" : code === 401 ? "unAuthorized" : "unknown";
	if (!plugin.lastPollingErrors.includes(pollingError)) {
		plugin.lastPollingErrors.push(pollingError);
		if (pollingError !== "twoBotInstances") {
			plugin.setBotStatus("disconnected", error instanceof Error ? error : undefined);
		}
	}

	if (pollingError !== "twoBotInstances") checkConnectionAfterError(plugin);
}

async function checkConnectionAfterError(plugin: TelegramSyncPlugin, intervalInSeconds = 15) {
	if (plugin.checkingBotConnection || !plugin.bot || !plugin.bot.isRunning()) return;
	const bot = plugin.bot;
	if (plugin.isBotConnected()) plugin.lastPollingErrors = [];
	try {
		plugin.checkingBotConnection = true;
		await new Promise((resolve) => setTimeout(resolve, intervalInSeconds * _1sec));
		if (plugin.bot !== bot || !bot.isRunning()) return;
		const user = await bot.api.getMe();
		if (plugin.bot !== bot || !bot.isRunning()) return;
		plugin.botUser = user;
		plugin.setBotStatus("connected");
		plugin.lastPollingErrors = [];
		reconnect(plugin);
		plugin.time4processOldMessages = true;
	} catch {
		// The restart timer retries a disconnected bot.
	} finally {
		plugin.checkingBotConnection = false;
	}
}

export async function setReaction(plugin: TelegramSyncPlugin, msg: Message, emoji: string) {
	await plugin.bot?.api.setMessageReaction({
		chat_id: msg.chat.id,
		message_id: msg.message_id,
		reaction: [{ emoji: emoji, type: "emoji" }],
	});
}
