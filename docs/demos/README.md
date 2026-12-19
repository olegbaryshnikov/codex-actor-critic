# Live demo

`codex-actor-critic-live.gif` is a **46.4-second edit of a genuine 72.59-second run** with **Actor EN / Critic RU**, Codex CLI **0.179.0**, and `gpt-6-luna` via Arena. Runtime commit: **d3a883e2857547fd89bcf5b2df6ab94b07f5fcc7**. Installed hook/client files matched that commit; both native hooks were trusted through the CLI UI.

## Recorded behavior

1. Actor creates `clean-url.mjs`, five unit tests, and `test/cli.sh`; both test commands pass.
2. Critic reads the files and reruns the tests. It finds a coverage gap: combined stdout/stderr captures do not prove errors use stderr or successful calls leave it empty.
3. Critic returns a Russian `followup`. Only its actionable prompt continues Actor; its private review is not included in that continuation.
4. Actor adds separate stream assertions and reruns both commands.
5. A new Critic process resumes the **same thread**, reads the changed test, passes both commands, and returns a Russian `finish` with concrete evidence.
6. Explicitly labeled post-run examples execute the generated CLI on a tracked URL and a rejected protocol.

Both sessions run `node test/clean-url.test.mjs` and `bash test/cli.sh`. The unit suite runs in-process because this host blocks Node child-process spawning. Bash checks the actual CLI processes without temporary files, so the unchanged smoke script also runs in Critic's read-only sandbox. Final checks report **5 passed, 0 failed, 0 skipped** and CLI exit **0**. The CLI smoke script is silent on success; the replay shows its actual exit status, not invented success output. Seven separate post-run process checks assert unit/smoke results, exact stdout/stderr, newline, invalid/missing input, and silent import.

## Presentation and evidence

The approved dark-navy theme, subtle gradient, neutral tool panels, purple Critic accents, and high-contrast status area are retained. This is a **scrolling event-transcript replay**, not a native Codex TUI capture. Captions, role/status labels, omission markers, path shortening, and new-line highlights are editorial. Messages, patches, commands, test results, and decision fields come from this new run, in chronological order. Critic's Russian text is original model output, not a translation. Earlier recordings are not spliced into this GIF. Long outputs and waits are shortened; the final CLI examples are separately recorded post-run executions, not additional agent actions.

The run made **14 requests, all HTTP 200**: **8 Actor / 6 Critic**. Arena reported **$0.007699** total `usage.cost`; this is API-reported usage, not independently audited billing. The harness transparently relays and records stdio/API traffic, with 100-request, 600-second overall, and 90-second per-request idle limits plus an observed-cost stop when cost is reported. It does not supply decisions, alter permissions, or translate messages. No custom Critic prompt, subagents, model fallback, staged finding, permission relaxation, or skipped checks were used. The plugin's default strict prompt and `criticLanguage: "ru"` produced the review.

Exact task, bidirectional RPC, provider bodies/streams without authorization headers, runtime hashes, final state, original decisions, edit manifest, and independent checks are archived outside the repository at `/home/user/actor-critic-pr-evidence/russian-critic-live-demo/`. Earlier superseded recordings remain in `/home/user/actor-critic-pr-evidence/app-server-live-demo/`.

This run verifies one live follow-up/resume and accepted finish. It does not establish live cancellation or Desktop compatibility. The completion gate is an instruction, not a semantic proof checker; a structured finish is a review decision, not a guarantee of correctness.
