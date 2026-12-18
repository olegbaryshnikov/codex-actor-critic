#!/usr/bin/env node
import { appendFileSync } from "node:fs";
import { createInterface } from "node:readline";
import { clearTimeout, setTimeout } from "node:timers";
import process from "node:process";

const env = process.env;
const args = process.argv.slice(2);
const fail = (message) => {
  process.stderr.write(message + "\n");
  process.exit(2);
};
const send = (message) => process.stdout.write(JSON.stringify(message) + "\n");
if (env.ACTOR_CRITIC_CHILD !== "1") fail("child marker missing");
if (JSON.stringify(args) !== JSON.stringify(["app-server", "--listen", "stdio://"]))
  fail("unexpected CLI flags");
if (env.FAKE_STDERR) process.stderr.write(env.FAKE_STDERR + "\n");
if (env.FAKE_EXIT_CODE) process.exit(Number(env.FAKE_EXIT_CODE));
let start;
let method;
let timer;
const mode = env.FAKE_MODE;
for await (const line of createInterface({ input: process.stdin })) {
  const message = JSON.parse(line);
  if (env.FAKE_RPC_LOG) appendFileSync(env.FAKE_RPC_LOG, JSON.stringify(message) + "\n");
  const { id, params } = message;
  if (message.method === "initialize") {
    if (params.capabilities.experimentalApi !== false) fail("experimental API must stay disabled");
    send({ id, result: {} });
  } else if (message.method === "thread/start" || message.method === "thread/resume") {
    method = message.method;
    const resume = method === "thread/resume";
    if (String(resume) !== env.FAKE_EXPECT_RESUME) fail("unexpected start/resume");
    if (resume && params.threadId !== "critic-thread-1") fail("wrong thread id");
    if (params.cwd !== env.FAKE_EXPECT_CWD) fail("wrong workspace");
    if (params.approvalPolicy !== "never" || params.sandbox !== "read-only")
      fail("wrong thread permissions");
    start = params;
    if (mode === "rpc-error") {
      send({ id, error: { code: -32602, message: "PRIVATE rpc payload" } });
      continue;
    }
    send({
      id,
      result: {
        thread: { id: mode === "wrong-thread" ? "unexpected-thread" : "critic-thread-1" },
        approvalPolicy: mode === "permissions" ? "on-request" : "never",
        sandbox: { type: "readOnly", networkAccess: false },
      },
    });
  } else if (message.method === "turn/start") {
    if (params.threadId !== "critic-thread-1" || params.cwd !== env.FAKE_EXPECT_CWD)
      fail("wrong turn workspace/thread");
    if (
      params.approvalPolicy !== "never" ||
      params.sandboxPolicy.type !== "readOnly" ||
      params.sandboxPolicy.networkAccess !== false
    )
      fail("wrong turn permissions");
    if (params.outputSchema?.type !== "object") fail("missing decision schema");
    const input = params.input[0].text;
    if (env.FAKE_CALL_LOG) appendFileSync(env.FAKE_CALL_LOG, "call\n");
    if (env.FAKE_INVOCATIONS)
      appendFileSync(
        env.FAKE_INVOCATIONS,
        JSON.stringify({
          marker: env.ACTOR_CRITIC_CHILD,
          args,
          input,
          method,
          params: start,
          turn: params,
        }) + "\n",
      );
    send({ id, result: { turn: { id: "turn-1" } } });
    send({
      method: "turn/started",
      params: { threadId: "critic-thread-1", turn: { id: "turn-1" } },
    });
    if (mode === "approval" || mode === "question") {
      send({
        id: "interactive-1",
        method:
          mode === "approval"
            ? "item/commandExecution/requestApproval"
            : "item/tool/requestUserInput",
        params: {},
      });
      continue;
    }
    if (mode === "malformed") {
      process.stdout.write("not JSON\n");
      continue;
    }
    if (mode === "exit") {
      process.exit(0);
    }
    timer = setTimeout(
      () => {
        const decision = env.FAKE_DECISION;
        const text =
          decision === "invalid"
            ? "plain text is not a decision"
            : JSON.stringify({
                decision,
                prompt: decision === "followup" ? "Run the missing regression test." : "",
                review:
                  decision === "finish"
                    ? "Inspected changed files and confirmed the regression test passes."
                    : "PRIVATE: review notes for user only",
                summary: decision === "finish" ? "Implementation verified." : "",
                clarificationsReviewed: env.FAKE_CLARIFICATIONS_REVIEWED !== "false",
              });
        if (mode !== "empty")
          send({
            method: "item/completed",
            params: {
              threadId: "critic-thread-1",
              turnId: "turn-1",
              item: {
                type: "agentMessage",
                text,
                phase: mode === "commentary" ? "commentary" : "final_answer",
              },
            },
          });
        send({
          method: "turn/completed",
          params: {
            threadId: "critic-thread-1",
            turn: { id: "turn-1", status: mode === "failed" ? "failed" : "completed" },
          },
        });
      },
      Number(env.FAKE_DELAY_MS) || 0,
    );
  } else if (message.method === "turn/interrupt") {
    clearTimeout(timer);
    send({ id, result: {} });
    send({
      method: "turn/completed",
      params: { threadId: params.threadId, turn: { id: params.turnId, status: "interrupted" } },
    });
  }
}
clearTimeout(timer);
