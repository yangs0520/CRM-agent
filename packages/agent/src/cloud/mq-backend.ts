/**
 * The live search backend of the cloud CRM (PRD §3 D18): METHOD 3 as a dry run - nothing stored, nothing sent - with
 * X2 → X3 over RabbitMQ (mq/client.ts) and, when CRM_X5_URL is set, X5 lot lookups over the VPC (x5/client.ts).
 *
 * Order of backends for a search (cloud/inquiries.ts):
 *   1. mq        when CRM_AMQP_URL is set, the client is connected and the breaker is closed
 *   2. aaa-norm  AAA's daily norm/ export (CRM_AAA_NORM_BUCKET) - also whenever the MQ search fails
 *   3. none      the parsed inquiry and the X2 it would send
 *
 * A circuit breaker keeps a dead worker from adding the 20 s timeout to every inquiry: after a failure that says AAA
 * cannot answer (no connection, no worker queue, timeout, refused, malformed reply) MQ is skipped for 60 s, doubling
 * with each further failure up to 10 minutes; one success closes it. An AAA error reply (the worker answered) only
 * sends that one search to the fallback - except UNAVAILABLE, which rests MQ like a missing answer.
 *
 * The 출품 창 (kit 0.12.10, owner 2026-10-26 "특정 날짜 미입력시 탐색 결과 값 반환 불가"): every search here is a live
 * one (X2 `filters.listing`, AAA_SEARCH_CONTRACT §8.3). A collector before §8 ignores the window and sends no 출품 상태
 * or 예측 시세 - its lots still to come could never be offered (적용 가격 없음) - so an answer with results none of which
 * carries `price.listing_state` is not used (NO_LISTING_WINDOW, the search goes to the fallback like a failed one, the
 * breaker untouched) and searches skip MQ for the rest of that KST hour (`windowUnavailable`); the first answer of the
 * next hour tries again, so a collector that gains §8 is used again by itself.
 *
 * An empty answer (kit 0.12.12, owner 2026-10-27 "여전히 날짜 미입력 조회시 조회 안됨"): a collector before §8 picks its
 * candidates by T over its whole ledger and applies the scope after, so the stand-in hash T usually leaves none in scope -
 * 0 results, which 0.12.10 took as the answer (and never reached norm/). Until an answer with 출품 상태 has been seen
 * (`windowSeen` - the collector has §8; an answer with results and none resets it), an empty answer is not used either when
 * norm/ is there to search instead (`emptyFallback`): the search goes to norm/ and MQ is skipped for the rest of that KST
 * hour, as above (the inquiry list would otherwise ask AAA again on every sync - an answer not used is not cached). Once
 * an answer with 출품 상태 has been seen, an empty answer is an answer.
 */
import { AAA_BASELINE, type AgentConfig, type Customer, type Inquiry, type SearchResponse } from "@crm/contracts";
import { SidecarEmbedderClient, type EmbedderClient } from "@crm/encoding";
import { AmqpSearchClient, amqpConnector, MqError, type AmqpConnector, type MqErrorCode, type MqStatus } from "../mq/client.js";
import { ReleaseAwareEmbedder, ReleaseTracker, RELEASE_ID_RE } from "../mq/release.js";
import { RoundTracker, type RoundSummary } from "../mq/rounds.js";
import { amqpSettingsFromEnv, describeAmqp, MqConfigError, mqTimeoutMs } from "../mq/settings.js";
import { STANDIN_FINGERPRINT, STANDIN_T_LABEL, TrialEmbedder } from "../trial/standin.js";
import { a0Excluded, searchHitRows } from "../trial/hits.js";
import type { LotRecord, LotSource, SearchClient } from "../v6/ports.js";
import { target } from "../v6/targeting.js";
import { dryRunContext, type AaaRun } from "./aaa-norm.js";

/** Failures that say the AAA side cannot answer now: they open the breaker. */
const BREAKER_CODES: ReadonlySet<MqErrorCode> = new Set(["NOT_CONNECTED", "DISCONNECTED", "TIMEOUT", "NO_ROUTE", "NACKED", "MALFORMED_REPLY", "ACCESS_REFUSED", "REPLY_QUEUE_MISSING", "CLOSED"]);
export const BREAKER_BASE_MS = 60_000;
export const BREAKER_MAX_MS = 600_000;

/** What the MQ backend needs from the client: search plus its status (AmqpSearchClient, or a fake in tests). */
export interface LiveSearchClient extends SearchClient {
  status(): MqStatus;
}

export interface MqBackendOptions {
  client: LiveSearchClient;
  /** T for the X2 (sidecar or stand-in) with the active release (mq/release.ts ReleaseAwareEmbedder). */
  embedder: EmbedderClient;
  /** What made the T, for the screen ("임베더 사이드카" / the stand-in label). */
  tLabel: string;
  /** X5 (CRM_X5_URL); null = no lot lookup - the CRM ranks on the X3 values alone. */
  lots?: LotSource | null;
  /** 경매 개시 · 종료 from vector.control (the client fills it); the 출품 창 and the screen read it. */
  rounds?: RoundTracker | null;
  /** norm/ is there to search instead: an empty answer before any answer with 출품 상태 goes to it (kit 0.12.12). */
  emptyFallback?: boolean;
  breakerBaseMs?: number;
  now?: () => number;
  log?: (line: string) => void;
}

export interface MqRun {
  run: AaaRun;
  release: string;
  codebook: string;
  encoder: string;
  /** X5 records of the hits (auction date for the screen); empty without X5. */
  lots: ReadonlyMap<string, LotRecord>;
  /** X5 was asked but failed - the search went on without it. */
  x5_error: string | null;
}

/** Why a search over the 출품 창 does not go to AAA (Korean, for the search note and the screen). */
export const NO_LISTING_WINDOW_TEXT = "AAA 검색이 아직 출품 창을 지원하지 않습니다 (출품 상태 · 예측 시세 없음 — AAA_SEARCH_CONTRACT §8)";
/** Why an empty answer is searched again on norm/ (kit 0.12.12 - see the header). */
export const NO_LISTING_WINDOW_EMPTY_TEXT = "AAA 검색이 0대를 답했습니다 — 출품 창(AAA_SEARCH_CONTRACT §8)을 지원하는 답을 아직 받지 못해 norm/ 에서 다시 찾음";
/** Whether a fallback's reason is the 출품 창 (not a failure of MQ). */
export const isNoListingWindow = (why: string): boolean => why === NO_LISTING_WINDOW_TEXT || why === NO_LISTING_WINDOW_EMPTY_TEXT;

/** The start of the next KST hour after `ms`. */
const nextKstHour = (ms: number): number => (Math.floor((ms + 9 * 3_600_000) / 3_600_000) + 1) * 3_600_000 - 9 * 3_600_000;

/** Status for inquiries.json and `g9crm status`. */
export interface CloudMqStatus extends MqStatus {
  breaker_open_until: string | null;
  /** While set, searches over the 출품 창 skip MQ: AAA's last answer had no 출품 상태 (a collector before §8). */
  no_window_until: string | null;
  consecutive_failures: number;
  t_label: string;
  x5: boolean;
  /** Rounds of today and later as AUTO AUCTION ANALYSIS last announced them (empty before its 1.2). */
  rounds: RoundSummary[];
}

export class MqBackend {
  private failures = 0;
  private openUntil = 0;
  private noWindowUntil = 0;
  /** An answer carried 출품 상태 (the collector has §8): its empty answers are answers (see the header). */
  private windowSeen = false;
  private lastFailure: string | null = null;
  private readonly now: () => number;
  private readonly log: (line: string) => void;

  constructor(readonly opts: MqBackendOptions) {
    this.now = opts.now ?? Date.now;
    this.log = opts.log ?? ((line) => console.error(line));
  }

  /** The release X2 goes to now (for cache keys). */
  release(): string {
    return this.opts.client.status().release?.release_id ?? "-";
  }

  /** Why MQ is skipped right now (Korean), or null when a search may go over MQ. */
  unavailable(): string | null {
    const s = this.opts.client.status();
    if (s.state !== "connected") return `MQ 연결 안 됨 (${s.state})${s.last_error ? ` — ${s.last_error}` : ""}`;
    // no countdown in the text: inquiries.json is uploaded only when it changes
    if (this.now() < this.openUntil) return `MQ 검색 잠시 쉼 (실패 뒤 다시 시도 대기) — 최근 실패: ${this.lastFailure ?? "?"}`;
    return null;
  }

  /** Why a search over the 출품 창 skips MQ right now: AAA's last answer had no 출품 상태 (see the header) - or null. */
  windowUnavailable(): string | null {
    return this.now() < this.noWindowUntil ? NO_LISTING_WINDOW_TEXT : null;
  }

  status(): CloudMqStatus {
    return {
      ...this.opts.client.status(),
      breaker_open_until: this.now() < this.openUntil ? new Date(this.openUntil).toISOString() : null,
      no_window_until: this.now() < this.noWindowUntil ? new Date(this.noWindowUntil).toISOString() : null,
      consecutive_failures: this.failures,
      t_label: this.opts.tLabel,
      x5: !!this.opts.lots,
      rounds: this.opts.rounds?.list() ?? [],
    };
  }

  private failed(err: unknown): void {
    // AAA answering UNAVAILABLE says the same as no answer: its search cannot run now
    if (!(err instanceof MqError) || !(BREAKER_CODES.has(err.code) || (err.code === "AAA_ERROR" && err.aaa?.code === "UNAVAILABLE"))) return;
    this.failures += 1;
    this.lastFailure = err.message;
    const base = this.opts.breakerBaseMs ?? BREAKER_BASE_MS;
    const wait = Math.min(base * 2 ** (this.failures - 1), Math.max(base, BREAKER_MAX_MS));
    this.openUntil = this.now() + wait;
    this.log(`mq breaker open seconds=${Math.round(wait / 1000)} code=${err.code} failures=${this.failures}`);
  }

  /**
   * METHOD 3 as a dry run over MQ: `target` with only this customer and no profile; the X2 asks for the 4.1 trace.
   * Throws the MqError (after recording it in the breaker) so the caller falls back.
   */
  async run(inquiry: Inquiry, customer: Customer, now: string, cfg: AgentConfig): Promise<MqRun> {
    let response: SearchResponse | null = null;
    const search: SearchClient = {
      search: async (req) => (response = await this.opts.client.search({ ...req, return: { ...req.return, process_trace: true } })),
    };
    const fetched = new Map<string, LotRecord>();
    let x5Error: string | null = null;
    const x5 = this.opts.lots;
    const lots: LotSource | undefined = x5
      ? {
          getLots: async (releaseId, keys) => {
            try {
              const got = await x5.getLots(releaseId, keys);
              for (const l of got) fetched.set(l.lot_key, l);
              return got;
            } catch (err) {
              // X5 only refines the ranking (profile rerank, auction date): the search goes on without it
              x5Error = (err as Error).message || "X5 조회 실패";
              this.log(`x5 lookup failed error=${(err as Error).name || "Error"}`);
              return [];
            }
          },
        }
      : undefined;
    try {
      const rounds = this.opts.rounds ?? null;
      // a live search: the 출품 창 at `now` (PRD §3 D19)
      const listingClock = { rounds: rounds ? (k: string) => rounds.lookup(k) : null };
      const result = await target(inquiry, dryRunContext(customer), { search, embedder: this.opts.embedder, ...(lots ? { lots } : {}), listingClock }, now, cfg);
      const r = response as SearchResponse | null;
      if (!r) throw new MqError("MALFORMED_REPLY", "검색 답이 없습니다");
      this.failures = 0;
      this.openUntil = 0;
      // a collector before §8: the window it was asked for is not in its answer (see the header)
      if (r.results.length && !r.results.some((x) => x.price.listing_state != null)) {
        this.windowSeen = false;
        this.noWindowUntil = nextKstHour(this.now());
        this.log("mq search no-listing-window results=" + r.results.length);
        throw new MqError("NO_LISTING_WINDOW", NO_LISTING_WINDOW_TEXT);
      }
      if (r.results.length) this.windowSeen = true;
      else if (!this.windowSeen && this.opts.emptyFallback) {
        this.noWindowUntil = nextKstHour(this.now());
        this.log("mq search empty-before-window results=0");
        throw new MqError("NO_LISTING_WINDOW", NO_LISTING_WINDOW_EMPTY_TEXT);
      }
      return {
        run: { result, hits: searchHitRows(r.results, result), results: r.results, process: r.diagnostics.process ?? null, a0: a0Excluded(r.diagnostics) },
        release: r.release_id,
        codebook: r.codebook.version,
        encoder: r.encoder_version,
        lots: fetched,
        x5_error: x5Error,
      };
    } catch (err) {
      this.failed(err);
      throw err;
    }
  }
}

// ------------------------------------------------------------------ from the environment (crm cloud-sync)

export interface MqFromEnv {
  backend: MqBackend;
  client: AmqpSearchClient;
  target: string;
}

/**
 * The MQ backend of `crm cloud-sync` from CRM_AMQP_URL · CRM_AMQP_CA (null when CRM_AMQP_URL is not set): the client
 * (not yet started), the release tracker (default CRM_RELEASE_ID, else the AAA baseline) and the embedder - the
 * sidecar at CRM_EMBEDDER_URL when set, else the stand-in hash T, labelled as such on every result.
 */
export function mqBackendFromEnv(env: NodeJS.ProcessEnv, opts: { lots?: LotSource | null; log?: (line: string) => void; connector?: AmqpConnector; privateReply?: boolean; emptyFallback?: boolean } = {}): MqFromEnv | null {
  const settings = amqpSettingsFromEnv(env);
  if (!settings) return null;
  const release = (env.CRM_RELEASE_ID ?? "").trim() || AAA_BASELINE.release_id;
  if (!RELEASE_ID_RE.test(release)) throw new MqConfigError(`CRM_RELEASE_ID 가 release 이름 형식이 아닙니다: ${JSON.stringify(release)}`);
  const tracker = new ReleaseTracker(release);
  const rounds = new RoundTracker();
  const target = describeAmqp(settings);
  const client = new AmqpSearchClient({
    connector: opts.connector ?? amqpConnector(settings),
    target,
    tracker,
    rounds,
    timeoutMs: mqTimeoutMs(env),
    ...(opts.privateReply ? { privateReply: true } : {}),
    ...(opts.log ? { log: opts.log } : {}),
  });
  const sidecar = (env.CRM_EMBEDDER_URL ?? "").trim();
  const inner: EmbedderClient = sidecar
    ? new SidecarEmbedderClient(sidecar)
    : new TrialEmbedder({ release_id: release, embedder_fingerprint: STANDIN_FINGERPRINT, space_id: AAA_BASELINE.codebook.space_id, codebook_version: AAA_BASELINE.codebook.version, encoder_version: AAA_BASELINE.encoder_version });
  const tLabel = sidecar ? "임베더 사이드카 (질의 T)" : `${STANDIN_T_LABEL} — 임베더 사이드카 없음, 순위는 참고만`;
  const backend = new MqBackend({ client, embedder: new ReleaseAwareEmbedder(inner, tracker), tLabel, lots: opts.lots ?? null, rounds, emptyFallback: !!opts.emptyFallback, ...(opts.log ? { log: opts.log } : {}) });
  return { backend, client, target };
}
