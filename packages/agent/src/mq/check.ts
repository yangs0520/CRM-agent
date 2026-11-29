/**
 * `crm mq-check`: one X2 → X3 round trip from the CRM VM (PRD §3 D18). Connects with the CRM account (TLS with the MQ
 * CA), declares its own exclusive reply queue crm.search.reply.<uuid> (the running g9-crm-sync owns crm.search.reply), publishes the smallest valid X2 - a random draw (`mode: anything`, no T,
 * k 1, origin channel `mq-check`; the contract has no dry-run flag, so AAA answers it like any request) - and reports
 * one of: the AAA worker answered in N ms, it answered with an error code, there is no worker queue for the release
 * (unroutable), or nothing came back within the timeout. No customer data is in the request.
 */
import { randomUUID } from "node:crypto";
import { AAA_BASELINE, AAA_EMBEDDER_BASELINE, SearchRequest, type SearchResponse } from "@crm/contracts";
import { MqError, routingKey, workerQueue, type AmqpSearchClient, type Lane } from "./client.js";

export const MQ_CHECK_CHANNEL = "mq-check";

/** The X2 of a round-trip check: a random draw of one lot, no T chunk, no customer. */
export function pingRequest(releaseId: string, lane: Lane, timeoutMs: number, now: Date = new Date()): SearchRequest {
  const id = randomUUID();
  return SearchRequest.parse({
    request_id: id,
    release_id: releaseId,
    codebook: AAA_BASELINE.codebook,
    embedder: { model: AAA_EMBEDDER_BASELINE.model_id, runtime: "none", prefix: "query: ", projection: "mrl256-l2", fingerprint: "none" },
    origin: { system: "crm-agent", customer_id: MQ_CHECK_CHANNEL, inquiry_id: `mq-check-${id}`, channel: MQ_CHECK_CHANNEL },
    mode: "anything",
    anything: { basis: "random", seed: MQ_CHECK_CHANNEL, per_group: 1 },
    deadline: { lane, expires_at: new Date(now.getTime() + timeoutMs).toISOString() },
    filters: {},
    params: { k: 1, kmin: 1 },
    return: { path: false, block_scores: false, comparables: false },
  });
}

export type MqCheckOutcome = "answered" | "aaa_error" | "no_worker" | "timeout" | "connect_failed" | "failed";

export interface MqCheckResult {
  outcome: MqCheckOutcome;
  release: string;
  lane: Lane;
  routing_key: string;
  queue: string;
  ms: number | null;
  results: number | null;
  encoder_version: string | null;
  message: string;
}

/** Connects (one attempt), sends the ping and waits for the answer; never throws. */
export async function runMqCheck(client: AmqpSearchClient, opts: { release: string; lane?: Lane; now?: () => number }): Promise<MqCheckResult> {
  const lane = opts.lane ?? "interactive";
  const now = opts.now ?? Date.now;
  const base = { release: opts.release, lane, routing_key: routingKey(opts.release, lane), queue: workerQueue(opts.release, lane), ms: null, results: null, encoder_version: null };
  try {
    await client.connect();
  } catch (err) {
    return { ...base, outcome: "connect_failed", message: err instanceof MqError ? err.message : String((err as Error).message ?? err) };
  }
  const started = now();
  try {
    const r: SearchResponse = await client.search(pingRequest(opts.release, lane, client.timeoutMs, new Date(started)));
    const ms = now() - started;
    return { ...base, outcome: "answered", ms, results: r.results.length, encoder_version: r.encoder_version, message: `AAA worker 가 ${ms} ms 에 답했습니다 (결과 ${r.results.length}대 · ${r.encoder_version} · release ${r.release_id})` };
  } catch (err) {
    const ms = now() - started;
    if (!(err instanceof MqError)) return { ...base, outcome: "failed", ms, message: `검사 실패 (${(err as Error).name || "Error"})` };
    switch (err.code) {
      case "AAA_ERROR":
        return { ...base, outcome: "aaa_error", ms, message: `AAA worker 가 ${ms} ms 에 오류로 답했습니다 — ${err.message}` };
      case "NO_ROUTE":
        return { ...base, outcome: "no_worker", ms, message: `AAA worker 없음 — ${err.message}` };
      case "TIMEOUT":
        return { ...base, outcome: "timeout", ms, message: `큐로는 보냈지만 답이 없습니다 — ${err.message} (worker 가 멈췄거나 큐를 소비하지 않음)` };
      default:
        return { ...base, outcome: "failed", ms, message: err.message };
    }
  }
}
