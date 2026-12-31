import { TelegramApiError } from "node-telegram-bot-api";
import { _5sec } from "src/utils/logUtils";

export let isTooManyRequests = false;
// reset isTooManyRequests
const tooManyRequestsIntervalId = setInterval(() => {
	isTooManyRequests = false;
}, _5sec);

export function clearTooManyRequestsInterval() {
	clearInterval(tooManyRequestsIntervalId);
}

export function checkIfTooManyRequests(error: unknown): boolean {
	if (!(error instanceof TelegramApiError)) return false;
	isTooManyRequests = error.errorCode === 429;
	return isTooManyRequests;
}
