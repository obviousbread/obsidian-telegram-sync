const { test, after } = require("node:test");
const assert = require("node:assert/strict");
const { buildSync } = require("esbuild");

// Bundle the production handler with in-memory Obsidian and no MTProto connection.
const output = buildSync({
	stdin: {
		contents: `
			export * from "./src/telegram/bot/client";
			export * from "./src/telegram/bot/bot";
			export * from "./src/telegram/bot/message/handlers";
			export * from "./src/telegram/bot/message/getters";
			export * from "./src/telegram/bot/message/convertToMarkdown";
			export * from "./src/telegram/bot/message/mediaPolicy";
			export * from "./src/telegram/bot/tooManyRequests";
			export * from "./src/settings/messageDistribution";
		`,
		resolveDir: process.cwd(),
	},
	bundle: true,
	write: false,
	platform: "node",
	format: "cjs",
	external: ["obsidian", "src/main", "*/user/client", "*/user/sync", "*/user/user", "src/utils/logUtils"],
}).outputFiles[0].text;
class TFile {
	constructor(path) {
		this.path = path;
	}
}
class TFolder {}
const api = {};
const errors = [];
function load(name) {
	if (name === "obsidian") return { TFile, TFolder, normalizePath: (path) => path, moment: require("moment") };
	if (name === "src/main") return class Plugin {};
	if (name.endsWith("/user/sync")) return { addOriginalUserMsg() {}, canUpdateProcessingDate: true };
	if (name.endsWith("/user/client") || name.endsWith("/user/user")) return {};
	if (name === "src/utils/logUtils")
		return {
			displayAndLog() {},
			displayAndLogError: (_, error) => errors.push(error),
			_5sec: 5000,
			_1h: 3600000,
			_1sec: 1000,
		};
	return require(name);
}
new Function("module", "require", output)(api, load);
const { convertMessageTextToMarkdown, normalizeMessage, getForwardFromLink, isAudioVideo } = api.exports;
after(() => {
	api.exports.clearTooManyRequestsInterval();
	api.exports.clearHandleMediaGroupInterval();
});

const paragraph = (text) => ({ type: "paragraph", text });
const rich = (...blocks) => ({ rich_message: { blocks } });
const origin = {
	type: "channel",
	chat: { id: -10012345, username: "samples", title: "Канал" },
	message_id: 42,
	date: 1700000000,
};
function setup() {
	errors.length = 0;
	const files = new Map(),
		downloads = [],
		reactions = [],
		replies = [];
	const rule = api.exports.createDefaultMessageDistributionRule();
	const bot = new api.exports.SyncBot("offline");
	bot.api.getMe = async () => ({ id: 1, is_bot: true, first_name: "Bot" });
	bot.download = async (id) => {
		downloads.push(id);
		return { path: "file.jpg", stream: new Response(id).body };
	};
	bot.api.setMessageReaction = async (params) => reactions.push(params);
	bot.api.sendMessage = async (params) => replies.push(params);
	bot.catch((error) => {
		throw error;
	});
	const vault = {
		getAbstractFileByPath: (path) => files.get(path),
		createFolder: async (path) => files.set(path, new TFolder()),
		create: async (path, data) => files.set(path, Object.assign(new TFile(path), { data })),
		read: async (file) => file.data,
		modify: async (file, data) => {
			file.data = data;
		},
	};
	vault.createBinary = vault.create;
	const plugin = {
		app: { vault, fileManager: { generateMarkdownLink: (file) => `![[${file.path}]]` } },
		isBotConnected: () => true,
		userConnected: true,
		bot,
		saveSettings: async () => {},
		messagesLeftCnt: 0,
		createdFilePaths: [],
		settings: {
			messageDistributionRules: [rule],
			allowedChats: ["99"],
			downloadAudioVideo: false,
			processOldMessagesSettings: {},
		},
	};
	api.exports.registerMessages(plugin, bot);
	async function send(fields, kind = "message") {
		await bot.handleUpdate({
			update_id: 5,
			[kind]: {
				message_id: 123,
				date: 1700000055,
				chat: { id: 99, type: "private" },
				from: { id: 99, first_name: "Test" },
				forward_origin: origin,
				...fields,
			},
		});
	}
	const notes = () => [...files.values()].filter((f) => f.path?.endsWith(".md"));
	return { files, downloads, reactions, replies, rule, send, notes, plugin };
}

test("a simulated update through the Bot API library reaches a single note with a plain title and an original post link", async () => {
	const { send, rule, notes, reactions, replies, downloads } = setup();
	rule.messageFilterConditions = [{ conditionType: "content", value: "раздел" }];
	await send(
		rich(
			{ type: "heading", size: 2, text: { type: "bold", text: "Первый раздел статьи о работе мозга" } },
			paragraph([
				"См. ",
				{ type: "url", url: "https://example.org/a(b)", text: { type: "italic", text: "ссылку" } },
			]),
			{
				type: "collage",
				blocks: [
					{
						type: "photo",
						photo: [{ file_id: "small" }, { file_id: "large" }],
						caption: { text: "Фото", credit: "Автор" },
					},
					{ type: "video", video: { file_id: "video" }, caption: { text: "Описание видео" } },
					{ type: "document", document: { file_id: "pdf", file_name: "paper.pdf" } },
				],
			},
			paragraph("Конец"),
		),
	);
	assert.deepEqual(errors, []);
	assert.equal(notes().length, 1);
	const [note] = notes();
	assert.ok(note.path.startsWith("Telegram/Первый раздел статьи о работе - "));
	assert.match(note.data, /^\*\*Forwarded from \[Канал\]\(https:\/\/t.me\/samples\/42\)\*\*\n\n## \*\*Первый/);
	assert.ok(note.data.includes("[*ссылку*](https://example.org/a%28b%29)"));
	assert.match(note.data, /!\[\[.*jpg\]\]\n\nФото\n\nАвтор\n\nОписание видео\n\n!\[\[.*pdf\]\]\n\nКонец$/);
	assert.deepEqual(downloads, ["large", "pdf"]);
	assert.equal(reactions.length, 1);
	assert.equal(replies.length, 0);
});

test("nested blocks, tables, literal code, custom emoji, math and future blocks", async () => {
	const md = await convertMessageTextToMarkdown(
		rich(
			{
				type: "list",
				items: [
					{
						label: "",
						has_checkbox: true,
						is_checked: true,
						blocks: [paragraph("Готово"), { type: "blockquote", blocks: [paragraph("A\nB")], credit: "C" }],
					},
				],
			},
			{ type: "table", caption: "Итоги", cells: [[{ text: "A", is_header: true }], [{ text: "B|C" }]] },
			{ type: "pre", language: "js", text: "const x = '```';" },
			paragraph([
				{ type: "custom_emoji", alternative_text: "🌊" },
				{ type: "mathematical_expression", expression: "x^2" },
			]),
			{ type: "future", blocks: [paragraph("Текст")] },
		),
	);
	assert.ok(md.includes("- [x] Готово\n    \n    > A\n    > B\n    > \n    > C"));
	assert.ok(md.includes("Итоги\n\n| A |\n| --- |\n| B\\|C |"));
	assert.ok(md.includes("````js\nconst x = '```';\n````"));
	assert.ok(md.endsWith("🌊$x^2$\n\nТекст"));
});

test("a failed attachment preserves text and does not acknowledge the post", async () => {
	const { send, notes, reactions, plugin } = setup();
	plugin.bot.download = async () => {
		throw new Error("offline");
	};
	await send(rich({ type: "photo", photo: [{ file_id: "lost" }], caption: { text: "Подпись" } }, paragraph("После")));
	assert.match(notes()[0].data, /photo unavailable\]\n\nПодпись\n\nПосле/);
	assert.equal(errors.length, 1);
	assert.equal(reactions.length, 0);
});

test("media policy recognizes disguised files and keeps captions without network access", async () => {
	for (const type of ["video", "audio", "animation", "voice", "video_note"]) assert.ok(isAudioVideo({ [type]: {} }));
	for (const document of [{ file_name: "Clip.MP4" }, { mime_type: " Audio/opus " }, { file_name: "a.webm" }])
		assert.ok(isAudioVideo({ document }));
	const { send, notes, downloads } = setup();
	await send(rich({ type: "document", document: { file_name: "clip.mov" }, caption: { text: "Описание" } }));
	await send({ video: { file_id: "v" }, caption: "Подпись" });
	assert.deepEqual(downloads, []);
	assert.equal(notes().length, 2);
	assert.ok(notes().every((note) => note.data.includes("t.me/samples/42")));
});

test("no downloads for ignored or unauthorized updates", async () => {
	const { send, notes, downloads, reactions, replies } = setup();
	const photo = rich({ type: "photo", photo: [{ file_id: "x" }] });
	await send({ ...photo, chat: { id: 22 } });
	await send({ text: "/start", forward_origin: undefined });
	await send({ forward_origin: undefined });
	assert.equal(replies.length, 1);
	assert.deepEqual([notes(), downloads, reactions], [[], [], []]);
});

test("legacy messages, hidden senders and private channels", async () => {
	assert.equal(
		await convertMessageTextToMarkdown({ text: "Hello!", entities: [{ type: "bold", offset: 0, length: 5 }] }),
		"**Hello**!",
	);
	assert.equal(
		getForwardFromLink(normalizeMessage({ forward_origin: { ...origin, chat: { id: -10012345, title: "A" } } })),
		"[A](https://t.me/c/12345/42)",
	);
	assert.equal(
		getForwardFromLink(normalizeMessage({ forward_origin: { type: "hidden_user", sender_user_name: "Anon" } })),
		"Anon",
	);
	assert.equal(
		getForwardFromLink({ forward_from_chat: origin.chat, forward_from_message_id: 42 }),
		"[Канал](https://t.me/samples/42)",
	);
});

test("templates retain long content, first URL, tags, and dollar signs", async () => {
	const { send, notes, rule, plugin } = setup();
	rule.templateFilePath = "template.txt";
	await plugin.app.vault.create("template.txt", "{{url1}} {{hashtag:[1]}}\n{{content:text}}");
	await send(
		rich(paragraph(["A".repeat(30000), " #тема ", { type: "url", text: "source", url: "https://example.org" }]), {
			type: "mathematical_expression",
			expression: "a+b",
		}),
	);
	assert.ok(notes()[0].data.startsWith("https://example.org тема\n" + "A".repeat(30000)));
	assert.ok(notes()[0].data.endsWith("$$\na+b\n$$"));
});

test("photo-only post selects the last size without mutating the update", async () => {
	const { send, downloads, notes, reactions } = setup();
	const photo = [{ file_id: "thumbnail" }, { file_id: "full" }];
	await send(rich({ type: "photo", photo }));
	assert.deepEqual(downloads, ["full"]);
	assert.equal(photo.length, 2);
	assert.match(notes()[0].data, /!\[\[Telegram\/photos\//);
	assert.equal(reactions.length, 1);
});

test("forwarded commands are content and ordinary links still work", async () => {
	const { send, notes } = setup();
	await send(rich(paragraph("/topicName news")));
	await send({ text: "https://example.org/hello", forward_origin: undefined });
	assert.equal(notes().length, 2);
	assert.ok(notes()[0].data.endsWith("/topicName news"));
	assert.ok(notes()[1].data.endsWith("https://example.org/hello"));
});

test("a captioned album keeps uncaptioned photos in a single note", async () => {
	const { send, notes, downloads, reactions } = setup();
	await send({ media_group_id: "group", photo: [{ file_id: "first" }] });
	await send({ message_id: 124, media_group_id: "group", photo: [{ file_id: "second" }], caption: "Альбом" });
	await new Promise((resolve) => setTimeout(resolve, 1100));
	assert.deepEqual(downloads, ["first", "second"]);
	assert.equal(notes().length, 1);
	assert.ok(notes()[0].path.includes("Альбом"));
	assert.equal(notes()[0].data.match(/!\[\[/g).length, 2);
	assert.equal(reactions.length, 1);
});

test("the SDK routes edits and channel posts and sends reactions to the original message", async () => {
	for (const kind of ["edited_message", "channel_post"]) {
		const { send, notes, reactions } = setup();
		await send({ text: "Обновление", forward_origin: undefined }, kind);
		assert.equal(notes().length, 1);
		assert.match(notes()[0].data, /Обновление/);
		assert.equal(reactions[0].chat_id, 99);
		assert.equal(reactions[0].message_id, 123);
	}
});

test(
	"polling starts without blocking connection and disconnect cancels the outstanding request",
	{ timeout: 3000 },
	async (t) => {
		const { plugin } = setup();
		plugin.settings.botToken = "offline";
		plugin.getBotToken = async function getBotToken() {
			return "offline";
		};
		let status;
		plugin.setBotStatus = (value) => {
			status = value;
		};
		let started;
		const polling = new Promise((resolve) => {
			started = resolve;
		});
		t.mock.method(globalThis, "fetch", async (url, options) => {
			if (url.endsWith("/getMe"))
				return Response.json({ ok: true, result: { id: 1, is_bot: true, first_name: "Bot" } });
			assert.ok(url.endsWith("/getUpdates"));
			started();
			return new Promise((_, reject) =>
				options.signal.addEventListener("abort", () => reject(options.signal.reason)),
			);
		});
		await api.exports.connect(plugin);
		await polling;
		assert.equal(status, "connected");
		const bot = plugin.bot;
		assert.ok(bot.isRunning());
		await api.exports.disconnect(plugin);
		assert.equal(status, "disconnected");
		assert.equal(bot.isRunning(), false);
	},
);

test("the SDK requests the file once and rejects failed downloads", async (t) => {
	const bot = new api.exports.SyncBot("offline");
	bot.api.getFile = async ({ file_id }) => ({ file_path: "photos/" + file_id });
	const download = t.mock.method(globalThis, "fetch", async (url) => {
		if (url.endsWith("/photos/lost")) return new Response(null, { status: 404 });
		assert.equal(url, "https://api.telegram.org/file/botoffline/photos/photo.jpg");
		return new Response("bytes");
	});
	const { stream } = await bot.download("photo.jpg");
	assert.equal(await new Response(stream).text(), "bytes");
	assert.equal(download.mock.callCount(), 1);
	await assert.rejects(bot.download("lost"), /404/);
});
