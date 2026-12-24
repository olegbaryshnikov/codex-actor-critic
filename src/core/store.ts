/** A JSON file that several short-lived processes read and change. */
import {
	closeSync,
	mkdirSync,
	openSync,
	readFileSync,
	renameSync,
	rmSync,
	statSync,
	writeFileSync,
} from "node:fs";
import { dirname } from "node:path";

const RETRY_MS = 20;
const GIVE_UP_MS = 4000;
/** A lock is held for a few milliseconds. An older one belongs to a process that was killed. */
const STALE_MS = 2000;

const sleeper = new Int32Array(new SharedArrayBuffer(4));

function hasCode(error: unknown, code: string): boolean {
	return error instanceof Error && "code" in error && error.code === code;
}

function isStale(lock: string): boolean {
	try {
		return Date.now() - statSync(lock).mtimeMs > STALE_MS;
	} catch (error) {
		if (hasCode(error, "ENOENT")) {
			return false;
		}
		throw error;
	}
}

function acquire(lock: string): void {
	const deadline = Date.now() + GIVE_UP_MS;
	while (Date.now() < deadline) {
		try {
			closeSync(openSync(lock, "wx", 0o600));
			return;
		} catch (error) {
			if (!hasCode(error, "EEXIST")) {
				throw error;
			}
		}
		if (isStale(lock)) {
			rmSync(lock, { force: true });
		} else {
			Atomics.wait(sleeper, 0, 0, RETRY_MS);
		}
	}
	throw new Error(`Timed out waiting for ${lock}`);
}

export class Store<T> {
	readonly path: string;
	readonly #create: () => T;
	readonly #isValid: (value: unknown) => value is T;

	/** A missing, damaged or outdated file (`isValid` is false) starts again from `create`. */
	constructor(path: string, create: () => T, isValid: (value: unknown) => value is T) {
		mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
		this.path = path;
		this.#create = create;
		this.#isValid = isValid;
	}

	read(): T {
		try {
			const value: unknown = JSON.parse(readFileSync(this.path, "utf8"));
			return this.#isValid(value) ? value : this.#create();
		} catch (error) {
			if (hasCode(error, "ENOENT") || error instanceof SyntaxError) {
				return this.#create();
			}
			throw error;
		}
	}

	/** Changes the value while no other process can. Returns what `change` returns. */
	update<R>(change: (value: T) => R): R {
		const lock = `${this.path}.lock`;
		acquire(lock);
		try {
			const value = this.read();
			const result = change(value);
			const temporary = `${this.path}.${process.pid}.tmp`;
			writeFileSync(temporary, JSON.stringify(value), { mode: 0o600 });
			renameSync(temporary, this.path);
			return result;
		} finally {
			rmSync(lock, { force: true });
		}
	}
}
