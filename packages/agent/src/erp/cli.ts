/**
 * `crm erp <feed|ack|link|unlink|status>` - the ERP access point (PRD §3 D23, Q79; docs/ERP_INTERFACE.md). Q79 (2026-10-13):
 * build only the access point now; a later version connects the ERP ("Automotive ERP", still being planned) to it.
 * Nothing is sent from here - an ERP (or a connector beside it) reads and acknowledges:
 *
 *   erp feed [--after ID] [--limit N]         deal changes as JSON lines (contract erp-feed/0.2, erp/feed.ts) on stdout,
 *                                             one Korean summary line on stderr. Without --after: the changes not yet
 *                                             acknowledged, oldest first. With --after: every change after that id,
 *                                             acknowledged or not (a cursor, or re-reading after a loss on the ERP side).
 *   erp ack --upto ID [--by NAME]             the items up to ID were taken (default by "erp"); repeating it is harmless
 *   erp link <deal> <erp_ref> [--by NAME]     the ERP's key on a deal (one deal per key; recorded as a deal change)
 *   erp unlink <deal> [--by NAME]             take the key off a deal (one put on the wrong deal; recorded the same way)
 *                                             <deal>: its id (D-0001), or since kit 0.12.9 the 탐색번호 (INQ_YYMMDD-NNN)
 *                                             of the inquiry it started from - when exactly one deal did
 *   erp status [--brief] [--json]             pending and acknowledged counts, oldest pending, last ack, linked deals;
 *                                             --brief is the one line of `g9crm status` [ERP 접속 포인트]
 *
 * Every argument is checked before the database is opened; bad input is an ErpError (exit 2 with its Korean message).
 * An item that does not fit the contract stops the feed (exit 1). Output carries no customer personal data and no notes
 * - the contract has no field for them.
 */
import { ERP_FEED_SCHEMA, type ErpFeedStatus } from "@crm/contracts";
import type { Db } from "../storage/db.js";
import { migrate } from "../storage/migrations.js";
import { ERP_DEFAULT_ACTOR, ErpError, ErpFeed, parseDealRef, parseErpActor, parseErpId, parseErpLimit, parseErpRef } from "./feed.js";

export { ErpError } from "./feed.js";

export interface ErpCliDeps {
  openDb: () => Promise<Db>;
  out?: (line: string) => void;
  err?: (line: string) => void;
  /** The clock of `ack` and `link` (tests). */
  now?: () => Date;
}

const SUBCOMMANDS = ["feed", "ack", "link", "unlink", "status"] as const;
type ErpSub = (typeof SUBCOMMANDS)[number];
/** The command-line options that belong to `erp`, and which subcommand takes each. */
const OPTIONS: Readonly<Record<string, readonly ErpSub[]>> = {
  after: ["feed"],
  limit: ["feed"],
  upto: ["ack"],
  by: ["ack", "link", "unlink"],
  brief: ["status"],
  json: ["status"],
};

const KST_MS = 9 * 3_600_000;
/** "2026-10-13 19:05 KST". */
const kst = (iso: string): string => `${new Date(Date.parse(iso) + KST_MS).toISOString().slice(0, 16).replace("T", " ")} KST`;

export function statusLines(s: ErpFeedStatus, brief: boolean): string[] {
  const pending = s.pending ? `확인 전 ${s.pending}건${s.oldest_pending_at ? ` (가장 오래된 변경 ${kst(s.oldest_pending_at)})` : ""}` : "확인 전 0건";
  const acked = s.acked ? `확인함 ${s.acked}건${s.last_acked_at ? ` (마지막 ${kst(s.last_acked_at)})` : ""}` : "확인함 0건";
  const idle = !s.acked && !s.linked_deals ? " — 아직 읽는 ERP 없음" : "";
  if (brief) return [`${pending} · ${acked} · ERP 참조가 있는 거래 ${s.linked_deals}건${idle}`];
  return [
    `ERP 접속 포인트 (${ERP_FEED_SCHEMA}) — CRM 은 보내지 않음: ERP 가 피드를 읽고(erp feed) 받은 만큼 확인(erp ack)${idle}`,
    `  ${pending}`,
    `  ${acked}`,
    `  ERP 참조가 있는 거래 ${s.linked_deals}건`,
  ];
}

export async function erpCommand(sub: string | undefined, args: readonly string[], values: Readonly<Record<string, string | boolean | undefined>>, env: Readonly<Record<string, string | undefined>>, deps: ErpCliDeps): Promise<number> {
  void env;
  const out = deps.out ?? ((line: string) => console.log(line));
  const err = deps.err ?? ((line: string) => console.error(line));
  if (!sub || !(SUBCOMMANDS as readonly string[]).includes(sub)) throw new ErpError(`erp 다음에 ${SUBCOMMANDS.join(" · ")} 중 하나를 적으세요${sub ? ` ("${sub.slice(0, 20)}" 은 없음)` : ""}`);
  const cmd = sub as ErpSub;
  for (const [name, subs] of Object.entries(OPTIONS)) {
    const v = values[name];
    if (v !== undefined && v !== false && !subs.includes(cmd)) throw new ErpError(`erp ${cmd} 에는 --${name} 옵션을 쓰지 않습니다`);
  }
  const str = (name: string): string | undefined => (typeof values[name] === "string" ? (values[name] as string) : undefined);

  // every argument checked before the database is opened
  let run: (feed: ErpFeed) => Promise<number>;
  switch (cmd) {
    case "feed": {
      if (args.length) throw new ErpError("erp feed 는 --after · --limit 만 받습니다");
      const after = str("after") === undefined ? null : parseErpId(str("after")!, "--after");
      const limit = parseErpLimit(str("limit"));
      run = async (feed) => {
        // with --after: a cursor over everything (re-reading); without: the unacknowledged items
        const items = await feed.list({ after, limit, includeAcked: after !== null });
        for (const item of items) out(JSON.stringify(item));
        const first = items[0]?.id;
        const last = items.at(-1)?.id;
        const range = items.length ? ` (번호 ${first} ~ ${last})` : "";
        const more = items.length === limit ? ` · 더 있을 수 있음 — 이어서 --after ${last}` : "";
        if (after !== null) {
          err(`ERP 피드 ${items.length}건${range} — 번호 ${after} 다음부터, 확인한 것 포함${more}`);
        } else {
          const { pending } = await feed.status();
          err(items.length ? `ERP 피드 ${items.length}건${range} — 확인 전 모두 ${pending}건 · 받은 뒤 erp ack --upto ${last}${more}` : "ERP 피드 0건 — 확인 전 변경 없음");
        }
        return 0;
      };
      break;
    }
    case "ack": {
      if (args.length) throw new ErpError("erp ack 는 --upto ID [--by 이름] 만 받습니다");
      if (str("upto") === undefined) throw new ErpError("erp ack 에는 --upto <받은 마지막 번호> 가 필요합니다");
      const upto = parseErpId(str("upto")!, "--upto");
      const by = parseErpActor(str("by") ?? ERP_DEFAULT_ACTOR);
      run = async (feed) => {
        const n = await feed.ack({ upto, by });
        const { pending } = await feed.status();
        out(`ERP 피드 확인: ${n ? `${n}건` : "새로 확인한 항목 없음"} (번호 ${upto} 까지, ${by}) · 남은 확인 전 ${pending}건`);
        return 0;
      };
      break;
    }
    case "link": {
      if (args.length !== 2) throw new ErpError("erp link <거래 번호 D-0001 또는 탐색번호 INQ_…> <ERP 참조> 처럼 두 값을 적으세요");
      const deal = parseDealRef(args[0]!);
      const ref = parseErpRef(args[1]!);
      const by = parseErpActor(str("by") ?? ERP_DEFAULT_ACTOR);
      run = async (feed) => {
        const r = await feed.link(await feed.dealOf(deal), ref, by);
        if (!r.changed) out(`거래 ${r.deal_id}: 이미 ERP 참조 ${r.erp_ref} 에 연결되어 있음 (바뀐 것 없음)`);
        else if (r.previous) out(`거래 ${r.deal_id} 의 ERP 참조를 바꿨습니다: ${r.previous} → ${r.erp_ref} (${by})`);
        else out(`거래 ${r.deal_id} ↔ ERP 참조 ${r.erp_ref} 연결됨 (${by})`);
        return 0;
      };
      break;
    }
    case "unlink": {
      if (args.length !== 1) throw new ErpError("erp unlink <거래 번호 D-0001 또는 탐색번호 INQ_…> 처럼 거래 하나를 적으세요");
      const deal = parseDealRef(args[0]!);
      const by = parseErpActor(str("by") ?? ERP_DEFAULT_ACTOR);
      run = async (feed) => {
        const r = await feed.unlink(await feed.dealOf(deal), by);
        out(r.changed ? `거래 ${r.deal_id} 의 ERP 참조 ${r.previous} 를 뺐습니다 (${by})` : `거래 ${r.deal_id}: ERP 참조가 없음 (바뀐 것 없음)`);
        return 0;
      };
      break;
    }
    case "status": {
      if (args.length) throw new ErpError("erp status 는 --brief · --json 만 받습니다");
      if (values.brief === true && values.json === true) throw new ErpError("erp status 에는 --brief 와 --json 중 하나만 씁니다");
      run = async (feed) => {
        const s = await feed.status();
        if (values.json === true) out(JSON.stringify(s));
        else for (const line of statusLines(s, values.brief === true)) out(line);
        return 0;
      };
      break;
    }
  }

  const db = await deps.openDb();
  try {
    await migrate(db);
    return await run(new ErpFeed(db, deps.now ? { now: deps.now } : {}));
  } finally {
    await db.close();
  }
}
