/** Supported languages and the instruction that tells an agent which language to use for whom. */
export const LANGUAGES = {
	en: "English",
	ru: "Русский (Russian)",
	"zh-CN": "简体中文 (Simplified Chinese)",
	es: "Español (Spanish)",
	pt: "Português (Portuguese)",
	fr: "Français (French)",
	de: "Deutsch (German)",
	ja: "日本語 (Japanese)",
	ko: "한국어 (Korean)",
	ar: "العربية (Arabic)",
	hi: "हिन्दी (Hindi)",
} as const;

export type Locale = keyof typeof LANGUAGES;

export const LOCALES = Object.keys(LANGUAGES) as readonly Locale[];

const LANGUAGE_TAG = /^[a-z]{2,3}(?:-[a-z0-9]{2,8})*$/;

/** Accepts any BCP-47 or POSIX tag (`en_US`, `zh-Hans`, `pt-BR`) and maps it to a supported locale. */
export function resolveLocale(value: unknown): Locale {
	const expected = `expected a language tag (${LOCALES.join(", ")})`;
	if (typeof value !== "string") {
		throw new Error(expected);
	}
	const tag = value.trim().replaceAll("_", "-").toLowerCase();
	const locale =
		LOCALES.find((item) => item.toLowerCase() === tag) ??
		LOCALES.find((item) => item.toLowerCase().split("-")[0] === tag.split("-")[0]);
	if (!LANGUAGE_TAG.test(tag) || locale === undefined) {
		throw new Error(`${expected}, got "${value}"`);
	}
	return locale;
}

const BILINGUAL_RULES: Readonly<Record<Locale, (user: string, agent: string) => string>> = {
	en: (user, agent) =>
		`Write all messages to the user in ${user}, and all messages to the other agent only in ${agent}.`,
	ru: (user, agent) =>
		`Все сообщения пользователю пиши на языке: ${user}, а все сообщения другому агенту — только на языке: ${agent}.`,
	"zh-CN": (user, agent) =>
		`所有发给用户的消息请使用${user}编写，所有发给另一个代理的消息只能使用${agent}编写。`,
	es: (user, agent) =>
		`Escribe todos los mensajes al usuario en ${user} y todos los mensajes al otro agente únicamente en ${agent}.`,
	pt: (user, agent) =>
		`Escreva todas as mensagens ao usuário em ${user} e todas as mensagens ao outro agente somente em ${agent}.`,
	fr: (user, agent) =>
		`Rédige tous les messages destinés à l'utilisateur en ${user} et tous les messages destinés à l'autre agent uniquement en ${agent}.`,
	de: (user, agent) =>
		`Schreibe alle Nachrichten an den Benutzer auf ${user} und alle Nachrichten an den anderen Agenten ausschließlich auf ${agent}.`,
	ja: (user, agent) =>
		`ユーザー宛てのメッセージはすべて${user}で、別のエージェント宛てのメッセージはすべて${agent}のみで書いてください。`,
	ko: (user, agent) =>
		`사용자에게 보내는 모든 메시지는 ${user}(으)로, 다른 에이전트에게 보내는 모든 메시지는 ${agent}(으)로만 작성하세요.`,
	ar: (user, agent) =>
		`اكتب جميع الرسائل الموجهة إلى المستخدم باللغة ${user}، وجميع الرسائل الموجهة إلى الوكيل الآخر باللغة ${agent} فقط.`,
	hi: (user, agent) =>
		`उपयोगकर्ता के लिए सभी संदेश ${user} में लिखें, और दूसरे एजेंट के लिए सभी संदेश केवल ${agent} में लिखें।`,
};

/**
 * The `bilingual` rule for one agent: its own language for the user, the other agent's language
 * for the other agent. Returns "" when both agents share a language, because nothing differs.
 */
export function bilingualRule(own: Locale | undefined, other: Locale | undefined): string {
	const user = own ?? "en";
	const agent = other ?? "en";
	return user === agent ? "" : BILINGUAL_RULES[user](LANGUAGES[user], LANGUAGES[agent]);
}
