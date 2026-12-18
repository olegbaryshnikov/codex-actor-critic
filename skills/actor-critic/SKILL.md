---
name: actor-critic
description: Use for tasks explicitly prefixed with $actor-critic. The trusted plugin hooks keep a separate persistent Critic thread, request structured review decisions, and continue Actor work only with actionable follow-up instructions.
---

# Actor-Critic

Invoke explicitly by starting the user's task with `$actor-critic`. The UserPromptSubmit hook captures the complete prompt verbatim and activates the workflow. Do not rewrite, summarize, or append review notes to the captured task.

The current Codex thread is the Actor's persistent history. Implement the request in the shared workspace. At the end of each Actor turn, a trusted Stop hook starts or resumes a separate, persistent Codex CLI Critic thread in read-only mode. The Critic inspects the actual workspace against the original user task and returns a JSON-schema-constrained decision.

- `followup`: Codex continues the Actor turn with only the Critic's actionable prompt. The review field is withheld from the Actor continuation and surfaced separately to the user. Continue until review can verify completion.
- `finish`: emitted only after the Critic returns a structured completion decision with nonblank review evidence and summary. The hook shares the review and summary with the user.
- Hook, CLI, schema, or Critic failures produce an explicit unverified/incomplete result; they never count as completion.

Keep reviews evidence-based. Do not treat plain text, claims, or errors as verified completion. Keep it clear, but simplify as possible. Do not truncate the task or review arbitrarily.

This workflow requires the plugin's command hooks to be installed, reviewed, and trusted. If they are not active, do not silently fall back to the earlier skill-only workflow; explain that Actor-Critic automation is not active.
