// Runs one worker task on Claude: the worker model, then one retry that shows it what the code
// checks found, then the escalation model. If every answer fails, output is null and the caller
// shows the engine's check results without this AI read.
// The caller passes `create` (client.beta.messages.create), so tests run without the network.
import type Anthropic from "@anthropic-ai/sdk";
import type { WorkerId } from "./types";
import { buildRequest, checkAnswer, type WorkerInputs, type WorkerOutputs } from "./worker-io";
import { SONNET, WORKERS } from "./workers";

type Params = Anthropic.Beta.MessageCreateParamsNonStreaming;
type Message = Anthropic.Beta.BetaMessage;
type Turn = Anthropic.Beta.BetaMessageParam;

export type CreateMessage = (params: Params) => Promise<Message>;
export type Effort = "low" | "medium" | "high";

export interface RunOptions {
  model?: string; // worker model; default the worker's own (Haiku)
  effort?: Effort; // default "low": the tasks are narrow
  retry?: boolean; // default true
  escalate?: boolean; // default true
  maxTokens?: number; // default 8000: room for thinking plus the JSON answer
}

export interface Usage {
  input: number;
  output: number; // includes thinking
  cacheWrite: number;
  cacheRead: number;
}

export interface Attempt {
  model: string; // the model asked
  servedBy: string; // the model that answered (another one after a server-side fallback)
  stop: string | null;
  output: unknown; // the parsed JSON, or null
  problems: string[]; // [] = it passed the code checks
  usage: Usage;
  ms: number;
}

export interface WorkerRun<W extends WorkerId> {
  worker: W;
  output: WorkerOutputs[W] | null;
  attempts: Attempt[];
}

// $ per million tokens (Anthropic's model table, November 2026). Check the pricing page before budgeting.
// Cache writes cost 1.25x input.
const PRICES: Record<string, { input: number; output: number; cacheRead: number }> = {
  "claude-haiku-5-5": { input: 0.1, output: 0.5, cacheRead: 0.01 },
  "claude-sonnet-5-5": { input: 2, output: 10, cacheRead: 0.1 },
  "claude-sonnet-5": { input: 2, output: 10, cacheRead: 0.2 },
};

/** Dollars for one attempt; NaN for a model with no price here. */
export function attemptCost(a: Pick<Attempt, "model" | "servedBy" | "usage">): number {
  const p = PRICES[a.servedBy] ?? PRICES[a.model];
  if (!p) return Number.NaN;
  const u = a.usage;
  return (u.input * p.input + u.cacheWrite * p.input * 1.25 + u.cacheRead * p.cacheRead + u.output * p.output) / 1e6;
}

export function requestParams(model: string, system: string, schema: Record<string, unknown>, messages: Turn[], effort: Effort, maxTokens: number): Params {
  return {
    model,
    max_tokens: maxTokens,
    // The same text on every call of a worker, so it is cached once it is long enough (512 tokens on these models).
    system: [{ type: "text", text: system, cache_control: { type: "ephemeral" } }],
    messages,
    output_config: { effort, format: { type: "json_schema", schema } },
    // On Sonnet, if the model declines, the API reruns the request on a fallback model in the same call.
    ...(model === SONNET ? { betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" as const } : {}),
  };
}

const usageOf = (m: Message): Usage => ({
  input: m.usage.input_tokens,
  output: m.usage.output_tokens,
  cacheWrite: m.usage.cache_creation_input_tokens ?? 0,
  cacheRead: m.usage.cache_read_input_tokens ?? 0,
});

function read(m: Message, check: (output: unknown) => string[]): { output: unknown; problems: string[] } {
  if (m.stop_reason === "refusal") return { output: null, problems: ["the model declined to answer"] };
  if (m.stop_reason === "max_tokens") return { output: null, problems: ["the answer was cut off at max_tokens"] };
  const text = m.content.find((b): b is Anthropic.Beta.BetaTextBlock => b.type === "text");
  if (!text) return { output: null, problems: ["the answer has no text"] };
  let output: unknown;
  try {
    output = JSON.parse(text.text);
  } catch {
    return { output: null, problems: ["the answer isn't valid JSON"] };
  }
  return { output, problems: check(output) };
}

const feedback = (problems: string[]) =>
  `Fixlog's code checks rejected your answer:\n${problems.map((p) => `- ${p}`).join("\n")}\n\n` +
  "Answer again with the complete corrected JSON. Copy every quote exactly from the input, and use only ids, handles, urls and categories from the input.";

export async function runWorker<W extends WorkerId>(
  create: CreateMessage,
  worker: W,
  input: WorkerInputs[W],
  opts: RunOptions = {},
): Promise<WorkerRun<W>> {
  const task = WORKERS[worker];
  const req = buildRequest(worker, input);
  const model = opts.model ?? task.model;
  const effort = opts.effort ?? "low";
  const maxTokens = opts.maxTokens ?? 8000;
  const question: Turn = { role: "user", content: req.user };
  const attempts: Attempt[] = [];

  const ask = async (m: string, messages: Turn[], e: Effort, tokens: number) => {
    const started = Date.now();
    const msg = await create(requestParams(m, req.system, req.schema, messages, e, tokens));
    const { output, problems } = read(msg, (o) => checkAnswer(worker, input, o as WorkerOutputs[W]));
    const attempt: Attempt = { model: m, servedBy: msg.model, stop: msg.stop_reason, output, problems, usage: usageOf(msg), ms: Date.now() - started };
    attempts.push(attempt);
    return { msg, attempt };
  };
  const done = (a: Attempt): WorkerRun<W> | null => (a.problems.length ? null : { worker, output: a.output as WorkerOutputs[W], attempts });

  // 1. The worker model.
  const first = await ask(model, [question], effort, maxTokens);
  const firstDone = done(first.attempt);
  if (firstDone) return firstDone;

  // 2. One retry. A wrong answer goes back with the problems; a cut-off one is asked again with more room.
  //    A refusal isn't retried on the same model.
  if (opts.retry !== false && first.attempt.stop !== "refusal") {
    const cutOff = first.attempt.output === null;
    const messages: Turn[] = cutOff
      ? [question]
      : [question, { role: "assistant", content: first.msg.content }, { role: "user", content: feedback(first.attempt.problems) }];
    const retried = done((await ask(model, messages, effort, first.attempt.stop === "max_tokens" ? maxTokens * 2 : maxTokens)).attempt);
    if (retried) return retried;
  }

  // 3. The escalation model, in a fresh conversation.
  if (opts.escalate !== false && task.escalateTo !== model) {
    const escalated = done((await ask(task.escalateTo, [question], "medium", maxTokens)).attempt);
    if (escalated) return escalated;
  }
  return { worker, output: null, attempts };
}
