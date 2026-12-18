# Live demo

`codex-actor-critic-live.gif` is a 31.2-second edit of a genuine 76-second Codex CLI run through Arena with `gpt-6-luna`. It is a condensed event-transcript replay with a dark Codex CLI-inspired terminal frame, not a native TUI screen capture. Captions, role markers, and the frame are editorial; displayed commands, tool outputs, and Critic decision values come from the recorded run. Long output is excerpted and waits are shortened. File-change paths are shown relative to the task workspace.

The task was a dependency-free URL cleaner and CLI. Actor's initial checks failed; it revised the implementation and tests, then passed its suite. A separate Critic read both files, executed `node --test`, and checked the real CLI and module import before returning one structured `finish`. No Critic-requested follow-up occurred. A separate post-run execution passed all 7 tests, plus process-level CLI success/error and import-silence assertions.

- Runtime: Codex CLI **0.179.0**, plugin commit **4f45e6e6781ed62beb09b9b8134881829ba96fd6**.
- Installed runtime matched the checkout; both native plugin hooks were trusted through the actual UI.
- Actor and Critic both used **gpt-6-luna**. Critic was instructed to inspect files and run checks independently; its read-only permissions and decision handling were enforced by the unchanged plugin.
- Final state: `finished`, 1 review attempt, 1 accepted decision, separate Critic thread, no pending follow-up.
- Traffic: **22 requests, all HTTP 200** — 18 Actor, 4 Critic. No fallback, model rerun, pause/resume, or manually supplied review decision.
- Bounds: 24 total requests, 3 Critic attempts, 90-second per-request idle timeout, 600-second process-tree timeout. No hard output-token cap was sent. The external harness only routed, recorded, and limited requests; it did not translate the API protocol or change plugin permissions.
- Arena reported **$0.01070677** total `usage.cost` across those requests. This is API-reported usage, not a separately audited billing statement.

Follow-up/resume has scripted native-host coverage; this recording demonstrates a direct accepted finish. It does not verify live cancellation or desktop compatibility. A structured finish is a review decision, not proof that the implementation has no bugs.
