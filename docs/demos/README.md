# Live demo

`codex-actor-critic-live.gif` is a **39.2-second edit of a genuine 48-second run** using Codex CLI **0.179.0**, `gpt-6-luna` via Arena, and plugin commit **cec18c220b6ccb61bdb4eadfc89502da11bf4395**. Actor uses the native CLI and installed hooks; Critic runs in a separate persistent App Server thread over stdio. The installed runtime matched the checkout, and both native hooks were trusted through the actual CLI UI.

## What it shows

1. A task to build a dependency-free URL-cleaner module, CLI, unit tests, and real-process CLI smoke checks.
2. Actor creates `clean-url.mjs`, `test/clean-url.test.mjs`, and `test/cli.sh`, improves the shell checks, and passes both requested commands.
3. The Stop hook starts a separate read-only Critic. It reads all three files, independently passes **5/5 unit tests** and the **CLI smoke test**, and returns a validated `finish` with concrete review evidence. No follow-up was generated or staged.
4. A separately executed post-run demonstration shows the actual generated CLI removing tracking parameters while retaining duplicate parameters and the fragment.

The tests run with `node test/clean-url.test.mjs` and `bash test/cli.sh`. This host blocks Node child-process spawning, so `node:test` runs in-process and Bash performs the real process-level CLI checks. The smoke script uses captures and pipes, not temporary files, so Critic runs it unchanged on a read-only filesystem. No tests are skipped, and no permissions are broadened. A separate post-run check reran both suites and asserted exact CLI stdout/stderr, exit status, newline, invalid/missing input, and silent import.

## Presentation and provenance

This is a **scrolling CLI event-transcript replay**, not a native TUI screen capture. The approved presentation follows the earlier pi demo's transcript format, with a subtle dark-navy gradient, neutral tool panels, restrained diff/success colors, purple Critic accents, and a higher-contrast status area. Messages, patch excerpts, commands, test results, and the Critic review appear in chronological order; there are no presentation slides or invented agent actions. Captions, role badges, omission markers, new-line highlights, and status labels are editorial.

Displayed source text and decision values come from the recorded run. Markdown is rendered, long paths are shortened explicitly, and long output and waits are condensed. The initial workspace-search exit status is retained. The final CLI examples are actual post-run execution, explicitly labeled as separate from agent behavior. Presentation revisions reuse this one recording and make no additional provider calls.

The selected recording used **13 requests, all HTTP 200**: 9 Actor and 4 Critic. Wall time was **48.07 seconds**. Arena reported **$0.006945355** in `usage.cost`; this is API-reported usage, not independently audited billing. The external harness transparently records stdio and provider traffic and enforces request/time bounds; it does not supply model decisions or change plugin permissions. Both sessions use `gpt-6-luna`, with no fallback or subagents.

There were **three real recordings** during this update. The first exposed incomplete verification under the old prompt. After strengthening the plugin's completion instructions, the second verified behavior with equivalent read-only CLI commands but exposed the smoke script's temporary-file dependency. The final task requires the same process-level coverage without filesystem writes; its complete checks run successfully in both sessions. Earlier recordings are not spliced into this GIF. All three recordings, exact prompts, runtime hashes, and separate post-run checks are retained outside the repository at `/home/user/actor-critic-pr-evidence/app-server-live-demo/`.

The final recording was bounded at 100 total requests, 5 Critic attempts, a 90-second per-request idle timeout, and a 600-second process-tree timeout. An observed-cost stop applies if the provider reports `usage.cost`; it is not a hard billing cap. No hard output-token cap was sent. The initial recording had the previously agreed smaller bounds; further recordings were explicitly authorized afterward.

This demonstrates a direct accepted finish, not live follow-up/resume, cancellation, or Desktop compatibility. Follow-up/resume and cancellation have separate regression coverage. The stricter completion gate is an instruction, not a semantic proof checker; a structured finish remains a review decision, not a guarantee of correctness.
