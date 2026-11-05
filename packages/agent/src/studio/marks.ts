/**
 * AAA inquiry marking and per-customer tracking (kit 0.12.5, collector v7.12.21 AAA_MARK_TRACK.md - owner 2026-10-24):
 *
 *   set     the cars of an inquiry go to the collector as mark.set over MQ /studio - automatically when a vehicle
 *           proposal (차량 제시) of the inquiry to its customer is approved (autoMarkApproved: decisions after migration
 *           018_marks), or ticked in the screen's 문의·검색 results (MARK_SET through the bridge). Only lots of the
 *           collector's own shape go (MARK_LOT_KEY_RE - one it refuses would make the whole request bad-ref)
 *   clear   mark.clear {inquiryId}: when the customer's deals have all ended after the marks were made (clearEndedDeals -
 *           done / cancelled, none open or on hold) or with the screen's [추적 끝] (MARK_CLEAR). The collector ends a car
 *           by itself after 14 days without a relisting (an EXPIRED event)
 *   list    mark.list {inquiryId} ([추적 새로 고침], MARK_LIST): the collector's marks now, as mark.state
 *   answers mark.result · mark.state · track.event from crm.studio (WebDraftFlow.handle routes them here) move the car
 *           rows and store the events (storage/marks.ts)
 *   resend  every studio pass: a request the broker has not confirmed goes after a minute, one confirmed without an
 *           answer (or a set or a clear answered internal) again after 30 minutes and then every 6 hours for 2 days -
 *           a collector installed late answers then (the same request id - the collector answers a set or a clear it
 *           has done with the same answer, and does one it answered internal again). A clear never goes after a
 *           newer set of its inquiry went (it would end that set's cars too): a set sends its inquiry's unsent clears
 *           first, and every send is checked again under the inquiry's lock (pg_advisory_xact_lock - the bridge in
 *           g9-crm-sync and the studio service both send): a set a newer clear superseded or a clear after which a
 *           newer set went is not sent (MARK_SUPERSEDED). A publish the broker refuses (an MQ VM before kit 0.12.5 -
 *           no topic permission or binding) holds the passes' sending for 10 minutes: a refused publish closes the
 *           channel, and so the connection the other flows use
 *
 * customerRef is the CRM customer id and inquiryId the CRM inquiry id (never names or contacts); no note goes; `by` is
 * the actor cut to 40 characters. Log lines carry the request id's first 12 hex digits, counts and codes - never an
 * inquiry id, a customer id, a VIS, a lot key or a price.
 */
import { createHash } from "node:crypto";
import { VIS_RE } from "@crm/contracts";
import type { Db } from "../storage/db.js";
import { MarkRepository, type MarkRequestKind, type MarkRequestRow, type MarkRequestSource, type MarkRequestVehicle, type MarkTransportMode } from "../storage/marks.js";
import type { EventOutcome } from "../storage/web-drafts.js";
import { MqError } from "../mq/client.js";
import { shortRequestId } from "./client.js";
import { COUNTRY_RE, isMarkLotKey, MARK_REF_RE, MARK_SET_MAX, markClearBody, markListBody, markSetBody, STUDIO_REQUEST_ID_RE, type MarkInbound, type MarkStatus, type StudioType } from "./contract.js";
import type { StudioPublisher } from "./flow.js";
import { parseMarkTransportMode, resolveMarkTransportModeFromEnv, type CrmMarkLedgerAdapter } from "./marks-ledger.js";

export class MarkInputError extends Error {
  override name = "MarkInputError";
}

/** Marks cannot be asked for: no MQ /studio settings on this VM (CRM_STUDIO_ENABLED=0 says its own STUDIO_OFF_TEXT). */
export const MARKS_OFF_TEXT = "MQ(/studio) 접속 정보가 없어 AAA 추적을 요청할 수 없습니다 — Cloud Shell 에서 bootstrap.sh 를 다시 실행하세요";
/** Marks cannot be asked for in ledger mode when no ledger adapter is configured. */
export const MARKS_LEDGER_OFF_TEXT = "원장(LEDGER) 어댑터가 설정되지 않아 AAA 추적을 요청할 수 없습니다";
/** None of the cars has a lot the collector can take. */
export const MARK_NO_LOTS = "추적할 수 있는 출품이 없습니다 — 수집기 출품 키가 없는 차량입니다";
/** A request the broker has not confirmed goes again after this long (the screen that made it may still be sending). */
export const MARK_RESEND_MS = 60_000;
/** A confirmed request without an answer (or answered internal) goes again after this long, */
export const MARK_ANSWER_WAIT_MS = 30 * 60_000;
/** then every this long, */
export const MARK_ANSWER_AGAIN_MS = 6 * 60 * 60_000;
/** while the request is younger than this (then the screen's own buttons). */
export const MARK_RESEND_FOR_MS = 2 * 24 * 60 * 60_000;
/** After a publish the broker refused (MQ VM before 0.12.5), the passes send nothing for this long. */
export const MARK_HOLD_MS = 10 * 60_000;
/** A request not sent because a newer one of its inquiry came first (a clear after a newer set, a set before a newer clear). */
export const MARK_SUPERSEDED = "더 나중의 요청이 먼저 가서 보내지 않았습니다 (추적 끝 · 추적 시작의 차례)";
/** The automatic passes (proposals approved, deals ended) take this many each time. */
export const MARK_PASS_LIMIT = 20;
/** `by` of the automatic requests. */
export const DISPATCH_BY = "dispatch-approval";
export const DEAL_END_BY = "deal-end";

const TYPE_OF: Readonly<Record<MarkRequestKind, StudioType>> = { set: "mark.set", clear: "mark.clear", list: "mark.list" };
const errText = (err: unknown): string => (err instanceof Error ? err.message : String(err)).slice(0, 200);
/** The first 32 hex digits of sha256(text): a request id derived from what it is for (idempotent). */
export const markRequestId = (text: string): string => createHash("sha256").update(text).digest("hex").slice(0, 32);
/** The actor as mark.set's `by`: 40 characters at most. */
const by40 = (by: string): string => [...by.trim()].slice(0, 40).join("").trim();

export interface MarkFlowOptions {
  /** null = MQ is not configured (or sending is switched off): requests cannot be made in mq/dual mode. */
  publisher: StudioPublisher | null;
  /** Why there is no publisher, in Korean, when it is not "no MQ settings" (CRM_STUDIO_ENABLED=0). */
  publisherOff?: string | null;
  /** P4-3 shared ledger adapter (`CRM_MARK_TRANSPORT=mq|dual|ledger`, default `mq`). */
  ledger?: CrmMarkLedgerAdapter | null;
  /** Explicit transport override; defaults to `ledger?.transport ?? parseMarkTransportMode(process.env.CRM_MARK_TRANSPORT)`. */
  transport?: MarkTransportMode;
  now?: () => Date;
  log?: (line: string) => void;
}

export interface MarkRequestResult {
  row: MarkRequestRow;
  /** The request was confirmed by the broker (now or before). */
  sent: boolean;
  /** Why not (Korean, no secret). */
  error: string | null;
}

interface RequestInput {
  requestId: string;
  screenRequest?: string | null;
  inquiryId: string;
  customerId: string;
  by: string;
}

export class MarkFlow {
  readonly marks: MarkRepository;
  readonly transport: MarkTransportMode;
  private readonly now: () => Date;
  private readonly log: (line: string) => void;
  /** The passes' sending is held until this time (ms) after a refused publish; why. */
  private holdUntil = 0;
  private holdReason: string | null = null;

  constructor(
    readonly db: Db,
    private readonly opts: MarkFlowOptions,
  ) {
    this.marks = new MarkRepository(db);
    this.now = opts.now ?? (() => new Date());
    this.log = opts.log ?? ((line) => console.log(line));
    this.transport =
      opts.transport !== undefined
        ? parseMarkTransportMode(opts.transport)
        : opts.ledger?.transport ?? resolveMarkTransportModeFromEnv(process.env.CRM_MARK_TRANSPORT, this.log);
    if (opts.ledger && this.transport !== "mq" && opts.ledger.transport !== this.transport) {
      throw new RangeError(`MarkFlow transport ("${this.transport}") must match CrmMarkLedgerAdapter.transport ("${opts.ledger.transport}")`);
    }
    if (this.transport === "ledger" && !opts.ledger) {
      this.log("studio mark-transport mode=ledger configured without CrmMarkLedgerAdapter; AAA mark requests remain off until PN-18 NATS wiring");
    } else if (this.transport === "dual" && !opts.ledger) {
      this.log("studio mark-transport mode=dual configured without CrmMarkLedgerAdapter; running MQ primary only");
    }
  }

  get canRequest(): boolean {
    return this.transport === "ledger" ? !!this.opts.ledger : !!this.opts.publisher;
  }

  /** Why marks cannot be asked for (Korean), or null when they can. */
  get requestOffText(): string | null {
    if (this.transport === "ledger") {
      return this.opts.ledger ? null : this.opts.publisherOff ?? MARKS_LEDGER_OFF_TEXT;
    }
    return this.opts.publisher ? null : this.opts.publisherOff ?? MARKS_OFF_TEXT;
  }

  /** The passes' sending is held (a publish the broker refused less than 10 minutes ago): until when and why; else null. */
  get hold(): { until: string; reason: string } | null {
    return this.holdReason !== null && this.now().getTime() < this.holdUntil ? { until: new Date(this.holdUntil).toISOString(), reason: this.holdReason } : null;
  }

  /**
   * mark.set of an inquiry's cars. Idempotent by requestId: an existing request is returned as it is, one the broker
   * never confirmed is sent again. Lots not of the collector's shape are left out (`skipped`, a lot over 200 too);
   * none left is a MarkInputError. The request row and the cars (requested - an active car stays as it is) are written
   * first, then mark.set goes (customerRef = the customer id, `by` = the actor cut to 40 characters).
   */
  async set(p: RequestInput & { source: "dispatch" | "screen"; dispatchId?: string | null; country: string | null; vehicles: ReadonlyArray<{ lot_key: string; vis: string | null }> }): Promise<MarkRequestResult & { skipped: number }> {
    if (!this.canRequest) throw new MarkInputError(this.requestOffText!);
    const by = this.check(p);
    const country = p.country === null ? null : p.country.trim().toUpperCase();
    if (country !== null && !COUNTRY_RE.test(country)) throw new MarkInputError("국가는 ISO 3166-1 두 글자입니다 (예: KZ)");
    // the cars the collector takes: its own lot shape, each lot once, 200 at most
    const seen = new Set<string>();
    const kept: MarkRequestVehicle[] = [];
    let skipped = 0;
    for (const v of p.vehicles) {
      if (seen.has(v.lot_key)) continue;
      seen.add(v.lot_key);
      if (!isMarkLotKey(v.lot_key) || kept.length >= MARK_SET_MAX) skipped += 1;
      else kept.push({ lot_key: v.lot_key, vis: typeof v.vis === "string" && VIS_RE.test(v.vis) ? v.vis : null });
    }
    if (!kept.length) throw new MarkInputError(MARK_NO_LOTS);
    const r = await this.request("set", p.source, { ...p, by }, { dispatch_id: p.dispatchId ?? null, country, vehicles: kept });
    return { ...r, skipped };
  }

  /** mark.clear {inquiryId}: the screen's [추적 끝] or the customer's deal end. Idempotent by requestId like set. */
  async clear(p: RequestInput & { source: "screen" | "deal_end" }): Promise<MarkRequestResult> {
    if (!this.canRequest) throw new MarkInputError(this.requestOffText!);
    return this.request("clear", p.source, { ...p, by: this.check(p) });
  }

  /** mark.list {inquiryId}: the screen's [추적 새로 고침] - the collector answers mark.state (or zero-RPC sync in ledger mode). */
  async list(p: RequestInput): Promise<MarkRequestResult> {
    if (!this.canRequest) throw new MarkInputError(this.requestOffText!);
    return this.request("list", "screen", { ...p, by: this.check(p) });
  }

  /** The ids and the actor as the request row keeps them; the trimmed actor. */
  private check(p: RequestInput & { dispatchId?: string | null }): string {
    if (!STUDIO_REQUEST_ID_RE.test(p.requestId)) throw new RangeError("requestId must be 32 lowercase hex digits");
    if (!MARK_REF_RE.test(p.inquiryId)) throw new MarkInputError("문의 번호가 추적 요청 모양이 아닙니다 (영문 · 숫자 · . _ : - 로 64자까지)");
    if (!MARK_REF_RE.test(p.customerId)) throw new MarkInputError("고객 번호가 추적 요청 모양이 아닙니다 (영문 · 숫자 · . _ : - 로 64자까지)");
    if ((p.screenRequest && p.screenRequest.length > 200) || (p.dispatchId && p.dispatchId.length > 200)) throw new MarkInputError("요청 값이 잘못되었습니다");
    const by = p.by.trim();
    if (!by || [...by].length > 80) throw new MarkInputError("요청자 이름을 넣으세요 (80자까지)");
    return by;
  }

  /** Write the request (once) and send it; an existing one is returned, sent again when the broker never confirmed it. */
  private async request(
    kind: MarkRequestKind,
    source: MarkRequestSource,
    p: RequestInput,
    set: { dispatch_id: string | null; country: string | null; vehicles: MarkRequestVehicle[] } = { dispatch_id: null, country: null, vehicles: [] },
  ): Promise<MarkRequestResult> {
    const { row, created } = await this.marks.createRequest({
      request_id: p.requestId,
      kind,
      source,
      screen_request: p.screenRequest ?? null,
      dispatch_id: set.dispatch_id,
      inquiry_id: p.inquiryId,
      customer_id: p.customerId,
      country: set.country,
      vehicles: set.vehicles,
      requested_by: p.by,
      at: this.now().toISOString(),
    });
    // a request made before: as it is once confirmed (or one that is never sent)
    if (!created && (row.sent_at !== null || row.error !== null || (row.kind === "set" && !row.vehicles.length))) {
      return { row, sent: row.sent_at !== null, error: row.sent_at !== null ? null : row.send_error };
    }
    // a set goes after its inquiry's clears that have not gone (a clear after it would end its cars too)
    if (row.kind === "set") {
      for (const c of await this.marks.unsentClears(row.inquiry_id, row.created_at)) {
        const e = await this.send(c, false);
        if (e !== null && e !== MARK_SUPERSEDED) {
          await this.marks.markSendError(row.request_id, e);
          return { row: (await this.marks.getRequest(row.request_id)) ?? row, sent: false, error: e };
        }
      }
    }
    const error = this.transport === "ledger" ? await this.sendLedger(row) : await this.send(row, false);
    if (this.transport === "dual" && error === null && this.opts.ledger) {
      // Non-blocking fire-and-forget shadow with 2s timeout so slow fabric never delays primary MQ requests
      this.fireShadowDual(row);
    }
    return { row: (await this.marks.getRequest(row.request_id)) ?? row, sent: error === null, error };
  }

  private fireShadowDual(row: MarkRequestRow): void {
    const timeout = new Promise<never>((_, reject) => {
      const t = setTimeout(() => reject(new Error("ShadowTimeout")), 2_000);
      t.unref?.();
    });
    void Promise.race([this.shadowSubmitDual(row), timeout]).catch((err) => {
      this.log(`studio ${TYPE_OF[row.kind]} dual-ledger-warn request=${shortRequestId(row.request_id)} error=${(err as Error).name || "Error"}`);
    });
  }

  private fireShadowSyncDual(): void {
    const ledger = this.opts.ledger;
    if (!ledger) return;
    const timeout = new Promise<never>((_, reject) => {
      const t = setTimeout(() => reject(new Error("ShadowSyncTimeout")), 5_000);
      t.unref?.();
    });
    void Promise.race([
      ledger.syncFromFabric(this.now().toISOString()).then((applied) => {
        if (applied > 0) {
          this.log(`studio dual-ledger-sync applied=${applied} quarantined=${ledger.quarantinedCount}`);
        }
      }),
      timeout,
    ]).catch((err) => {
      this.log(`studio dual-ledger-sync-warn error=${(err as Error).name || "Error"}`);
    });
  }

  private async shadowSubmitDual(row: MarkRequestRow): Promise<void> {
    if (row.kind === "list") {
      await this.opts.ledger!.syncFromFabric(this.now().toISOString());
      return;
    }
    await this.opts.ledger!.submitRequest({
      requestId: row.request_id,
      kind: row.kind,
      source: row.source,
      inquiryId: row.inquiry_id,
      customerId: row.customer_id,
      country: row.country,
      vehicles: row.vehicles,
      by: row.requested_by,
      orderAt: new Date(row.created_at),
      at: new Date(row.created_at),
    });
    this.log(`studio ${TYPE_OF[row.kind]} dual-ledger-submitted request=${shortRequestId(row.request_id)} source=${row.source}`);
  }

  private async sendLedger(row: MarkRequestRow): Promise<string | null> {
    if (!this.opts.ledger) return MARKS_LEDGER_OFF_TEXT;
    if (row.kind === "list") {
      try {
        const applied = await this.opts.ledger.syncFromFabric(this.now().toISOString());
        const nowIso = this.now().toISOString();
        await this.db.query(
          `UPDATE crm_mark_requests
              SET transport = 'ledger',
                  decision_state = 'done',
                  sent_at = coalesce(sent_at, $2::timestamptz),
                  send_error = NULL,
                  answered_at = coalesce(answered_at, $2::timestamptz)
            WHERE request_id = $1`,
          [row.request_id, nowIso],
        );
        this.log(`studio mark.list ledger-sync request=${shortRequestId(row.request_id)} applied=${applied}`);
        return null;
      } catch (err) {
        const e = errText(err);
        await this.marks.markSendError(row.request_id, e);
        return e;
      }
    }

    const superseded = await this.db.transaction(async (tx) => {
      await tx.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`crm-mark:${row.inquiry_id}`]);
      if (await this.marks.superseded(row, tx)) {
        await this.marks.markSendError(row.request_id, MARK_SUPERSEDED, tx);
        return true;
      }
      return false;
    });
    if (superseded) {
      this.log(`studio ${TYPE_OF[row.kind]} superseded request=${shortRequestId(row.request_id)} source=${row.source}`);
      return MARK_SUPERSEDED;
    }

    try {
      await this.opts.ledger.submitRequest({
        requestId: row.request_id,
        kind: row.kind,
        source: row.source,
        inquiryId: row.inquiry_id,
        customerId: row.customer_id,
        country: row.country,
        vehicles: row.vehicles,
        by: row.requested_by,
        orderAt: new Date(row.created_at),
        at: new Date(row.created_at),
      });
      this.log(`studio ${TYPE_OF[row.kind]} ledger-submitted request=${shortRequestId(row.request_id)} source=${row.source}${row.kind === "set" ? ` vehicles=${row.vehicles.length}` : ""}`);
      return null;
    } catch (err) {
      const e = errText(err);
      await this.marks.markSendError(row.request_id, e);
      return e;
    }
  }

  /**
   * The request's message (again with `resend`), under the inquiry's lock - checked again there: a newer request of the
   * inquiry that came first (another process may have sent it since this one was listed) keeps it back (MARK_SUPERSEDED).
   * Null when the broker confirmed it, else why not (kept on the row the first time).
   */
  private async send(row: MarkRequestRow, resend: boolean): Promise<string | null> {
    return this.db.transaction(async (tx) => {
      await tx.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`crm-mark:${row.inquiry_id}`]);
      if (await this.marks.superseded(row, tx)) {
        if (!resend) await this.marks.markSendError(row.request_id, MARK_SUPERSEDED, tx);
        this.log(`studio ${TYPE_OF[row.kind]} superseded request=${shortRequestId(row.request_id)} source=${row.source}`);
        return MARK_SUPERSEDED;
      }
      try {
        const at = this.now();
        const body =
          row.kind === "set"
            ? markSetBody(row.request_id, { inquiryId: row.inquiry_id, customerRef: row.customer_id, country: row.country, by: by40(row.requested_by), vehicles: row.vehicles }, at)
            : row.kind === "clear"
              ? markClearBody(row.request_id, { inquiryId: row.inquiry_id }, at)
              : markListBody(row.request_id, { inquiryId: row.inquiry_id }, at);
        await this.opts.publisher!.publish(TYPE_OF[row.kind], row.request_id, body);
        this.holdReason = null;
        if (resend) await this.marks.markResent(row.request_id, this.now().toISOString(), tx);
        else await this.marks.markSent(row.request_id, this.now().toISOString(), tx);
        this.log(`studio ${TYPE_OF[row.kind]} ${resend ? "resent" : "sent"} request=${shortRequestId(row.request_id)} source=${row.source}${row.kind === "set" ? ` vehicles=${row.vehicles.length}` : ""}`);
        return null;
      } catch (err) {
        const e = errText(err);
        // the broker refused it (no topic permission or no binding - an MQ VM before 0.12.5): the passes wait 10 minutes
        if (err instanceof MqError && (err.code === "ACCESS_REFUSED" || err.code === "NO_ROUTE")) {
          if (this.hold === null) this.log(`studio ${TYPE_OF[row.kind]} refused request=${shortRequestId(row.request_id)} code=${err.code} hold=${MARK_HOLD_MS / 60_000}m`);
          this.holdUntil = this.now().getTime() + MARK_HOLD_MS;
          this.holdReason = e;
        }
        if (!resend) await this.marks.markSendError(row.request_id, e, tx);
        return e;
      }
    });
  }

  /**
   * One message of the collector from crm.studio (the consumer acks after this returns): mark.result and mark.state
   * move the car rows of their request; track.event stores its events (any inquiry). An answer of no request the CRM
   * holds is logged as unknown and acked. Counts only in the log line.
   */
  async handle(event: MarkInbound): Promise<EventOutcome> {
    const id = shortRequestId(event.env.requestId);
    const received = this.now().toISOString();
    if (event.type === "mark.result") {
      const r = event.result;
      const { outcome, kind } = await this.marks.answerResult(event.env.requestId, r, event.env.at, received);
      const n = (s: MarkStatus) => r.vehicles.filter((v) => v.status === s).length;
      const counts = kind === "clear" ? ` cleared=${r.cleared ?? "-"}` : ` vehicles=${r.vehicles.length} marked=${n("marked")} already=${n("already")} unknown_lot=${n("unknown_lot")} no_identity=${n("no_identity")}`;
      this.log(`studio mark.result request=${id} ${outcome}${kind ? ` kind=${kind}${counts}` : ""}${r.error ? ` error=${r.error}` : ""}`);
      return outcome;
    }
    if (event.type === "mark.state") {
      const s = event.state;
      const { outcome, updated } = await this.marks.answerState(event.env.requestId, s, event.env.at, received);
      this.log(`studio mark.state request=${id} ${outcome} vehicles=${s.vehicles.length} active=${s.vehicles.filter((v) => v.active).length} updated=${updated}${s.error ? ` error=${s.error}` : ""}`);
      return outcome;
    }
    const t = event.track;
    const { added, expired } = await this.marks.addEvents(t, event.env.requestId, received);
    this.log(`studio track.event request=${id} events=${t.events.length} new=${added} expired=${expired}`);
    return added ? "applied" : "duplicate";
  }

  /**
   * The studio service's pass (when connected, not held): requests the broker has not confirmed, a minute old, go
   * again; a confirmed one without an answer (or a set or a clear answered internal) goes again with the same request
   * id after 30 minutes, then every 6 hours while it is younger than 2 days (a list only once). Never a set its inquiry
   * was cleared after, nor a clear after a newer set went. Stops at the first failure (the rest waits for the next pass).
   */
  async resend(): Promise<{ resent: number; errors: number }> {
    const out = { resent: 0, errors: 0 };
    if (!this.canRequest || this.hold) return out;
    const now = this.now().getTime();
    if (this.transport === "ledger") {
      if (!this.opts.ledger) return { ...out, errors: 1 };
      try {
        await this.opts.ledger.syncFromFabric(this.now().toISOString());
      } catch (err) {
        this.log(`studio ledger-sync error=${errText(err)}`);
        return { ...out, errors: 1 };
      }
      for (const row of await this.marks.unsent(new Date(now - MARK_RESEND_MS).toISOString())) {
        const e = await this.sendLedger(row);
        if (e === MARK_SUPERSEDED) continue;
        if (e) return { ...out, errors: 1 };
        out.resent += 1;
      }
      return out;
    }
    if (this.transport === "dual" && this.opts.ledger) {
      this.fireShadowSyncDual();
    }
    for (const row of await this.marks.unsent(new Date(now - MARK_RESEND_MS).toISOString())) {
      const e = await this.send(row, false);
      if (e === MARK_SUPERSEDED) continue;
      if (e) return { ...out, errors: 1 };
      out.resent += 1;
    }
    const iso = (ms: number) => new Date(ms).toISOString();
    for (const row of await this.marks.unanswered(iso(now - MARK_ANSWER_WAIT_MS), iso(now - MARK_ANSWER_AGAIN_MS), iso(now - MARK_RESEND_FOR_MS))) {
      const e = await this.send(row, true);
      if (e === MARK_SUPERSEDED) continue;
      if (e) return { ...out, errors: 1 };
      out.resent += 1;
    }
    return out;
  }

  /**
   * The studio service's pass (when connected): up to 20 vehicle proposals approved since migration 018_marks, of an
   * inquiry the CRM holds and sent to its customer, with lots and no request yet, are marked (request id from the
   * dispatch id, by dispatch-approval, the customer's country when it is ISO 2, the VIS from crm_lots). A proposal none
   * of whose lots the collector can take gets its request row all the same (no cars, error no-lots - never sent), so
   * later passes leave it. Stops at the first send failure.
   */
  async autoMarkApproved(limit = MARK_PASS_LIMIT): Promise<{ requested: number; empty: number; errors: number }> {
    const out = { requested: 0, empty: 0, errors: 0 };
    if (!this.canRequest || this.hold) return out;
    const since = await this.marks.cutoff();
    if (!since) return out;
    // kit 0.12.11: a Telegram send still inside its cancel window waits for the next pass (a cancelled one never comes)
    for (const d of await this.marks.dispatchesToMark(since, limit, this.now().toISOString())) {
      const requestId = markRequestId(`crm-mark-dispatch:${d.dispatch_id}`);
      const refs = MARK_REF_RE.test(d.inquiry_id) && MARK_REF_RE.test(d.customer_id);
      if (!refs || !d.vehicles.some((v) => isMarkLotKey(v.lot_key))) {
        const error = refs ? "no-lots" : "bad-ref";
        await this.marks.createRequest({
          request_id: requestId, kind: "set", source: "dispatch", screen_request: null, dispatch_id: d.dispatch_id, inquiry_id: d.inquiry_id, customer_id: d.customer_id,
          country: d.country, vehicles: [], requested_by: DISPATCH_BY, at: this.now().toISOString(), error,
        });
        this.log(`studio mark.set not sent request=${shortRequestId(requestId)} source=dispatch error=${error}`);
        out.empty += 1;
        continue;
      }
      const r = await this.set({ requestId, source: "dispatch", dispatchId: d.dispatch_id, inquiryId: d.inquiry_id, customerId: d.customer_id, country: d.country, vehicles: d.vehicles, by: DISPATCH_BY });
      if (!r.sent) return { ...out, errors: 1 };
      out.requested += 1;
    }
    return out;
  }

  /**
   * The studio service's pass (when connected): up to 20 inquiries whose customer's deals have all ended after their
   * newest mark (storage/marks.ts endedInquiries) are cleared - the request id from the inquiry and that end, so a
   * deal that ends again later clears again. Stops at the first send failure.
   */
  async clearEndedDeals(limit = MARK_PASS_LIMIT): Promise<{ cleared: number; errors: number }> {
    const out = { cleared: 0, errors: 0 };
    if (!this.canRequest || this.hold) return out;
    for (const x of await this.marks.endedInquiries(limit)) {
      const r = await this.clear({ requestId: markRequestId(`crm-mark-dealend:${x.inquiry_id}:${x.ended}`), source: "deal_end", inquiryId: x.inquiry_id, customerId: x.customer_id, by: DEAL_END_BY });
      if (!r.sent) return { ...out, errors: 1 };
      out.cleared += 1;
    }
    return out;
  }

  /** Cars waiting for the collector's answer, cars it tracks, events received (the studio service's line and status file). */
  async statusCounts(): Promise<{ marks: { requested: number; active: number }; track_events: number; hold: { until: string; reason: string } | null }> {
    return { ...(await this.marks.statusCounts()), hold: this.hold };
  }
}
