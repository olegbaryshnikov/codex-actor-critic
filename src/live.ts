/** Codex shows hook output only at the end, so the Critic's live output goes to a log file. */
import { appendFileSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { LOG_PATH } from "./config.ts";
import { Feed, formatItem } from "./core/feed.ts";

export function writeLog(text: string): void {
	mkdirSync(dirname(LOG_PATH), { recursive: true, mode: 0o700 });
	appendFileSync(LOG_PATH, text, { mode: 0o600 });
}

export function openLog(cwd: string): Feed {
	const feed = new Feed((item) => {
		if (item !== undefined) {
			const isFirst = feed.items.length === 1 && feed.items[0] === item;
			const header = isFirst ? `\n--- ${new Date().toISOString()} ${cwd}\n` : "";
			writeLog(`${header}${formatItem(item)}\n`);
		}
	});
	return feed;
}
