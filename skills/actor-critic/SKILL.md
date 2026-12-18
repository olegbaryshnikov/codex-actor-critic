---
name: actor-critic
description: Use for tasks explicitly prefixed with $actor-critic. The trusted plugin hooks keep a separate persistent Critic thread, request structured review decisions, and continue Actor work only with actionable follow-up instructions.
---

# Actor-Critic

Invoke explicitly by starting the user's task with `$actor-critic`. The UserPromptSubmit hook captures the complete prompt verbatim and activates the workflow. Do not rewrite, summarize, or append review notes to the captured task.

The current Codex thread is the Actor's persistent history. Implement the request in the shared workspace. At the end of each Actor turn, a trusted Stop hook starts or resumes a separate, persistent Critic thread through Codex App Server over stdio in read-only mode. The Critic inspects the actual workspace against the original user task and returns a JSON-schema-constrained decision.

- `followup`: Codex continues the Actor turn with only the Critic's actionable prompt. The review field is withheld from the Actor continuation and surfaced separately to the user. Continue until review can verify completion.
- `finish`: emitted only after the Critic returns a structured completion decision with nonblank review evidence and summary. The hook shares the review and summary with the user.
- Hook, CLI, schema, or Critic failures produce an explicit unverified/incomplete result; they never count as completion.

Keep reviews evidence-based. Do not treat plain text, claims, or errors as verified completion. Keep it clear, but simplify as possible. Do not truncate the task or review arbitrarily.

Exact control prompts are reserved and consumed before reaching the Actor: `$actor-critic status|on|off|reset`, `$actor-critic limit N`, `$actor-critic model MODEL`, `$actor-critic actor-language|critic-language LOCALE` (en, ru, zh-CN, es, pt, fr, de, ja, ko, ar, hi), `$actor-critic framing user|critique`, `$actor-critic route critic|actor`, `$actor-critic actor-prompt|critic-prompt TEXT` (or `@/trusted/file`), and `$actor-critic clarify TEXT`. Clarifications are Critic-only by default; they are appended even if a custom Critic template omits the placeholder, and the Critic must affirm `clarificationsReviewed` before the hook drains them or accepts completion. Actor routing intentionally delivers the clarification text to Actor. Other `$actor-critic <text>` prompts start a task and remain verbatim. The checkpoint is skipped because the supported command hook has no portable interactive prompt API. Critic read-only sandboxing is enforced; individual tool allowlists are not exposed because this Codex CLI version does not support them.

This workflow requires the plugin's command hooks to be installed, reviewed, and trusted. If they are not active, do not silently fall back to the earlier skill-only workflow; explain that Actor-Critic automation is not active.
