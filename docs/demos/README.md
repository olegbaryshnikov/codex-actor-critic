# Live demo

Real `gpt-6-luna` calls on main `fcbb64524c9ff944092193a7ff7378bc2b87ad91`; no scripted model responses.
The chronological replay uses the project's established visual theme, not a native TUI capture.
Exact message paragraphs and marked code/test excerpts are shown; workspace paths are shortened.
A three-second opening shows the original user task before the Critic starts; only the final workflow-instruction paragraph is omitted and labeled. The remaining recorded frames and their timings are unchanged.

Idle time and repetitive setup are omitted. No reasoning blocks are included.

## Recorded workflow

Critic formulates Stage 1 → Actor implements → Critic reads files and runs tests →
Actor implements Stage 2 → Critic reads files, reruns checks and calls `finish_task`.
Two genuine Actor iterations; no inserted cycles or translated messages.
Actor reports in English, Critic in Russian; handoffs to the Actor are in English.
Review notes are user-only, not instructions sent to the Actor.

Native run: 46.89 seconds, 13 recorded provider requests.
The unit and shell checks were also rerun independently after completion.

Codex uses synchronous initial Critic context added to the original user request, not prompt replacement. The original request stays authoritative.

## Configuration

```json
{
	"enabled": true,
	"criticFirst": true,
	"show": "both",
	"actorLanguage": "en",
	"criticLanguage": "ru",
	"bilingual": true,
	"followupAs": "critique",
	"maxRounds": 4,
	"criticModel": "gpt-6-luna"
}
```

## Original task

```text
Build a small dependency-free URL cleaner in the current directory.
Stage 1: clean-url.mjs exports cleanUrl(input); test/clean-url.test.mjs uses node:test. Accept absolute http/https URLs only. Remove query parameters whose names start with utm_ or equal fbclid/gclid, case-insensitively; preserve other parameters, their order and duplicates, and the fragment. Include focused tests for tracked URLs, preserved parameters/fragments and rejected inputs. Run node --test test/clean-url.test.mjs. Stop for review.
Stage 2, only after the Critic requests it: add cli.mjs taking exactly one URL, printing only the cleaned URL plus newline on success, or a useful stderr error and exit 1. Add test/cli.sh with one valid and one invalid CLI case, without temporary files. Run the unit tests and bash test/cli.sh.
Use two separate acceptance checkpoints: the Critic formulates Stage 1 first, the Actor implements only Stage 1 and stops, the Critic reads the files and runs the tests before requesting Stage 2, then independently checks Stage 2 before finish_task. Do not combine stages. No dependencies, commits, subagents, delegation, or extra files. Keep all visible messages to one short sentence; review and each actionable handoff to at most two short sentences. Reports to the user: Actor English, Critic Russian. Agent-to-agent instructions must use the recipient's configured language. Do not repeat the specification in reports. A task is complete only after the final Critic checks.
```
