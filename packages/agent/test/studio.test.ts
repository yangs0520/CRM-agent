/**
 * The web draft chain on the CRM side (PRD §3 D27, contract g9-studio/1, transfer X7): the contract's reference values
 * and messages, the /studio settings, the MQ client against the in-memory /studio broker (publish with confirm ·
 * mandatory · topic permission, consume with manual ack · DLQ), the crm_web_drafts state machine (duplicates, late and
 * unknown events), the approval through crmApproveDraft against a loopback web double that verifies every signature
 * (happy path -> draft.released on MQ, 403 / 409 refusals in Korean, lockout, no answer), the admin screen's 웹 시안 page,
 * `crm studio`, the Apps Script path that cannot approve, and the MQ VM kit (topology, permissions, exports, units).
 * Synthetic values only: VIS / VIN / plate-like strings are built at run time, test secrets and keys are invented.
 */
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { request, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir, userInfo } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { startAdminServer } from "../src/admin/server.js";
import { CONFIRM_PUBLIC_LABEL, CONFIRM_PUBLIC_REQUIRED, CUSTOMER_PAGE_NOTE, CUSTOMER_PAGE_WARN, NO_PHOTOS_REFUSED, WEB_APPROVE_NOTE } from "../src/admin/web-drafts.js";
import { StudioApprovals } from "../src/studio/vm-key.js";
import { main } from "../src/cli.js";
import { checkRequest } from "../src/cloud/bridge.js";
import { MqError } from "../src/mq/client.js";
import { MqConfigError } from "../src/mq/settings.js";
import { migrate, openPglite, SettingsStore, WebDraftRepository, type Db } from "../src/storage/index.js";
import { DealRepository } from "../src/storage/deals.js";
import { PageRemoval, pageRemovalFromEnv, RemovePageClient } from "../src/studio/remove-page.js";
import { ApproveClient, approveResultText } from "../src/studio/approve.js";
import { MQ_VM_OLD, MQ_VM_OLD_0125, StudioMqClient } from "../src/studio/client.js";
import {
  checkRef,
  CRM_CONSUMES,
  CRM_PUBLISHES,
  CRM_QUEUE_TYPES,
  draftReleasedBody,
  draftRequestBody,
  houseOfRound,
  isLotKey,
  isMarkLotKey,
  markClearBody,
  markListBody,
  markSetBody,
  newRequestId,
  parseCrmInbound,
  photoPrefixInput,
  photosExtractBody,
  photosInfoBody,
  RESERVED_TYPES,
  siteOfLotKey,
  splitStockIds,
  STUDIO_TYPES,
  FROM_OF,
  type StudioType,
} from "../src/studio/contract.js";
import { DraftInputError, WebDraftFlow } from "../src/studio/flow.js";
import { MARK_NO_LOTS, MARK_SUPERSEDED, MarkInputError, markRequestId, MARKS_OFF_TEXT } from "../src/studio/marks.js";
import { runStudioLoop, studioLine } from "../src/studio/service.js";
import { MarkRepository } from "../src/storage/marks.js";
import { PhotoInfoRepository } from "../src/storage/photo-info.js";
import {
  approveConfigFromEnv,
  CUSTOMER_PAGES_APPROVE_OFF,
  CUSTOMER_PAGES_OFF_TEXT,
  PAGES_BUSY_TEXT,
  PLATE_CHECK_LABEL,
  PLATE_CHECK_REQUIRED,
  STUDIO_OFF_TEXT,
  studioAmqpSettingsFromEnv,
  studioCustomerPagesFromEnv,
  studioPageKeepDaysFromEnv,
  studioSendingEnabled,
} from "../src/studio/settings.js";
import { signWebRequest } from "../src/web/signature.js";
import { ConfigError, Secret } from "../src/whatsapp/config.js";
import { openTestDb, resetTestDb } from "./helpers/db.js";
import { FakeBroker, STUDIO_BINDINGS } from "./helpers/fake-amqp.js";
import { startWebMock, type WebMock } from "./helpers/web-mock.js";

const ROOT = join(import.meta.dirname, "../../..");
const SECRET = "test-crm-webhook-secret-0123456789abcdef-not-real";
const KEY = "synthetic-approval-key-7f3a-not-real";
const APPROVER = "approver@g9.test";
// a Korean round folder as the collector names them (글로비스_1135, 케이카_1004), written with escapes
const GLOVIS = "photos/2026-10-06/글로비스_1135/";
const KCAR = "photos/2026-10-07/케이카_1004/";
// synthetic VIS (VIN 10-17) values and run-time-built shapes the checks must refuse
const VIS = ["PA000001", "PA000002", "MU123456"];
const FULL_VIN = ["KMHAB", "81BD", "PA000001"].join("");
const PLATE = `12${"가"}3456`;

const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));
async function until(cond: () => boolean | Promise<boolean>, ms = 3_000): Promise<void> {
  const end = Date.now() + ms;
  while (!(await cond())) {
    if (Date.now() > end) throw new Error("timed out waiting");
    await tick(10);
  }
}

/** A message as STUDIO (or the collector) puts it on studio.flow: the envelope + payload on one level. */
function event(type: string, requestId: string, payload: Record<string, unknown> = {}, over: Record<string, unknown> = {}): Record<string, unknown> {
  return { kind: "g9-studio/1", type, requestId, siteId: "g9-promo", from: FROM_OF[type as keyof typeof FROM_OF] ?? "studio", at: new Date().toISOString(), ...payload, ...over };
}
const READY = (id = "d1") => ({
  draftId: id,
  previewUrl: `https://g9-web-test--c-${id}.web.app`,
  versionName: `sites/g9-web-test/versions/${id}`,
  expireTime: "2099-01-01T00:00:00.000Z",
  configVersion: 3,
  vehicles: 2,
  photos: 9,
  photosDropped: { plateMasking: 1, missing: 0 },
});
const msg = (type: string, body: unknown, props: Record<string, unknown> = {}) => ({
  content: Buffer.from(typeof body === "string" ? body : JSON.stringify(body)),
  fields: { routingKey: type },
  properties: { contentType: "application/json", type, ...props },
});

// ------------------------------------------------------------------ contract

describe("contract g9-studio/1", () => {
  it("reference values: a K Car / 오토벨 / KOLON photo folder (KOLON since kit 0.12.4) or 1-50 unique VIS - plate and VIN shapes, unknown houses, bad days and paths refused", () => {
    expect(checkRef({ photoPrefix: GLOVIS })).toEqual({ ok: true, ref: { photoPrefix: GLOVIS } });
    expect(checkRef({ photoPrefix: KCAR.normalize("NFD") })).toEqual({ ok: true, ref: { photoPrefix: KCAR } });
    // KOLON round folders go like the others (owner 2026-10-19: "KOLON 사진 포함=기본 값") - STUDIO and the collector decide
    for (const p of ["photos/2026-10-06/KOLON_1396/", "photos/2026-10-06/코오롱_1395/", "photos/2026-10-06/오토허브_1/"]) {
      expect(checkRef({ photoPrefix: p }), p).toEqual({ ok: true, ref: { photoPrefix: p } });
    }
    expect(checkRef({ stockIds: VIS })).toEqual({ ok: true, ref: { stockIds: VIS } });
    expect(splitStockIds(" pa000001, PA000002;mu123456 ")).toEqual(VIS);
    const refused: Array<[unknown, string]> = [
      [null, "참조 값이 없습니다"],
      [{}, "하나만"],
      [{ photoPrefix: GLOVIS, stockIds: VIS }, "하나만"],
      [{ photoPrefix: "photos/2026-10-06" }, "photos/<경매일>/<회사_회차>/"],
      [{ photoPrefix: "photos/2026-10-06/a/b/" }, "photos/<경매일>/<회사_회차>/"],
      [{ photoPrefix: "archive/2026-10-06/x/" }, "photos/<경매일>/<회사_회차>/"],
      [{ photoPrefix: "photos/2026-02-30/x_1/" }, "날짜가 아닙니다"],
      [{ photoPrefix: "photos/2026-10-06/../" }, "쓸 수 없는 글자"],
      [{ photoPrefix: "photos/2026-10-06/a\\b/" }, "쓸 수 없는 글자"],
      [{ photoPrefix: "photos/2026-10-06/ x_1/" }, "쓸 수 없는 글자"],
      [{ photoPrefix: `photos/2026-10-06/${PLATE}/` }, "차량번호"],
      [{ photoPrefix: `photos/2026-10-06/${FULL_VIN}/` }, "차대번호"],
      [{ photoPrefix: `photos/2026-10-06/${FULL_VIN.toLowerCase()}/` }, "차대번호"],
      [{ photoPrefix: "photos/2026-10-06/x_1/" }, "K Car · 오토벨 · KOLON 회차 폴더만"],
      [{ photoPrefix: "photos/2026-10-06/삼성_7/" }, "K Car · 오토벨 · KOLON 회차 폴더만"],
      [{ stockIds: [] }, "하나 이상"],
      [{ stockIds: Array.from({ length: 51 }, (_, i) => `PA${String(i).padStart(6, "0")}`) }, "50개까지"],
      [{ stockIds: ["PA00000I"] }, "VIS 8자리"],
      [{ stockIds: [FULL_VIN] }, "VIS 8자리"],
      [{ stockIds: ["PA000001", "PA000001"] }, "두 번"],
    ];
    for (const [raw, why] of refused) {
      const c = checkRef(raw);
      expect(c.ok, JSON.stringify(raw)).toBe(false);
      if (!c.ok) expect(c.error, JSON.stringify(raw)).toContain(why);
    }
  });

  it("takes a folder as the owner typed it (bucket name, gs://, no final /) and knows K Car · 오토벨 rounds as the collector does", () => {
    // answer ③ verbatim: g9-g9auto-data/photos/2026-10-06/글로비스_1135
    expect(photoPrefixInput("g9-g9auto-data/photos/2026-10-06/글로비스_1135")).toBe(GLOVIS);
    expect(photoPrefixInput(" gs://g9-g9auto-data/photos/2026-10-06/글로비스_1135/ ")).toBe(GLOVIS);
    expect(photoPrefixInput("photos/2026-10-07/케이카_1004")).toBe(KCAR);
    expect(photoPrefixInput(GLOVIS)).toBe(GLOVIS);
    expect(photoPrefixInput("  ")).toBe("");
    expect(checkRef({ photoPrefix: photoPrefixInput("g9-g9auto-data/photos/2026-10-06/글로비스_1135") })).toEqual({ ok: true, ref: { photoPrefix: GLOVIS } });
    // another bucket is not dropped - refused by its shape
    expect(checkRef({ photoPrefix: photoPrefixInput("gs://other-bucket/photos/2026-10-06/글로비스_1135") }).ok).toBe(false);
    const houses: Array<[string, string | null]> = [
      ["글로비스_1135", "glovis"],
      ["오토벨_12", "glovis"],
      ["현대글로비스_7", "glovis"],
      ["K Car_1004", "kcar"],
      ["케이카_1004", "kcar"],
      ["KCar Auction_9", "kcar"],
      ["KOLON_1396", "kolon"],
      ["코오롱_1", "kolon"],
      ["글로비스 오토허브_1", "kolon"],
      ["x_1", null],
      ["삼성_7", null],
    ];
    for (const [round, house] of houses) expect(houseOfRound(round), round).toBe(house);
  });

  it("builds draft.request and draft.released: the envelope and the payload on one level, nothing else", () => {
    const id = newRequestId();
    expect(id).toMatch(/^[0-9a-f]{32}$/);
    const at = new Date("2026-10-12T05:00:00Z");
    expect(JSON.parse(draftRequestBody(id, "manual", { photoPrefix: GLOVIS }, at).toString("utf8"))).toEqual({
      kind: "g9-studio/1",
      type: "draft.request",
      requestId: id,
      siteId: "g9-promo",
      from: "crm",
      at: "2026-10-12T05:00:00.000Z",
      reason: "manual",
      ref: { photoPrefix: GLOVIS },
    });
    expect(JSON.parse(draftReleasedBody(id, { draftId: "d1", versionName: "sites/s/versions/v1", liveUrl: "https://g9.example", releaseName: "sites/s/channels/live/releases/r1" }, at).toString("utf8"))).toEqual({
      kind: "g9-studio/1",
      type: "draft.released",
      requestId: id,
      siteId: "g9-promo",
      from: "crm",
      at: "2026-10-12T05:00:00.000Z",
      draftId: "d1",
      versionName: "sites/s/versions/v1",
      liveUrl: "https://g9.example",
      releaseName: "sites/s/channels/live/releases/r1",
    });
    expect(() => draftRequestBody("ABC", "manual", { photoPrefix: GLOVIS }, at)).toThrow(RangeError);
    expect(() => draftRequestBody(id, "whim" as "manual", { photoPrefix: GLOVIS }, at)).toThrow(RangeError);
    expect(JSON.parse(draftRequestBody(id, "manual", { photoPrefix: "photos/2026-10-06/KOLON_1/" }, at).toString("utf8")).ref).toEqual({ photoPrefix: "photos/2026-10-06/KOLON_1/" });
    expect(() => draftRequestBody(id, "manual", { photoPrefix: "photos/2026-10-06/x_1/" }, at)).toThrow(/K Car · 오토벨 · KOLON 회차 폴더만/);
    // who publishes what: the routing keys of the CRM's topic permission and of crm.studio's bindings (kit 0.12.3: the
    // photo types too; kit 0.12.4 sends photos.extract and reads photos.extracted - nothing is reserved any more; kit
    // 0.12.5: the marks - mark.set · mark.clear · mark.list out, mark.result · mark.state · track.event in)
    expect(STUDIO_TYPES.filter((t) => FROM_OF[t] === "crm")).toEqual(["draft.request", "draft.released", "photos.info", "photos.extract", "mark.set", "mark.clear", "mark.list"]);
    expect([...CRM_PUBLISHES]).toEqual(STUDIO_TYPES.filter((t) => FROM_OF[t] === "crm"));
    expect(STUDIO_BINDINGS.filter(([, q]) => q === "crm.studio").map(([k]) => k)).toEqual([...CRM_QUEUE_TYPES]);
    expect(STUDIO_BINDINGS.filter(([, q]) => q === "aaa.studio").map(([k]) => k)).toEqual(["data.request", "data.received", "photos.info", "photos.extract", "mark.set", "mark.clear", "mark.list"]);
    expect([...CRM_CONSUMES]).toEqual(CRM_QUEUE_TYPES.filter((t) => !(RESERVED_TYPES as readonly string[]).includes(t)));
    expect([...RESERVED_TYPES]).toEqual([]);
    expect([...CRM_CONSUMES]).toEqual(["draft.started", "data.received", "draft.ready", "draft.failed", "photos.ready", "photos.extracted", "mark.result", "mark.state", "track.event"]);
    // every type the collector sends reaches crm.studio and nothing else; every type the CRM sends reaches aaa.studio or STUDIO
    expect(STUDIO_TYPES.filter((t) => FROM_OF[t] === "aaa" && t !== "data.ready")).toEqual(STUDIO_BINDINGS.filter(([, q]) => q === "crm.studio").map(([k]) => k).filter((k) => FROM_OF[k as StudioType] === "aaa"));
  });

  it("kit 0.12.3: draft.request carries audience customer only when asked; photos.info carries 1-50 checked VIS and nothing else", () => {
    const id = newRequestId();
    const at = new Date("2026-10-19T05:00:00Z");
    const env = { kind: "g9-studio/1", requestId: id, siteId: "g9-promo", from: "crm", at: "2026-10-19T05:00:00.000Z" };
    expect(JSON.parse(draftRequestBody(id, "manual", { stockIds: ["AB123456"] }, at, "customer").toString("utf8"))).toEqual({ ...env, type: "draft.request", reason: "manual", ref: { stockIds: ["AB123456"] }, audience: "customer" });
    expect(JSON.parse(draftRequestBody(id, "manual", { stockIds: ["AB123456"] }, at).toString("utf8"))).not.toHaveProperty("audience");
    expect(JSON.parse(draftRequestBody(id, "manual", { stockIds: ["AB123456"] }, at, null).toString("utf8"))).not.toHaveProperty("audience");
    expect(() => draftRequestBody(id, "manual", { stockIds: ["AB123456"] }, at, "public" as "customer")).toThrow(RangeError);
    expect(JSON.parse(photosInfoBody(id, ["AB123456", "KL123456"], at).toString("utf8"))).toEqual({ ...env, type: "photos.info", ref: { stockIds: ["AB123456", "KL123456"] } });
    // the same reference checks as a VIS draft.request: 1-50 unique VIS, never a full VIN or a plate
    for (const bad of [[], ["AB12345O"], [FULL_VIN], [PLATE], ["AB123456", "AB123456"], Array.from({ length: 51 }, (_, i) => `PA${String(i).padStart(6, "0")}`)]) {
      expect(() => photosInfoBody(id, bad, at), JSON.stringify(bad)).toThrow(RangeError);
    }
    expect(() => photosInfoBody("ABC", ["AB123456"], at)).toThrow(RangeError);
  });

  it("kit 0.12.3: photos.ready from the collector - counts, flags, a day and a token per vehicle; missing sub-objects null, unknown fields dropped, free text cleaned; anything else refused", () => {
    const id = newRequestId();
    const V = (o: Record<string, unknown> = {}) => ({
      stockId: "AB123456",
      site: "kcar",
      lots: 2,
      auction: { sourcePhotos: 24, extracted: true, extractedPhotos: 20, extractedOn: "2026-10-18" },
      g9: { photos: 0, masked: 0, cover: false },
      usable: { required: 12, notRequired: 20 },
      excluded: null,
      ...o,
    });
    const body = (payload: Record<string, unknown>, over: Record<string, unknown> = {}) => ({ ...event("photos.ready", id, payload), ...over });
    const parse = (payload: Record<string, unknown>, props: Record<string, unknown> = {}, over: Record<string, unknown> = {}) =>
      parseCrmInbound(msg("photos.ready", body(payload, over), { correlationId: id, appId: "aaa", ...props }));
    const why = (payload: Record<string, unknown>, props: Record<string, unknown> = {}, over: Record<string, unknown> = {}) => {
      const r = parse(payload, props, over);
      return r.ok ? "ok" : r.why;
    };
    expect(parse({ vehicles: [V()], missing: ["ZZ999999"] })).toEqual({
      ok: true,
      type: "photos.ready",
      env: { kind: "g9-studio/1", type: "photos.ready", requestId: id, siteId: "g9-promo", from: "aaa", at: expect.any(String) },
      photos: { vehicles: [{ ...V(), thumbs: null }], missing: ["ZZ999999"], thumbsSupported: false, error: null },
    });
    // a KOLON car, a car with no lot data of its own (site unknown, no auction, only G9's photos) and the payload object
    const kolon = V({ stockId: "KL123456", site: "kolon", auction: { sourcePhotos: 10, extracted: false, extractedPhotos: 0, extractedOn: null } });
    const own = { stockId: "GL123456", site: "lotte", g9: { photos: 8, masked: 8, cover: true }, excluded: "" };
    const r = parse({ payload: { vehicles: [kolon, own], missing: [] } });
    expect(r).toMatchObject({ ok: true, photos: { missing: [] } });
    if (!r.ok || r.type !== "photos.ready") throw new Error("not parsed");
    expect(r.photos.vehicles).toEqual([
      { ...kolon, excluded: null, thumbs: null },
      { stockId: "GL123456", site: null, lots: null, auction: null, g9: { photos: 8, masked: 8, cover: true }, usable: null, excluded: "other", thumbs: null },
    ]);
    // missing defaults to []; a later repeat of a VIS and of a missing VIS is dropped
    const dup = parse({ vehicles: [V(), V({ lots: 9 })], missing: ["ZZ999999", "ZZ999999"] });
    expect(dup).toMatchObject({ ok: true, photos: { vehicles: [{ stockId: "AB123456", lots: 2 }], missing: ["ZZ999999"] } });
    expect(parse({ vehicles: [] })).toMatchObject({ ok: true, photos: { vehicles: [], missing: [] } });
    // unknown fields (a photo address, an object name, a plate) never get through, at any level
    const leaky = parse({
      vehicles: [V({ url: "https://storage.example/x.jpg", plate: PLATE, auction: { sourcePhotos: 1, extracted: true, extractedPhotos: 1, extractedOn: "2026-10-18", objects: ["photos/2026-10-18/x.jpg"] }, g9: { photos: 1, masked: 1, cover: true, folder: "g9/2026/x" } })],
      missing: [],
      vin: FULL_VIN,
    });
    expect(leaky.ok).toBe(true);
    const text = JSON.stringify(leaky);
    for (const s of ["storage.example", PLATE, FULL_VIN, "photos/2026-10-18", "g9/2026", "url", "plate", "objects", "folder"]) expect(text, s).not.toContain(s);
    // excluded: a short token is kept; free text, a token with a VIN in either case, a number are "other"
    const ex = (v: unknown) => {
      const p = parse({ vehicles: [V({ excluded: v })] });
      return p.ok && p.type === "photos.ready" ? p.photos.vehicles[0]!.excluded : `refused:${(p as { why: string }).why}`;
    };
    expect(ex("no-photos")).toBe("no-photos");
    expect(ex("unmapped")).toBe("unmapped");
    expect(ex("kolon:terms")).toBe("kolon:terms");
    expect(ex("not extracted yet, see folder photos/x")).toBe("other");
    expect(ex(`vin-${FULL_VIN}`)).toBe("other");
    expect(ex(`vin-${FULL_VIN.toLowerCase()}`)).toBe("other");
    expect(ex(3)).toBe("other");
    expect(ex("x".repeat(81))).toBe("other");
    // not the shape: dead-lettered with the reason
    expect(why({})).toBe("photos-vehicles");
    expect(why({ vehicles: "AB123456" })).toBe("photos-vehicles");
    expect(why({ vehicles: Array.from({ length: 101 }, (_, i) => V({ stockId: `PA${String(i).padStart(6, "0")}` })) })).toBe("photos-vehicles");
    expect(why({ vehicles: Array.from({ length: 100 }, (_, i) => V({ stockId: `PA${String(i).padStart(6, "0")}` })) })).toBe("ok");
    for (const bad of [
      "AB123456",
      null,
      V({ stockId: FULL_VIN }),
      V({ stockId: "ab123456" }),
      V({ stockId: undefined }),
      V({ lots: -1 }),
      V({ lots: "2" }),
      V({ auction: "yes" }),
      V({ auction: { sourcePhotos: 3, extracted: true } }),
      V({ auction: { sourcePhotos: 3, extracted: "yes", extractedPhotos: 3 } }),
      V({ auction: { sourcePhotos: 3, extracted: true, extractedPhotos: 3, extractedOn: "2026-02-30" } }),
      V({ auction: { sourcePhotos: 3, extracted: true, extractedPhotos: 3, extractedOn: "2026-10-18T00:00:00Z" } }),
      V({ g9: { photos: 1, masked: 1 } }),
      V({ g9: [] }),
      V({ usable: { required: 1.5, notRequired: 2 } }),
    ]) {
      expect(why({ vehicles: [bad] }), JSON.stringify(bad)).toBe("photos-vehicle");
    }
    expect(why({ vehicles: [], missing: "ZZ999999" })).toBe("photos-missing");
    expect(why({ vehicles: [], missing: [FULL_VIN] })).toBe("photos-missing");
    expect(why({ vehicles: [], missing: Array.from({ length: 101 }, (_, i) => `PA${String(i).padStart(6, "0")}`) })).toBe("photos-missing");
    // the envelope as for every type: photos.ready is the collector's (from aaa, app_id aaa)
    expect(why({ vehicles: [] }, {}, { from: "studio" })).toBe("from");
    expect(why({ vehicles: [] }, { appId: "studio" })).toBe("from");
    expect(why({ vehicles: [] }, {}, { siteId: "other" })).toBe("site");
    // photos.info / photos.extract (the collector's) are not the CRM's to read
    for (const type of ["photos.info", "photos.extract"]) {
      const m = parseCrmInbound(msg(type, { ...event(type, id, { ref: { stockIds: ["AB123456"] } }) }, { correlationId: id }));
      expect(m, type).toEqual({ ok: false, why: "type" });
    }
  });

  it("kit 0.12.4: photos.ready thumbs - per lot its key and photo numbers (5 lots and 200 numbers a car, in order); a bad entry dropped, not the message; any thumbs key says the collector serves thumbnails", () => {
    const id = newRequestId();
    const V = (o: Record<string, unknown> = {}) => ({ stockId: "AB123456", site: "kcar", lots: 2, auction: null, g9: null, usable: null, excluded: null, ...o });
    const parse = (vehicles: unknown[]) => {
      const r = parseCrmInbound(msg("photos.ready", event("photos.ready", id, { vehicles, missing: [] }), { correlationId: id, appId: "aaa" }));
      if (!r.ok || r.type !== "photos.ready") throw new Error(r.ok ? r.type : r.why);
      return r.photos;
    };
    const K = (n: number) => `kcar|E1001|V1|1|${String(n).padStart(4, "0")}`;
    // a K Car, an 오토벨 and a KOLON lot (KOLON included since the collector's v7.12.18)
    const lots = [{ lot_key: K(1), seqs: [1, 2, 3] }, { lot_key: "glovis|E1135|01|A|0101", seqs: [5] }, { lot_key: "kolon|R1396|01|A|0001", seqs: [] }];
    expect(parse([V({ thumbs: lots })])).toEqual({ vehicles: [{ ...V(), thumbs: lots }], missing: [], thumbsSupported: true, error: null });
    // no thumbs key (or null): null, and the collector does not serve them; one car with [] is enough to say it does
    expect(parse([V()])).toMatchObject({ vehicles: [{ thumbs: null }], thumbsSupported: false });
    expect(parse([V({ thumbs: null })])).toMatchObject({ vehicles: [{ thumbs: null }], thumbsSupported: false });
    expect(parse([V(), V({ stockId: "KL123456", thumbs: [] })])).toMatchObject({ vehicles: [{ thumbs: null }, { thumbs: [] }], thumbsSupported: true });
    expect(parse([V({ thumbs: "kcar|E1001|V1|1|0001" })])).toMatchObject({ vehicles: [{ thumbs: [] }], thumbsSupported: true });
    // bad entries are dropped: the lot key's shape (4 parts, white space, non-ASCII, a part over 60, a VIN-like run in
    // either case), the numbers (0, 1000, not integers, repeated, not a list), a repeated lot, not an object
    const bad = [
      { lot_key: "kcar|E1|V1|1", seqs: [1] },
      { lot_key: "kcar|E1|V1|1|0 1", seqs: [1] },
      { lot_key: "kcar|E1|V1|1|0/1", seqs: [1] },
      { lot_key: `kcar|${"E".repeat(81)}|V1|1|1`, seqs: [1] },
      { lot_key: "kcar|E1|V1|1|0\u00071", seqs: [1] },
      { lot_key: `kcar|E1|${FULL_VIN}|1|1`, seqs: [1] },
      { lot_key: `kcar|E1|${FULL_VIN.toLowerCase()}|1|1`, seqs: [1] },
      { lot_key: K(2), seqs: [0] },
      { lot_key: K(3), seqs: [1000] },
      { lot_key: K(4), seqs: [1.5] },
      { lot_key: K(5), seqs: [2, 2] },
      { lot_key: K(6), seqs: "1,2" },
      { lot_key: K(1), seqs: [9] },
      "kcar|E1|V1|1|1",
      null,
    ];
    expect(parse([V({ thumbs: [lots[0], ...bad] })]).vehicles[0]!.thumbs).toEqual([lots[0]]);
    // the collector's lot key is not limited to ASCII (a venue code may not be): five parts without spaces, "|" or "/"
    const venue = { lot_key: "glovis|E1130|분당|B|0042", seqs: [3, 9] };
    expect(parse([V({ thumbs: [venue] })]).vehicles[0]!.thumbs).toEqual([venue]);
    // 5 lots and 200 numbers a car: the rest cut off in order
    const many = Array.from({ length: 7 }, (_, i) => ({ lot_key: K(10 + i), seqs: Array.from({ length: 60 }, (_, j) => j + 1) }));
    const cut = parse([V({ thumbs: many })]).vehicles[0]!.thumbs!;
    expect(cut.map((t) => [t.lot_key, t.seqs.length])).toEqual([[K(10), 60], [K(11), 60], [K(12), 60], [K(13), 20], [K(14), 0]]);
    expect(cut[3]!.seqs).toEqual(Array.from({ length: 20 }, (_, j) => j + 1));
    // the house of a lot key - the only part of it ever shown
    expect([K(1), "glovis|E|V|L|1", "kolon|R|0|A|1", "KCAR|E|V|L|1", "lotte|E|V|L|1"].map(siteOfLotKey)).toEqual(["kcar", "glovis", "kolon", "kcar", null]);
    expect([K(1), "kcar|E1|V1|1", `${"k".repeat(80)}|E|V|L|1`, `${"k".repeat(81)}|E|V|L|1`, "glovis|E1130|분당|B|0042", "kcar|E 1|V|L|1", `kcar|${"E".repeat(80)}|${"V".repeat(80)}|1|1`].map(isLotKey)).toEqual([true, false, true, false, true, false, true]);
    expect(isLotKey(`${"a".repeat(80)}|${"b".repeat(80)}|${"c".repeat(40)}|1|1`)).toBe(false); // over 200 in all
  });

  it("kit 0.12.4 review: a lot key with an empty venue or lane (the collector's auc.auction_lot DEFAULT '' - an 오토벨 lot without a lane badge) is the contract's shape: kept in photos.ready, sent in photos.extract, read in photos.extracted; the source, event and entry stay 1-80", () => {
    const id = newRequestId();
    // real shapes: 오토벨 without a '레인 X' badge, the collector's own X5 test key, KOLON without venue and lane
    const GL = "glovis|1136|1100||0101";
    const KC = "kcar|X5T1136|ANSEONG||7";
    const KO = "kolon|E1|||3";
    expect([GL, KC, KO].map(isLotKey)).toEqual([true, true, true]);
    // still refused: an empty source, event or entry, four or six parts, a space, "/", a VIN-like run, over 200
    for (const bad of ["|1136|1100||0101", "glovis||1100||0101", "glovis|1136|1100||", "glovis|1136||0101", "glovis|1136|1100|||0101", "glovis|1136|1 00||0101", "glovis|1136|11/0||0101", `glovis|1136|${FULL_VIN}||0101`, `${"g".repeat(80)}|${"e".repeat(80)}|${"v".repeat(38)}||1`]) {
      expect(isLotKey(bad), bad).toBe(false);
    }
    const ready = parseCrmInbound(msg("photos.ready", event("photos.ready", id, { vehicles: [{ stockId: "AB123456", site: "glovis", lots: 3, thumbs: [{ lot_key: GL, seqs: [1, 2] }, { lot_key: KC, seqs: [] }, { lot_key: KO, seqs: [4] }] }], missing: [] }), { correlationId: id, appId: "aaa" }));
    expect(ready).toMatchObject({ ok: true, photos: { vehicles: [{ thumbs: [{ lot_key: GL, seqs: [1, 2] }, { lot_key: KC, seqs: [] }, { lot_key: KO, seqs: [4] }] }], thumbsSupported: true } });
    const draft = newRequestId();
    expect(JSON.parse(photosExtractBody(id, draft, [{ stockId: "AB123456", lot_key: GL, seqs: [2, 1] }], new Date("2026-10-19T05:00:00Z")).toString("utf8")).vehicles).toEqual([{ stockId: "AB123456", lot_key: GL, seqs: [2, 1] }]);
    const done = parseCrmInbound(msg("photos.extracted", event("photos.extracted", id, { vehicles: [{ stockId: "AB123456", lot_key: GL, total: 30, extracted: 2, failed: 0, seqs: [2, 1] }], missing: [] }), { correlationId: id, appId: "aaa" }));
    expect(done).toMatchObject({ ok: true, extracted: { vehicles: [{ stockId: "AB123456", lotKey: GL, total: 30, extracted: 2, failed: 0, seqs: [2, 1] }] } });
  });

  it("kit 0.12.4 review: photos.ready says the collector serves thumbnails only when some vehicle carries thumbs; vehicles none of which carry it = a collector before v7.12.18; no vehicle at all or an error answer = not known (null) - its error token kept", () => {
    const id = newRequestId();
    const V = (o: Record<string, unknown> = {}) => ({ stockId: "AB123456", site: "kcar", lots: 2, auction: null, g9: null, usable: null, excluded: null, ...o });
    const parse = (payload: Record<string, unknown>) => {
      const r = parseCrmInbound(msg("photos.ready", event("photos.ready", id, payload), { correlationId: id, appId: "aaa" }));
      if (!r.ok || r.type !== "photos.ready") throw new Error(r.ok ? r.type : r.why);
      return r.photos;
    };
    expect(parse({ vehicles: [V({ thumbs: [] })], missing: [] })).toMatchObject({ thumbsSupported: true, error: null });
    expect(parse({ vehicles: [V()], missing: [] })).toMatchObject({ thumbsSupported: false, error: null });
    // every VIS missing (G9 stock with no auction record): nothing says the collector is old
    expect(parse({ vehicles: [], missing: ["AB123456", "KL123456"] })).toEqual({ vehicles: [], missing: ["AB123456", "KL123456"], thumbsSupported: null, error: null });
    // the collector's error answers (bad-ref · internal · too-large - vehicles left out): null, with the token
    for (const e of ["bad-ref", "internal", "too-large"]) expect(parse({ vehicles: [], missing: [], error: e })).toEqual({ vehicles: [], missing: [], thumbsSupported: null, error: e });
    // an error token is a short token; anything else is kept as "other"
    expect(parse({ vehicles: [], error: "could not list photos/2026-10-19/" })).toMatchObject({ thumbsSupported: null, error: "other" });
    expect(parse({ vehicles: [], error: `vin-${FULL_VIN}` })).toMatchObject({ error: "other" });
    expect(parse({ vehicles: [], error: 3 })).toMatchObject({ error: "other" });
  });

  it("kit 0.12.4 review: photos.extract takes a car without photo numbers (seqs null) - every photo of its lot, seqs left out of the body and not counted in the 300", () => {
    const id = newRequestId();
    const draft = newRequestId();
    const at = new Date("2026-10-19T05:00:00Z");
    const body = JSON.parse(photosExtractBody(id, draft, [{ stockId: "AB123456", lot_key: "kcar|E1001|V1|1|0001", seqs: [3, 1] }, { stockId: "KL123456", lot_key: "glovis|1136|1100||0101", seqs: null }], at).toString("utf8"));
    expect(body.vehicles).toEqual([{ stockId: "AB123456", lot_key: "kcar|E1001|V1|1|0001", seqs: [3, 1] }, { stockId: "KL123456", lot_key: "glovis|1136|1100||0101" }]);
    expect(body.draftRequestId).toBe(draft);
    // a pick of cars all without numbers is a pick too; 12 cars of 24 + 12 whole lots stay under 300
    expect(() => photosExtractBody(id, draft, [{ stockId: "AB123456", lot_key: "kcar|E1001|V1|1|0001", seqs: null }], at)).not.toThrow();
    const cars = Array.from({ length: 24 }, (_, i) => ({ stockId: `PA${String(i).padStart(6, "0")}`, lot_key: "kcar|E1001|V1|1|0001", seqs: i < 12 ? Array.from({ length: 24 }, (_, j) => j + 1) : null }));
    expect(() => photosExtractBody(id, draft, cars, at)).not.toThrow();
    // still checked: the lot key of a whole-lot car, and an empty list is not "all"
    expect(() => photosExtractBody(id, draft, [{ stockId: "AB123456", lot_key: "kcar|E1", seqs: null }], at)).toThrow(RangeError);
    expect(() => photosExtractBody(id, draft, [{ stockId: "AB123456", lot_key: "kcar|E1001|V1|1|0001", seqs: [] }], at)).toThrow(RangeError);
  });

  it("kit 0.12.4: photos.extract - 1-50 cars, each with its lot and 1-24 photo numbers in page order (300 in all), and the page's draft request id; nothing else", () => {
    const id = newRequestId();
    const draft = newRequestId();
    const at = new Date("2026-10-19T05:00:00Z");
    const v = (stockId = "AB123456", seqs: number[] = [3, 1, 2], lot_key = "kcar|E1001|V1|1|0001") => ({ stockId, lot_key, seqs });
    expect(JSON.parse(photosExtractBody(id, draft, [v(), v("KL123456", [7], "kolon|R1396|01|A|0001")], at).toString("utf8"))).toEqual({
      kind: "g9-studio/1",
      type: "photos.extract",
      requestId: id,
      siteId: "g9-promo",
      from: "crm",
      at: "2026-10-19T05:00:00.000Z",
      vehicles: [v(), v("KL123456", [7], "kolon|R1396|01|A|0001")],
      draftRequestId: draft,
    });
    // what else the caller's objects hold (the thumbnail job and idx) does not travel
    expect(JSON.parse(photosExtractBody(id, draft, [{ ...v(), job: "f".repeat(32), idx: [1, 2, 3] } as ReturnType<typeof v>], at).toString("utf8")).vehicles).toEqual([v()]);
    const car = (i: number, n: number) => v(`PA${String(i).padStart(6, "0")}`, Array.from({ length: n }, (_, j) => j + 1));
    expect(() => photosExtractBody(id, draft, Array.from({ length: 13 }, (_, i) => car(i, i === 12 ? 12 : 24)), at)).not.toThrow();
    const bad: Array<[string, () => Buffer]> = [
      ["draft id", () => photosExtractBody(id, "ABC", [v()], at)],
      ["the same ids", () => photosExtractBody(id, id, [v()], at)],
      ["request id", () => photosExtractBody("ABC", draft, [v()], at)],
      ["no car", () => photosExtractBody(id, draft, [], at)],
      ["51 cars", () => photosExtractBody(id, draft, Array.from({ length: 51 }, (_, i) => car(i, 1)), at)],
      ["a full VIN", () => photosExtractBody(id, draft, [v(FULL_VIN)], at)],
      ["a car twice", () => photosExtractBody(id, draft, [v(), v()], at)],
      ["a lot key", () => photosExtractBody(id, draft, [v("AB123456", [1], "kcar|E1|V1|1")], at)],
      ["no photo", () => photosExtractBody(id, draft, [v("AB123456", [])], at)],
      ["25 photos", () => photosExtractBody(id, draft, [car(1, 25)], at)],
      ["photo 0", () => photosExtractBody(id, draft, [v("AB123456", [0])], at)],
      ["a photo twice", () => photosExtractBody(id, draft, [v("AB123456", [4, 4])], at)],
      ["301 in all", () => photosExtractBody(id, draft, Array.from({ length: 13 }, (_, i) => car(i, i === 12 ? 13 : 24)), at)],
    ];
    for (const [what, f] of bad) expect(f, what).toThrow(RangeError);
  });

  it("kit 0.12.4: photos.extracted from the collector - per car its lot, the counts and the numbers saved, missing VIS, an error token; unknown fields dropped; anything else refused", () => {
    const id = newRequestId();
    const V = (o: Record<string, unknown> = {}) => ({ stockId: "AB123456", lot_key: "kcar|E1001|V1|1|0001", total: 3, extracted: 2, failed: 1, seqs: [3, 1], ...o });
    const parse = (payload: Record<string, unknown>, props: Record<string, unknown> = {}, over: Record<string, unknown> = {}) =>
      parseCrmInbound(msg("photos.extracted", { ...event("photos.extracted", id, payload), ...over }, { correlationId: id, appId: "aaa", ...props }));
    const why = (payload: Record<string, unknown>, props: Record<string, unknown> = {}, over: Record<string, unknown> = {}) => {
      const r = parse(payload, props, over);
      return r.ok ? "ok" : r.why;
    };
    expect(parse({ vehicles: [V()], missing: ["ZZ999999"] })).toEqual({
      ok: true,
      type: "photos.extracted",
      env: { kind: "g9-studio/1", type: "photos.extracted", requestId: id, siteId: "g9-promo", from: "aaa", at: expect.any(String) },
      extracted: { vehicles: [{ stockId: "AB123456", lotKey: "kcar|E1001|V1|1|0001", total: 3, extracted: 2, failed: 1, seqs: [3, 1] }], missing: ["ZZ999999"], error: null },
    });
    // the error: a short token, else "other"; missing defaults to []; a later repeat of a car dropped; the payload object
    const err = (e: unknown) => {
      const r = parse({ vehicles: [], error: e });
      return r.ok && r.type === "photos.extracted" ? r.extracted.error : `refused:${(r as { why: string }).why}`;
    };
    expect([err("timeout"), err("bad-ref"), err("internal"), err(null), err("could not read photos/x"), err(`vin-${FULL_VIN}`), err(3), err("")]).toEqual(["timeout", "bad-ref", "internal", null, "other", "other", "other", "other"]);
    expect(parse({ payload: { vehicles: [V(), V({ extracted: 0 })] } })).toMatchObject({ ok: true, extracted: { vehicles: [{ extracted: 2 }], missing: [] } });
    // unknown fields (an object name, an address, the bucket) never get through
    const leaky = JSON.stringify(parse({ vehicles: [V({ url: "https://storage.example/x.jpg", object: "photos/2026-10-19/x.jpg" })], missing: [], bucket: "g9-g9auto-data" }));
    for (const s of ["storage.example", "photos/2026", "g9-g9auto-data", "url", "object"]) expect(leaky, s).not.toContain(s);
    // not the shape: dead-lettered with the reason
    expect(why({})).toBe("extracted-vehicles");
    expect(why({ vehicles: Array.from({ length: 51 }, (_, i) => V({ stockId: `PA${String(i).padStart(6, "0")}` })) })).toBe("extracted-vehicles");
    expect(why({ vehicles: Array.from({ length: 50 }, (_, i) => V({ stockId: `PA${String(i).padStart(6, "0")}` })) })).toBe("ok");
    for (const bad of [V({ stockId: FULL_VIN }), V({ lot_key: "kcar|1" }), V({ lot_key: undefined }), V({ total: -1 }), V({ extracted: 10_001 }), V({ failed: "1" }), V({ seqs: [0] }), V({ seqs: [2, 2] }), V({ seqs: undefined }), "AB123456", null]) {
      expect(why({ vehicles: [bad] }), JSON.stringify(bad)).toBe("extracted-vehicle");
    }
    expect(why({ vehicles: [], missing: [FULL_VIN] })).toBe("extracted-missing");
    expect(why({ vehicles: [], missing: Array.from({ length: 101 }, (_, i) => `PA${String(i).padStart(6, "0")}`) })).toBe("extracted-missing");
    // the envelope: the collector's type (from aaa, app_id aaa)
    expect(why({ vehicles: [] }, {}, { from: "studio" })).toBe("from");
    expect(why({ vehicles: [] }, { appId: "crm" })).toBe("from");
    expect(why({ vehicles: [] }, { correlationId: newRequestId() })).toBe("correlation-id");
  });

  it("checks what arrives in crm.studio: envelope, properties and each type's payload; unknown fields ignored", () => {
    const id = newRequestId();
    const ok = (type: string, payload: Record<string, unknown>, props: Record<string, unknown> = {}) => parseCrmInbound(msg(type, event(type, id, payload), { correlationId: id, appId: "studio", ...props }));
    expect(ok("draft.started", { stage: "started", extra: 1 })).toMatchObject({ ok: true, type: "draft.started", env: { requestId: id, from: "studio" } });
    expect(ok("data.received", { ok: true, vehicles: 2, photos: 9, missing: 1 })).toMatchObject({ ok: true, received: { ok: true, vehicles: 2, photos: 9, missing: 1 } });
    expect(ok("draft.ready", READY())).toMatchObject({ ok: true, ready: READY() });
    expect(ok("draft.failed", { stage: "data", code: "timeout" })).toMatchObject({ ok: true, failed: { stage: "data", code: "timeout" } });
    // a code that is not a short token is kept as "other" (no free text in the row), and so is a token with a VIN
    expect(ok("draft.failed", { stage: "build", code: "could not read folder x" })).toMatchObject({ ok: true, failed: { code: "other" } });
    expect(ok("draft.failed", { stage: "photos", code: `photo-missing:${FULL_VIN}` })).toMatchObject({ ok: true, failed: { code: "other" } });
    expect(ok("draft.failed", { stage: "photos", code: `photo-missing:${FULL_VIN.toLowerCase()}` })).toMatchObject({ ok: true, failed: { code: "other" } });
    expect(ok("draft.failed", { stage: "photos", code: "photo-missing:3" })).toMatchObject({ ok: true, failed: { code: "photo-missing:3" } });
    // the payload may also come in a "payload" object
    expect(parseCrmInbound(msg("draft.started", { ...event("draft.started", id), payload: { stage: "started" } }))).toMatchObject({ ok: true });
    const why = (type: string, body: unknown, props: Record<string, unknown> = {}) => {
      const r = parseCrmInbound(msg(type, body, props));
      return r.ok ? "ok" : r.why;
    };
    const base = event("draft.ready", id, READY());
    expect(why("draft.ready", "{not json")).toBe("json");
    expect(why("draft.ready", "[1]")).toBe("json");
    expect(why("draft.ready", base, { contentType: "text/plain" })).toBe("content-type");
    expect(why("draft.ready", { ...base, kind: "g9-studio/2" })).toBe("kind");
    expect(why("data.request", event("data.request", id, { ref: { photoPrefix: GLOVIS } }))).toBe("type");
    expect(why("draft.started", base)).toBe("routing-key");
    expect(why("draft.ready", base, { type: "draft.failed" })).toBe("routing-key");
    expect(why("draft.ready", { ...base, requestId: id.toUpperCase() })).toBe("request-id");
    expect(why("draft.ready", base, { correlationId: newRequestId() })).toBe("correlation-id");
    expect(why("draft.ready", { ...base, siteId: "other" })).toBe("site");
    expect(why("draft.ready", { ...base, from: "crm" })).toBe("from");
    expect(why("draft.ready", base, { appId: "aaa" })).toBe("from");
    expect(why("draft.ready", { ...base, at: "2026-10-12T14:00:00+09:00" })).toBe("at");
    expect(why("draft.ready", { ...base, previewUrl: "http://g9-web-test.web.app" })).toBe("preview-url");
    expect(why("draft.ready", { ...base, draftId: "a/b" })).toBe("draft-id");
    expect(why("draft.ready", { ...base, versionName: "has space" })).toBe("version-name");
    expect(why("draft.ready", { ...base, versionName: "sites/g9-web-test/versions/v1/x" })).toBe("version-name");
    expect(why("draft.ready", { ...base, versionName: "projects/p/sites/g9-web-test/versions/v1" })).toBe("version-name");
    // the preview the approver opens must be a preview channel of the version's own site
    for (const url of [
      "https://evil.example/approve",
      "https://g9-web-test.web.app", // the live site, not a channel
      "https://other-site--c-d1.web.app",
      "https://g9-web-test--c-d1.web.app.evil.example",
      `${READY().previewUrl}/?next=x`,
      `${READY().previewUrl}/#x`,
      "https://g9-web-test--c-d1.web.app:8443",
      "https://user:pw@g9-web-test--c-d1.web.app",
    ]) {
      expect(why("draft.ready", { ...base, previewUrl: url }), url).toBe("preview-url");
    }
    expect(ok("draft.ready", { ...READY(), previewUrl: "https://g9-web-test--c-d1-x1y2.firebaseapp.com/" })).toMatchObject({ ok: true });
    expect(why("draft.ready", { ...base, configVersion: -1 })).toBe("config-version");
    expect(why("draft.ready", { ...base, photosDropped: { plateMasking: 1 } })).toBe("photos-dropped");
    expect(why("data.received", event("data.received", id, { ok: "yes", vehicles: 1, photos: 1, missing: 0 }))).toBe("received");
    expect(why("draft.failed", event("draft.failed", id, { stage: "elsewhere", code: "x" }))).toBe("stage");
    expect(why("draft.started", event("draft.started", id, { stage: "begun" }))).toBe("started");
    expect(why("draft.ready", { ...base, pad: "x".repeat(262_144) })).toBe("too-large");
  });

  it("draft.released passes STUDIO's own check of it; a body STUDIO would dead-letter is never built", () => {
    // Catalogue-STUDIO web/studio/src/contract.ts parseInbound, case "draft.released" (copied rules)
    const plain = (v: unknown, max: number) => typeof v === "string" && v.length > 0 && v.length <= max && !/[\s\p{Cc}]/u.test(v);
    const https = (u: unknown) => {
      if (typeof u !== "string" || !u || u.length > 2000 || /[\s\p{Cc}]/u.test(u)) return false;
      try {
        const x = new URL(u);
        return x.protocol === "https:" && !x.username && !x.password && !!x.hostname;
      } catch {
        return false;
      }
    };
    const studioAccepts = (b: Record<string, unknown>) => typeof b.draftId === "string" && /^[A-Za-z0-9_-]{1,60}$/.test(b.draftId) && plain(b.versionName, 200) && https(b.liveUrl) && plain(b.releaseName, 200);
    const id = newRequestId();
    const at = new Date("2026-10-12T05:00:00Z");
    const good = { draftId: "d1", versionName: READY("d1").versionName, liveUrl: "https://g9-web-test.web.app", releaseName: "sites/g9-web-test/channels/live/releases/r-d1" };
    expect(studioAccepts(JSON.parse(draftReleasedBody(id, good, at).toString("utf8")) as Record<string, unknown>)).toBe(true);
    for (const bad of [{ releaseName: "release with space" }, { releaseName: "r".repeat(201) }, { liveUrl: "http://g9-web-test.web.app" }, { versionName: "v".repeat(201) }, { versionName: "a\nb" }, { draftId: "a/b" }]) {
      expect(studioAccepts({ ...good, ...bad }), JSON.stringify(bad)).toBe(false);
      expect(() => draftReleasedBody(id, { ...good, ...bad }, at), JSON.stringify(bad)).toThrow(RangeError);
    }
  });
});

// ------------------------------------------------------------------ settings

describe("studio settings", () => {
  const ca = Buffer.from("-----BEGIN CERTIFICATE-----\nAAAA\n-----END CERTIFICATE-----\n");
  const read = () => ca;
  it("reads CRM_STUDIO_AMQP_URL, else derives /studio from CRM_AMQP_URL; vhost and scheme checked; no password in errors", () => {
    const pw = "SYNTHETICstudioSECRET0123";
    const own = studioAmqpSettingsFromEnv({ CRM_STUDIO_AMQP_URL: `amqps://crm:${pw}@g9-mq.test.internal:5671/%2Fstudio`, CRM_AMQP_CA: "/x" }, read)!;
    expect(own).toMatchObject({ hostname: "g9-mq.test.internal", vhost: "/studio", username: "crm", port: 5671 });
    const derived = studioAmqpSettingsFromEnv({ CRM_AMQP_URL: `amqps://crm:${pw}@g9-mq.test.internal:5671/%2Fvector`, CRM_AMQP_CA: "/x" }, read)!;
    expect(derived).toMatchObject({ vhost: "/studio", username: "crm", password: pw });
    expect(studioAmqpSettingsFromEnv({}, read)).toBeNull();
    const bad = (env: Record<string, string>) => {
      try {
        studioAmqpSettingsFromEnv(env, read);
        return "";
      } catch (err) {
        expect(err).toBeInstanceOf(MqConfigError);
        expect((err as Error).message).not.toContain(pw);
        return (err as Error).message;
      }
    };
    expect(bad({ CRM_STUDIO_AMQP_URL: `amqps://crm:${pw}@h:5671/%2Fvector`, CRM_AMQP_CA: "/x" })).toContain("vhost 는 /studio");
    expect(bad({ CRM_STUDIO_AMQP_URL: `amqp://crm:${pw}@h:5671/%2Fstudio`, CRM_AMQP_CA: "/x" })).toContain("CRM_STUDIO_AMQP_URL 은 amqps://");
    expect(bad({ CRM_STUDIO_AMQP_URL: `amqps://crm:${pw}@h:5671/%2Fstudio` })).toContain("CRM_AMQP_CA");
  });

  it("CRM_STUDIO_ENABLED=0 switches the CRM's sending on /studio off; unset or anything else is on", () => {
    for (const v of ["0", "false", "OFF", " no "]) expect(studioSendingEnabled({ CRM_STUDIO_ENABLED: v }), v).toBe(false);
    for (const v of [undefined, "", "1", "true", "yes"]) expect(studioSendingEnabled({ CRM_STUDIO_ENABLED: v }), String(v)).toBe(true);
  });

  it("kit 0.12.0: STUDIO_CUSTOMER_PAGES (studio-pages.env) is on for true or 1 only - unset, false or a typo leave customer pages off; the reasons name what STUDIO does today and the command", () => {
    for (const v of ["true", "1", " TRUE ", "True"]) expect(studioCustomerPagesFromEnv({ STUDIO_CUSTOMER_PAGES: v }), v).toBe(true);
    for (const v of [undefined, "", "false", "0", "yes", "on", "ture"]) expect(studioCustomerPagesFromEnv({ STUDIO_CUSTOMER_PAGES: v }), String(v)).toBe(false);
    for (const t of [CUSTOMER_PAGES_OFF_TEXT, CUSTOMER_PAGES_APPROVE_OFF]) {
      // kit 0.12.4: the installs it waits for (this kit is the CRM's part), what turning it on before them does, and the command
      for (const s of ["STUDIO 0.3.0 · 웹 설치 키트 0.1.10 · 수집기 v7.12.18 이 설치되기 전에", "공개 홍보 사이트(g9-promo)", "덮어쓰고 자동 게시됩니다(Facebook · Instagram)", "설치 뒤 sudo g9crm studio pages on"]) expect(t).toContain(s);
      for (const s of ["경매장 사진 없음", "CRM 다음 키트", "수집기 새 판"]) expect(t).not.toContain(s);
    }
    // the fixed texts of the build spec (Index.html PAGES_OFF · PAGES_APPROVE_OFF say the same - apps-script.test.ts)
    expect(CUSTOMER_PAGES_OFF_TEXT).toBe(
      "고객 사진 페이지 요청이 꺼져 있습니다 — STUDIO 0.3.0 · 웹 설치 키트 0.1.10 · 수집기 v7.12.18 이 설치되기 전에 켜면 공개 홍보 사이트(g9-promo)에 배포돼 홍보 사이트를 덮어쓰고 자동 게시됩니다(Facebook · Instagram). 설치 뒤 sudo g9crm studio pages on — 사진 정보 · 썸네일은 꺼져 있어도 됩니다",
    );
    expect(CUSTOMER_PAGES_APPROVE_OFF).toBe(
      "고객 사진 페이지가 꺼져 있어 고객에게 요청된 시안은 승인하지 않습니다 — STUDIO 0.3.0 · 웹 설치 키트 0.1.10 · 수집기 v7.12.18 이 설치되기 전에 승인하면 공개 홍보 사이트(g9-promo)를 덮어쓰고 자동 게시됩니다(Facebook · Instagram). 설치 뒤 sudo g9crm studio pages on",
    );
    expect(PLATE_CHECK_LABEL).toBe("번호판 · VIN 라벨을 확인했습니다 (가림은 선택 — 2026-10-19 결정)");
    expect(PLATE_CHECK_REQUIRED).toBe("번호판 · VIN 라벨 확인 체크가 필요합니다");
  });

  it("kit 0.12.4: STUDIO_PAGE_KEEP_DAYS (studio-pages.env, sudo g9crm studio pages keep) is 1-365 days, anything else the default 15", () => {
    expect(studioPageKeepDaysFromEnv({})).toBe(15);
    for (const [v, n] of [["1", 1], ["15", 15], [" 30 ", 30], ["365", 365], ["007", 7]] as const) expect(studioPageKeepDaysFromEnv({ STUDIO_PAGE_KEEP_DAYS: v }), v).toBe(n);
    for (const v of ["", "0", "366", "-3", "1.5", "15d", "1000", "abc"]) expect(studioPageKeepDaysFromEnv({ STUDIO_PAGE_KEEP_DAYS: v }), v).toBe(15);
  });

  it("kit 0.12.0: a request for a customer is refused while customer pages are off (nothing recorded, nothing published); an admin / CLI request is not affected", async () => {
    const published: string[] = [];
    const publisher = { publish: async (type: string) => void published.push(type) };
    await db.query(`INSERT INTO crm_customers (customer_id, channel, data) VALUES ('CTG-s0002', 'telegram', '{}')`);
    const link = { customer_id: "CTG-s0002", dispatch_id: null, created_by: "kim" };
    const off = new WebDraftFlow(db, { publisher, approver: null, log: () => {} });
    expect(off.customerPages).toBe(false);
    await expect(off.request({ reason: "manual", ref: { stockIds: ["AB123456"] }, requestedBy: "kim", link })).rejects.toThrow(CUSTOMER_PAGES_OFF_TEXT);
    expect((await db.query("SELECT 1 FROM crm_web_drafts")).rows).toHaveLength(0);
    expect(published).toEqual([]);
    expect((await off.request({ reason: "manual", ref: { stockIds: ["AB123456"] }, requestedBy: "kim" })).sent).toBe(true);
    await db.query("DELETE FROM crm_web_drafts");
    const on = new WebDraftFlow(db, { publisher, approver: null, customerPages: true, log: () => {} });
    expect((await on.request({ reason: "manual", ref: { stockIds: ["AB123456"] }, requestedBy: "kim", link })).sent).toBe(true);
    expect((await db.query("SELECT customer_id FROM crm_web_draft_links")).rows).toEqual([{ customer_id: "CTG-s0002" }]);
  });

  it("the approval call needs the functions address and a 32+ character secret (trimmed); off without them", () => {
    expect(approveConfigFromEnv({})).toBeNull();
    expect(approveConfigFromEnv({ CRM_WEB_FUNCTIONS_URL: "https://asia-northeast3-p.cloudfunctions.net" })).toBeNull();
    const cfg = approveConfigFromEnv({ CRM_WEB_FUNCTIONS_URL: "https://asia-northeast3-p.cloudfunctions.net/", CRM_WEBHOOK_SECRET: `${SECRET}  ` })!;
    expect(cfg.baseUrl).toBe("https://asia-northeast3-p.cloudfunctions.net");
    expect(cfg.secret.reveal()).toBe(SECRET);
    expect(String(cfg.secret)).toBe("[secret]");
    expect(() => approveConfigFromEnv({ CRM_WEB_FUNCTIONS_URL: "http://203.0.113.1", CRM_WEBHOOK_SECRET: SECRET })).toThrow(ConfigError);
    expect(() => approveConfigFromEnv({ CRM_WEB_FUNCTIONS_URL: "https://x.example", CRM_WEBHOOK_SECRET: "short" })).toThrow(/shorter than 32/);
  });
});

// ------------------------------------------------------------------ MQ + DB + web

let db: Db;
let web: WebMock;
beforeAll(async () => {
  db = await openTestDb();
});
beforeEach(async () => {
  await resetTestDb(db);
  web = await startWebMock({ secret: SECRET });
});
afterEach(async () => web.close());
afterAll(async () => db?.close());

function setup(o: { now?: () => Date; approver?: boolean; customerPages?: boolean; busyWaitMs?: number } = {}) {
  const broker = new FakeBroker({ topology: "studio" });
  const logs: string[] = [];
  let flow: WebDraftFlow;
  const consumer = new StudioMqClient({ connector: broker.connector, target: "amqps://g9-mq.test:5671/studio (crm)", onEvent: (e) => flow.handle(e).then(() => {}), connectWaitMs: 100, reconnectDelaysMs: [5, 10], log: (l) => logs.push(l) });
  const approver = o.approver === false ? null : new ApproveClient({ baseUrl: web.base, secret: new Secret(SECRET), timeoutMs: 2_000, ...(o.busyWaitMs !== undefined ? { busyWaitMs: o.busyWaitMs } : {}) });
  flow = new WebDraftFlow(db, { publisher: consumer, approver, now: o.now, log: (l) => logs.push(l), ...(o.customerPages ? { customerPages: true } : {}) });
  return { broker, consumer, flow, logs };
}

const statusOf = async (id: string) => (await new WebDraftRepository(db).get(id))?.status;

/** STUDIO's side of the chain for one request, on the fake broker. */
function studioSays(broker: FakeBroker, type: string, id: string, payload: Record<string, unknown>, over: Record<string, unknown> = {}) {
  return broker.publishAs("studio.flow", type, event(type, id, payload, over), { correlationId: id, appId: FROM_OF[type as keyof typeof FROM_OF] });
}

describe("the /studio client and the draft rows", () => {
  it("publishes draft.request as the contract says (confirm · mandatory · persistent · ids · app crm) and records it", async () => {
    const { broker, consumer, flow } = setup();
    await consumer.connect();
    const r = await flow.request({ reason: "manual", ref: { photoPrefix: GLOVIS }, requestedBy: "kim" });
    expect(r.sent).toBe(true);
    expect(r.row).toMatchObject({ status: "requested", reason: "manual", ref: { photoPrefix: GLOVIS }, requested_by: "kim", site_id: "g9-promo" });
    expect(r.row.request_sent_at).not.toBeNull();
    const p = broker.published.find((x) => x.routingKey === "draft.request")!;
    expect(p.exchange).toBe("studio.flow");
    expect(p.options).toMatchObject({ persistent: true, mandatory: true, contentType: "application/json", correlationId: r.row.request_id, type: "draft.request", appId: "crm" });
    expect(p.options.messageId).toMatch(/^[0-9a-f]{32}$/);
    expect(p.options.messageId).not.toBe(r.row.request_id);
    expect(typeof p.options.timestamp).toBe("number");
    expect(p.body).toMatchObject({ kind: "g9-studio/1", type: "draft.request", requestId: r.row.request_id, from: "crm", ref: { photoPrefix: GLOVIS } });
    // it reached STUDIO's queue, not the collector's or the CRM's
    expect(broker.waiting("studio.in")).toHaveLength(1);
    expect(broker.waiting("aaa.studio")).toHaveLength(0);
    // bad input never reaches the broker
    await expect(flow.request({ reason: "manual", ref: { photoPrefix: "photos/2026-10-06/x_1/" }, requestedBy: "kim" })).rejects.toThrow(/회차 폴더만/);
    await expect(flow.request({ reason: "later", ref: { stockIds: VIS }, requestedBy: "kim" })).rejects.toThrow(/사유/);
    await expect(flow.request({ reason: "stock", ref: { stockIds: VIS }, requestedBy: " " })).rejects.toThrow(/요청자/);
    expect(broker.published.filter((x) => x.routingKey === "draft.request")).toHaveLength(1);
    await consumer.close();
  });

  it("moves a row with STUDIO's events, once: duplicates and late deliveries change nothing, unknown ids are acked", async () => {
    const { broker, consumer, flow, logs } = setup();
    await consumer.connect();
    const { row } = await flow.request({ reason: "stock", ref: { stockIds: VIS }, requestedBy: "kim" });
    const id = row.request_id;
    studioSays(broker, "draft.started", id, { stage: "started" });
    await until(async () => (await statusOf(id)) === "started");
    // data.received goes to the collector and to the CRM (two bindings)
    studioSays(broker, "data.received", id, { ok: true, vehicles: 3, photos: 12, missing: 1 });
    await until(async () => (await statusOf(id)) === "data_received");
    expect(broker.waiting("aaa.studio")).toHaveLength(1);
    studioSays(broker, "draft.ready", id, READY("d7"));
    await until(async () => (await statusOf(id)) === "ready");
    // the same event again (a redelivery), and a late draft.started
    studioSays(broker, "draft.ready", id, READY("d7"));
    studioSays(broker, "draft.started", id, { stage: "started" });
    // and a draft.failed after ready: ready stays
    studioSays(broker, "draft.failed", id, { stage: "deploy", code: "late" });
    // an event for a request the CRM never made
    studioSays(broker, "draft.started", newRequestId(), { stage: "started" });
    await until(() => consumer.status().received === 7);
    await until(() => logs.filter((l) => l.startsWith("studio draft.") || l.startsWith("studio data.")).length >= 7);
    const r = (await new WebDraftRepository(db).get(id))!;
    expect(r).toMatchObject({ status: "ready", draft_id: "d7", preview_url: READY("d7").previewUrl, version_name: READY("d7").versionName, config_version: 3, expire_time: "2099-01-01T00:00:00.000Z", failure_stage: null });
    expect(r.counts).toEqual({ received: { ok: true, vehicles: 3, photos: 12, missing: 1 }, vehicles: 2, photos: 9, photosDropped: { plateMasking: 1, missing: 0 } });
    expect(r.events.map((e) => e.type)).toEqual(["draft.request", "draft.started", "data.received", "draft.ready"]);
    expect(logs.filter((l) => / (duplicate|stale|unknown)$/.test(l)).map((l) => l.split(" ").at(-1))).toEqual(["duplicate", "stale", "stale", "unknown"]);
    // everything was acked: nothing dead-lettered, nothing waiting
    expect(broker.deadLettered).toHaveLength(0);
    expect(broker.waiting("crm.studio")).toHaveLength(0);
    await consumer.close();
  });

  it("draft.failed keeps the stage and the code; invalid messages and handler errors are nacked to crm.studio.dlq", async () => {
    const { broker, consumer, flow, logs } = setup();
    await consumer.connect();
    const { row } = await flow.request({ reason: "schedule", ref: { photoPrefix: KCAR }, requestedBy: "lee" });
    studioSays(broker, "draft.failed", row.request_id, { stage: "data", code: "timeout" });
    await until(async () => (await statusOf(row.request_id)) === "failed");
    expect(await new WebDraftRepository(db).get(row.request_id)).toMatchObject({ failure_stage: "data", failure_code: "timeout" });
    // not the contract: a wrong kind, a routing key that is not the type, a body that is not JSON
    broker.publishAs("studio.flow", "draft.ready", { ...event("draft.ready", row.request_id, READY()), kind: "other" }, { correlationId: row.request_id });
    broker.publishAs("studio.flow", "draft.started", event("draft.ready", row.request_id, READY()), { correlationId: row.request_id });
    broker.publishAs("studio.flow", "draft.failed", Buffer.from("{oops"));
    await until(() => broker.deadLettered.length === 3);
    expect(broker.waiting("crm.studio.dlq")).toHaveLength(3);
    expect(logs.filter((l) => l.startsWith("studio mq invalid")).map((l) => /why=(\S+)/.exec(l)![1])).toEqual(["kind", "routing-key", "json"]);
    // a handler that keeps throwing is tried again in place, then dead-lettered
    const failing = new StudioMqClient({ connector: broker.connector, onEvent: async () => Promise.reject(new TypeError("db down")), handlerRetryDelaysMs: [5, 5], log: (l) => logs.push(l) });
    await consumer.close();
    await failing.connect();
    studioSays(broker, "draft.started", row.request_id, { stage: "started" });
    await until(() => broker.deadLettered.length === 4);
    expect(logs.filter((l) => l.startsWith("studio mq handler retry")).map((l) => /attempt=(\S+)/.exec(l)![1])).toEqual(["1/2", "2/2"]);
    expect(failing.status().handler_errors).toBe(1);
    expect(logs.at(-1)).toMatch(/^studio mq handler error type=draft.started request=[0-9a-f]{12} error=TypeError → crm.studio.dlq$/);
    expect(logs.join("\n")).not.toContain(row.request_id); // 12 digits only
    await failing.close();
  });

  it("a handler that fails for a moment (a database restart) is tried again in place: the event is applied, nothing dead-lettered", async () => {
    const { broker, consumer, flow, logs } = setup();
    await consumer.connect();
    const { row } = await flow.request({ reason: "manual", ref: { photoPrefix: GLOVIS }, requestedBy: "kim" });
    await consumer.close();
    let fails = 2;
    const flaky = new StudioMqClient({
      connector: broker.connector,
      onEvent: async (e) => {
        if (fails-- > 0) throw new TypeError("db restarting");
        await flow.handle(e);
      },
      handlerRetryDelaysMs: [5, 5, 5],
      log: (l) => logs.push(l),
    });
    await flaky.connect();
    studioSays(broker, "draft.started", row.request_id, { stage: "started" });
    await until(async () => (await statusOf(row.request_id)) === "started");
    await until(() => broker.waiting("crm.studio").length === 0 && flaky.status().received === 1);
    expect(broker.deadLettered).toHaveLength(0);
    expect(flaky.status().handler_errors).toBe(0);
    expect(logs.filter((l) => l.startsWith("studio mq handler retry"))).toHaveLength(2);
    // closing during a retry wait does not hang, and the unacked message goes back to its queue (not to the DLQ)
    const slow = new StudioMqClient({ connector: broker.connector, onEvent: async () => Promise.reject(new TypeError("db down")), handlerRetryDelaysMs: [60_000], log: (l) => logs.push(l) });
    await flaky.close();
    await slow.connect();
    studioSays(broker, "data.received", row.request_id, { ok: true, vehicles: 1, photos: 2, missing: 0 });
    await until(() => logs.filter((l) => l.startsWith("studio mq handler retry")).length === 3);
    const t0 = Date.now();
    await slow.close();
    expect(Date.now() - t0).toBeLessThan(2_000);
    expect(broker.deadLettered).toHaveLength(0);
    expect(broker.waiting("crm.studio")).toHaveLength(1);
  });

  it("a publish after an outage connects at once instead of waiting out the reconnect back-off", async () => {
    const broker = new FakeBroker({ topology: "studio" });
    broker.down = true;
    const c = new StudioMqClient({ connector: broker.connector, connectWaitMs: 1_000, reconnectDelaysMs: [60_000], log: () => {} });
    c.start();
    await until(() => c.status().state === "disconnected");
    broker.down = false;
    const id = newRequestId();
    const t0 = Date.now();
    await c.publish("draft.request", id, draftRequestBody(id, "manual", { photoPrefix: GLOVIS }, new Date()));
    expect(Date.now() - t0).toBeLessThan(1_000);
    expect(broker.waiting("studio.in")).toHaveLength(1);
    await c.close();
  });

  it("a late data.received keeps its counts and its step; any STUDIO event marks draft.request as received", async () => {
    const { broker, consumer, logs } = setup();
    await consumer.connect();
    const repo = new WebDraftRepository(db);
    // a request whose broker confirm was lost: the row says "not sent" until STUDIO answers
    const id = newRequestId();
    await repo.create({ request_id: id, site_id: "g9-promo", reason: "manual", ref: { photoPrefix: GLOVIS }, requested_by: "kim", at: "2026-10-12T05:00:00.000Z" });
    expect((await repo.get(id))!.request_sent_at).toBeNull();
    studioSays(broker, "draft.started", id, { stage: "started" }, { at: "2026-10-12T05:00:10.000Z" });
    await until(async () => (await statusOf(id)) === "started");
    expect((await repo.get(id))!.request_sent_at).not.toBeNull();
    // draft.ready handled before data.received (two consumers at once, or a redelivery)
    studioSays(broker, "draft.ready", id, READY("d4"), { at: "2026-10-12T05:03:00.000Z" });
    await until(async () => (await statusOf(id)) === "ready");
    const ready = (await repo.get(id))!;
    expect(ready.counts.received).toBeUndefined();
    studioSays(broker, "data.received", id, { ok: false, vehicles: 3, photos: 12, missing: 2 }, { at: "2026-10-12T05:01:00.000Z" });
    studioSays(broker, "data.received", id, { ok: false, vehicles: 3, photos: 12, missing: 2 }, { at: "2026-10-12T05:01:00.000Z" });
    await until(() => logs.filter((l) => l.startsWith("studio data.received") && l.endsWith(" stale")).length === 2);
    const r = (await repo.get(id))!;
    expect(r.status).toBe("ready");
    expect(r.counts).toEqual({ ...ready.counts, received: { ok: false, vehicles: 3, photos: 12, missing: 2 } });
    expect(r.events.map((e) => e.type)).toEqual(["draft.request", "draft.started", "data.received", "draft.ready"]);
    // a late event is not progress: the row's time (and an approval's 5-minute hold) stays
    expect(r.updated_at).toBe(ready.updated_at);
    await consumer.close();
  });

  it("publish errors: a routing key outside the topic permission, no queue bound, a broker nack, a missing exchange, a broker that is down", async () => {
    const { broker, consumer, flow } = setup();
    await consumer.connect();
    const id = newRequestId();
    // crm may publish draft.request / draft.released only (RabbitMQ closes the channel: 403)
    const refused = await consumer.publish("data.ready", id, Buffer.from("{}")).catch((e) => e);
    expect(refused).toBeInstanceOf(MqError);
    expect(refused.code).toBe("ACCESS_REFUSED");
    expect(refused.message).toContain("write access to topic 'data.ready'");
    await until(() => consumer.status().state === "connected" && consumer.status().reconnects === 1);
    // unroutable (the binding is gone): basic.return before the confirm -> NO_ROUTE
    broker.bindings.set("studio.flow", STUDIO_BINDINGS.filter(([k]) => k !== "draft.released").map(([k, q]) => [k, q]));
    expect((await consumer.publish("draft.released", id, Buffer.from("{}")).catch((e) => e)).code).toBe("NO_ROUTE");
    broker.nackPublishes = true;
    expect((await consumer.publish("draft.request", id, Buffer.from("{}")).catch((e) => e)).code).toBe("NACKED");
    broker.nackPublishes = false;
    // no studio.flow on the broker: the install is older than kit 0.11.0
    const bare = new FakeBroker({ topology: "studio" });
    bare.bindings.delete("studio.flow");
    const old = new StudioMqClient({ connector: bare.connector, reconnect: false, log: () => {} });
    const missing = await old.connect().catch((e) => e);
    expect(missing.code).toBe("TOPOLOGY_MISSING");
    expect(missing.message).toContain("bootstrap.sh 를 다시 실행");
    await old.close();
    // the broker is down: the request is recorded, not confirmed, and sent again by the service later
    await consumer.close();
    broker.down = true;
    const offline = new StudioMqClient({ connector: broker.connector, connectWaitMs: 50, reconnectDelaysMs: [20], log: () => {} });
    let clock = Date.parse("2026-10-12T05:00:00Z");
    const later = new WebDraftFlow(db, { publisher: offline, approver: null, now: () => new Date(clock), log: () => {} });
    const r = await later.request({ reason: "price", ref: { stockIds: [VIS[0]!] }, requestedBy: "kim" });
    expect(r).toMatchObject({ sent: false });
    expect(r.error).toContain("연결되어 있지 않습니다");
    expect(r.row.request_sent_at).toBeNull();
    expect(await later.resendUnsent()).toEqual({ requests: 0, released: 0, errors: 0 }); // younger than a minute
    broker.down = false;
    clock += 61_000;
    await until(() => offline.status().state === "connected", 2_000);
    expect(await later.resendUnsent()).toEqual({ requests: 1, released: 0, errors: 0 });
    expect((await new WebDraftRepository(db).get(r.row.request_id))!.request_sent_at).not.toBeNull();
    expect(await later.resendUnsent()).toEqual({ requests: 0, released: 0, errors: 0 });
    expect(broker.published.filter((x) => x.routingKey === "draft.request" && (x.body as { requestId: string }).requestId === r.row.request_id)).toHaveLength(1);
    await offline.close();
  });

  it("kit 0.12.3: draft.request of a customer's page carries audience customer - on the resend too; an admin request does not", async () => {
    const { broker, consumer } = setup();
    await db.query(`INSERT INTO crm_customers (customer_id, channel, data) VALUES ('CTG-s0003', 'telegram', '{}')`);
    let clock = Date.parse("2026-10-19T05:00:00Z");
    let fail = true;
    const publisher = { publish: async (type: StudioType, id: string, body: Buffer) => (fail ? Promise.reject(new MqError("NOT_CONNECTED", "MQ(/studio)에 연결되어 있지 않습니다")) : consumer.publish(type, id, body)) };
    const flow = new WebDraftFlow(db, { publisher, approver: null, customerPages: true, now: () => new Date(clock), log: () => {} });
    await consumer.connect();
    const r = await flow.request({ reason: "manual", ref: { stockIds: ["AB123456"] }, requestedBy: "kim", link: { customer_id: "CTG-s0003", dispatch_id: null, created_by: "kim" } });
    expect(r).toMatchObject({ sent: false });
    fail = false;
    clock += 61_000;
    expect(await flow.resendUnsent()).toEqual({ requests: 1, released: 0, errors: 0 });
    expect(broker.waiting("studio.in")).toEqual([expect.objectContaining({ type: "draft.request", requestId: r.row.request_id, audience: "customer" })]);
    await db.query("UPDATE crm_web_drafts SET status = 'failed' WHERE request_id = $1", [r.row.request_id]);
    const admin = await flow.request({ reason: "stock", ref: { stockIds: ["AB123456"] }, requestedBy: "kim" });
    expect(admin.sent).toBe(true);
    expect(broker.waiting("studio.in").at(-1)).toMatchObject({ type: "draft.request", requestId: admin.row.request_id });
    expect(broker.waiting("studio.in").at(-1)).not.toHaveProperty("audience");
    await consumer.close();
  });

  it("kit 0.12.3: photos.info goes to the collector's queue, photos.ready comes back into crm_photo_info (once; newer kept, unknown acked), a photos.extracted of no pick is acked (kit 0.12.4); rows go after 24 h", async () => {
    let clock = Date.parse("2026-10-19T05:00:00Z");
    const { broker, consumer, flow, logs } = setup({ now: () => new Date(clock) });
    await db.query(`INSERT INTO crm_customers (customer_id, channel, data) VALUES ('CWA-p0001', 'whatsapp', '{}')`);
    await consumer.connect();
    const id = newRequestId();
    const ask = { requestId: id, screenRequest: "req-0123-0001", customerId: "CWA-p0001", dispatchId: "D-1", vis: ["AB123456", "KL123456", "ZZ999999"], requestedBy: "apps-script:owner@example.com" };
    const r = await flow.photosInfo(ask);
    expect(r).toMatchObject({ sent: true, error: null, row: { request_id: id, screen_request: "req-0123-0001", customer_id: "CWA-p0001", dispatch_id: "D-1", vis: ask.vis, requested_at: "2026-10-19T05:00:00.000Z", answered_at: null, answer: null } });
    expect(r.row.sent_at).not.toBeNull();
    const p = broker.published.find((x) => x.routingKey === "photos.info")!;
    expect(p.options).toMatchObject({ persistent: true, mandatory: true, contentType: "application/json", correlationId: id, type: "photos.info", appId: "crm" });
    expect(p.body).toEqual({ kind: "g9-studio/1", type: "photos.info", requestId: id, siteId: "g9-promo", from: "crm", at: "2026-10-19T05:00:00.000Z", ref: { stockIds: ask.vis } });
    // the collector's queue, not STUDIO's
    expect(broker.waiting("aaa.studio")).toHaveLength(1);
    expect(broker.waiting("studio.in")).toHaveLength(0);
    // the same request again (a bridge retry): nothing published twice
    expect(await flow.photosInfo(ask)).toMatchObject({ sent: true, row: { request_id: id } });
    expect(broker.published.filter((x) => x.routingKey === "photos.info")).toHaveLength(1);
    // the collector answers: only the VIS asked for are kept
    const vehicle = (stockId: string, o: Record<string, unknown> = {}) => ({ stockId, site: "kcar", lots: 1, auction: { sourcePhotos: 20, extracted: true, extractedPhotos: 18, extractedOn: "2026-10-18" }, g9: null, usable: { required: 10, notRequired: 18 }, excluded: null, ...o });
    const answer = (at: string, vs: unknown[], missing: string[]) => broker.publishAs("studio.flow", "photos.ready", event("photos.ready", id, { vehicles: vs, missing }, { at }), { correlationId: id, appId: "aaa" });
    answer("2026-10-19T05:00:02.000Z", [vehicle("AB123456"), vehicle("KL123456", { site: "kolon", auction: { sourcePhotos: 12, extracted: false, extractedPhotos: 0, extractedOn: null }, usable: { required: 0, notRequired: 0 } }), vehicle("PA000009")], ["ZZ999999"]);
    const waited = await flow.waitPhotoInfo(id, 2_000, 20);
    expect(waited).toMatchObject({ request_id: id, answer: { at: "2026-10-19T05:00:02.000Z", missing: ["ZZ999999"] } });
    expect(waited!.answered_at).toBe("2026-10-19T05:00:00.000Z");
    expect(waited!.answer!.vehicles.map((v) => [v.stockId, v.site, v.auction?.extracted])).toEqual([["AB123456", "kcar", true], ["KL123456", "kolon", false]]);
    // a redelivery (the same time) and an older answer change nothing; a newer one replaces the answer (duplicate both ways)
    answer("2026-10-19T05:00:02.000Z", [vehicle("AB123456", { lots: 5 })], []);
    answer("2026-10-19T05:00:01.000Z", [vehicle("AB123456", { lots: 6 })], []);
    answer("2026-10-19T05:00:03.000Z", [vehicle("AB123456", { lots: 7 })], []);
    // an answer to a request the CRM never made, and a photos.extracted of a pick the CRM does not hold (kit 0.12.4)
    broker.publishAs("studio.flow", "photos.ready", event("photos.ready", newRequestId(), { vehicles: [], missing: [] }), { appId: "aaa" });
    broker.publishAs("studio.flow", "photos.extracted", event("photos.extracted", id, { vehicles: [] }), { correlationId: id, appId: "aaa" });
    await until(() => consumer.status().received === 6);
    await until(() => logs.filter((l) => l.startsWith("studio photos.ready")).length === 5);
    expect(logs.filter((l) => l.startsWith("studio photos.ready")).map((l) => l.replace(/request=[0-9a-f]{12}/u, "request=X"))).toEqual([
      "studio photos.ready request=X applied vehicles=3 missing=1",
      "studio photos.ready request=X duplicate vehicles=1 missing=0",
      "studio photos.ready request=X duplicate vehicles=1 missing=0",
      "studio photos.ready request=X duplicate vehicles=1 missing=0",
      "studio photos.ready request=X unknown vehicles=0 missing=0",
    ]);
    const row = (await new PhotoInfoRepository(db).get(id))!;
    expect(row.answer).toMatchObject({ at: "2026-10-19T05:00:03.000Z", vehicles: [{ stockId: "AB123456", lots: 7 }], missing: [] });
    expect(row.answered_at).toBe("2026-10-19T05:00:00.000Z");
    expect(broker.deadLettered).toEqual([]);
    expect(logs.some((l) => /^studio photos\.extracted request=[0-9a-f]{12} unknown vehicles=0 extracted=0 failed=0$/u.test(l))).toBe(true);
    // nothing of a body in the logs: request ids by their first 12 digits, counts only
    expect(logs.join("\n")).not.toMatch(new RegExp(`${id}|AB123456|KL123456|CWA-p0001`, "u"));
    // no answer within the wait: the row as it is
    const quiet = newRequestId();
    await flow.photosInfo({ ...ask, requestId: quiet, screenRequest: "req-0123-0002" });
    const t0 = Date.now();
    expect(await flow.waitPhotoInfo(quiet, 200, 20)).toMatchObject({ request_id: quiet, answered_at: null });
    expect(Date.now() - t0).toBeGreaterThanOrEqual(150);
    expect(await flow.waitPhotoInfo(newRequestId(), 200, 20)).toBeNull();
    // the studio service's pass drops rows older than 24 hours
    clock += 24 * 3_600_000 - 1_000;
    expect(await flow.prunePhotoInfo()).toBe(0);
    clock += 2_000;
    expect(await flow.prunePhotoInfo()).toBe(2);
    expect((await db.query("SELECT count(*)::int AS n FROM crm_photo_info")).rows[0]).toEqual({ n: 0 });
    await consumer.close();
  });

  it("kit 0.12.3: photos.info needs MQ (not customer pages); bad input refused; an MQ VM set up before 0.12.3 (no topic permission, no binding) is named", async () => {
    await db.query(`INSERT INTO crm_customers (customer_id, channel, data) VALUES ('CTG-p0002', 'telegram', '{}')`);
    const ask = { requestId: newRequestId(), screenRequest: "req-0123-0003", customerId: "CTG-p0002", dispatchId: null, vis: ["AB123456"], requestedBy: "kim" };
    const none = new WebDraftFlow(db, { publisher: null, approver: null, log: () => {} });
    await expect(none.photosInfo(ask)).rejects.toThrow(DraftInputError);
    await expect(none.photosInfo(ask)).rejects.toThrow(/MQ\(\/studio\) 접속 정보가 없어/u);
    const off = new WebDraftFlow(db, { publisher: null, publisherOff: STUDIO_OFF_TEXT, approver: null, log: () => {} });
    await expect(off.photosInfo(ask)).rejects.toThrow(STUDIO_OFF_TEXT);
    // customer pages off (the default) does not stop it: it is information
    const { broker, consumer, flow } = setup();
    expect(flow.customerPages).toBe(false);
    await consumer.connect();
    for (const [o, error] of [
      [{ vis: [] }, "하나 이상"],
      [{ vis: [FULL_VIN] }, "VIS 8자리"],
      [{ vis: ["AB123456", "AB123456"] }, "두 번"],
      [{ requestedBy: " " }, "요청자"],
    ] as const) {
      await expect(flow.photosInfo({ ...ask, ...o })).rejects.toThrow(error);
    }
    await expect(flow.photosInfo({ ...ask, requestId: "nothex" })).rejects.toThrow(RangeError);
    expect((await db.query("SELECT count(*)::int AS n FROM crm_photo_info")).rows[0]).toEqual({ n: 0 });
    // an MQ VM whose setup_mq_vm.sh predates 0.12.3: crm may not write photos.info (403) - said so, the row keeps it
    broker.topicWrite.set("studio.flow", /^(draft\.request|draft\.released)$/);
    const refused = await flow.photosInfo(ask);
    expect(refused).toMatchObject({ sent: false, row: { sent_at: null } });
    expect(refused.error).toBe(`${MQ_VM_OLD} (photos.info 쓰기 권한 없음)`);
    expect(refused.row.send_error).toBe(refused.error);
    await until(() => consumer.status().state === "connected");
    // ... or it may, but nothing is bound to photos.info (definitions.json of an older kit): returned, said so; a retry of
    // the same request sends it again, and once the VM is set up it goes
    broker.topicWrite.set("studio.flow", /^(draft\.request|draft\.released|photos\.info|photos\.extract)$/);
    broker.bindings.set("studio.flow", STUDIO_BINDINGS.filter(([k]) => !k.startsWith("photos.")).map(([k, q]) => [k, q]));
    const returned = await flow.photosInfo(ask);
    expect(returned).toMatchObject({ sent: false, error: `${MQ_VM_OLD} (photos.info 를 받을 큐 없음)` });
    expect(MQ_VM_OLD).toBe("MQ VM 설정이 옛 판입니다 — Cloud Shell 에서 0.12.3 키트로 bootstrap.sh 를 다시 실행하세요");
    broker.bindings.set("studio.flow", STUDIO_BINDINGS.map(([k, q]) => [k, q]));
    expect(await flow.photosInfo(ask)).toMatchObject({ sent: true, error: null, row: { send_error: null } });
    expect(broker.waiting("aaa.studio")).toHaveLength(1);
    // a draft.request is still a draft.request: an older VM's routing for it is untouched
    await consumer.close();
  });

  it("kit 0.12.4: photos.extract goes to the collector's queue (once per pick), photos.extracted comes back into crm_photo_picks (once; newer kept, unknown acked); an unanswered pick goes once more after 30 minutes; picks go after 30 days", async () => {
    const t0 = Date.parse("2026-10-19T05:00:00Z");
    let clock = t0;
    const { broker, consumer, flow, logs } = setup({ now: () => new Date(clock) });
    await db.query(`INSERT INTO crm_customers (customer_id, channel, data) VALUES ('CTG-x0001', 'telegram', '{}')`);
    await consumer.connect();
    const pickId = newRequestId();
    const draft = newRequestId();
    const L1 = "kcar|E1001|V1|1|0001";
    const vehicles = [
      { stockId: "AB123456", lot_key: L1, seqs: [3, 1], job: "f".repeat(32), idx: [2, 1] },
      { stockId: "KL123456", lot_key: "kolon|R1396|01|A|0001", seqs: [7], job: "f".repeat(32), idx: [1] },
    ];
    const ask = { pickId, draftRequestId: draft, screenRequest: "req-0124-0001", customerId: "CTG-x0001", dispatchId: "D-1", vehicles, requestedBy: "apps-script:owner@example.com" };
    const r = await flow.photosExtract(ask);
    expect(r).toMatchObject({ sent: true, error: null, row: { pick_id: pickId, draft_request_id: draft, screen_request: "req-0124-0001", customer_id: "CTG-x0001", dispatch_id: "D-1", vehicles, answer: null, requested_at: "2026-10-19T05:00:00.000Z" } });
    const p = broker.published.find((x) => x.routingKey === "photos.extract")!;
    expect(p.options).toMatchObject({ persistent: true, mandatory: true, contentType: "application/json", correlationId: pickId, type: "photos.extract", appId: "crm" });
    expect(p.body).toEqual({
      kind: "g9-studio/1",
      type: "photos.extract",
      requestId: pickId,
      siteId: "g9-promo",
      from: "crm",
      at: "2026-10-19T05:00:00.000Z",
      vehicles: vehicles.map(({ stockId, lot_key, seqs }) => ({ stockId, lot_key, seqs })),
      draftRequestId: draft,
    });
    // the collector's queue, not STUDIO's
    expect(broker.waiting("aaa.studio")).toHaveLength(1);
    expect(broker.waiting("studio.in")).toHaveLength(0);
    // the same pick again (a bridge retry): nothing published twice
    expect(await flow.photosExtract(ask)).toMatchObject({ sent: true, error: null });
    expect(broker.published.filter((x) => x.routingKey === "photos.extract")).toHaveLength(1);
    // no answer: after 29 minutes nothing, after 31 once more with the same request id, then never again
    clock = t0 + 29 * 60_000;
    expect(await flow.resendPicks()).toEqual({ resent: 0, errors: 0 });
    clock = t0 + 31 * 60_000;
    expect(await flow.resendPicks()).toEqual({ resent: 1, errors: 0 });
    expect(await flow.resendPicks()).toEqual({ resent: 0, errors: 0 });
    expect(broker.published.filter((x) => x.routingKey === "photos.extract").map((x) => (x.body as { requestId: string; draftRequestId: string }) ).map((b) => [b.requestId, b.draftRequestId])).toEqual([[pickId, draft], [pickId, draft]]);
    expect((await flow.picks.get(pickId))!.resent_at).toBe("2026-10-19T05:31:00.000Z");
    // the collector answers (a car the pick did not send is not kept), an older answer changes nothing, a newer one is kept
    const V = (stockId: string, extracted: number, seqs: number[], lot_key = L1) => ({ stockId, lot_key, total: 2, extracted, failed: 2 - extracted, seqs });
    const answer = (at: string, vs: unknown[], missing: string[], error?: string) =>
      broker.publishAs("studio.flow", "photos.extracted", event("photos.extracted", pickId, { vehicles: vs, missing, ...(error ? { error } : {}) }, { at }), { correlationId: pickId, appId: "aaa" });
    answer("2026-10-19T05:31:00.000Z", [V("AB123456", 2, [3, 1]), V("ZZ999999", 1, [1])], ["KL123456"]);
    answer("2026-10-19T05:30:00.000Z", [V("AB123456", 0, [])], []);
    answer("2026-10-19T05:32:00.000Z", [V("AB123456", 1, [3])], ["KL123456"], "timeout");
    broker.publishAs("studio.flow", "photos.extracted", event("photos.extracted", newRequestId(), { vehicles: [] }), { appId: "aaa" });
    await until(() => logs.filter((l) => l.startsWith("studio photos.extracted")).length === 4);
    expect(logs.filter((l) => l.startsWith("studio photos.extracted")).map((l) => l.replace(/request=[0-9a-f]{12}/u, "request=X"))).toEqual([
      "studio photos.extracted request=X applied vehicles=2 extracted=3 failed=1",
      "studio photos.extracted request=X duplicate vehicles=1 extracted=0 failed=2",
      "studio photos.extracted request=X duplicate vehicles=1 extracted=1 failed=1",
      "studio photos.extracted request=X unknown vehicles=0 extracted=0 failed=0",
    ]);
    expect(await flow.picks.get(pickId)).toMatchObject({
      answered_at: "2026-10-19T05:31:00.000Z",
      answer: { at: "2026-10-19T05:32:00.000Z", vehicles: [{ stockId: "AB123456", lotKey: L1, total: 2, extracted: 1, failed: 1, seqs: [3] }], missing: ["KL123456"], error: "timeout" },
    });
    expect(broker.deadLettered).toEqual([]);
    // nothing of a body in the logs: request ids by their first 12 digits, counts only
    expect(logs.join("\n")).not.toMatch(new RegExp(`${pickId}|${draft}|kcar\\|E1001|AB123456|KL123456|CTG-x0001`, "u"));
    // answered: never sent again; the pick goes after 30 days
    clock = t0 + 120 * 60_000;
    expect(await flow.resendPicks()).toEqual({ resent: 0, errors: 0 });
    clock = t0 + 30 * 86_400_000 - 1_000;
    expect(await flow.prunePicks()).toBe(0);
    clock += 2_000;
    expect(await flow.prunePicks()).toBe(1);
    expect(await flow.picks.get(pickId)).toBeNull();
    await consumer.close();
  });

  it("kit 0.12.4: photos.extract needs MQ; bad input refused before anything is written; a publish the MQ VM refuses is kept on the pick (named when it predates 0.12.3) and goes once allowed", async () => {
    await db.query(`INSERT INTO crm_customers (customer_id, channel, data) VALUES ('CTG-x0002', 'telegram', '{}')`);
    const car = { stockId: "AB123456", lot_key: "kcar|E1001|V1|1|0001", seqs: [1, 2], job: "f".repeat(32), idx: [1, 2] };
    const ask = { pickId: newRequestId(), draftRequestId: newRequestId(), screenRequest: "req-0124-0002", customerId: "CTG-x0002", dispatchId: null, vehicles: [car], requestedBy: "kim" };
    const none = new WebDraftFlow(db, { publisher: null, approver: null, log: () => {} });
    await expect(none.photosExtract(ask)).rejects.toThrow(/MQ\(\/studio\) 접속 정보가 없어/u);
    const off = new WebDraftFlow(db, { publisher: null, publisherOff: STUDIO_OFF_TEXT, approver: null, log: () => {} });
    await expect(off.photosExtract(ask)).rejects.toThrow(STUDIO_OFF_TEXT);
    const { broker, consumer, flow } = setup();
    await consumer.connect();
    for (const o of [{ vehicles: [] }, { vehicles: [{ ...car, seqs: [] }] }, { vehicles: [{ ...car, lot_key: "kcar|1" }] }, { vehicles: [{ ...car, stockId: FULL_VIN }] }, { draftRequestId: ask.pickId }]) {
      await expect(flow.photosExtract({ ...ask, ...o }), JSON.stringify(o)).rejects.toThrow(DraftInputError);
    }
    await expect(flow.photosExtract({ ...ask, requestedBy: " " })).rejects.toThrow("요청자");
    await expect(flow.photosExtract({ ...ask, pickId: "nothex" })).rejects.toThrow(RangeError);
    expect((await db.query("SELECT count(*)::int AS n FROM crm_photo_picks")).rows[0]).toEqual({ n: 0 });
    // an MQ VM whose setup_mq_vm.sh predates 0.12.3: crm may not write photos.extract (403) - said so, the pick keeps it
    broker.topicWrite.set("studio.flow", /^(draft\.request|draft\.released|photos\.info)$/);
    const refused = await flow.photosExtract(ask);
    expect(refused).toMatchObject({ sent: false, row: { sent_at: null } });
    expect(refused.error).toBe(`${MQ_VM_OLD} (photos.extract 쓰기 권한 없음)`);
    expect(refused.row.send_error).toBe(refused.error);
    await until(() => consumer.status().state === "connected");
    broker.topicWrite.set("studio.flow", /^(draft\.request|draft\.released|photos\.info|photos\.extract)$/);
    expect(await flow.photosExtract(ask)).toMatchObject({ sent: true, error: null, row: { send_error: null } });
    expect(broker.waiting("aaa.studio")).toHaveLength(1);
    await consumer.close();
  });
});

// ------------------------------------------------------------------ kit 0.12.5: AAA inquiry marking and tracking

describe("kit 0.12.5: AAA inquiry marking and per-customer tracking (mark.* · track.event)", () => {
  // synthetic ids, VIS and lot keys (the collector's shape: venue / lane may be empty)
  const INQ = "Q-20261024093000-a1b2c3";
  const CUST = "CTG-m0001";
  const K1 = "kcar|E1001|ANSEONG||7";
  const K2 = "kcar|E1001|ANSEONG||8";
  const G1 = "glovis|1136|1100||0101";
  const KO = "kolon|R1396|01||0001";
  const T0 = Date.parse("2026-10-24T00:00:00.000Z");
  const iso = (sec: number) => new Date(T0 + sec * 1000).toISOString();
  const env = (type: string, id: string, at: string) => ({ kind: "g9-studio/1", type, requestId: id, siteId: "g9-promo", from: "crm", at });
  /** A message of the collector as the consumer hands it over (parsed by the contract). */
  const answer = (type: string, id: string, payload: Record<string, unknown>, at: string) => {
    const x = parseCrmInbound(msg(type, event(type, id, payload, { at }), { correlationId: id, appId: "aaa" }));
    if (!x.ok) throw new Error(`refused: ${x.why}`);
    return x;
  };
  /** A /studio flow whose publisher is a stand-in (`s.fail` makes it throw), on its own clock. */
  function standIn(clock: () => Date) {
    const sent: Array<{ type: string; id: string; body: Record<string, unknown> }> = [];
    const logs: string[] = [];
    const s = { fail: null as Error | null, attempts: 0 };
    const flow = new WebDraftFlow(db, {
      publisher: {
        publish: async (type, id, body) => {
          s.attempts += 1;
          if (s.fail) throw s.fail;
          sent.push({ type, id, body: JSON.parse(body.toString("utf8")) as Record<string, unknown> });
        },
      },
      approver: null,
      now: clock,
      log: (l) => logs.push(l),
    });
    return { flow, sent, logs, s };
  }
  const cars = async (inquiry = INQ) =>
    (await new MarkRepository(db).marksOf([inquiry])).map((m) => ({ lot: m.lot_key, status: m.status, active: m.active, mark: m.mark_id, since: m.since, until: m.until, ended: m.ended })).sort((a, b) => a.lot.localeCompare(b.lot));
  const setInput = (o: Record<string, unknown> = {}) => ({
    requestId: markRequestId("crm-mark-set:req-0125-0001"),
    source: "screen" as const,
    screenRequest: "req-0125-0001",
    inquiryId: INQ,
    customerId: CUST,
    country: null as string | null,
    vehicles: [{ lot_key: K1, vis: "AB123456" as string | null }],
    by: "apps-script:owner@example.com",
    ...o,
  });

  /** AUTO AUCTION ANALYSIS collector/src/crm/demand.ts parseMarkSet (v7.12.21), the rules copied: false = it answers bad-ref. */
  const collectorTakes = (v: Record<string, unknown>): boolean => {
    const REF = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$/;
    const LOT = /^(kcar|glovis|kolon)\|[^|\s]{1,40}\|[^|\s]{0,20}\|[^|\s]{0,20}\|[^|\s]{1,40}$/;
    const inquiryId = typeof v.inquiryId === "string" ? v.inquiryId.trim() : "";
    const customerRef = typeof v.customerRef === "string" ? v.customerRef.trim() : "";
    if (!REF.test(inquiryId) || !REF.test(customerRef)) return false;
    if (v.country !== undefined && v.country !== null && v.country !== "" && (typeof v.country !== "string" || !/^[A-Z]{2}$/.test(v.country.trim().toUpperCase()))) return false;
    if (!Array.isArray(v.vehicles) || v.vehicles.length < 1 || v.vehicles.length > 200) return false;
    for (const x of v.vehicles as Array<Record<string, unknown>>) {
      if (!x || typeof x !== "object" || typeof x.lot_key !== "string" || !LOT.test(x.lot_key)) return false;
      if (x.on !== undefined && x.on !== null && typeof x.on !== "boolean") return false;
      if (x.vis !== undefined && x.vis !== null && x.vis !== "" && (typeof x.vis !== "string" || !/^[A-HJ-NPR-Z0-9]{8}$/.test(x.vis.trim().toUpperCase()))) return false;
    }
    return true;
  };

  it("contract: mark.set · mark.clear · mark.list - the envelope and the values on one level, as the collector takes them (no note, `by` trimmed or crm, country only when given, on only when false); a body it would answer bad-ref is never built", () => {
    const id = newRequestId();
    const at = new Date(T0);
    const set = (p: Record<string, unknown> = {}) =>
      JSON.parse(markSetBody(id, { inquiryId: INQ, customerRef: CUST, country: "KZ", by: "  apps-script:owner@example.com ", vehicles: [{ lot_key: K1, vis: "AB123456" }, { lot_key: G1, vis: null, on: false }], ...p } as Parameters<typeof markSetBody>[1], at).toString("utf8")) as Record<string, unknown>;
    expect(set()).toEqual({ ...env("mark.set", id, iso(0)), inquiryId: INQ, customerRef: CUST, country: "KZ", by: "apps-script:owner@example.com", vehicles: [{ lot_key: K1, vis: "AB123456" }, { lot_key: G1, on: false }] });
    expect(collectorTakes(set())).toBe(true);
    expect(set({ country: null, by: " ", vehicles: [{ lot_key: KO, vis: null, on: true }] })).toEqual({ ...env("mark.set", id, iso(0)), inquiryId: INQ, customerRef: CUST, by: "crm", vehicles: [{ lot_key: KO }] });
    const many = (n: number) => Array.from({ length: n }, (_, i) => ({ lot_key: `kcar|E1001|ANSEONG||${i + 1}`, vis: null }));
    expect(collectorTakes(set({ vehicles: many(200) }))).toBe(true);
    for (const bad of [
      { inquiryId: "" },
      { inquiryId: "-Q1" },
      { inquiryId: "Q 1" },
      { inquiryId: `Q${"1".repeat(64)}` },
      { customerRef: "고객1" },
      { country: "kz" },
      { country: "KAZ" },
      { by: "x".repeat(41) },
      { by: "a\u0007b" },
      { vehicles: [] },
      { vehicles: many(201) },
      { vehicles: [{ lot_key: K1, vis: null }, { lot_key: K1, vis: "AB123456" }] },
      { vehicles: [{ lot_key: "kcar|E1001", vis: null }] },
      { vehicles: [{ lot_key: "dashboard|R1|V|1|2", vis: null }] },
      { vehicles: [{ lot_key: `kcar|E1001|ANSEONG||${"1".repeat(41)}`, vis: null }] },
      { vehicles: [{ lot_key: `kcar|E1001|${"V".repeat(21)}||7`, vis: null }] },
      { vehicles: [{ lot_key: `kcar|${FULL_VIN}|V||1`, vis: null }] },
      { vehicles: [{ lot_key: "kcar|E1001|V||7\u0001", vis: null }] },
      { vehicles: [{ lot_key: K1, vis: "AB12345O" }] },
      { vehicles: [{ lot_key: K1, vis: null, on: "no" }] },
    ]) {
      expect(() => set(bad), JSON.stringify(bad).slice(0, 80)).toThrow(RangeError);
    }
    // the CRM's own check is the collector's: a lot key it takes, the CRM sends (empty venue and lane included)
    for (const k of [K1, G1, KO, "kcar|AC20261030|ANSEONG||7"]) expect([k, isMarkLotKey(k), collectorTakes(set({ vehicles: [{ lot_key: k, vis: null }] }))]).toEqual([k, true, true]);
    expect(() => markSetBody("ABC", { inquiryId: INQ, customerRef: CUST, country: null, by: "", vehicles: [{ lot_key: K1, vis: null }] }, at)).toThrow(RangeError);
    // clear and list: exactly one of inquiryId · customerRef
    expect(JSON.parse(markClearBody(id, { inquiryId: INQ }, at).toString("utf8"))).toEqual({ ...env("mark.clear", id, iso(0)), inquiryId: INQ });
    expect(JSON.parse(markListBody(id, { inquiryId: INQ }, at).toString("utf8"))).toEqual({ ...env("mark.list", id, iso(0)), inquiryId: INQ });
    expect(JSON.parse(markClearBody(id, { customerRef: CUST }, at).toString("utf8"))).toEqual({ ...env("mark.clear", id, iso(0)), customerRef: CUST });
    for (const bad of [{}, { inquiryId: INQ, customerRef: CUST }, { inquiryId: "a b" }, { customerRef: "" }, { inquiryId: 7 }]) {
      expect(() => markClearBody(id, bad as never, at), JSON.stringify(bad)).toThrow(RangeError);
      expect(() => markListBody(id, bad as never, at), JSON.stringify(bad)).toThrow(RangeError);
    }
  });

  it("contract: mark.result · mark.state · track.event from the collector - what the CRM keeps of each; a bad car, mark or event is dropped, not the message; texts cleaned; refused only for a bad envelope, a track.event without its refs or with over 100 events", () => {
    const id = newRequestId();
    const parse = (type: string, payload: Record<string, unknown>, over: Record<string, unknown> = {}) => parseCrmInbound(msg(type, event(type, id, payload, over), { correlationId: id, appId: "aaa" }));
    // mark.result of a mark.set (the collector's markResultBody: its fields on the envelope's level)
    const r = parse("mark.result", {
      inquiryId: INQ,
      customerRef: CUST,
      country: "ae",
      vehicles: [
        { lot_key: K1, vis: "AB123456", status: "marked", markId: 4121 },
        { lot_key: G1, vis: "lower123", status: "already", markId: 4100 },
        { lot_key: KO, vis: null, status: "unknown_lot" },
        { lot_key: "kcar|E1001", vis: "AB123456", status: "marked", markId: 1 },
        { lot_key: K2, status: "deleted", markId: 2 },
        { lot_key: K1, status: "already", markId: 4121 },
        "car",
        null,
        { lot_key: "kcar|E1001|ANSEONG||9", status: "no_identity", markId: 0 },
      ],
    });
    expect(r).toEqual({
      ok: true,
      type: "mark.result",
      env: { kind: "g9-studio/1", type: "mark.result", requestId: id, siteId: "g9-promo", from: "aaa", at: expect.any(String) },
      result: {
        inquiryId: INQ,
        customerRef: CUST,
        country: "AE",
        cleared: null,
        vehicles: [
          { lotKey: K1, vis: "AB123456", status: "marked", markId: 4121 },
          { lotKey: G1, vis: null, status: "already", markId: 4100 },
          { lotKey: KO, vis: null, status: "unknown_lot", markId: null },
          { lotKey: "kcar|E1001|ANSEONG||9", vis: null, status: "no_identity", markId: null },
        ],
        error: null,
      },
    });
    // a mark.clear's answer, error answers (bad-ref · internal kept, anything else other), 200 cars at most
    expect(parse("mark.result", { cleared: 3 })).toMatchObject({ ok: true, result: { inquiryId: null, customerRef: null, country: null, cleared: 3, vehicles: [], error: null } });
    expect(parse("mark.result", { error: "bad-ref" })).toMatchObject({ ok: true, result: { vehicles: [], cleared: null, error: "bad-ref" } });
    expect(parse("mark.result", { error: "internal" })).toMatchObject({ result: { error: "internal" } });
    expect(parse("mark.result", { error: `trace ${FULL_VIN}` })).toMatchObject({ result: { error: "other" } });
    expect(parse("mark.result", { inquiryId: "Q 1", customerRef: 7, vehicles: "none" })).toMatchObject({ ok: true, result: { inquiryId: null, customerRef: null, vehicles: [] } });
    const lots201 = Array.from({ length: 201 }, (_, i) => ({ lot_key: `kcar|E1001|ANSEONG||${i + 1}`, status: "marked", markId: i + 1 }));
    const big = parse("mark.result", { inquiryId: INQ, customerRef: CUST, vehicles: lots201 });
    expect(big.ok && big.type === "mark.result" ? big.result.vehicles.length : -1).toBe(200);

    // mark.state: note · country · lastEvent not kept; a mark without its id, flag, times or refs dropped; a lot key not of the shape null
    const mark = { lot_key: K1, vis: "AB123456", markId: 4121, active: true, since: "2026-10-24T00:00:05Z", until: null, country: "AE", note: "1순위", inquiryId: INQ, customerRef: CUST, lastEvent: { kind: "RELIST", at: "2026-10-25T00:00:00Z" } };
    const st = parse("mark.state", {
      inquiryId: INQ,
      vehicles: [
        mark,
        { ...mark, lot_key: "not a key", vis: null, markId: 4100, active: false, since: "2026-10-01T00:00:00Z", until: "2026-10-20T00:00:00+09:00" },
        { ...mark, markId: 0 },
        { ...mark, markId: 7, active: "yes" },
        { ...mark, markId: 8, since: "yesterday" },
        { ...mark, markId: 9, until: "soon" },
        { ...mark, markId: 10, inquiryId: "" },
        { ...mark, markId: 4121, active: false },
      ],
    });
    expect(st).toEqual({
      ok: true,
      type: "mark.state",
      env: expect.objectContaining({ type: "mark.state", from: "aaa" }),
      state: {
        inquiryId: INQ,
        customerRef: null,
        vehicles: [
          { lotKey: K1, vis: "AB123456", markId: 4121, active: true, since: "2026-10-24T00:00:05.000Z", until: null, inquiryId: INQ, customerRef: CUST },
          { lotKey: null, vis: null, markId: 4100, active: false, since: "2026-10-01T00:00:00.000Z", until: "2026-10-19T15:00:00.000Z", inquiryId: INQ, customerRef: CUST },
        ],
        error: null,
      },
    });

    // track.event: each kind's values; times normalised to UTC
    const lot = { date: "2026-11-05", site: "kcar", venue: "안성", lane: "", no: "12", maker: "현대", name: "그랜저 IG 2.5", year: 2021, km: 61000, start_manwon: 2350 };
    const L2 = "kcar|AC20261105|ANSEONG||12";
    const base = { lot_key: L2, vis: "AB123456", markId: 4121, lot };
    const t = parse("track.event", {
      inquiryId: INQ,
      customerRef: CUST,
      events: [
        { ...base, kind: "RELIST", at: "2026-11-03T02:10:00Z", history: "10/27 KOLON 안성 유찰 2,950 · 10/13 오토벨 1134 유찰 3,050" },
        { ...base, kind: "PRICE_CHANGE", at: "2026-11-04T00:00:00Z", price: { old_manwon: 2350, new_manwon: 2250 } },
        { ...base, kind: "RESULT", at: "2026-11-05T05:00:00Z", result: { status: "낙찰", hammer_manwon: 2410 } },
        { ...base, kind: "RESULT", at: "2026-11-05T06:00:00Z", lot: null, result: { status: "유찰", hammer_manwon: 0, reason: "" } },
        { ...base, kind: "CROSS_LIST", at: "2026-11-03T03:00:00Z", other: "11/3 글로비스 분당 A-3001" },
        { kind: "EXPIRED", at: "2026-11-20T09:00:00+09:00", lot_key: null, vis: "AB123456", markId: 4121, lot: null, expired: { days: 14, last_date: "2026-11-05" } },
        // cleaned: control characters out, cut to length, a plate- or VIN-like text "" in the lot and null elsewhere, 0 prices null
        { ...base, kind: "RELIST", at: "2026-11-06T00:00:00Z", lot_key: "kcar|E1|V||1\u0002", lot: { ...lot, site: "lotte", venue: "안\u0007성", lane: "  A ", name: `그랜저 ${PLATE}`, maker: "가".repeat(50), no: FULL_VIN, year: 0, km: -1, start_manwon: 0 }, history: `이전 ${FULL_VIN.toLowerCase()}` },
        { ...base, kind: "CROSS_LIST", at: "2026-11-06T01:00:00Z", other: `다른 곳 ${PLATE}`, price: { old_manwon: -1, new_manwon: 3 }, expired: { days: 14, last_date: "2026-02-30" } },
        { ...base, kind: "RESULT", at: "2026-11-06T02:00:00Z", lot: { ...lot, date: "11/05" }, result: { status: `낙찰 ${PLATE}`, hammer_manwon: 1.5, reason: "x".repeat(90) } },
        // dropped: MATCH (not the CRM's), no mark id, no time or one that is not ISO, not an object
        { ...base, kind: "MATCH", at: "2026-11-06T00:00:00Z" },
        { ...base, kind: "RELIST", at: "2026-11-06T00:00:00Z", markId: null },
        { ...base, kind: "RELIST" },
        { ...base, kind: "RELIST", at: "11/3" },
        "RELIST",
      ],
    });
    const none = { history: null, price: null, result: null, other: null, expired: null };
    const kept = { date: "2026-11-05", site: "kcar", venue: "안성", lane: "", no: "12", maker: "현대", name: "그랜저 IG 2.5", year: 2021, km: 61000, start_manwon: 2350 };
    expect(t).toEqual({
      ok: true,
      type: "track.event",
      env: expect.objectContaining({ type: "track.event", from: "aaa" }),
      track: {
        inquiryId: INQ,
        customerRef: CUST,
        events: [
          { kind: "RELIST", at: "2026-11-03T02:10:00.000Z", lotKey: L2, vis: "AB123456", markId: 4121, lot: kept, ...none, history: "10/27 KOLON 안성 유찰 2,950 · 10/13 오토벨 1134 유찰 3,050" },
          { kind: "PRICE_CHANGE", at: "2026-11-04T00:00:00.000Z", lotKey: L2, vis: "AB123456", markId: 4121, lot: kept, ...none, price: { old_manwon: 2350, new_manwon: 2250 } },
          { kind: "RESULT", at: "2026-11-05T05:00:00.000Z", lotKey: L2, vis: "AB123456", markId: 4121, lot: kept, ...none, result: { status: "낙찰", hammer_manwon: 2410, reason: null } },
          { kind: "RESULT", at: "2026-11-05T06:00:00.000Z", lotKey: L2, vis: "AB123456", markId: 4121, lot: null, ...none, result: { status: "유찰", hammer_manwon: null, reason: null } },
          { kind: "CROSS_LIST", at: "2026-11-03T03:00:00.000Z", lotKey: L2, vis: "AB123456", markId: 4121, lot: kept, ...none, other: "11/3 글로비스 분당 A-3001" },
          { kind: "EXPIRED", at: "2026-11-20T00:00:00.000Z", lotKey: null, vis: "AB123456", markId: 4121, lot: null, ...none, expired: { days: 14, last_date: "2026-11-05" } },
          { kind: "RELIST", at: "2026-11-06T00:00:00.000Z", lotKey: null, vis: "AB123456", markId: 4121, lot: { date: "2026-11-05", site: null, venue: "안성", lane: "A", no: "", maker: "가".repeat(40), name: "", year: null, km: null, start_manwon: null }, ...none },
          { kind: "CROSS_LIST", at: "2026-11-06T01:00:00.000Z", lotKey: L2, vis: "AB123456", markId: 4121, lot: kept, ...none },
          { kind: "RESULT", at: "2026-11-06T02:00:00.000Z", lotKey: L2, vis: "AB123456", markId: 4121, lot: null, ...none, result: { status: "", hammer_manwon: null, reason: "x".repeat(80) } },
        ],
      },
    });
    const why = (payload: Record<string, unknown>, over: Record<string, unknown> = {}) => {
      const x = parse("track.event", payload, over);
      return x.ok ? "ok" : x.why;
    };
    expect(why({ inquiryId: "", customerRef: CUST, events: [] })).toBe("track-ref");
    expect(why({ inquiryId: INQ, customerRef: "고객", events: [] })).toBe("track-ref");
    expect(why({ inquiryId: INQ, customerRef: CUST })).toBe("track-events");
    expect(why({ inquiryId: INQ, customerRef: CUST, events: Array.from({ length: 101 }, () => ({})) })).toBe("track-events");
    expect(why({ inquiryId: INQ, customerRef: CUST, events: Array.from({ length: 100 }, () => ({})) })).toBe("ok");
    // the envelope as for every type: the collector's (from aaa), the CRM's own mark types are not read from crm.studio
    expect(why({ inquiryId: INQ, customerRef: CUST, events: [] }, { from: "crm" })).toBe("from");
    expect(parseCrmInbound(msg("mark.state", event("mark.state", id, { vehicles: [] }), { correlationId: id, appId: "studio" }))).toEqual({ ok: false, why: "from" });
    for (const own of ["mark.set", "mark.clear", "mark.list"]) expect(parseCrmInbound(msg(own, event(own, id, { inquiryId: INQ }), { correlationId: id, appId: "crm" })), own).toEqual({ ok: false, why: "type" });
  });

  it("set: the request row and its cars (requested), then mark.set (customerRef = the customer id, `by` = the actor cut to 40, no note) - lots not of the collector's shape left out, none left refused; idempotent; mark.result moves the cars once; an error answer refuses the cars waiting; clear ends the inquiry; logs carry counts only", async () => {
    let clock = T0;
    const { flow, sent, logs } = standIn(() => new Date(clock));
    const id = markRequestId("crm-mark-set:req-0125-0001");
    expect(id).toBe(createHash("sha256").update("crm-mark-set:req-0125-0001").digest("hex").slice(0, 32));
    const actor = "apps-script:a-rather-long-owner-address@example-company.test";
    const input = setInput({ country: " kz ", by: actor, vehicles: [{ lot_key: K1, vis: "AB123456" }, { lot_key: G1, vis: "lower" }, { lot_key: "dashboard|R1|V|1|2", vis: "MU123456" }, { lot_key: K1, vis: "AB123456" }, { lot_key: KO, vis: null }] });
    const r = await flow.marks.set(input);
    expect(r).toMatchObject({
      sent: true,
      error: null,
      skipped: 1,
      row: { request_id: id, kind: "set", source: "screen", screen_request: "req-0125-0001", dispatch_id: null, inquiry_id: INQ, customer_id: CUST, country: "KZ", requested_by: actor, created_at: iso(0), sent_at: iso(0), answered_at: null, error: null },
    });
    expect(r.row.vehicles).toEqual([{ lot_key: K1, vis: "AB123456" }, { lot_key: G1, vis: null }, { lot_key: KO, vis: null }]);
    expect(sent).toEqual([{ type: "mark.set", id, body: { ...env("mark.set", id, iso(0)), inquiryId: INQ, customerRef: CUST, country: "KZ", by: actor.slice(0, 40), vehicles: [{ lot_key: K1, vis: "AB123456" }, { lot_key: G1 }, { lot_key: KO }] } }]);
    expect(collectorTakes(sent[0]!.body)).toBe(true);
    const waiting = { status: "requested", active: false, mark: null, since: null, until: null, ended: null };
    expect(await cars()).toEqual([{ lot: G1, ...waiting }, { lot: K1, ...waiting }, { lot: KO, ...waiting }]);
    // the same request again (a retried screen request): nothing sent twice
    expect(await flow.marks.set(input)).toMatchObject({ sent: true, error: null, row: { request_id: id } });
    expect(sent).toHaveLength(1);
    // refused before anything is written
    await expect(flow.marks.set(setInput({ requestId: newRequestId(), vehicles: [{ lot_key: "dashboard|R1|V|1|2", vis: null }] }))).rejects.toThrow(new MarkInputError(MARK_NO_LOTS));
    await expect(flow.marks.set(setInput({ requestId: "nothex" }))).rejects.toThrow(RangeError);
    for (const bad of [{ inquiryId: "Q 1" }, { customerId: "" }, { by: " " }, { by: "x".repeat(81) }, { country: "KAZ" }]) {
      await expect(flow.marks.set(setInput({ requestId: newRequestId(), ...bad })), JSON.stringify(bad)).rejects.toThrow(MarkInputError);
    }
    expect((await db.query("SELECT count(*)::int AS n FROM crm_mark_requests")).rows[0]).toEqual({ n: 1 });
    // without a publisher: the off text (MQ settings missing, or CRM_STUDIO_ENABLED=0)
    const none = new WebDraftFlow(db, { publisher: null, approver: null, log: () => {} });
    expect([none.marks.canRequest, none.marks.requestOffText]).toEqual([false, MARKS_OFF_TEXT]);
    await expect(none.marks.set(setInput({ requestId: newRequestId() }))).rejects.toThrow(MARKS_OFF_TEXT);
    const off = new WebDraftFlow(db, { publisher: null, publisherOff: STUDIO_OFF_TEXT, approver: null, log: () => {} });
    await expect(off.marks.clear({ requestId: newRequestId(), source: "screen", inquiryId: INQ, customerId: CUST, by: "kim" })).rejects.toThrow(STUDIO_OFF_TEXT);

    // the collector's answer (routed by WebDraftFlow.handle): marked · already active with the mark id and the answer's time,
    // no_identity not; a lot the request did not send is left alone
    clock = T0 + 5_000;
    const result = (vs: unknown[], at: string, o: Record<string, unknown> = {}) => answer("mark.result", id, { inquiryId: INQ, customerRef: CUST, country: "KZ", vehicles: vs, ...o }, at);
    expect(await flow.handle(result([
      { lot_key: K1, vis: "AB123456", status: "marked", markId: 4121 },
      { lot_key: G1, vis: "KL123456", status: "already", markId: 4100 },
      { lot_key: KO, vis: null, status: "no_identity" },
      { lot_key: K2, vis: null, status: "marked", markId: 9 },
    ], iso(3)))).toBe("applied");
    const marked = (mark: number, since: string) => ({ active: true, mark, since, until: null, ended: null });
    const afterSet = [{ lot: G1, status: "already", ...marked(4100, iso(3)) }, { lot: K1, status: "marked", ...marked(4121, iso(3)) }, { lot: KO, ...waiting, status: "no_identity" }];
    expect(await cars()).toEqual(afterSet);
    expect((await flow.marks.marks.marksOf([INQ])).find((m) => m.lot_key === G1)!.vis).toBe("KL123456");
    expect(await flow.marks.marks.getRequest(id)).toMatchObject({ answered_at: iso(5), error: null, answer: { at: iso(3), vehicles: [{ lotKey: K1 }, { lotKey: G1 }, { lotKey: KO }, { lotKey: K2 }] } });
    // a redelivery or a later answer is a duplicate: the cars stay (the stored answer is the newer one)
    clock = T0 + 10_000;
    expect(await flow.handle(result([{ lot_key: K1, status: "unknown_lot" }], iso(9)))).toBe("duplicate");
    expect(await flow.handle(result([{ lot_key: K1, status: "unknown_lot" }], iso(1)))).toBe("duplicate");
    expect(await cars()).toEqual(afterSet);
    expect((await flow.marks.marks.getRequest(id))!.answer).toMatchObject({ at: iso(9) });

    // another set with a new car and an active one: the active car stays as it is; an error answer refuses the new one
    const id2 = markRequestId("crm-mark-set:req-0125-0002");
    expect(await flow.marks.set(setInput({ requestId: id2, screenRequest: "req-0125-0002", vehicles: [{ lot_key: K2, vis: "MU123456" }, { lot_key: K1, vis: "AB123456" }] }))).toMatchObject({ sent: true });
    expect((await cars()).find((c) => c.lot === K1)).toEqual({ lot: K1, status: "marked", ...marked(4121, iso(3)) });
    expect((await flow.marks.marks.marksOf([INQ])).find((m) => m.lot_key === K1)!.request_id).toBe(id);
    expect(await flow.handle(answer("mark.result", id2, { error: "internal" }, iso(11)))).toBe("applied");
    expect((await cars()).find((c) => c.lot === K2)).toEqual({ lot: K2, ...waiting, status: "refused" });
    expect(await flow.marks.marks.getRequest(id2)).toMatchObject({ error: "internal", answered_at: iso(10) });

    // clear: every active car of the inquiry ends at the answer's time (cleared); the others stay as they are
    const c = await flow.marks.clear({ requestId: markRequestId("crm-mark-clear:req-0125-0003"), source: "screen", screenRequest: "req-0125-0003", inquiryId: INQ, customerId: CUST, by: actor });
    expect(c).toMatchObject({ sent: true, row: { kind: "clear", source: "screen", vehicles: [], requested_by: actor } });
    expect(sent.at(-1)).toEqual({ type: "mark.clear", id: c.row.request_id, body: { ...env("mark.clear", c.row.request_id, iso(10)), inquiryId: INQ } });
    expect(await flow.handle(answer("mark.result", c.row.request_id, { cleared: 2 }, iso(20)))).toBe("applied");
    const cleared = { active: false, until: iso(20), ended: "cleared" };
    expect(await cars()).toEqual([
      { lot: G1, status: "already", mark: 4100, since: iso(3), ...cleared },
      { lot: K1, status: "marked", mark: 4121, since: iso(3), ...cleared },
      { lot: K2, ...waiting, status: "refused" },
      { lot: KO, ...waiting, status: "no_identity" },
    ]);
    // an answer of no request the CRM holds: unknown (acked)
    expect(await flow.handle(answer("mark.result", newRequestId(), { cleared: 0 }, iso(21)))).toBe("unknown");
    // the logs: request ids by their first 12 digits, counts and codes - no inquiry or customer id, VIS or lot key
    expect(logs).toContain(`studio mark.set sent request=${id.slice(0, 12)} source=screen vehicles=3`);
    expect(logs).toContain(`studio mark.result request=${id.slice(0, 12)} applied kind=set vehicles=4 marked=2 already=1 unknown_lot=0 no_identity=1`);
    expect(logs).toContain(`studio mark.result request=${id2.slice(0, 12)} applied kind=set vehicles=0 marked=0 already=0 unknown_lot=0 no_identity=0 error=internal`);
    expect(logs).toContain(`studio mark.result request=${c.row.request_id.slice(0, 12)} applied kind=clear cleared=2`);
    expect(logs.some((l) => /^studio mark\.result request=[0-9a-f]{12} unknown$/u.test(l))).toBe(true);
    expect(logs.join("\n")).not.toMatch(new RegExp(`${INQ}|${CUST}|AB123456|KL123456|MU123456|kcar\\||glovis\\||kolon\\||${id}`, "u"));
  });

  it("list: mark.list, and mark.state moves the cars by their lot, else by their mark (active · mark · since · until; a car it stopped tracking without a reason the CRM knows is expired, one waiting it tracks is marked; cars the CRM does not hold left out; a newer state applied again); track.event stores each event once, EXPIRED ends the car, an unknown inquiry's events are kept", async () => {
    let clock = T0;
    const { flow, sent, logs } = standIn(() => new Date(clock));
    const id = markRequestId("crm-mark-set:req-0125-0010");
    await flow.marks.set(setInput({ requestId: id, vehicles: [{ lot_key: K1, vis: "AB123456" }, { lot_key: G1, vis: "KL123456" }, { lot_key: KO, vis: null }] }));
    await flow.handle(answer("mark.result", id, { vehicles: [{ lot_key: K1, status: "marked", markId: 4121 }, { lot_key: G1, status: "marked", markId: 4100 }] }, iso(2)));
    clock = T0 + 60_000;
    const l = await flow.marks.list({ requestId: markRequestId("crm-mark-list:req-0125-0011"), screenRequest: "req-0125-0011", inquiryId: INQ, customerId: CUST, by: "kim" });
    expect(l).toMatchObject({ sent: true, row: { kind: "list", source: "screen", vehicles: [] } });
    expect(sent.at(-1)).toEqual({ type: "mark.list", id: l.row.request_id, body: { ...env("mark.list", l.row.request_id, iso(60)), inquiryId: INQ } });
    const m = (o: Record<string, unknown>) => ({ vis: "AB123456", active: true, since: iso(1), until: null, inquiryId: INQ, customerRef: CUST, note: null, country: null, lastEvent: null, ...o });
    const state = (vs: unknown[], at: string) => answer("mark.state", l.row.request_id, { inquiryId: INQ, vehicles: vs }, at);
    expect(await flow.handle(state([
      // K1: stopped without a reason the CRM knows (14 days without a relisting, the EXPIRED event lost) - expired
      m({ lot_key: K1, markId: 4121, active: false, until: iso(50) }),
      // an older mark of the same lot (listed after the newest): left out
      m({ lot_key: K1, markId: 4000, active: true }),
      // G1's mark listed on the lot it was relisted on: found by its mark
      m({ lot_key: "glovis|1137|1100||0202", vis: "KL123456", markId: 4100 }),
      // KO waited (its answer lost): the collector tracks it - marked
      m({ lot_key: KO, vis: null, markId: 5000, since: iso(4) }),
      // a car the CRM never asked for, and a mark of another inquiry: left out
      m({ lot_key: K2, markId: 77 }),
      m({ lot_key: K1, markId: 78, inquiryId: "Q-other-0001" }),
    ], iso(61)))).toBe("applied");
    expect(await cars()).toEqual([
      { lot: G1, status: "marked", active: true, mark: 4100, since: iso(1), until: null, ended: null },
      { lot: K1, status: "marked", active: false, mark: 4121, since: iso(1), until: iso(50), ended: "expired" },
      { lot: KO, status: "marked", active: true, mark: 5000, since: iso(4), until: null, ended: null },
    ]);
    expect(logs).toContain(`studio mark.state request=${l.row.request_id.slice(0, 12)} applied vehicles=6 active=5 updated=3`);
    // the same state again (or an older one) changes nothing; a newer one is applied again (a list is always current)
    expect(await flow.handle(state([m({ lot_key: G1, markId: 4100, active: false, until: iso(70) })], iso(61)))).toBe("duplicate");
    expect((await cars()).find((c) => c.lot === G1)!.active).toBe(true);
    expect(await flow.handle(state([m({ lot_key: G1, markId: 4100, active: false, until: iso(70) })], iso(71)))).toBe("applied");
    expect((await cars()).find((c) => c.lot === G1)).toMatchObject({ active: false, until: iso(70), ended: "expired" });
    // a mark.state of no list request (or a mark.result of a list): unknown
    expect(await flow.handle(answer("mark.state", id, { vehicles: [] }, iso(72)))).toBe("unknown");
    expect(await flow.handle(answer("mark.result", l.row.request_id, { cleared: 0 }, iso(72)))).toBe("unknown");

    // track.event: each event once (a repeat in a later message is dropped), EXPIRED ends the active car of its mark
    const lot = { date: "2026-11-05", site: "kcar", venue: "안성", lane: "", no: "12", maker: "현대", name: "그랜저 IG 2.5", year: 2021, km: 61000, start_manwon: 2350 };
    const ev = (o: Record<string, unknown>) => ({ kind: "RELIST", at: iso(100), lot_key: "kcar|E2001|ANSEONG||12", vis: null, markId: 5000, lot, history: "10/27 KOLON 안성 유찰 2,950", ...o });
    const batch = [ev({}), ev({ kind: "PRICE_CHANGE", at: iso(101), price: { old_manwon: 2350, new_manwon: 2250 }, history: null }), ev({ kind: "EXPIRED", at: iso(150), lot_key: null, lot: null, history: null, expired: { days: 14, last_date: "2026-11-05" } })];
    const track = (events: unknown[], o: Record<string, unknown> = {}) => answer("track.event", newRequestId(), { inquiryId: INQ, customerRef: CUST, events, ...o }, iso(151));
    clock = T0 + 152_000;
    expect(await flow.handle(track(batch))).toBe("applied");
    expect((await cars()).find((c) => c.lot === KO)).toEqual({ lot: KO, status: "marked", active: false, mark: 5000, since: iso(4), until: iso(150), ended: "expired" });
    expect(await flow.handle(track(batch))).toBe("duplicate");
    // the same mark, kind and time on another lot is another event; an inquiry the CRM does not hold keeps its events too
    expect(await flow.handle(track([ev({ lot_key: "kcar|E2001|ANSEONG||13" })]))).toBe("applied");
    expect(await flow.handle(track([ev({ markId: 9001 })], { inquiryId: "Q-unknown-0001", customerRef: "CTG-x9999" }))).toBe("applied");
    const { rows } = await db.query<{ inquiry_id: string; customer_id: string; kind: string; data: Record<string, unknown> }>("SELECT inquiry_id, customer_id, kind, data FROM crm_track_events ORDER BY id");
    expect(rows.map((x) => [x.inquiry_id, x.customer_id, x.kind])).toEqual([[INQ, CUST, "RELIST"], [INQ, CUST, "PRICE_CHANGE"], [INQ, CUST, "EXPIRED"], [INQ, CUST, "RELIST"], ["Q-unknown-0001", "CTG-x9999", "RELIST"]]);
    expect(rows[1]!.data).toEqual({ lot, history: null, price: { old_manwon: 2350, new_manwon: 2250 }, result: null, other: null, expired: null });
    expect(logs.filter((x) => x.startsWith("studio track.event")).map((x) => x.replace(/request=[0-9a-f]{12}/u, "request=X"))).toEqual([
      "studio track.event request=X events=3 new=3 expired=1",
      "studio track.event request=X events=3 new=0 expired=0",
      "studio track.event request=X events=1 new=1 expired=0",
      "studio track.event request=X events=1 new=1 expired=0",
    ]);
    expect(await flow.marks.statusCounts()).toEqual({ marks: { requested: 0, active: 0 }, track_events: 5, hold: null });
    expect(logs.join("\n")).not.toMatch(new RegExp(`${INQ}|${CUST}|Q-unknown|AB123456|KL123456|kcar\\||glovis\\||kolon\\||2350|2250`, "u"));
  });

  it("resend: a request the broker did not confirm goes after a minute (oldest first, stopping at the first failure) - after a refused one (an MQ VM before 0.12.5) the passes send nothing for 10 minutes; one confirmed without an answer goes again after 30 minutes and then every 6 hours while younger than 2 days (the same id); a set its inquiry was cleared after is never sent - the clear's answer ends its cars", async () => {
    let clock = T0;
    const { flow, sent, s } = standIn(() => new Date(clock));
    const A = markRequestId("crm-mark-set:req-0125-0020");
    const refused = `${MQ_VM_OLD_0125} (mark.set 쓰기 권한 없음)`;
    s.fail = new MqError("ACCESS_REFUSED", refused);
    const a = await flow.marks.set(setInput({ requestId: A, screenRequest: "req-0125-0020" }));
    expect(a).toMatchObject({ sent: false, error: refused, row: { sent_at: null, send_error: refused } });
    // a refused publish closes the channel and so the connection: the passes hold their sending 10 minutes
    expect(flow.marks.hold).toEqual({ until: iso(600), reason: refused });
    expect((await flow.marks.statusCounts()).hold).toEqual({ until: iso(600), reason: refused });
    for (const [t, out] of [[30, { resent: 0, errors: 0 }], [61, { resent: 0, errors: 0 }]] as const) {
      clock = T0 + t * 1_000;
      expect(await flow.marks.resend()).toEqual(out);
      expect(await flow.marks.autoMarkApproved()).toEqual({ requested: 0, empty: 0, errors: 0 });
      expect(await flow.marks.clearEndedDeals()).toEqual({ cleared: 0, errors: 0 });
    }
    expect(s.attempts).toBe(1);
    clock = T0 + 600_000;
    expect(flow.marks.hold).toBeNull();
    expect(await flow.marks.resend()).toEqual({ resent: 0, errors: 1 });
    expect(flow.marks.hold).toEqual({ until: iso(1200), reason: refused });
    s.fail = null;
    clock = T0 + 1_199_000;
    expect(await flow.marks.resend()).toEqual({ resent: 0, errors: 0 });
    clock = T0 + 1_200_000;
    expect(await flow.marks.resend()).toEqual({ resent: 1, errors: 0 });
    expect(flow.marks.hold).toBeNull();
    expect(await flow.marks.resend()).toEqual({ resent: 0, errors: 0 });
    expect(await flow.marks.marks.getRequest(A)).toMatchObject({ sent_at: iso(1200), send_error: null, resent_at: null });
    // confirmed, no answer: again after 30 minutes (the same id), then every 6 hours while it is younger than 2 days -
    // a collector installed late answers then
    clock = T0 + 1_200_000 + 29 * 60_000;
    expect(await flow.marks.resend()).toEqual({ resent: 0, errors: 0 });
    clock = T0 + 1_200_000 + 31 * 60_000;
    expect(await flow.marks.resend()).toEqual({ resent: 1, errors: 0 });
    expect(await flow.marks.resend()).toEqual({ resent: 0, errors: 0 });
    expect((await flow.marks.marks.getRequest(A))!.resent_at).toBe(new Date(clock).toISOString());
    clock += 6 * 3_600_000 - 1_000;
    expect(await flow.marks.resend()).toEqual({ resent: 0, errors: 0 });
    let again = 0;
    for (let i = 0; i < 12; i++) {
      clock += i ? 6 * 3_600_000 + 1_000 : 2_000;
      again += (await flow.marks.resend()).resent;
    }
    // sent at 0:20, again at 0:51, then 6:51 … 42:51 (7) - the next would be past 2 days
    expect(again).toBe(7);
    expect(sent.map((x) => [x.type, x.id])).toEqual(Array.from({ length: 9 }, () => ["mark.set", A]));
    // B: a set never confirmed, then the inquiry cleared - only the clear goes; its answer ends B's car
    const INQ2 = "Q-20261024100000-b2c3d4";
    s.fail = new MqError("DISCONNECTED", "MQ(/studio) 연결이 끊겼습니다");
    const B = markRequestId("crm-mark-set:req-0125-0021");
    await flow.marks.set(setInput({ requestId: B, screenRequest: "req-0125-0021", inquiryId: INQ2, vehicles: [{ lot_key: K2, vis: "MU123456" }] }));
    clock += 1_000;
    const C = markRequestId("crm-mark-clear:req-0125-0022");
    expect(await flow.marks.clear({ requestId: C, source: "screen", screenRequest: "req-0125-0022", inquiryId: INQ2, customerId: CUST, by: "kim" })).toMatchObject({ sent: false });
    s.fail = null;
    clock += 61_000;
    expect(await flow.marks.resend()).toEqual({ resent: 1, errors: 0 });
    expect(sent.at(-1)).toMatchObject({ type: "mark.clear", id: C });
    expect(await flow.marks.marks.unsent(new Date(clock + 3_600_000).toISOString())).toEqual([]);
    expect(await flow.handle(answer("mark.result", C, { cleared: 0 }, new Date(clock).toISOString()))).toBe("applied");
    expect(await cars(INQ2)).toEqual([{ lot: K2, status: "requested", active: false, mark: null, since: null, until: new Date(clock).toISOString(), ended: "cleared" }]);
    clock += 31 * 60_000;
    expect(await flow.marks.resend()).toEqual({ resent: 0, errors: 0 });
    expect(sent.filter((x) => x.id === B)).toEqual([]);
  });

  it("a set goes after its inquiry's clears that have not gone (a clear after it would end its cars too): the clear first, then the set; a clear that fails again keeps the set back - the pass then sends both in their order", async () => {
    let clock = T0;
    const { flow, sent, s } = standIn(() => new Date(clock));
    const INQ3 = "Q-20261024120000-c3d4e5";
    const down = new MqError("DISCONNECTED", "MQ(/studio) 연결이 끊겼습니다");
    const clear = (n: string) => flow.marks.clear({ requestId: markRequestId(`crm-mark-clear:${n}`), source: "screen", screenRequest: n, inquiryId: INQ3, customerId: CUST, by: "kim" });
    const set = (n: string) => flow.marks.set(setInput({ requestId: markRequestId(`crm-mark-set:${n}`), screenRequest: n, inquiryId: INQ3 }));
    s.fail = down;
    expect(await clear("req-0125-0030")).toMatchObject({ sent: false });
    expect(flow.marks.hold).toBeNull();
    s.fail = null;
    clock += 10_000;
    expect(await set("req-0125-0031")).toMatchObject({ sent: true });
    expect(sent.map((x) => [x.type, x.id])).toEqual([
      ["mark.clear", markRequestId("crm-mark-clear:req-0125-0030")],
      ["mark.set", markRequestId("crm-mark-set:req-0125-0031")],
    ]);
    // the clear fails again: the set waits too (its error is the clear's), and the pass sends both oldest first
    s.fail = down;
    clock += 10_000;
    expect(await clear("req-0125-0032")).toMatchObject({ sent: false });
    clock += 10_000;
    expect(await set("req-0125-0033")).toMatchObject({ sent: false, error: down.message, row: { sent_at: null, send_error: down.message } });
    s.fail = null;
    clock += 61_000;
    expect(await flow.marks.resend()).toEqual({ resent: 2, errors: 0 });
    expect(sent.slice(2).map((x) => [x.type, x.id])).toEqual([
      ["mark.clear", markRequestId("crm-mark-clear:req-0125-0032")],
      ["mark.set", markRequestId("crm-mark-set:req-0125-0033")],
    ]);
    expect(await flow.marks.resend()).toEqual({ resent: 0, errors: 0 });
  });

  it("two processes: a request listed for sending is checked again under its inquiry's lock - a clear after which another process sent a newer set, or a set a newer clear superseded, is not sent (MARK_SUPERSEDED, the pass goes on)", async () => {
    let clock = T0;
    const { flow, sent, logs } = standIn(() => new Date(clock));
    const repo = flow.marks.marks;
    const INQ4 = "Q-20261024130000-d4e5f6";
    const INQ5 = "Q-20261024140000-e5f6a7";
    const X = markRequestId("crm-mark-list:req-0125-0040");
    const C1 = markRequestId("crm-mark-clear:req-0125-0041");
    const S0 = markRequestId("crm-mark-set:req-0125-0042");
    const S9 = markRequestId("crm-mark-set:req-0125-0043");
    // X (a list), C1 (INQ4's clear) and S0 (INQ5's set): sent, unanswered - listed for the 30-minute resend
    expect(await flow.marks.list({ requestId: X, screenRequest: "req-0125-0040", inquiryId: INQ5, customerId: CUST, by: "kim" })).toMatchObject({ sent: true });
    clock += 1_000;
    expect(await flow.marks.clear({ requestId: C1, source: "screen", screenRequest: "req-0125-0041", inquiryId: INQ4, customerId: CUST, by: "kim" })).toMatchObject({ sent: true });
    clock += 1_000;
    expect(await flow.marks.set(setInput({ requestId: S0, screenRequest: "req-0125-0042", inquiryId: INQ5 }))).toMatchObject({ sent: true });
    clock += 31 * 60_000;
    const iso = (ms: number) => new Date(ms).toISOString();
    const listed = await repo.unanswered(iso(clock - 30 * 60_000), iso(clock - 6 * 3_600_000), iso(clock - 2 * 86_400_000));
    expect(listed.map((r) => r.request_id)).toEqual([X, C1, S0]);
    // ... then, before the studio service sends them, the bridge (another process) sends a newer set of INQ4 and makes a
    // newer clear of INQ5: what the pass listed is stale - the check under the lock keeps C1 and S0 back
    const at = iso(clock);
    await repo.createRequest({ request_id: S9, kind: "set", source: "screen", screen_request: "req-0125-0043", dispatch_id: null, inquiry_id: INQ4, customer_id: CUST, country: null, vehicles: [{ lot_key: K1, vis: "AB123456" }], requested_by: "kim", at });
    await repo.markSent(S9, at);
    await repo.createRequest({ request_id: markRequestId("crm-mark-clear:req-0125-0044"), kind: "clear", source: "screen", screen_request: "req-0125-0044", dispatch_id: null, inquiry_id: INQ5, customer_id: CUST, country: null, vehicles: [], requested_by: "kim", at });
    const real = { unsent: repo.unsent.bind(repo), unanswered: repo.unanswered.bind(repo) };
    repo.unsent = async () => [];
    repo.unanswered = async () => listed;
    const before = sent.length;
    try {
      expect(await flow.marks.resend()).toEqual({ resent: 1, errors: 0 });
    } finally {
      Object.assign(repo, real);
    }
    expect(sent.slice(before).map((x) => [x.type, x.id])).toEqual([["mark.list", X]]);
    expect(logs.filter((l) => l.includes(" superseded "))).toEqual([
      `studio mark.clear superseded request=${C1.slice(0, 12)} source=screen`,
      `studio mark.set superseded request=${S0.slice(0, 12)} source=screen`,
    ]);
    // a request made now whose inquiry got a newer one first is refused with why (kept unsent): a set made, then a clear
    // made by another process before the set's send
    const S8 = markRequestId("crm-mark-set:req-0125-0045");
    await repo.createRequest({ request_id: S8, kind: "set", source: "screen", screen_request: "req-0125-0045", dispatch_id: null, inquiry_id: INQ4, customer_id: CUST, country: null, vehicles: [{ lot_key: K1, vis: "AB123456" }], requested_by: "kim", at: iso(clock) });
    clock += 1_000;
    await repo.createRequest({ request_id: markRequestId("crm-mark-clear:req-0125-0046"), kind: "clear", source: "screen", screen_request: "req-0125-0046", dispatch_id: null, inquiry_id: INQ4, customer_id: CUST, country: null, vehicles: [], requested_by: "kim", at: iso(clock) });
    expect(await flow.marks.set(setInput({ requestId: S8, screenRequest: "req-0125-0045", inquiryId: INQ4 }))).toMatchObject({ sent: false, error: MARK_SUPERSEDED, row: { sent_at: null, send_error: MARK_SUPERSEDED } });
  });

  it("autoMarkApproved: vehicle proposals approved after 018_marks, to the inquiry's own customer, with lots (not a screen draft, not a broadcast to another customer) are marked once - by dispatch-approval, the customer's country, VIS from crm_lots; no lot the collector takes = a request row never sent. clearEndedDeals: the inquiry is cleared once the customer's deals have all ended after its marks, again after a later deal ends, not when it was marked after the end", async () => {
    let clock = T0 + 3_600_000;
    const { flow, sent } = standIn(() => new Date(clock));
    const saved = (await db.query<{ applied_at: Date }>("SELECT applied_at FROM crm_schema_migrations WHERE version = '018_marks'")).rows[0]!.applied_at;
    await db.query("UPDATE crm_schema_migrations SET applied_at = $1 WHERE version = '018_marks'", [iso(0)]);
    try {
      await db.query(`INSERT INTO crm_customers (customer_id, country, channel, data) VALUES ($1, 'kz', 'telegram', '{}'), ('CTG-m0002', 'KAZ', 'telegram', '{}')`, [CUST]);
      await db.query(`INSERT INTO crm_inquiries (inquiry_id, customer_id, created_at, status, source, data) VALUES ($1, $2, $3, 'open', 'telegram', '{}'), ('Q-20261024000000-c0c0c0', 'CTG-m0002', $3, 'open', 'telegram', '{}')`, [INQ, CUST, iso(0)]);
      await db.query(`INSERT INTO crm_lots (vehicle_id, lot_key, auction_result, status, data, vis) VALUES ($1, $1, 'upcoming', 'available', '{}', 'AB123456')`, [K1]);
      const dispatch = (id: string, o: { inquiry?: string | null; to?: string; lots?: string[]; status?: string; decided?: number; kind?: string }) =>
        db.query(
          `INSERT INTO crm_dispatches (dispatch_id, inquiry_id, channel, created_at, data, status, decided_by, decided_at) VALUES ($1, $2, 'telegram', $3, $4, $5, $6, $7)`,
          [id, o.inquiry === undefined ? INQ : o.inquiry, iso(0), JSON.stringify({ dispatch_id: id, recipient_ids: [o.to ?? CUST], lot_keys: o.lots ?? [K1, G1, "dashboard|R1|V|1|2"], ...(o.kind ? { kind: o.kind } : {}) }), o.status ?? "approved", o.status === "pending_approval" ? null : "owner", o.status === "pending_approval" ? null : iso(o.decided ?? 10)],
        );
      await dispatch("D-own", {});
      await dispatch("D-before", { decided: -10 });
      await dispatch("D-pending", { status: "pending_approval" });
      await dispatch("D-broadcast", { to: "CTG-m0002" });
      await dispatch("D-draft", { kind: "draft", lots: [] });
      await dispatch("D-draft-lots", { kind: "draft" });
      await dispatch("D-noinquiry", { inquiry: null });
      await dispatch("D-unknown", { inquiry: "Q-not-held-0001" });
      await dispatch("D-nolots", { lots: ["dashboard|R1|V|1|2"], decided: 11 });
      await dispatch("D-other-own", { inquiry: "Q-20261024000000-c0c0c0", to: "CTG-m0002", lots: [KO], decided: 12 });
      expect(await flow.marks.autoMarkApproved()).toEqual({ requested: 2, empty: 1, errors: 0 });
      const own = markRequestId("crm-mark-dispatch:D-own");
      const other = markRequestId("crm-mark-dispatch:D-other-own");
      expect(sent).toEqual([
        { type: "mark.set", id: own, body: { ...env("mark.set", own, new Date(clock).toISOString()), inquiryId: INQ, customerRef: CUST, country: "KZ", by: "dispatch-approval", vehicles: [{ lot_key: K1, vis: "AB123456" }, { lot_key: G1 }] } },
        { type: "mark.set", id: other, body: { ...env("mark.set", other, new Date(clock).toISOString()), inquiryId: "Q-20261024000000-c0c0c0", customerRef: "CTG-m0002", by: "dispatch-approval", vehicles: [{ lot_key: KO }] } },
      ]);
      expect(await flow.marks.marks.getRequest(own)).toMatchObject({ kind: "set", source: "dispatch", dispatch_id: "D-own", screen_request: null, requested_by: "dispatch-approval", country: "KZ" });
      const nolots = markRequestId("crm-mark-dispatch:D-nolots");
      expect(await flow.marks.marks.getRequest(nolots)).toMatchObject({ kind: "set", source: "dispatch", dispatch_id: "D-nolots", vehicles: [], error: "no-lots", sent_at: null, send_error: null });
      // once: the next pass finds nothing; the row without cars is never sent
      expect(await flow.marks.autoMarkApproved()).toEqual({ requested: 0, empty: 0, errors: 0 });
      clock += 31 * 60_000;
      expect(await flow.marks.resend()).toEqual({ resent: 2, errors: 0 });
      expect(sent.map((x) => x.id)).toEqual([own, other, own, other]);
      expect(sent.some((x) => x.id === nolots)).toBe(false);

      // the deal end: K1 marked by the proposal's answer
      await flow.handle(answer("mark.result", own, { vehicles: [{ lot_key: K1, status: "marked", markId: 4121 }, { lot_key: G1, status: "marked", markId: 4100 }] }, iso(20)));
      const deals = new DealRepository(db);
      const d1 = await deals.create({ customer_id: CUST, title: "Kia Sorento", by: "kim", at: iso(100_000) });
      expect(await flow.marks.clearEndedDeals()).toEqual({ cleared: 0, errors: 0 });
      // ended (done) after the marks: cleared - the request id from the inquiry and the end
      await deals.edit({ deal_id: d1.deal_id, changes: { status: "done" }, by: "kim", at: iso(200_000) });
      clock = T0 + 300_000_000;
      expect(await flow.marks.clearEndedDeals()).toEqual({ cleared: 1, errors: 0 });
      const end1 = markRequestId(`crm-mark-dealend:${INQ}:${iso(200_000)}`);
      expect(sent.at(-1)).toEqual({ type: "mark.clear", id: end1, body: { ...env("mark.clear", end1, new Date(clock).toISOString()), inquiryId: INQ } });
      expect(await flow.marks.marks.getRequest(end1)).toMatchObject({ kind: "clear", source: "deal_end", requested_by: "deal-end", customer_id: CUST });
      // once (a clear made after the end), answered or not
      expect(await flow.marks.clearEndedDeals()).toEqual({ cleared: 0, errors: 0 });
      await flow.handle(answer("mark.result", end1, { cleared: 2 }, new Date(clock).toISOString()));
      expect((await cars()).map((c) => [c.lot, c.active, c.ended])).toEqual([[G1, false, "cleared"], [K1, false, "cleared"]]);
      // marked again after the end (a new interest): kept
      clock += 60_000;
      const again = markRequestId("crm-mark-set:req-0125-0030");
      await flow.marks.set(setInput({ requestId: again, screenRequest: "req-0125-0030" }));
      await flow.handle(answer("mark.result", again, { vehicles: [{ lot_key: K1, status: "marked", markId: 4200 }] }, new Date(clock).toISOString()));
      expect(await flow.marks.clearEndedDeals()).toEqual({ cleared: 0, errors: 0 });
      // a new deal opened (nothing while it is open) and cancelled later: cleared again
      const d2 = await deals.create({ customer_id: CUST, title: "Kia K5", by: "kim", at: new Date(clock + 1_000).toISOString() });
      expect(await flow.marks.clearEndedDeals()).toEqual({ cleared: 0, errors: 0 });
      const end2 = new Date(clock + 2_000).toISOString();
      await deals.edit({ deal_id: d2.deal_id, changes: { status: "cancelled" }, by: "kim", at: end2 });
      expect(await flow.marks.clearEndedDeals()).toEqual({ cleared: 1, errors: 0 });
      expect(sent.at(-1)).toMatchObject({ type: "mark.clear", id: markRequestId(`crm-mark-dealend:${INQ}:${end2}`) });
      // another customer's inquiry with no deal is never cleared
      expect((await db.query("SELECT count(*)::int AS n FROM crm_mark_requests WHERE kind = 'clear' AND inquiry_id <> $1", [INQ])).rows[0]).toEqual({ n: 0 });
    } finally {
      await db.query("UPDATE crm_schema_migrations SET applied_at = $1 WHERE version = '018_marks'", [saved]);
    }
  });

  it("kit 0.12.11 (the cancel window): a Telegram proposal is marked once its window is over, never while it waits; one cancelled before it went ([보내기 취소]) never", async () => {
    let clock = T0 + 3_600_000;
    const { flow, sent } = standIn(() => new Date(clock));
    const saved = (await db.query<{ applied_at: Date }>("SELECT applied_at FROM crm_schema_migrations WHERE version = '018_marks'")).rows[0]!.applied_at;
    await db.query("UPDATE crm_schema_migrations SET applied_at = $1 WHERE version = '018_marks'", [iso(0)]);
    try {
      await db.query(`INSERT INTO crm_customers (customer_id, country, channel, data) VALUES ($1, 'kz', 'telegram', '{}')`, [CUST]);
      await db.query(`INSERT INTO crm_inquiries (inquiry_id, customer_id, created_at, status, source, data) VALUES ($1, $2, $3, 'open', 'telegram', '{}')`, [INQ, CUST, iso(0)]);
      await db.query(`INSERT INTO crm_lots (vehicle_id, lot_key, auction_result, status, data, vis) VALUES ($1, $1, 'upcoming', 'available', '{}', 'AB123456')`, [K1]);
      // approved at T0 + 1 h; the sender may take them 30 s later
      const approvedAt = new Date(clock).toISOString();
      const sendAt = new Date(clock + 30_000).toISOString();
      for (const [id, state, error] of [["D-window", "queued", null], ["D-cancelled", "failed", "보내기 전에 취소함"], ["D-failed", "failed", "상대가 메시지를 받지 않습니다 (개인정보 설정)"]] as const) {
        await db.query(
          `INSERT INTO crm_dispatches (dispatch_id, inquiry_id, channel, created_at, data, status, decided_by, decided_at, send_state, next_send_at, send_error) VALUES ($1, $2, 'telegram', $3, $4, 'approved', 'web:owner', $3, $5, $6, $7)`,
          [id, INQ, approvedAt, JSON.stringify({ dispatch_id: id, recipient_ids: [CUST], lot_keys: [K1] }), state, sendAt, error],
        );
      }
      // inside the window: only the send that failed on its own (an approved proposal, as before) - not the waiting one, not the cancelled one
      expect(await flow.marks.autoMarkApproved()).toEqual({ requested: 1, empty: 0, errors: 0 });
      expect(sent.map((x) => x.id)).toEqual([markRequestId("crm-mark-dispatch:D-failed")]);
      // the window over: the waiting one now; the cancelled one never
      clock += 31_000;
      expect(await flow.marks.autoMarkApproved()).toEqual({ requested: 1, empty: 0, errors: 0 });
      expect(sent.map((x) => x.id)).toEqual([markRequestId("crm-mark-dispatch:D-failed"), markRequestId("crm-mark-dispatch:D-window")]);
      clock += 3_600_000;
      expect(await flow.marks.autoMarkApproved()).toEqual({ requested: 0, empty: 0, errors: 0 });
    } finally {
      await db.query("UPDATE crm_schema_migrations SET applied_at = $1 WHERE version = '018_marks'", [saved]);
    }
  });

  it("over the /studio client: an MQ VM set up before 0.12.5 (no topic permission, no binding for the marks) is named, the request kept for the resend; the answers come back through crm.studio into the cars", async () => {
    const { broker, consumer, flow } = setup();
    await consumer.connect();
    expect(MQ_VM_OLD_0125).toBe("MQ VM 설정이 옛 판입니다 — Cloud Shell 에서 0.12.5 키트로 bootstrap.sh 를 다시 실행하세요");
    const input = setInput({ requestId: markRequestId("crm-mark-set:req-0125-0040"), screenRequest: "req-0125-0040" });
    broker.topicWrite.set("studio.flow", /^(draft\.request|draft\.released|photos\.info|photos\.extract)$/);
    const refused = await flow.marks.set(input);
    expect(refused).toMatchObject({ sent: false, error: `${MQ_VM_OLD_0125} (mark.set 쓰기 권한 없음)`, row: { sent_at: null, send_error: `${MQ_VM_OLD_0125} (mark.set 쓰기 권한 없음)` } });
    await until(() => consumer.status().state === "connected");
    broker.topicWrite.set("studio.flow", /^(draft\.request|draft\.released|photos\.info|photos\.extract|mark\.set|mark\.clear|mark\.list)$/);
    broker.bindings.set("studio.flow", STUDIO_BINDINGS.filter(([k]) => !k.startsWith("mark.")).map(([k, q]) => [k, q]));
    expect(await flow.marks.set(input)).toMatchObject({ sent: false, error: `${MQ_VM_OLD_0125} (mark.set 를 받을 큐 없음)` });
    const list = await flow.marks.list({ requestId: markRequestId("crm-mark-list:req-0125-0041"), inquiryId: INQ, customerId: CUST, by: "kim" });
    expect(list).toMatchObject({ sent: false, error: `${MQ_VM_OLD_0125} (mark.list 를 받을 큐 없음)` });
    // set up with 0.12.5: the request goes (to the collector's queue), and its answer comes back through crm.studio
    broker.bindings.set("studio.flow", STUDIO_BINDINGS.map(([k, q]) => [k, q]));
    expect(await flow.marks.set(input)).toMatchObject({ sent: true, error: null, row: { send_error: null } });
    expect(broker.waiting("aaa.studio")).toEqual([expect.objectContaining({ type: "mark.set", requestId: input.requestId, inquiryId: INQ })]);
    expect(broker.waiting("studio.in")).toEqual([]);
    const p = broker.published.find((x) => x.routingKey === "mark.set" && (x.body as { requestId: string }).requestId === input.requestId)!;
    expect(p.options).toMatchObject({ persistent: true, mandatory: true, contentType: "application/json", correlationId: input.requestId, type: "mark.set", appId: "crm" });
    broker.publishAs("studio.flow", "mark.result", event("mark.result", input.requestId, { inquiryId: INQ, customerRef: CUST, vehicles: [{ lot_key: K1, vis: "AB123456", status: "marked", markId: 4121 }] }), { correlationId: input.requestId, appId: "aaa" });
    broker.publishAs("studio.flow", "track.event", event("track.event", newRequestId(), { inquiryId: INQ, customerRef: CUST, events: [{ kind: "RESULT", at: "2026-11-05T05:00:00Z", lot_key: K1, vis: "AB123456", markId: 4121, lot: null, result: { status: "낙찰", hammer_manwon: 2410 } }] }), { appId: "aaa" });
    await until(async () => (await db.query("SELECT 1 FROM crm_track_events")).rows.length === 1);
    expect((await cars()).map((c) => [c.lot, c.status, c.active, c.mark])).toEqual([[K1, "marked", true, 4121]]);
    expect(broker.deadLettered).toEqual([]);
    await consumer.close();
  });

  it("the studio service's pass marks approved proposals and sends again while connected; its line and status file carry the cars requested · active and the events", async () => {
    const saved = (await db.query<{ applied_at: Date }>("SELECT applied_at FROM crm_schema_migrations WHERE version = '018_marks'")).rows[0]!.applied_at;
    await db.query("UPDATE crm_schema_migrations SET applied_at = $1 WHERE version = '018_marks'", [iso(0)]);
    const dir = mkdtempSync(join(tmpdir(), "crm-studio-marks-"));
    try {
      const { broker, consumer, flow } = setup();
      await consumer.connect();
      await db.query(`INSERT INTO crm_customers (customer_id, channel, data) VALUES ($1, 'telegram', '{}')`, [CUST]);
      await db.query(`INSERT INTO crm_inquiries (inquiry_id, customer_id, created_at, status, source, data) VALUES ($1, $2, $3, 'open', 'telegram', '{}')`, [INQ, CUST, iso(0)]);
      await db.query(
        `INSERT INTO crm_dispatches (dispatch_id, inquiry_id, channel, created_at, data, status, decided_by, decided_at) VALUES ('D-loop', $1, 'telegram', $2, $3, 'approved', 'owner', $2)`,
        [INQ, iso(10), JSON.stringify({ recipient_ids: [CUST], lot_keys: [K1, G1] })],
      );
      expect(studioLine(consumer.status(), await flow.drafts.statusCounts(), { requests: 0, released: 0, errors: 0 })).not.toContain("marks_");
      const stop = new AbortController();
      const lines: string[] = [];
      const file = join(dir, "status.json");
      await runStudioLoop(flow, consumer, {
        intervalSeconds: 3600,
        signal: stop.signal,
        statusFile: file,
        log: (l) => {
          lines.push(l);
          if (l.startsWith("studio mq=")) stop.abort();
        },
      });
      expect(broker.waiting("aaa.studio")).toEqual([expect.objectContaining({ type: "mark.set", requestId: markRequestId("crm-mark-dispatch:D-loop"), by: "dispatch-approval" })]);
      expect(lines.at(-1)).toMatch(/ superseded=0 marks_requested=2 marks_active=0 track_events=0$/u);
      expect((JSON.parse(readFileSync(file, "utf8")) as { studio: Record<string, unknown> }).studio).toMatchObject({ marks: { requested: 2, active: 0 }, track_events: 0 });
      await consumer.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
      await db.query("UPDATE crm_schema_migrations SET applied_at = $1 WHERE version = '018_marks'", [saved]);
    }
  });
});

// ------------------------------------------------------------------ approval

/**
 * A request taken through STUDIO's events to ready, with the web holding the same draft (registered with the request
 * id). `at` is draft.ready's envelope time and `expireTime` its preview's expiry (defaults: now, READY's).
 */
async function readyDraft(s: ReturnType<typeof setup>, draftId = "d1", o: { at?: string; expireTime?: string } = {}): Promise<string> {
  await s.consumer.connect();
  const { row } = await s.flow.request({ reason: "manual", ref: { photoPrefix: GLOVIS }, requestedBy: "kim" });
  const ready = { ...READY(draftId), ...(o.expireTime ? { expireTime: o.expireTime } : {}) };
  studioSays(s.broker, "draft.started", row.request_id, { stage: "started" });
  studioSays(s.broker, "draft.ready", row.request_id, ready, o.at ? { at: o.at } : {});
  await until(async () => (await statusOf(row.request_id)) === "ready");
  web.addDraft({ draftId, versionName: ready.versionName, configVersion: 3, expireTime: ready.expireTime, requestId: row.request_id });
  return row.request_id;
}
/** Minutes after a fixed time: draft.ready envelope times and preview expiries in a known order. */
const atMin = (min: number) => new Date(Date.parse("2026-10-12T05:00:00.000Z") + min * 60_000).toISOString();
const expireMin = (min: number) => new Date(Date.parse("2099-01-01T00:00:00.000Z") + min * 60_000).toISOString();

const everything = async (): Promise<string> => JSON.stringify((await db.query("SELECT row_to_json(t) AS r FROM crm_web_drafts t")).rows) + JSON.stringify((await db.query("SELECT row_to_json(t) AS r FROM crm_admin_log t")).rows);

describe("approval through crmApproveDraft", () => {
  it("reproduces the web's crmApproveDraft signature test vector (key order of the body included)", async () => {
    let seen: { url: string; headers: Record<string, string>; body: string } | null = null;
    const fetchStub = (async (url: string, init: RequestInit) => {
      seen = { url, headers: init.headers as Record<string, string>, body: String(init.body) };
      return new Response(JSON.stringify({ ok: false, error: "not-review" }), { status: 409 });
    }) as unknown as typeof fetch;
    const client = new ApproveClient({ baseUrl: "https://fn.example", secret: new Secret("test-crm-secret"), fetch: fetchStub, now: () => 1_700_000_000 });
    const r = await client.approve({ siteId: "g9-promo", draftId: "d1", versionName: "sites/g9-web-test/versions/v1", configVersion: 3, approverEmail: "Approver@G9.test", approvalKey: "test-approval-key", requestId: "0123456789abcdef0123456789abcdef" });
    expect(r).toEqual({ kind: "refused", status: 409, error: "not-review", lockedUntil: null });
    expect(seen!.url).toBe("https://fn.example/crmApproveDraft");
    expect(seen!.body).toBe('{"siteId":"g9-promo","draftId":"d1","versionName":"sites/g9-web-test/versions/v1","configVersion":3,"approverEmail":"approver@g9.test","approvalKey":"test-approval-key","requestId":"0123456789abcdef0123456789abcdef"}');
    expect(seen!.headers["x-g9-signature"]).toBe("t=1700000000,v1=05aff985d050b68363fbbcbad06686776013eed6b183b97cbf07afcd77dd39c4");
    expect(signWebRequest("test-crm-secret", "POST", "crmApproveDraft", seen!.body, 1_700_000_000)).toBe(seen!.headers["x-g9-signature"]);
  });

  it("a 200 whose releaseName STUDIO could not take (white space, over 200 characters) is a bad answer, not a release", async () => {
    const answer = (body: Record<string, unknown>) =>
      new ApproveClient({ baseUrl: "https://fn.example", secret: new Secret("test-crm-secret"), fetch: (async () => new Response(JSON.stringify(body), { status: 200 })) as unknown as typeof fetch });
    const req = { siteId: "g9-promo", draftId: "d1", versionName: READY("d1").versionName, configVersion: 3, approverEmail: APPROVER, approvalKey: KEY, requestId: newRequestId() };
    const live = "https://g9-web-test.web.app";
    expect(await answer({ ok: true, liveUrl: live, releaseName: "sites/g9-web-test/channels/live/releases/r1" }).approve(req)).toMatchObject({ kind: "released" });
    for (const releaseName of ["release with space", "r".repeat(201), ""]) {
      expect(await answer({ ok: true, liveUrl: live, releaseName }).approve(req), releaseName).toEqual({ kind: "error", status: 200, error: "bad-answer" });
    }
  });

  it("approves once: the web releases, the row is released and draft.released goes to STUDIO; the key is kept nowhere", async () => {
    const s = setup();
    const id = await readyDraft(s);
    web.addApprover(APPROVER, KEY);
    const out = await s.flow.approve(id, { approverEmail: ` ${APPROVER.toUpperCase()} `, approvalKey: KEY });
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(out).toMatchObject({ releasedSent: true, result: { kind: "released", liveUrl: "https://g9-web-test.web.app", posts: [{ channel: "facebook", status: "queued" }, { channel: "whatsapp", status: "handoff" }] } });
    expect(out.row).toMatchObject({ status: "released", approved_by: APPROVER, live_url: "https://g9-web-test.web.app", release_name: "sites/g9-web-test/channels/live/releases/r-d1", approve_error: null });
    expect(out.row.released_sent_at).not.toBeNull();
    expect(out.row.events.map((e) => e.type)).toEqual(["draft.request", "draft.started", "draft.ready", "crmApproveDraft"]);
    // the web saw one signed call with the reviewed version, the right key and the request id
    expect(web.approvals).toEqual([{ status: 200, signature: "ok", fields: { siteId: "g9-promo", draftId: "d1", versionName: READY("d1").versionName, configVersion: 3, approverEmail: APPROVER, requestId: id }, keyMatched: true, error: null }]);
    expect(web.drafts.get("d1")!.status).toBe("released");
    // "MQ VM 전송": draft.released to studio.in
    const rel = s.broker.published.find((p) => p.routingKey === "draft.released")!;
    expect(rel.options).toMatchObject({ correlationId: id, type: "draft.released", appId: "crm", mandatory: true, persistent: true });
    expect(rel.body).toMatchObject({ type: "draft.released", requestId: id, from: "crm", draftId: "d1", versionName: READY("d1").versionName, liveUrl: "https://g9-web-test.web.app", releaseName: "sites/g9-web-test/channels/live/releases/r-d1" });
    expect(s.broker.waiting("studio.in").map((b) => (b as { type: string }).type)).toEqual(["draft.request", "draft.released"]);
    // a second approval of the same draft is refused before the web is called
    expect(await s.flow.approve(id, { approverEmail: APPROVER, approvalKey: KEY })).toMatchObject({ ok: false, refusal: "not-ready" });
    expect(web.approvals).toHaveLength(1);
    // the key: not in the database, the logs, the messages on the broker
    expect(await everything()).not.toContain(KEY);
    expect(s.logs.join("\n")).not.toContain(KEY);
    expect(JSON.stringify(s.broker.published)).not.toContain(KEY);
    expect(JSON.stringify(s.broker.published)).not.toContain(APPROVER);
    await s.consumer.close();
  });

  it("a lost answer: the web released, the row is approve_failed (http-0); the same approver again gets the release (already) and draft.released goes out once", async () => {
    const s = setup();
    const id = await readyDraft(s);
    web.addApprover(APPROVER, KEY);
    web.addApprover("other-approver@g9.test", KEY);
    web.dropAnswerNext = true;
    const lost = await s.flow.approve(id, { approverEmail: APPROVER, approvalKey: KEY });
    expect(lost).toMatchObject({ ok: false, refusal: "web", result: { kind: "error", status: 0 }, row: { status: "approve_failed", approve_error: "http-0" } });
    if (!lost.ok && lost.refusal === "web") expect(approveResultText(lost.result)).toContain("두 번 배포하지 않습니다");
    expect(web.drafts.get("d1")!.status).toBe("released");
    // no answer, so nothing may claim it was released, and an unanswered row is never superseded
    expect(s.broker.published.some((p) => p.routingKey === "draft.released")).toBe(false);
    // another approver learns nothing about it (the web answers not-review); a wrong key is refused, as always
    expect(await s.flow.approve(id, { approverEmail: "other-approver@g9.test", approvalKey: KEY })).toMatchObject({ ok: false, result: { kind: "refused", error: "not-review" } });
    expect(await s.flow.approve(id, { approverEmail: APPROVER, approvalKey: "wrong-key-guess-7" })).toMatchObject({ ok: false, result: { kind: "refused", error: "bad-key" }, row: { status: "approve_failed" } });
    // the approver who approved: released (already), draft.released on MQ, exactly once
    const again = await s.flow.approve(id, { approverEmail: APPROVER, approvalKey: KEY });
    expect(again).toMatchObject({ ok: true, releasedSent: true, result: { kind: "released", already: true, releaseName: "sites/g9-web-test/channels/live/releases/r-d1" }, row: { status: "released", approved_by: APPROVER, approve_error: null } });
    expect(s.broker.published.filter((p) => p.routingKey === "draft.released")).toHaveLength(1);
    expect(s.logs.some((l) => /studio approve released .* already=1/.test(l))).toBe(true);
    expect(web.approvals.map((a) => [a.status, a.error])).toEqual([[0, null], [409, "not-review"], [403, "bad-key"], [200, null]]);
    expect(await everything()).not.toContain(KEY);
    await s.consumer.close();
  });

  it("403 / 409 refusals keep the web's code and read in Korean; a corrected key approves on the next try", async () => {
    const s = setup();
    const id = await readyDraft(s);
    web.addApprover(APPROVER, KEY);
    web.addApprover("viewer@g9.test", KEY, { roles: ["viewer"] });
    let out = await s.flow.approve(id, { approverEmail: "viewer@g9.test", approvalKey: KEY });
    expect(out).toMatchObject({ ok: false, refusal: "web", result: { kind: "refused", status: 403, error: "not-approver" } });
    out = await s.flow.approve(id, { approverEmail: APPROVER, approvalKey: "wrong-key-guess-1" });
    expect(out).toMatchObject({ ok: false, refusal: "web", result: { kind: "refused", status: 403, error: "bad-key" }, row: { status: "approve_failed", approve_error: "bad-key" } });
    if (!out.ok && out.refusal === "web") expect(approveResultText(out.result)).toContain("승인키가 맞지 않거나");
    expect(web.approvals.at(-1)).toMatchObject({ keyMatched: false });
    out = await s.flow.approve(id, { approverEmail: APPROVER, approvalKey: KEY });
    expect(out).toMatchObject({ ok: true, row: { status: "released" } });
    expect(await everything()).not.toContain("wrong-key-guess-1");
    expect(s.logs.join("\n")).not.toMatch(/wrong-key-guess|synthetic-approval-key/);
    await s.consumer.close();
  });

  it("409 stale · expired · version-mismatch · not-review, five wrong keys lock it, a wrong secret is 401, no answer is said so", async () => {
    const s = setup();
    web.addApprover(APPROVER, KEY);
    const texts: string[] = [];
    const tryOnce = async (prep: (d: NonNullable<ReturnType<typeof web.drafts.get>>) => void, key = KEY) => {
      const id = await readyDraft(s, `d${texts.length + 10}`);
      prep(web.drafts.get(`d${texts.length + 10}`)!);
      const out = await s.flow.approve(id, { approverEmail: APPROVER, approvalKey: key });
      if (out.ok || out.refusal !== "web") throw new Error("expected a web refusal");
      texts.push(approveResultText(out.result));
      return out;
    };
    expect((await tryOnce((d) => (d.stale = true))).result).toMatchObject({ status: 409, error: "stale" });
    expect((await tryOnce((d) => (d.expireTime = "2020-01-01T00:00:00.000Z"))).result).toMatchObject({ status: 409, error: "expired" });
    expect((await tryOnce((d) => (d.configVersion = 4))).result).toMatchObject({ status: 409, error: "version-mismatch" });
    expect((await tryOnce((d) => (d.status = "rejected"))).result).toMatchObject({ status: 409, error: "not-review" });
    expect(texts).toEqual([
      expect.stringContaining("새 시안을 요청하세요 (409 stale)"),
      expect.stringContaining("미리보기 기간이 지난 시안입니다"),
      expect.stringContaining("409 version-mismatch"),
      expect.stringContaining("검토 대기 중인 시안이 아닙니다"),
    ]);
    // five wrong keys in a row: the fifth answer says until when, then "locked"
    const id = await readyDraft(s, "d50");
    let last: Awaited<ReturnType<typeof s.flow.approve>> | null = null;
    for (let i = 1; i <= 5; i++) last = await s.flow.approve(id, { approverEmail: APPROVER, approvalKey: `wrong-${i}-xxxxxxxx` });
    expect(last).toMatchObject({ ok: false, result: { kind: "refused", error: "bad-key" } });
    if (last && !last.ok && last.refusal === "web" && last.result.kind === "refused") expect(last.result.lockedUntil).toMatch(/Z$/);
    const locked = await s.flow.approve(id, { approverEmail: APPROVER, approvalKey: KEY });
    expect(locked).toMatchObject({ ok: false, result: { kind: "refused", status: 403, error: "locked" } });
    if (!locked.ok && locked.refusal === "web") expect(approveResultText(locked.result)).toMatch(/승인키가 잠겼습니다 — .* \(한국 시각\) 뒤에 다시/);
    // the CRM's secret differs from the web's: 401
    const other = new WebDraftFlow(db, { publisher: s.consumer, approver: new ApproveClient({ baseUrl: web.base, secret: new Secret("x".repeat(40)) }), log: () => {} });
    const id2 = await readyDraft(s, "d60");
    const unsigned = await other.approve(id2, { approverEmail: APPROVER, approvalKey: KEY });
    expect(unsigned).toMatchObject({ ok: false, refusal: "web", result: { kind: "error", status: 401 }, row: { approve_error: "http-401-mismatch" } });
    if (!unsigned.ok && unsigned.refusal === "web") expect(approveResultText(unsigned.result)).toContain("CRM_WEBHOOK_SECRET 이 웹과 다릅니다");
    // the web does not answer at all
    web.failNext = [0];
    const silent = await s.flow.approve(id2, { approverEmail: APPROVER, approvalKey: KEY });
    expect(silent).toMatchObject({ ok: false, refusal: "web", result: { kind: "error", status: 0 } });
    if (!silent.ok && silent.refusal === "web") expect(approveResultText(silent.result)).toContain("답이 없습니다");
    // input checked before anything leaves the VM
    const calls = web.approvals.length;
    expect(await s.flow.approve(id2, { approverEmail: "not-an-email", approvalKey: KEY })).toMatchObject({ ok: false, refusal: "input" });
    expect(await s.flow.approve(id2, { approverEmail: APPROVER, approvalKey: "" })).toMatchObject({ ok: false, refusal: "input" });
    expect(await s.flow.approve(id2, { approverEmail: APPROVER, approvalKey: "k".repeat(201) })).toMatchObject({ ok: false, refusal: "input" });
    expect(web.approvals).toHaveLength(calls);
    expect(await everything()).not.toContain(KEY);
    await s.consumer.close();
  });

  it("409 superseded (a newer CRM draft of the site replaced it on the web) is final: superseded, said so, never sent again", async () => {
    const s = setup();
    const id = await readyDraft(s, "d20");
    web.addApprover(APPROVER, KEY);
    // the web's registerDraft superseded it (and deleted its preview channel) without any MQ message
    web.drafts.get("d20")!.status = "superseded";
    const out = await s.flow.approve(id, { approverEmail: APPROVER, approvalKey: KEY });
    expect(out).toMatchObject({ ok: false, refusal: "web", result: { kind: "refused", status: 409, error: "superseded" }, row: { status: "superseded", approve_error: "superseded" } });
    if (!out.ok && out.refusal === "web") expect(approveResultText(out.result)).toBe("이 시안은 같은 사이트의 더 새 CRM 요청 시안으로 대체되었습니다(웹이 미리보기도 지움) — 목록에서 최신 시안을 승인하세요 (409 superseded)");
    expect(s.logs).toContain(`studio approve refused request=${id.slice(0, 12)} code=superseded`);
    // final: a retry is refused before anything leaves the VM
    const calls = web.approvals.length;
    expect(await s.flow.approve(id, { approverEmail: APPROVER, approvalKey: KEY })).toMatchObject({ ok: false, refusal: "not-ready", row: { status: "superseded" } });
    expect(web.approvals).toHaveLength(calls);
    expect(await everything()).not.toContain(KEY);
    await s.consumer.close();
  });

  it("a newer draft.ready of the site supersedes the rows the web replaced; approving, uncertain, other-site and late older rows are left alone", async () => {
    const s = setup();
    const repo = new WebDraftRepository(db);
    web.addApprover(APPROVER, KEY);
    const superseded = () => s.logs.filter((l) => l.startsWith("studio superseded "));
    const line = (old: string, by: string) => `studio superseded request=${old.slice(0, 12)} by=${by.slice(0, 12)}`;
    // a ready row (never sent for approval) is replaced by the next draft of the site
    const a = await readyDraft(s, "s1", { at: atMin(1), expireTime: expireMin(1) });
    const b = await readyDraft(s, "s2", { at: atMin(2), expireTime: expireMin(2) });
    await until(() => superseded().length === 1);
    expect([await statusOf(a), await statusOf(b)]).toEqual(["superseded", "ready"]);
    expect(superseded()).toEqual([line(a, b)]);
    expect((await repo.get(a))!.events.at(-1)).toEqual({ type: "superseded", at: atMin(2) });
    // a wrong key proves the web still had it in review: replaced too, its last refusal kept
    expect(await s.flow.approve(b, { approverEmail: APPROVER, approvalKey: "wrong-key-guess-9" })).toMatchObject({ row: { status: "approve_failed", approve_error: "bad-key" } });
    const c = await readyDraft(s, "s3", { at: atMin(3), expireTime: expireMin(3) });
    await until(() => superseded().length === 2);
    expect(await repo.get(b)).toMatchObject({ status: "superseded", approve_error: "bad-key" });
    expect(superseded()[1]).toBe(line(b, c));
    // no answer from the web (it may have released it) and an approval in progress are left alone
    web.failNext = [0];
    expect(await s.flow.approve(c, { approverEmail: APPROVER, approvalKey: KEY })).toMatchObject({ row: { status: "approve_failed", approve_error: "http-0" } });
    const d = await readyDraft(s, "s4", { at: atMin(4), expireTime: expireMin(4) });
    expect(await repo.claimApproval(d, new Date().toISOString())).toMatchObject({ ok: true });
    // a row of another site (the web supersedes per site)
    const o = newRequestId();
    await repo.create({ request_id: o, site_id: "g9-other", reason: "manual", ref: { photoPrefix: KCAR }, requested_by: "kim", at: new Date().toISOString() });
    studioSays(s.broker, "draft.ready", o, READY("s5"), { at: atMin(5) });
    await until(async () => (await statusOf(o)) === "ready");
    const n = await readyDraft(s, "s6", { at: atMin(10), expireTime: expireMin(10) });
    await until(() => s.logs.some((l) => l.startsWith(`studio draft.ready request=${n.slice(0, 12)} `)));
    expect({ c: await statusOf(c), d: await statusOf(d), o: await statusOf(o), n: await statusOf(n) }).toEqual({ c: "approve_failed", d: "approving", o: "ready", n: "ready" });
    expect(superseded()).toHaveLength(2);
    // a superseded row is not offered for approval (and nothing goes to the web)
    const calls = web.approvals.length;
    expect(await s.flow.approve(a, { approverEmail: APPROVER, approvalKey: KEY })).toMatchObject({ ok: false, refusal: "not-ready" });
    expect(web.approvals).toHaveLength(calls);
    // STUDIO could only send an older draft's draft.ready late (after n's): its preview expires before n's, so the two
    // orders disagree and nothing is superseded on the CRM side - the web's 409 superseded says it on approval
    const late = await readyDraft(s, "s7", { at: atMin(11), expireTime: expireMin(5) });
    await until(() => s.logs.some((l) => l.startsWith(`studio draft.ready request=${late.slice(0, 12)} `)));
    expect([await statusOf(n), await statusOf(late)]).toEqual(["ready", "ready"]);
    expect(superseded()).toHaveLength(2);
    web.drafts.get("s7")!.status = "superseded";
    expect(await s.flow.approve(late, { approverEmail: APPROVER, approvalKey: KEY })).toMatchObject({ ok: false, row: { status: "superseded" } });
    // the newest is still the one to approve
    expect(await s.flow.approve(n, { approverEmail: APPROVER, approvalKey: KEY })).toMatchObject({ ok: true, row: { status: "released" } });
    expect(await repo.statusCounts()).toMatchObject({ superseded: 3, approve_failed: 1, approving: 1, ready: 1, released: 1 });
    await s.consumer.close();
  });

  it("one approval at a time: a draft being approved is busy, one left behind for 5 minutes can be approved again; not before it is ready", async () => {
    let clock = Date.parse("2026-10-12T05:00:00Z");
    const s = setup({ now: () => new Date(clock) });
    const repo = new WebDraftRepository(db);
    await s.consumer.connect();
    const { row } = await s.flow.request({ reason: "manual", ref: { photoPrefix: GLOVIS }, requestedBy: "kim" });
    expect(await s.flow.approve(row.request_id, { approverEmail: APPROVER, approvalKey: KEY })).toMatchObject({ ok: false, refusal: "not-ready" });
    expect(await s.flow.approve(newRequestId(), { approverEmail: APPROVER, approvalKey: KEY })).toMatchObject({ ok: false, refusal: "unknown" });
    studioSays(s.broker, "draft.ready", row.request_id, READY("d2"));
    await until(async () => (await statusOf(row.request_id)) === "ready");
    expect(await repo.claimApproval(row.request_id, new Date(clock).toISOString())).toMatchObject({ ok: true });
    expect(await s.flow.approve(row.request_id, { approverEmail: APPROVER, approvalKey: KEY })).toMatchObject({ ok: false, refusal: "busy" });
    clock += 5 * 60_000;
    web.addDraft({ draftId: "d2", versionName: READY("d2").versionName });
    web.addApprover(APPROVER, KEY);
    expect(await s.flow.approve(row.request_id, { approverEmail: APPROVER, approvalKey: KEY })).toMatchObject({ ok: true, row: { status: "released" } });
    await s.consumer.close();
  });

  it("a draft.released the broker did not confirm is sent again by the service, once", async () => {
    let clock = Date.parse("2026-10-12T05:00:00Z");
    const s = setup({ now: () => new Date(clock) });
    const id = await readyDraft(s, "d3");
    web.addApprover(APPROVER, KEY);
    s.broker.nackPublishes = true;
    const out = await s.flow.approve(id, { approverEmail: APPROVER, approvalKey: KEY });
    expect(out).toMatchObject({ ok: true, releasedSent: false, row: { status: "released", released_sent_at: null } });
    s.broker.nackPublishes = false;
    clock += 61_000;
    expect(await s.flow.resendUnsent()).toEqual({ requests: 0, released: 1, errors: 0 });
    expect(await s.flow.resendUnsent()).toEqual({ requests: 0, released: 0, errors: 0 });
    // the fake broker routes a nacked message anyway: one nacked + one confirmed publish, then nothing more
    expect(s.broker.published.filter((p) => p.routingKey === "draft.released")).toHaveLength(2);
    expect((await new WebDraftRepository(db).get(id))!.released_sent_at).not.toBeNull();
    await s.consumer.close();
  });
});

// ------------------------------------------------------------------ admin screen

describe("admin screen: 웹 시안", () => {
  let server: Server;
  let s: ReturnType<typeof setup>;
  beforeEach(async () => {
    s = setup();
    await s.consumer.connect();
    server = await startAdminServer(new SettingsStore(db, "postgresql://db.internal:5432/crm"), { port: 0, webDrafts: s.flow });
  });
  afterEach(async () => {
    await new Promise((r) => server.close(r));
    await s.consumer.close();
  });

  function call(method: string, path: string, body?: string): Promise<{ status: number; headers: Record<string, string | string[] | undefined>; text: string }> {
    const { port } = server.address() as AddressInfo;
    return new Promise((resolve, reject) => {
      const headers: Record<string, string> = { Host: `127.0.0.1:${port}` };
      if (body !== undefined) Object.assign(headers, { "Content-Type": "application/x-www-form-urlencoded", "Content-Length": String(Buffer.byteLength(body)) });
      const req = request({ host: "127.0.0.1", port, method, path, headers }, (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (c: Buffer) => chunks.push(c));
        res.on("end", () => resolve({ status: res.statusCode ?? 0, headers: res.headers, text: Buffer.concat(chunks).toString("utf8") }));
      });
      req.on("error", reject);
      req.end(body);
    });
  }
  const csrfOf = (page: string) => /name="csrf" value="([^"]+)"/.exec(page)![1]!;
  const form = (o: Record<string, string>) => new URLSearchParams(o).toString();

  it("requests a draft from the form (CSRF) - a KOLON round folder too since kit 0.12.4 - lists and shows it", async () => {
    let res = await call("GET", "/web-drafts");
    expect(res.status).toBe(200);
    expect(res.text).toContain("시안 만들기 요청");
    // kit 0.12.4 (owner 2026-10-19 "KOLON 사진 포함=기본 값"): KOLON folders, VIS photo pages and 1:1 proposals all take KOLON
    expect(res.text).not.toContain("KOLON 폴더는 요청할 수 없습니다");
    // kit 0.12.4 review: KOLON in a web page needs STUDIO 0.3.1 (0.3.0 refuses a KOLON folder, leaves KOLON cars out of a VIS request)
    expect(res.text).toContain(
      "사진 폴더 요청(KOLON 회차 폴더) · 화면의 [사진 페이지 요청](VIS)(KOLON 은 STUDIO 0.3.1 부터 — 그 전 STUDIO 는 KOLON 폴더 요청을 거절하고 VIS 요청의 KOLON 차량은 빠짐) · CRM 1:1 차량 제시 모두",
    );
    expect(res.text).toContain("K Car · 오토벨 · KOLON 회차 폴더 — 예:");
    expect(res.text).toContain('href="/web-drafts" class="on" aria-current="page">웹 시안');
    const token = csrfOf(res.text);
    expect((await call("POST", "/web-drafts/request", form({ photo_prefix: GLOVIS, reason: "manual", by: "kim" }))).status).toBe(403);
    res = await call("POST", "/web-drafts/request", form({ csrf: token, photo_prefix: GLOVIS, stock_ids: "PA000001", reason: "manual", by: "kim" }));
    expect(res.status).toBe(400);
    res = await call("POST", "/web-drafts/request", form({ csrf: token, stock_ids: "pa000001 PA000002", reason: "stock", by: "kim" }));
    expect(res.status).toBe(303);
    const loc = String(res.headers.location);
    expect(loc).toMatch(/^\/web-drafts\/[0-9a-f]{32}\?done=requested$/);
    const id = loc.slice("/web-drafts/".length, "/web-drafts/".length + 32);
    expect(s.broker.waiting("studio.in")).toHaveLength(1);
    res = await call("GET", loc);
    for (const t of ["시안을 요청했습니다", "요청함 — STUDIO 시작 전", "재고번호 PA000001 PA000002 (2대)", "재고 바뀜", id]) expect(res.text).toContain(t);
    expect(res.text).not.toContain("승인하고 배포");
    res = await call("GET", "/web-drafts");
    expect(res.text).toContain(`/web-drafts/${id}`);
    expect((await call("GET", `/web-drafts/${newRequestId()}`)).status).toBe(404);
    // the folder as the owner wrote it in answer ③ (bucket name in front, no final /) is taken, a KOLON round folder too;
    // a house the collector would not map to K Car / 오토벨 / KOLON is not
    res = await call("POST", "/web-drafts/request", form({ csrf: token, photo_prefix: "g9-g9auto-data/photos/2026-10-06/글로비스_1135", reason: "manual", by: "kim" }));
    expect(res.status).toBe(303);
    expect(s.broker.waiting("studio.in").at(-1)).toMatchObject({ type: "draft.request", ref: { photoPrefix: GLOVIS } });
    res = await call("POST", "/web-drafts/request", form({ csrf: token, photo_prefix: "photos/2026-10-06/KOLON_1396", reason: "manual", by: "kim" }));
    expect(res.status).toBe(303);
    expect(s.broker.waiting("studio.in").at(-1)).toMatchObject({ type: "draft.request", ref: { photoPrefix: "photos/2026-10-06/KOLON_1396/" } });
    res = await call("POST", "/web-drafts/request", form({ csrf: token, photo_prefix: "photos/2026-10-06/x_1/", reason: "manual", by: "kim" }));
    expect(res.status).toBe(400);
    expect(res.text).toContain("K Car · 오토벨 · KOLON 회차 폴더만 요청할 수 있습니다");
    expect(res.text).toContain('value="photos/2026-10-06/x_1/"');
  });

  it("shows a ready draft with its preview and counts, approves it with the e-mail and key, and never shows the key", async () => {
    const id = await readyDraft(s, "d9");
    web.addApprover(APPROVER, KEY);
    let res = await call("GET", `/web-drafts/${id}`);
    for (const t of ["시안 준비 — 승인 대기", READY("d9").previewUrl, "차량 2 · 사진 9 · 뺀 사진: 번호판 가림 미확인 1 · 없음 0", "승인하고 배포", 'name="approval_key" type="password" maxlength="200" required autocomplete="off"', "승인키는 웹(crmApproveDraft)에서만 확인됩니다"]) {
      expect(res.text).toContain(t);
    }
    expect(res.text).toMatch(/웹 시안 <span class="muted">\(1\)<\/span>/); // one draft waiting for approval
    const token = csrfOf(res.text);
    // a wrong key: 403 with the reason, the e-mail kept, the key not echoed
    res = await call("POST", `/web-drafts/${id}/approve`, form({ csrf: token, approver_email: APPROVER, approval_key: "wrong-key-on-screen" }));
    expect(res.status).toBe(403);
    expect(res.text).toContain("승인키가 맞지 않거나 아직 승인키를 정하지 않았습니다");
    expect(res.text).toContain(`value="${APPROVER}"`);
    expect(res.text).not.toContain("wrong-key-on-screen");
    expect(res.text).toContain("승인 안 됨 — 다시 할 수 있음");
    // no CSRF: nothing goes to the web
    const calls = web.approvals.length;
    expect((await call("POST", `/web-drafts/${id}/approve`, form({ approver_email: APPROVER, approval_key: KEY }))).status).toBe(403);
    expect(web.approvals).toHaveLength(calls);
    res = await call("POST", `/web-drafts/${id}/approve`, form({ csrf: token, approver_email: APPROVER, approval_key: KEY }));
    expect([res.status, res.headers.location]).toEqual([303, `/web-drafts/${id}?done=released`]);
    res = await call("GET", `/web-drafts/${id}?done=released`);
    for (const t of ["승인했습니다 — 웹이 운영 페이지로 배포했고 draft.released 를 MQ 로 보냈습니다", "배포됨", "https://g9-web-test.web.app", APPROVER, "MQ 배포 알림"]) expect(res.text).toContain(t);
    expect(res.text).not.toContain(KEY);
    expect(res.text).not.toContain("승인하고 배포");
    // 409 after release (another screen approved it meanwhile on the web)
    res = await call("POST", `/web-drafts/${id}/approve`, form({ csrf: token, approver_email: APPROVER, approval_key: KEY }));
    expect(res.status).toBe(409);
    expect(res.text).toContain("승인할 수 있는 상태가 아닙니다 (배포됨)");
    expect(await everything()).not.toContain(KEY);
  });

  it("kit 0.12.0 review (STUDIO-1 · STUDIO-3): a customer's 1:1 page says whom it is for and what its release does, needs the public-site box, and is never approved without a photo", async () => {
    const id = await readyDraft(s, "d41");
    web.addApprover(APPROVER, KEY);
    await db.query(`INSERT INTO crm_customers (customer_id, channel, data) VALUES ('CTG-s0001', 'telegram', '{"name": "Test Buyer"}')`);
    await db.query("INSERT INTO crm_web_draft_links (request_id, customer_id, created_by) VALUES ($1, 'CTG-s0001', 'test')", [id]);
    // kit 0.12.0: customer pages are off by default (STUDIO_CUSTOMER_PAGES): the customer and the reason instead of the
    // approval form, the approval refused (409) with nothing sent to the web - by the page and by the flow itself
    let res = await call("GET", `/web-drafts/${id}`);
    for (const t of ["Test Buyer (CTG-s0001)", CUSTOMER_PAGES_APPROVE_OFF, "data-customer-pages-off"]) expect(res.text).toContain(t);
    for (const t of ["승인하고 배포", 'name="confirm_public"', 'name="approval_key"']) expect(res.text).not.toContain(t);
    const offCalls = web.approvals.length;
    // (the detail page has no form now: the token from the list page's request form)
    res = await call("POST", `/web-drafts/${id}/approve`, form({ csrf: csrfOf((await call("GET", "/web-drafts")).text), approver_email: APPROVER, approval_key: KEY, confirm_public: "1" }));
    expect(res.status).toBe(409);
    expect(res.text).toContain(CUSTOMER_PAGES_APPROVE_OFF);
    expect(res.text).not.toContain(KEY);
    expect(await s.flow.approve(id, { approverEmail: APPROVER, approvalKey: KEY })).toMatchObject({ ok: false, refusal: "input", message: CUSTOMER_PAGES_APPROVE_OFF });
    expect(web.approvals).toHaveLength(offCalls);
    expect(await statusOf(id)).toBe("ready");
    expect((await call("GET", "/web-drafts")).text).toContain(`data-customer-pages="off">고객 사진 페이지: 꺼짐(기본) — ${CUSTOMER_PAGES_APPROVE_OFF}`);
    // `sudo g9crm studio pages on` restarts the admin screen with it on
    await new Promise((r) => server.close(r));
    const on = new WebDraftFlow(db, { publisher: s.consumer, approver: new ApproveClient({ baseUrl: web.base, secret: new Secret(SECRET), timeoutMs: 2_000 }), customerPages: true, log: () => {} });
    server = await startAdminServer(new SettingsStore(db, "postgresql://db.internal:5432/crm"), { port: 0, webDrafts: on });
    expect((await call("GET", "/web-drafts")).text).toContain('data-customer-pages="on">고객 사진 페이지: 켜짐');
    res = await call("GET", `/web-drafts/${id}`);
    expect(res.text).not.toContain(CUSTOMER_PAGES_APPROVE_OFF);
    for (const t of ["고객 사진 페이지", "Test Buyer (CTG-s0001)", CUSTOMER_PAGE_WARN, 'name="confirm_public" value="1" required', CONFIRM_PUBLIC_LABEL, "승인하고 배포"]) expect(res.text).toContain(t);
    // every page has the site's one address: the release changes the links already sent too (OPERATIONS-1), and the box says so
    expect(CUSTOMER_PAGE_WARN).toContain("앞서 다른 고객에게 보낸 사진 페이지 링크가 모두 다음 배포까지 이 차량들만 보여 주는 페이지로 바뀌고");
    expect(CONFIRM_PUBLIC_LABEL).toContain("앞서 보낸 사진 페이지 링크");
    const token = csrfOf(res.text);
    const calls = web.approvals.length;
    res = await call("POST", `/web-drafts/${id}/approve`, form({ csrf: token, approver_email: APPROVER, approval_key: KEY }));
    expect(res.status).toBe(400);
    expect(res.text).toContain(CONFIRM_PUBLIC_REQUIRED);
    expect(res.text).not.toContain(KEY);
    expect(web.approvals).toHaveLength(calls);
    res = await call("POST", `/web-drafts/${id}/approve`, form({ csrf: token, approver_email: APPROVER, approval_key: KEY, confirm_public: "1" }));
    expect([res.status, res.headers.location]).toEqual([303, `/web-drafts/${id}?done=released`]);
    // an admin / CLI request (no customer) shows neither
    const promo = await readyDraft(s, "d43");
    res = await call("GET", `/web-drafts/${promo}`);
    expect(res.text).toContain("승인하고 배포");
    expect(res.text).not.toContain("고객 사진 페이지");
    expect(res.text).not.toContain('name="confirm_public"');
    // a page whose draft holds no photo (a VIS request of cars G9 has not shot) could not be sent: no approval form, refused
    const bare = await readyDraft(s, "d42");
    await db.query(`UPDATE crm_web_drafts SET counts = jsonb_set(counts, '{photos}', '0') WHERE request_id = $1`, [bare]);
    await db.query("INSERT INTO crm_web_draft_links (request_id, customer_id, created_by) VALUES ($1, 'CTG-s0001', 'test')", [bare]);
    res = await call("GET", `/web-drafts/${bare}`);
    expect(res.text).toContain(NO_PHOTOS_REFUSED);
    expect(res.text).not.toContain("승인하고 배포");
    const before = web.approvals.length;
    res = await call("POST", `/web-drafts/${bare}/approve`, form({ csrf: token, approver_email: APPROVER, approval_key: KEY, confirm_public: "1" }));
    expect(res.status).toBe(409);
    expect(res.text).toContain(NO_PHOTOS_REFUSED);
    expect(web.approvals).toHaveLength(before);
  });

  it("kit 0.12.4 (STUDIO 0.3.0): a customer page - the approver opens its preview page and ticks the plate · VIN label box (required) instead of the public-site box, the web gets plateChecked: true; released, the page shows its address, STUDIO's expiry and the removal at the deal's end", async () => {
    await new Promise((r) => server.close(r));
    const c = setup({ customerPages: true });
    server = await startAdminServer(new SettingsStore(db, "postgresql://db.internal:5432/crm"), { port: 0, webDrafts: c.flow });
    const id = await customerDraft(c, "p9");
    web.addApprover(APPROVER, KEY);
    const ready = READY_PAGE("p9", id);
    let res = await call("GET", `/web-drafts/${id}`);
    for (const t of [`href="${ready.previewPageUrl}"`, "미리보기 (고객 페이지)", PLATE_CHECK_LABEL, 'name="plate_checked" value="1" required', "data-customer-page-note", "고객 페이지 사이트의 이 고객 주소로 배포합니다(자동 게시 없음)", `<code>${ready.pageUrl}</code>`, "Page Buyer (CTG-p0001)"]) expect(res.text).toContain(t);
    for (const t of ['name="confirm_public"', CUSTOMER_PAGE_WARN]) expect(res.text).not.toContain(t);
    expect(CUSTOMER_PAGE_NOTE).toContain("가림은 선택 — 2026-10-19 결정");
    expect(CUSTOMER_PAGE_NOTE).toContain("Facebook · Instagram 에 게시되지 않습니다");
    const token = csrfOf(res.text);
    // the public-site box is not the plate check: refused, nothing sent
    res = await call("POST", `/web-drafts/${id}/approve`, form({ csrf: token, approver_email: APPROVER, approval_key: KEY, confirm_public: "1" }));
    expect(res.status).toBe(400);
    expect(res.text).toContain(PLATE_CHECK_REQUIRED);
    expect(res.text).not.toContain(KEY);
    expect(web.approvals).toHaveLength(0);
    res = await call("POST", `/web-drafts/${id}/approve`, form({ csrf: token, approver_email: APPROVER, approval_key: KEY, plate_checked: "1" }));
    expect([res.status, res.headers.location]).toEqual([303, `/web-drafts/${id}?done=released`]);
    expect(web.approvals.at(-1)).toMatchObject({ status: 200, fields: { plateChecked: true } });
    res = await call("GET", `/web-drafts/${id}?done=released`);
    for (const t of ["고객 페이지 사이트의 이 고객 전용 주소로 배포했고(자동 게시 없음)", `href="${ready.pageUrl}"`, "STUDIO 보관", "삭제 예정", "거래가 끝나면(완료 · 취소, 진행 중인 거래 없음) 정한 날 수 뒤"]) expect(res.text).toContain(t);
    // the released page's preview channel is gone (one address): no link to it, no approval form
    expect(res.text).not.toContain(`href="${ready.previewPageUrl}"`);
    expect(res.text).not.toContain("승인하고 배포");
    // the deal ended: when it goes, the last try; then gone
    await db.query("UPDATE crm_web_drafts SET remove_at = '2026-11-05T00:00:00Z', remove_keep_days = 15, remove_error = 'busy' WHERE request_id = $1", [id]);
    res = await call("GET", `/web-drafts/${id}`);
    expect(res.text).toContain("(거래 종료 + 15일)");
    expect(res.text).toContain("STUDIO 가 다른 고객 페이지를 올리는 중 — 다음에 다시");
    await db.query("UPDATE crm_web_drafts SET removed_at = '2026-11-05T00:05:00Z', remove_error = NULL WHERE request_id = $1", [id]);
    res = await call("GET", `/web-drafts/${id}`);
    expect(res.text).toContain("삭제됨 ");
    expect(res.text).not.toContain("삭제 예정");
    expect((await call("GET", "/web-drafts")).text).toContain("— 페이지 삭제됨");
    await c.consumer.close();
  });

  it("kit 0.12.11: the admin form stays the fallback - a customer page says it can also be approved at the dedicated address and shows that request (who, when, the state); approved here meanwhile, g9-crm-studio closes the request as released without calling STUDIO", async () => {
    await new Promise((r) => server.close(r));
    const c = setup({ customerPages: true });
    server = await startAdminServer(new SettingsStore(db, "postgresql://db.internal:5432/crm"), { port: 0, webDrafts: c.flow });
    const id = await customerDraft(c, "p6");
    web.addApprover(APPROVER, KEY);
    let res = await call("GET", `/web-drafts/${id}`);
    expect(res.text).toContain(`data-web-approve-note>${WEB_APPROVE_NOTE}`);
    expect(WEB_APPROVE_NOTE).toContain("sudo g9crm cred set studio-key");
    expect(res.text).not.toContain("전용 주소 승인 요청");
    // an approver's [사진 페이지 승인] on the dedicated address, recorded by the bridge
    expect(await new WebDraftRepository(db).requestApproval(id, { by: APPROVER, screenRequest: "req-web-0001", at: "2026-10-26T03:00:00.000Z" })).toBe("recorded");
    res = await call("GET", `/web-drafts/${id}`);
    expect(res.text).toContain("전용 주소 승인 요청");
    expect(res.text).toContain(`${APPROVER} · 10-26 12:00 KST · 번호판 · VIN 라벨 확인 · g9-crm-studio 가 VM 의 STUDIO 승인키로 승인하는 중`);
    // the key typed here still releases it
    res = await call("POST", `/web-drafts/${id}/approve`, form({ csrf: csrfOf(res.text), approver_email: APPROVER, approval_key: KEY, plate_checked: "1" }));
    expect([res.status, res.headers.location]).toEqual([303, `/web-drafts/${id}?done=released`]);
    const calls = web.approvals.length;
    const approvals = new StudioApprovals(c.flow, { key: { email: APPROVER, key: new Secret(KEY), setAt: 1_793_000_000 }, log: () => {} });
    expect(await approvals.pass()).toEqual({ approved: 1, failed: 0, waiting: 0 });
    expect(web.approvals).toHaveLength(calls);
    expect(await new WebDraftRepository(db).get(id)).toMatchObject({ status: "released", approve_request_id: "req-web-0001", approve_request_error: null });
    res = await call("GET", `/web-drafts/${id}`);
    expect(res.text).toContain("번호판 · VIN 라벨 확인 · 배포됨");
    expect(res.text).not.toContain(KEY);
    await c.consumer.close();
  });

  it("kit 0.12.4 review: a customer page whose row is public (the CRM before 0.12.4 dropped draft.ready's audience, migration 017's default) - the web's 409 plate-check makes the row a customer page, so the approver gets the plate · VIN label box and the next approval goes; other refusals leave the audience alone", async () => {
    await new Promise((r) => server.close(r));
    const c = setup({ customerPages: true });
    server = await startAdminServer(new SettingsStore(db, "postgresql://db.internal:5432/crm"), { port: 0, webDrafts: c.flow });
    const id = await customerDraft(c, "p8");
    // what 0.12.3 left: no audience, no page fields (the web holds the draft as a customer page all the same)
    await db.query("UPDATE crm_web_drafts SET audience = 'public', page_id = NULL, page_url = NULL, preview_page_url = NULL WHERE request_id = $1", [id]);
    web.addApprover(APPROVER, KEY);
    let res = await call("GET", `/web-drafts/${id}`);
    expect(res.text).toContain('name="confirm_public" value="1" required');
    expect(res.text).not.toContain("data-plate-check");
    // not an approver: refused before the web looks at the draft - still public
    res = await call("POST", `/web-drafts/${id}/approve`, form({ csrf: csrfOf(res.text), approver_email: "nobody@g9.test", approval_key: KEY, confirm_public: "1" }));
    expect(res.status).toBe(403);
    expect(await new WebDraftRepository(db).get(id)).toMatchObject({ status: "approve_failed", approve_error: "not-approver", audience: "public" });
    // the public-site box: the web answers 409 plate-check - the answer's page already has the plate box, not the public one
    res = await call("POST", `/web-drafts/${id}/approve`, form({ csrf: csrfOf(res.text), approver_email: APPROVER, approval_key: KEY, confirm_public: "1" }));
    expect(res.status).toBe(409);
    expect(res.text).toContain("(409 plate-check)");
    for (const t of ['name="plate_checked" value="1" required', PLATE_CHECK_LABEL, "data-customer-page-note"]) expect(res.text).toContain(t);
    for (const t of ['name="confirm_public"', CUSTOMER_PAGE_WARN, KEY]) expect(res.text).not.toContain(t);
    expect(await new WebDraftRepository(db).get(id)).toMatchObject({ status: "approve_failed", approve_error: "plate-check", audience: "customer" });
    res = await call("POST", `/web-drafts/${id}/approve`, form({ csrf: csrfOf(res.text), approver_email: APPROVER, approval_key: KEY, plate_checked: "1" }));
    expect([res.status, res.headers.location]).toEqual([303, `/web-drafts/${id}?done=released`]);
    expect(web.approvals.at(-1)).toMatchObject({ status: 200, fields: { plateChecked: true, requestId: id } });
    expect(await new WebDraftRepository(db).get(id)).toMatchObject({ status: "released", audience: "customer", page_url: READY_PAGE("p8", id).pageUrl });
    await c.consumer.close();
  });

  it("kit 0.12.4 second review: the web's 409 plate-check gives such a row its page id and its page on the preview channel as STUDIO makes them (the request id's first 12 hex · previewUrl + /p/<id>/) - the approver opens the customer's page, not the channel's root; page fields STUDIO gave are kept, other refusals add none", async () => {
    await new Promise((r) => server.close(r));
    const c = setup({ customerPages: true });
    server = await startAdminServer(new SettingsStore(db, "postgresql://db.internal:5432/crm"), { port: 0, webDrafts: c.flow });
    const id = await customerDraft(c, "p7");
    const ready = READY_PAGE("p7", id);
    const repo = new WebDraftRepository(db);
    // what 0.12.3 left: no audience, no page fields - the detail links the preview channel's root
    await db.query("UPDATE crm_web_drafts SET audience = 'public', page_id = NULL, page_url = NULL, preview_page_url = NULL WHERE request_id = $1", [id]);
    web.addApprover(APPROVER, KEY);
    let res = await call("GET", `/web-drafts/${id}`);
    expect(res.text).toContain(`href="${ready.previewUrl}"`);
    // a refusal before the web looks at the draft: no page fields made
    res = await call("POST", `/web-drafts/${id}/approve`, form({ csrf: csrfOf(res.text), approver_email: "nobody@g9.test", approval_key: KEY, confirm_public: "1" }));
    expect(await repo.get(id)).toMatchObject({ approve_error: "not-approver", audience: "public", page_id: null, preview_page_url: null });
    // 409 plate-check: the page id and the preview page as STUDIO makes them; the answer and the detail link that page
    res = await call("POST", `/web-drafts/${id}/approve`, form({ csrf: csrfOf(res.text), approver_email: APPROVER, approval_key: KEY, confirm_public: "1" }));
    expect(res.status).toBe(409);
    expect(await repo.get(id)).toMatchObject({ status: "approve_failed", approve_error: "plate-check", audience: "customer", page_id: ready.pageId, preview_page_url: ready.previewPageUrl, page_url: null });
    for (const page of [res.text, (await call("GET", `/web-drafts/${id}`)).text]) {
      expect(page).toContain(`href="${ready.previewPageUrl}"`);
      expect(page).not.toContain(`href="${ready.previewUrl}"`);
      expect(page).toContain("미리보기 (고객 페이지)");
    }
    // the repository's rule: a preview address with a trailing slash; a page id and preview page STUDIO gave are kept
    const approving = (sql: string, params: unknown[]) => db.query(`UPDATE crm_web_drafts SET status = 'approving', audience = 'public', ${sql} WHERE request_id = $1`, [id, ...params]);
    await approving("page_id = NULL, preview_page_url = NULL, preview_url = $2", [`${ready.previewUrl}/`]);
    await repo.approveFailed(id, "plate-check", new Date().toISOString());
    expect(await repo.get(id)).toMatchObject({ page_id: ready.pageId, preview_page_url: ready.previewPageUrl });
    await approving("page_id = $2, preview_page_url = $3", ["0123456789ab", `${ready.previewUrl}/p/0123456789ab/x/`]);
    await repo.approveFailed(id, "plate-check", new Date().toISOString());
    expect(await repo.get(id)).toMatchObject({ audience: "customer", page_id: "0123456789ab", preview_page_url: `${ready.previewUrl}/p/0123456789ab/x/` });
    await approving("page_id = NULL, preview_page_url = NULL", []);
    await repo.approveFailed(id, "stale", new Date().toISOString());
    expect(await repo.get(id)).toMatchObject({ audience: "public", page_id: null, preview_page_url: null });
    await c.consumer.close();
  });

  it("says STUDIO is not answering only past STUDIO's own limits (data 10 min, one build at a time, 30 min a build)", async () => {
    const a = (await s.flow.request({ reason: "manual", ref: { photoPrefix: GLOVIS }, requestedBy: "kim" })).row.request_id;
    const b = (await s.flow.request({ reason: "manual", ref: { photoPrefix: KCAR }, requestedBy: "kim" })).row.request_id;
    studioSays(s.broker, "draft.started", a, { stage: "started" });
    studioSays(s.broker, "data.received", a, { ok: true, vehicles: 2, photos: 2, missing: 0 });
    studioSays(s.broker, "draft.started", b, { stage: "started" });
    await until(async () => (await statusOf(a)) === "data_received" && (await statusOf(b)) === "started");
    const ago = (id: string, min: number) => db.query("UPDATE crm_web_drafts SET updated_at = $2 WHERE request_id = $1", [id, new Date(Date.now() - min * 60_000).toISOString()]);
    // a build running for 20 minutes and a draft waiting 20 minutes for its turn behind it: both healthy
    await ago(a, 20);
    await ago(b, 20);
    let res = await call("GET", `/web-drafts/${b}`);
    expect(res.text).not.toContain("답하지 않았습니다");
    expect(res.text).toContain("진행 중인 다른 시안 1건");
    expect((await call("GET", `/web-drafts/${a}`)).text).not.toContain("답하지 않았습니다");
    expect((await call("GET", "/web-drafts")).text).not.toContain("STUDIO 응답 없음");
    // past the build limit (30 + 5) / past data 10 + one build ahead 30 + 5
    await ago(a, 36);
    expect((await call("GET", `/web-drafts/${a}`)).text).toContain("STUDIO 가 35분 넘게 답하지 않았습니다");
    await ago(b, 46);
    expect((await call("GET", `/web-drafts/${b}`)).text).toContain("STUDIO 가 45분 넘게 답하지 않았습니다");
    expect((await call("GET", "/web-drafts")).text).toContain("STUDIO 응답 없음");
    // nothing else in progress: a draft waiting for data is flagged after 10 + 5 minutes
    studioSays(s.broker, "draft.failed", a, { stage: "build", code: "build-timeout" });
    await until(async () => (await statusOf(a)) === "failed");
    await ago(b, 16);
    res = await call("GET", `/web-drafts/${b}`);
    expect(res.text).toContain("STUDIO 가 15분 넘게 답하지 않았습니다");
    expect(res.text).not.toContain("진행 중인 다른 시안");
  });

  it("an approval left unfinished for 5 minutes is flagged and can be tried again from the screen; a fresh one cannot", async () => {
    const id = await readyDraft(s, "d8");
    web.addApprover(APPROVER, KEY);
    expect(await new WebDraftRepository(db).claimApproval(id, new Date().toISOString())).toMatchObject({ ok: true });
    let res = await call("GET", `/web-drafts/${id}`);
    expect(res.text).toContain("승인 · 배포 중");
    expect(res.text).not.toContain("승인하고 배포");
    expect(res.text).not.toContain("이전 승인 시도가 끝나지 않았습니다");
    // the admin service was restarted during the web call: the row stays "approving"
    await db.query("UPDATE crm_web_drafts SET updated_at = $2 WHERE request_id = $1", [id, new Date(Date.now() - 6 * 60_000).toISOString()]);
    res = await call("GET", `/web-drafts/${id}`);
    for (const t of ["이전 승인 시도가 끝나지 않았습니다 — 웹 관리 화면에서 배포 여부를 확인한 뒤 다시 승인하세요", "승인하고 배포"]) expect(res.text).toContain(t);
    expect((await call("GET", "/web-drafts")).text).toContain("승인 끝나지 않음 — 확인 필요");
    res = await call("POST", `/web-drafts/${id}/approve`, form({ csrf: csrfOf(res.text), approver_email: APPROVER, approval_key: KEY }));
    expect([res.status, res.headers.location]).toEqual([303, `/web-drafts/${id}?done=released`]);
    expect((await new WebDraftRepository(db).get(id))!.status).toBe("released");
  });

  it("a superseded draft is said to be replaced, its preview is no longer a link and it has no approval form", async () => {
    const old = await readyDraft(s, "d31", { at: atMin(1), expireTime: expireMin(1) });
    web.addApprover(APPROVER, KEY);
    let res = await call("GET", `/web-drafts/${old}`);
    expect(res.text).toContain("승인하고 배포");
    const token = csrfOf(res.text);
    // the web replaced it with a newer CRM request's draft before its draft.ready reached the CRM: 409, final
    web.drafts.get("d31")!.status = "superseded";
    res = await call("POST", `/web-drafts/${old}/approve`, form({ csrf: token, approver_email: APPROVER, approval_key: KEY }));
    expect(res.status).toBe(409);
    for (const t of ["더 새 CRM 요청 시안으로 대체되었습니다", "(409 superseded)", "대체됨 — 더 새 시안을 승인하세요", "같은 사이트의 더 새 CRM 요청 시안이 이 시안을 대체했습니다", "(웹이 지움)"]) expect(res.text).toContain(t);
    expect(res.text).not.toContain("승인하고 배포");
    expect(res.text).not.toContain(`href="${READY("d31").previewUrl}"`);
    expect(res.text).not.toContain(KEY);
    // the newer draft's draft.ready marks the other ready rows of the site at once: the list counts one waiting
    const mid = await readyDraft(s, "d32", { at: atMin(2), expireTime: expireMin(2) });
    const newest = await readyDraft(s, "d33", { at: atMin(3), expireTime: expireMin(3) });
    await until(async () => (await statusOf(mid)) === "superseded");
    res = await call("GET", "/web-drafts");
    expect(res.text).toMatch(/웹 시안 <span class="muted">\(1\)<\/span>/);
    expect(res.text.match(/대체됨 — 더 새 시안을 승인하세요/g)).toHaveLength(2);
    res = await call("GET", `/web-drafts/${mid}`);
    expect(res.text).toContain("같은 사이트의 더 새 CRM 시안으로 대체됨");
    expect(res.text).not.toContain("승인하고 배포");
    expect((await call("GET", `/web-drafts/${newest}`)).text).toContain("승인하고 배포");
  });

  it("says what is missing when MQ or the web settings are not there", async () => {
    await new Promise((r) => server.close(r));
    const bare = new WebDraftFlow(db, { publisher: null, approver: null, log: () => {} });
    server = await startAdminServer(new SettingsStore(db, "x"), { port: 0, webDrafts: bare });
    const res = await call("GET", "/web-drafts");
    expect(res.text).toContain("MQ(/studio) 접속 정보가 없어 요청할 수 없습니다");
    expect(res.text).toContain("이 화면에서 승인할 수 없습니다 (sudo g9crm cred set web)");
    expect(res.text).not.toContain("시안 만들기 요청</button>");
    // sending switched off on purpose (CRM_STUDIO_ENABLED=0): said so, and nothing can be requested
    await new Promise((r) => server.close(r));
    const off = new WebDraftFlow(db, { publisher: null, publisherOff: STUDIO_OFF_TEXT, approver: null, log: () => {} });
    server = await startAdminServer(new SettingsStore(db, "x"), { port: 0, webDrafts: off });
    const page = await call("GET", "/web-drafts");
    expect(page.text).toContain("웹 시안 보내기가 꺼져 있습니다 (CRM_STUDIO_ENABLED=0)");
    expect(page.text).not.toContain("시안 만들기 요청</button>");
    await expect(off.request({ reason: "manual", ref: { photoPrefix: GLOVIS }, requestedBy: "kim" })).rejects.toThrow(/CRM_STUDIO_ENABLED=0/);
  });
});

// ------------------------------------------------------------------ CLI, Apps Script path

// ------------------------------------------------------------------ kit 0.12.4: STUDIO 0.3.0 customer pages

/** draft.ready of STUDIO 0.3.0 for a customer page: the customer-pages site's preview channel, the page's id and addresses. */
const READY_PAGE = (id: string, requestId: string) => {
  const pid = requestId.slice(0, 12);
  const preview = `https://g9-pages-test--c-${id}.web.app`;
  return { ...READY(id), previewUrl: preview, versionName: `sites/g9-pages-test/versions/${id}`, audience: "customer", pageId: pid, pageUrl: `https://g9-pages-test.web.app/p/${pid}/`, previewPageUrl: `${preview}/p/${pid}/` };
};

/** A customer's page request (customer pages on) taken to ready as STUDIO 0.3.0 builds it, the web holding the draft. */
async function customerDraft(s: ReturnType<typeof setup>, draftId: string, customerId = "CTG-p0001"): Promise<string> {
  await s.consumer.connect();
  await db.query(`INSERT INTO crm_customers (customer_id, channel, data) VALUES ($1, 'telegram', '{"name": "Page Buyer"}') ON CONFLICT DO NOTHING`, [customerId]);
  const { row } = await s.flow.request({ reason: "manual", ref: { stockIds: ["AB123456"] }, requestedBy: "kim", link: { customer_id: customerId, dispatch_id: null, created_by: "kim" } });
  const ready = READY_PAGE(draftId, row.request_id);
  studioSays(s.broker, "draft.started", row.request_id, { stage: "started" });
  studioSays(s.broker, "draft.ready", row.request_id, ready);
  await until(async () => (await statusOf(row.request_id)) === "ready");
  web.addDraft({ draftId, versionName: ready.versionName, configVersion: 3, expireTime: ready.expireTime, requestId: row.request_id, audience: "customer", pageId: ready.pageId, pageUrl: ready.pageUrl });
  return row.request_id;
}

describe("kit 0.12.4: STUDIO 0.3.0 customer pages", () => {
  it("draft.ready's customer page: audience, page id, its address and its preview page; absent = public; a value not of their shape is kept as null, never a refusal", () => {
    const id = newRequestId();
    const parse = (payload: Record<string, unknown>) => parseCrmInbound(msg("draft.ready", event("draft.ready", id, payload), { correlationId: id, appId: "studio" }));
    const page = READY_PAGE("d1", id);
    const pid = id.slice(0, 12);
    expect(parse(page)).toMatchObject({ ok: true, ready: { audience: "customer", pageId: pid, pageUrl: page.pageUrl, previewPageUrl: page.previewPageUrl, previewUrl: page.previewUrl } });
    // STUDIO 0.2.x (or an admin draft): a public draft, no page fields
    expect(parse(READY())).toMatchObject({ ok: true, ready: { audience: "public", pageId: null, pageUrl: null, previewPageUrl: null } });
    expect(parse({ ...page, audience: "vip" })).toMatchObject({ ok: true, ready: { audience: "public" } });
    // the page id is 12 hex digits; without it neither address is kept (they are checked against it)
    for (const pageId of ["0123", pid.toUpperCase(), 12, `${pid}0`]) expect(parse({ ...page, pageId }), String(pageId)).toMatchObject({ ok: true, ready: { pageId: null, pageUrl: null, previewPageUrl: null } });
    for (const pageUrl of [
      `http://g9-pages-test.web.app/p/${pid}/`,
      `https://g9-pages-test.web.app/p/${pid}/?x=1`,
      `https://g9-pages-test.web.app/p/${pid}/#x`,
      `https://g9-pages-test.web.app:8443/p/${pid}/`,
      `https://u:p@g9-pages-test.web.app/p/${pid}/`,
      `https://g9-pages-test.web.app/p/000000000000/`,
      `https://g9-pages-test.web.app/${"a".repeat(480)}/p/${pid}/`,
      "javascript:alert(1)",
      7,
    ]) {
      expect(parse({ ...page, pageUrl }), String(pageUrl).slice(0, 60)).toMatchObject({ ok: true, ready: { audience: "customer", pageId: pid, pageUrl: null, previewPageUrl: page.previewPageUrl } });
    }
    // the preview page lives on the draft's own preview channel host (the approver opens it next to the form)
    for (const previewPageUrl of [`https://evil.example/p/${pid}/`, `https://g9-pages-test--c-other.web.app/p/${pid}/`, `${page.previewUrl}/p/000000000000/`, `${page.previewUrl}/`, `${page.previewUrl}/p/${pid}/?next=x`]) {
      expect(parse({ ...page, previewPageUrl }), previewPageUrl).toMatchObject({ ok: true, ready: { previewPageUrl: null, pageUrl: page.pageUrl } });
    }
    expect(parse({ ...page, previewPageUrl: `${page.previewUrl}/p/${pid}/en/` })).toMatchObject({ ok: true, ready: { previewPageUrl: `${page.previewUrl}/p/${pid}/en/` } });
  });

  it("a customer page is approved with the plate check: refused without it (nothing sent), plateChecked: true to the web, its address and STUDIO's expiry kept, nothing posted; the web's own 409 plate-check is said in Korean", async () => {
    const s = setup({ customerPages: true });
    const id = await customerDraft(s, "p1");
    const row = (await new WebDraftRepository(db).get(id))!;
    expect(row).toMatchObject({ audience: "customer", page_id: id.slice(0, 12), page_url: READY_PAGE("p1", id).pageUrl, preview_page_url: READY_PAGE("p1", id).previewPageUrl });
    web.addApprover(APPROVER, KEY);
    // no box: refused before the web is called
    for (const plateChecked of [undefined, false]) {
      expect(await s.flow.approve(id, { approverEmail: APPROVER, approvalKey: KEY, ...(plateChecked === undefined ? {} : { plateChecked }) })).toMatchObject({ ok: false, refusal: "input", message: PLATE_CHECK_REQUIRED });
    }
    expect(web.approvals).toHaveLength(0);
    expect(await statusOf(id)).toBe("ready");
    // the web refuses a customer draft without plateChecked (its plateMasking "human-check")
    const client = new ApproveClient({ baseUrl: web.base, secret: new Secret(SECRET), timeoutMs: 2_000 });
    const bare = await client.approve({ siteId: "g9-promo", draftId: "p1", versionName: row.version_name!, configVersion: 3, approverEmail: APPROVER, approvalKey: KEY, requestId: id });
    expect(bare).toEqual({ kind: "refused", status: 409, error: "plate-check", lockedUntil: null });
    if (bare.kind === "refused") expect(approveResultText(bare)).toBe(`${PLATE_CHECK_REQUIRED} — 미리보기에서 번호판 · VIN 라벨이 보이지 않거나 가려 있는지 확인한 뒤 체크하고 다시 승인하세요 (409 plate-check)`);
    // with the box: released at the page's own address, STUDIO's expiry kept, no posts
    const out = await s.flow.approve(id, { approverEmail: APPROVER, approvalKey: KEY, plateChecked: true });
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    const pageUrl = READY_PAGE("p1", id).pageUrl;
    expect(out.result).toMatchObject({ kind: "released", liveUrl: pageUrl, posts: [], audience: "customer", already: false });
    expect(Date.parse(out.result.expiresAt!) - Date.now()).toBeGreaterThan(14 * 86_400_000);
    expect(out.row).toMatchObject({ status: "released", audience: "customer", live_url: pageUrl, page_url: pageUrl, page_expires_at: out.result.expiresAt, removed_at: null });
    expect(web.approvals.at(-1)).toMatchObject({ status: 200, fields: { plateChecked: true, requestId: id }, keyMatched: true });
    expect(s.logs).toContain(`studio approve released request=${id.slice(0, 12)} posts=0 audience=customer`);
    // draft.released names the page's address
    const rel = s.broker.published.find((p) => p.routingKey === "draft.released")!;
    expect(rel.body).toMatchObject({ requestId: id, draftId: "p1", liveUrl: pageUrl });
    expect(await everything()).not.toContain(KEY);
    await s.consumer.close();
  });

  it("a lost answer of a customer page: approving again gets the release (already) with the page's address and expiry", async () => {
    const s = setup({ customerPages: true });
    const id = await customerDraft(s, "p2");
    web.addApprover(APPROVER, KEY);
    web.dropAnswerNext = true;
    expect(await s.flow.approve(id, { approverEmail: APPROVER, approvalKey: KEY, plateChecked: true })).toMatchObject({ ok: false, row: { status: "approve_failed", approve_error: "http-0" } });
    const again = await s.flow.approve(id, { approverEmail: APPROVER, approvalKey: KEY, plateChecked: true });
    expect(again).toMatchObject({ ok: true, result: { already: true, audience: "customer", liveUrl: READY_PAGE("p2", id).pageUrl }, row: { status: "released", page_url: READY_PAGE("p2", id).pageUrl } });
    if (again.ok) expect(again.row.page_expires_at).toBe(web.drafts.get("p2")!.pageExpiresAt);
    await s.consumer.close();
  });

  it("409 busy (another page of the site being released) is sent again up to 3 times, 3 s apart (shortened here), then said in Korean; a public draft never carries plateChecked", async () => {
    const s = setup({ customerPages: true, busyWaitMs: 5 });
    const id = await customerDraft(s, "p3");
    web.addApprover(APPROVER, KEY);
    web.busyNext = 4;
    const out = await s.flow.approve(id, { approverEmail: APPROVER, approvalKey: KEY, plateChecked: true });
    expect(out).toMatchObject({ ok: false, refusal: "web", result: { kind: "refused", status: 409, error: "busy" }, row: { status: "approve_failed", approve_error: "busy" } });
    if (!out.ok && out.refusal === "web") expect(approveResultText(out.result)).toBe(`${PAGES_BUSY_TEXT} (409 busy)`);
    expect(web.approvals.map((a) => a.error)).toEqual(["busy", "busy", "busy", "busy"]);
    // busy twice, then released: one approval, recorded once
    web.busyNext = 2;
    expect(await s.flow.approve(id, { approverEmail: APPROVER, approvalKey: KEY, plateChecked: true })).toMatchObject({ ok: true, row: { status: "released" } });
    expect(web.approvals.slice(4).map((a) => a.status)).toEqual([409, 409, 200]);
    expect((await new WebDraftRepository(db).get(id))!.events.filter((e) => e.type === "crmApproveDraft")).toHaveLength(1);
    // the body of a public draft: no plateChecked even when the caller passes one
    let body = "";
    const stub = (async (_u: string, init: RequestInit) => {
      body = String(init.body);
      return new Response(JSON.stringify({ ok: false, error: "not-review" }), { status: 409 });
    }) as unknown as typeof fetch;
    const req = { siteId: "g9-promo", draftId: "d1", versionName: READY("d1").versionName, configVersion: 3, approverEmail: APPROVER, approvalKey: KEY, requestId: newRequestId() };
    await new ApproveClient({ baseUrl: "https://fn.example", secret: new Secret(SECRET), fetch: stub }).approve(req);
    expect(JSON.parse(body)).not.toHaveProperty("plateChecked");
    await new ApproveClient({ baseUrl: "https://fn.example", secret: new Secret(SECRET), fetch: stub }).approve({ ...req, plateChecked: true });
    expect(JSON.parse(body)).toMatchObject({ plateChecked: true });
    await s.consumer.close();
  });

  it("a customer page's draft.ready supersedes nothing, and a newer public draft supersedes no customer page (the web supersedes by kind)", async () => {
    const s = setup({ customerPages: true });
    const repo = new WebDraftRepository(db);
    const page = await customerDraft(s, "p4");
    // an older public draft still waiting: not replaced by the customer page's draft.ready
    const pub = newRequestId();
    await repo.create({ request_id: pub, site_id: "g9-promo", reason: "manual", ref: { photoPrefix: KCAR }, requested_by: "kim", at: new Date().toISOString() });
    studioSays(s.broker, "draft.ready", pub, READY("q1"), { at: atMin(1) });
    await until(async () => (await statusOf(pub)) === "ready");
    const page2 = newRequestId();
    await repo.create({ request_id: page2, site_id: "g9-promo", reason: "manual", ref: { stockIds: ["AB123456"] }, requested_by: "kim", at: new Date().toISOString() });
    studioSays(s.broker, "draft.ready", page2, READY_PAGE("p5", page2), { at: atMin(2) });
    await until(async () => (await statusOf(page2)) === "ready");
    // a newer public draft replaces the older public one only
    const pub2 = newRequestId();
    await repo.create({ request_id: pub2, site_id: "g9-promo", reason: "manual", ref: { photoPrefix: GLOVIS }, requested_by: "kim", at: new Date().toISOString() });
    studioSays(s.broker, "draft.ready", pub2, { ...READY("q2"), expireTime: expireMin(5) }, { at: atMin(3) });
    await until(async () => (await statusOf(pub2)) === "ready");
    await until(async () => (await statusOf(pub)) === "superseded");
    expect({ page: await statusOf(page), page2: await statusOf(page2), pub: await statusOf(pub), pub2: await statusOf(pub2) }).toEqual({ page: "ready", page2: "ready", pub: "superseded", pub2: "ready" });
    await s.consumer.close();
  });
});

describe("kit 0.12.4: customer pages taken down at the deal's end (crmRemovePage)", () => {
  const T0 = Date.parse("2026-10-01T00:00:00.000Z");
  const day = (n: number) => new Date(T0 + n * 86_400_000).toISOString();
  /** A released customer page (STUDIO 0.3.0) for these customers, approved on `released` (a day number). */
  async function releasedPage(customers: string[], released: number, o: { removed?: number } = {}): Promise<string> {
    const id = newRequestId();
    const repo = new WebDraftRepository(db);
    await repo.create({ request_id: id, site_id: "g9-promo", reason: "manual", ref: { stockIds: ["AB123456"] }, requested_by: "kim", at: day(released - 1) });
    await db.query(
      `UPDATE crm_web_drafts SET status = 'released', audience = 'customer', page_id = $2, page_url = $3, live_url = $3, approved_at = $4, approved_by = 'approver@g9.test',
              page_expires_at = $5, removed_at = $6, counts = '{"vehicles": 1, "photos": 5}' WHERE request_id = $1`,
      [id, id.slice(0, 12), `https://g9-pages-test.web.app/p/${id.slice(0, 12)}/`, day(released), day(released + 60), o.removed === undefined ? null : day(o.removed)],
    );
    for (const c of customers) {
      await db.query(`INSERT INTO crm_customers (customer_id, channel, data) VALUES ($1, 'telegram', '{}') ON CONFLICT DO NOTHING`, [c]);
      await db.query("INSERT INTO crm_web_draft_links (request_id, customer_id, created_by) VALUES ($1, $2, 'kim')", [id, c]);
    }
    web.addDraft({ draftId: `w${id.slice(0, 8)}`, requestId: id, status: o.removed === undefined ? "released" : "removed", audience: "customer", pageId: id.slice(0, 12), pageUrl: `https://g9-pages-test.web.app/p/${id.slice(0, 12)}/` });
    return id;
  }
  const deals = () => new DealRepository(db);
  /** A deal of the customer created on day `created`, moved to `status` on day `ended` (left open without it). */
  async function deal(customer: string, created: number, status?: "done" | "cancelled" | "hold" | "open", ended?: number): Promise<string> {
    const d = await deals().create({ customer_id: customer, title: "Kia Sorento", by: "kim", at: day(created) });
    if (status && status !== "open") await deals().edit({ deal_id: d.deal_id, changes: { status }, by: "kim", at: day(ended ?? created) });
    return d.deal_id;
  }
  const row = async (id: string) => (await new WebDraftRepository(db).get(id))!;
  const removal = (now: number, o: { client?: boolean; keepDays?: number } = {}) => {
    const logs: string[] = [];
    const r = new PageRemoval(db, { client: o.client === false ? null : new RemovePageClient({ baseUrl: web.base, secret: new Secret(SECRET), timeoutMs: 2_000 }), keepDays: o.keepDays ?? 15, now: () => new Date(T0 + now * 86_400_000), log: (l) => logs.push(l) });
    return { r, logs };
  };

  it("crmRemovePage is signed as the web checks it ('crmRemovePage' over the raw body); 200 · already · 404 no-draft · 409 not-released take the page as down, 409 busy and 500 release-failed do not", async () => {
    let seen: { url: string; headers: Record<string, string>; body: string } | null = null;
    const stub = (async (url: string, init: RequestInit) => {
      seen = { url, headers: init.headers as Record<string, string>, body: String(init.body) };
      return new Response(JSON.stringify({ ok: true, removedAt: "2026-10-30T00:00:00.000Z" }), { status: 200 });
    }) as unknown as typeof fetch;
    const rid = "0123456789abcdef0123456789abcdef";
    const c = new RemovePageClient({ baseUrl: "https://fn.example", secret: new Secret("test-crm-secret"), fetch: stub, now: () => 1_700_000_000 });
    expect(await c.remove({ siteId: "g9-promo", requestId: rid, reason: "deal ended 2026-10-15 + 15 days (CRM)" })).toEqual({ kind: "removed", removedAt: "2026-10-30T00:00:00.000Z", note: null });
    expect(seen!.url).toBe("https://fn.example/crmRemovePage");
    expect(seen!.body).toBe(`{"siteId":"g9-promo","requestId":"${rid}","reason":"deal ended 2026-10-15 + 15 days (CRM)"}`);
    expect(seen!.headers["x-g9-signature"]).toBe(signWebRequest("test-crm-secret", "POST", "crmRemovePage", seen!.body, 1_700_000_000));
    await expect(c.remove({ siteId: "g9-promo", requestId: "nope" })).rejects.toThrow(RangeError);
    // against the web's stand-in
    const live = new RemovePageClient({ baseUrl: web.base, secret: new Secret(SECRET), timeoutMs: 2_000 });
    const id = await releasedPage(["CTG-r0001"], 1);
    web.busyNext = 1;
    expect(await live.remove({ siteId: "g9-promo", requestId: id })).toEqual({ kind: "busy" });
    web.removeFailNext = 1;
    expect(await live.remove({ siteId: "g9-promo", requestId: id })).toEqual({ kind: "error", status: 500, error: "release-failed" });
    expect(await live.remove({ siteId: "g9-promo", requestId: id })).toMatchObject({ kind: "removed", note: null });
    expect(await live.remove({ siteId: "g9-promo", requestId: id })).toMatchObject({ kind: "removed", note: "already" });
    expect(await live.remove({ siteId: "g9-promo", requestId: newRequestId() })).toEqual({ kind: "removed", removedAt: null, note: "no-draft" });
    web.addDraft({ draftId: "rv1", requestId: "9".repeat(32), audience: "customer", pageId: "999999999999", pageUrl: "https://g9-pages-test.web.app/p/999999999999/" });
    expect(await live.remove({ siteId: "g9-promo", requestId: "9".repeat(32) })).toEqual({ kind: "removed", removedAt: null, note: "not-released" });
    expect(web.removals.map((r) => [r.status, r.signature, r.error])).toEqual([
      [409, "ok", "busy"],
      [500, "ok", "release-failed"],
      [200, "ok", null],
      [200, "ok", null],
      [404, "ok", "no-draft"],
      [409, "ok", "not-released"],
    ]);
    // a wrong secret: an error, never taken as down
    const wrong = new RemovePageClient({ baseUrl: web.base, secret: new Secret("x".repeat(40)), timeoutMs: 2_000 });
    expect(await wrong.remove({ siteId: "g9-promo", requestId: id })).toMatchObject({ kind: "error", status: 401 });
  });

  it("remove_at = the customer's last deal end + keep days, with no open or held deal left and the end after the release; reopened or new deals clear it; a page for two customers waits for both (fixed clocks)", async () => {
    const A = "CTG-r0001";
    const B = "CTG-r0002";
    const page = await releasedPage([A], 10);
    const both = await releasedPage([A, B], 12);
    const { r } = removal(20, { client: false });
    // no deal at all: nothing to remove at
    expect(await r.pass()).toEqual({ scheduled: 0, removed: 0, busy: 0, errors: 0 });
    // a deal that ended before the page was released does not end the page's deal
    await deal(A, 1, "done", 5);
    await r.pass();
    expect((await row(page)).remove_at).toBeNull();
    // a deal open at the release and done on day 18: removal on day 33 (18 + 15) for the page made for A alone
    const d2 = await deal(A, 8, "done", 18);
    expect((await r.pass()).scheduled).toBe(1);
    expect(await row(page)).toMatchObject({ remove_at: day(33), remove_keep_days: 15 });
    // the page made for A and B waits for B's deal too
    expect((await row(both)).remove_at).toBeNull();
    const b1 = await deal(B, 11, "hold");
    await r.pass();
    expect((await row(both)).remove_at).toBeNull();
    await deals().edit({ deal_id: b1, changes: { status: "cancelled" }, by: "kim", at: day(21) });
    await r.pass();
    expect(await row(both)).toMatchObject({ remove_at: day(36), remove_keep_days: 15 });
    // a new deal of A (created after the release) keeps the pages; when it ends, its end counts
    const d3 = await deal(A, 22);
    await r.pass();
    expect([(await row(page)).remove_at, (await row(both)).remove_at]).toEqual([null, null]);
    await deals().edit({ deal_id: d3, changes: { status: "done" }, by: "kim", at: day(25) });
    // a deal reopened and closed again: its last close counts
    await deals().edit({ deal_id: d2, changes: { status: "open" }, by: "kim", at: day(26) });
    await r.pass();
    expect((await row(page)).remove_at).toBeNull();
    await deals().edit({ deal_id: d2, changes: { status: "done" }, by: "kim", at: day(27) });
    await r.pass();
    expect([(await row(page)).remove_at, (await row(both)).remove_at]).toEqual([day(42), day(42)]);
    // the keep days as set now (sudo g9crm studio pages keep 30)
    const { r: r30 } = removal(20, { client: false, keepDays: 30 });
    expect((await r30.pass()).scheduled).toBe(2);
    expect(await row(page)).toMatchObject({ remove_at: day(57), remove_keep_days: 30 });
    // a page taken down already, or a public page, is never scheduled
    const gone = await releasedPage([A], 10, { removed: 15 });
    await r30.pass();
    expect((await row(gone)).remove_at).toBeNull();
    // without the web settings nothing is taken down, even when due
    const late = removal(60, { client: false });
    expect(await late.r.pass()).toMatchObject({ removed: 0 });
    expect((await row(page)).removed_at).toBeNull();
    await expect(new WebDraftRepository(db).schedulePageRemovals(0)).rejects.toThrow(RangeError);
  });

  it("due pages are taken down once (200, already, no-draft); 409 busy waits for the next pass uncounted; failures are kept and tried at most 5 times a day; the log has ids and codes only", async () => {
    const A = "CTG-r0003";
    const p1 = await releasedPage([A], 2);
    const p2 = await releasedPage([A], 3);
    await deal(A, 1, "done", 5); // due on day 20
    // not yet due
    const early = removal(19);
    expect(await early.r.pass()).toEqual({ scheduled: 2, removed: 0, busy: 0, errors: 0 });
    expect(web.removals).toHaveLength(0);
    // due: busy first (nothing counted, the rest waits), then both go - the same day, in request id order
    const [first, second] = [p1, p2].sort();
    web.busyNext = 1;
    const due = removal(20);
    expect(await due.r.pass()).toEqual({ scheduled: 0, removed: 0, busy: 1, errors: 0 });
    expect(await row(first!)).toMatchObject({ removed_at: null, remove_error: "busy", remove_fails: 0 });
    expect(await row(second!)).toMatchObject({ removed_at: null, remove_error: null, remove_fails: 0 });
    expect(await due.r.pass()).toEqual({ scheduled: 0, removed: 2, busy: 0, errors: 0 });
    expect(await row(first!)).toMatchObject({ remove_error: null, remove_fails: 0 });
    expect((await row(p1)).removed_at).toBe(web.drafts.get(`w${p1.slice(0, 8)}`)!.removedAt);
    expect((await row(p1)).events.at(-1)).toMatchObject({ type: "crmRemovePage" });
    expect(due.logs).toContain(`studio page remove busy request=${first!.slice(0, 12)} code=busy`);
    expect(due.logs).toContain(`studio page removed request=${second!.slice(0, 12)}`);
    expect(due.logs.at(-1)).toBe("studio pages scheduled=0 removed=2 busy=0 errors=0 keep_days=15");
    // nothing more to do: no call
    const calls = web.removals.length;
    expect(await due.r.pass()).toEqual({ scheduled: 0, removed: 0, busy: 0, errors: 0 });
    expect(web.removals).toHaveLength(calls);
    // taken down by STUDIO's expiry before: the web answers already (or no draft) - down here too
    const B = "CTG-r0004";
    const p3 = await releasedPage([B], 2);
    web.drafts.get(`w${p3.slice(0, 8)}`)!.status = "removed";
    const p4 = await releasedPage([B], 2);
    web.drafts.delete(`w${p4.slice(0, 8)}`);
    await deal(B, 1, "cancelled", 4);
    const late = removal(25);
    expect(await late.r.pass()).toMatchObject({ removed: 2 });
    expect(await row(p3)).toMatchObject({ remove_error: "already" });
    expect(await row(p4)).toMatchObject({ remove_error: "no-draft" });
    expect(late.logs).toEqual(expect.arrayContaining([`studio page removed request=${p3.slice(0, 12)} already`, `studio page removed request=${p4.slice(0, 12)} no-draft`]));
    // the web fails: kept, counted, tried at most 5 times in a day, then again a day after the first failure
    const C = "CTG-r0005";
    const p5 = await releasedPage([C], 2);
    await deal(C, 1, "done", 3);
    web.removeFailNext = 99;
    for (let i = 1; i <= 5; i++) expect(await removal(30 + i * 0.01).r.pass(), `try ${i}`).toMatchObject({ errors: 1 });
    expect(await row(p5)).toMatchObject({ removed_at: null, remove_error: "http-500-release-failed", remove_fails: 5 });
    const before = web.removals.length;
    expect(await removal(30.5).r.pass()).toMatchObject({ errors: 0, removed: 0 });
    expect(web.removals).toHaveLength(before);
    web.removeFailNext = 0;
    expect(await removal(31.02).r.pass()).toMatchObject({ removed: 1 });
    expect(await row(p5)).toMatchObject({ remove_error: null, remove_fails: 0 });
    // no address, body or customer id in the log lines
    const all = [...early.logs, ...due.logs, ...late.logs].join("\n");
    expect(all).not.toMatch(/https?:|CTG-|g9-pages/u);
  });

  it("tick runs a pass every 5 minutes at most (the studio loop calls it every 30 s); pageRemovalFromEnv reads web.env and the keep days", async () => {
    let now = T0;
    const r = new PageRemoval(db, { client: null, keepDays: 15, now: () => new Date(now), log: () => {} });
    expect(await r.tick()).not.toBeNull();
    now += 4 * 60_000;
    expect(await r.tick()).toBeNull();
    now += 60_000;
    expect(await r.tick()).not.toBeNull();
    const off = pageRemovalFromEnv(db, {});
    expect(off.removal.keepDays).toBe(15);
    expect(off.note).toContain("고객 페이지 삭제 꺼짐(웹 함수 주소 · CRM_WEBHOOK_SECRET 없음 — sudo g9crm cred set web)");
    const on = pageRemovalFromEnv(db, { CRM_WEB_FUNCTIONS_URL: "https://asia-northeast3-p.cloudfunctions.net", CRM_WEBHOOK_SECRET: SECRET, STUDIO_PAGE_KEEP_DAYS: "20" });
    expect(on.removal.keepDays).toBe(20);
    expect(on.note).toBe("고객 페이지 삭제: 거래 종료 + 20일 (asia-northeast3-p.cloudfunctions.net)");
    expect(on.note).not.toContain(SECRET);
    const bad = pageRemovalFromEnv(db, { CRM_WEB_FUNCTIONS_URL: "https://x.example", CRM_WEBHOOK_SECRET: "short" });
    expect(bad.note).toMatch(/^고객 페이지 삭제 꺼짐\(/u);
  });
});

describe("crm studio and the Apps Script path", () => {
  it("crm studio status lists the drafts; request refuses bad input and a missing MQ by name; nothing secret printed", async () => {
    const dir = mkdtempSync(join(tmpdir(), "crm-studio-"));
    const out: string[] = [];
    const err: string[] = [];
    const log = console.log;
    const error = console.error;
    console.log = (...a: unknown[]) => void out.push(a.join(" "));
    console.error = (...a: unknown[]) => void err.push(a.join(" "));
    try {
      const pg = await openPglite(join(dir, "db"));
      await migrate(pg);
      const repo = new WebDraftRepository(pg);
      const id = newRequestId();
      await repo.create({ request_id: id, site_id: "g9-promo", reason: "manual", ref: { photoPrefix: GLOVIS }, requested_by: "kim", at: "2026-10-12T05:00:00.000Z" });
      await pg.close();
      expect(await main(["--pglite", join(dir, "db"), "studio", "status"], {})).toBe(0);
      expect(out[0]).toBe("웹 시안: requested 1");
      expect(out[1]).toBe(`2026-10-12T05:00Z ${id} requested (요청함 — STUDIO 시작 전) · manual · ${GLOVIS} · MQ 아직 안 보냄`);
      expect(await main(["--pglite", join(dir, "db"), "studio", "request", "--photo-prefix", GLOVIS], {})).toBe(2);
      expect(err.at(-1)).toContain("MQ 접속 정보(CRM_STUDIO_AMQP_URL 또는 CRM_AMQP_URL)가 없습니다");
      const env = { CRM_STUDIO_AMQP_URL: "amqps://crm:SYNTHETICpw0123456789@127.0.0.1:1/%2Fstudio", CRM_AMQP_CA: join(dir, "missing-ca.pem") };
      expect(await main(["--pglite", join(dir, "db"), "studio", "request", "--photo-prefix", GLOVIS], env)).toBe(2);
      expect(err.at(-1)).toContain("MQ CA 인증서를 읽지 못했습니다");
      writeFileSync(join(dir, "ca.pem"), "-----BEGIN CERTIFICATE-----\nAAAA\n-----END CERTIFICATE-----\n");
      const env2 = { ...env, CRM_AMQP_CA: join(dir, "ca.pem") };
      // a house the collector does not know (K Car · 오토벨 · KOLON - KOLON folders go since kit 0.12.4) is refused before MQ
      expect(await main(["--pglite", join(dir, "db"), "studio", "request", "--photo-prefix", "photos/2026-10-06/x_1/"], env2)).toBe(2);
      expect(err.at(-1)).toContain("K Car · 오토벨 · KOLON 회차 폴더만 요청할 수 있습니다");
      expect(await main(["--pglite", join(dir, "db"), "studio", "request", "--photo-prefix", GLOVIS], { ...env2, CRM_STUDIO_ENABLED: "0" })).toBe(2);
      expect(err.at(-1)).toContain("웹 시안 보내기가 꺼져 있습니다 (CRM_STUDIO_ENABLED=0)");
      expect(await main(["--pglite", join(dir, "db"), "studio", "request"], env2)).toBe(2);
      expect(err.at(-1)).toContain("needs --photo-prefix");
      expect(await main(["--pglite", join(dir, "db"), "studio", "request", "--stock-ids", "PA000001", "--reason", "whim"], env2)).toBe(2);
      expect(await main(["--pglite", join(dir, "db"), "studio", "nothing"], env2)).toBe(2);
      expect(await main(["--pglite", join(dir, "db"), "studio", "events", "--interval", "1"], env2)).toBe(2);
      expect(await main(["--pglite", join(dir, "db"), "studio", "events", "--once"], {})).toBe(2);
      for (const line of [...out, ...err]) expect(line).not.toContain("SYNTHETICpw0123456789");
    } finally {
      console.log = log;
      console.error = error;
      rmSync(dir, { recursive: true, force: true });
    }
  }, 60_000);

  it("the Apps Script screen has no request kind that approves (or requests) a web draft", () => {
    for (const kind of ["WEB_DRAFT_APPROVE", "WEB_DRAFT_REQUEST", "DRAFT_APPROVE"]) {
      expect(checkRequest({ schema_version: 1, id: "req-0001-abc", kind, actor: "a@example.com", approvalKey: KEY }, "req-0001-abc", ["a@example.com"])).toEqual({ ok: false, error: "알 수 없는 요청 종류입니다" });
    }
  });
});

// ------------------------------------------------------------------ the MQ VM kit

describe("MQ VM kit: /studio topology, permissions, exports, CRM units", () => {
  const read = (p: string) => readFileSync(join(ROOT, p), "utf8");

  it("definitions.json declares exactly the contract's exchanges, queues (dead letters) and bindings on /studio", () => {
    const d = JSON.parse(read("cloud/rabbitmq/definitions.json")) as {
      exchanges: Array<{ name: string; vhost: string; type: string; durable: boolean }>;
      queues: Array<{ name: string; vhost: string; durable: boolean; arguments: Record<string, string> }>;
      bindings: Array<{ source: string; vhost: string; destination: string; routing_key: string }>;
    };
    expect(d.exchanges.filter((e) => e.vhost === "/studio").map((e) => [e.name, e.type, e.durable])).toEqual([
      ["studio.flow", "topic", true],
      ["dlx.studio", "direct", true],
    ]);
    const q = d.queues.filter((x) => x.vhost === "/studio");
    for (const name of ["studio.in", "aaa.studio", "crm.studio"]) {
      expect(q.find((x) => x.name === name), name).toMatchObject({ durable: true, arguments: { "x-dead-letter-exchange": "dlx.studio", "x-dead-letter-routing-key": `${name}.dlq` } });
      expect(q.find((x) => x.name === `${name}.dlq`), name).toMatchObject({ durable: true, arguments: {} });
      expect(d.bindings.find((b) => b.vhost === "/studio" && b.source === "dlx.studio" && b.destination === `${name}.dlq`)?.routing_key).toBe(`${name}.dlq`);
    }
    expect(q).toHaveLength(6);
    expect(d.bindings.filter((b) => b.vhost === "/studio" && b.source === "studio.flow").map((b) => [b.routing_key, b.destination])).toEqual(STUDIO_BINDINGS.map(([k, x]) => [k, x]));
    // /vector is as it was
    expect(d.exchanges.filter((e) => e.vhost === "/vector").map((e) => e.name)).toEqual(["aaa.search", "vector.control", "dlx.vector"]);
  });

  it("setup_mq_vm.sh gives crm · aaa · studio the contract's permissions and topic permissions; studio stays out of /vector and /crm", () => {
    const s = read("cloud/setup_mq_vm.sh");
    expect(s).toContain('MQ_USERS="crm aaa studio"');
    expect(s).toContain("ensure_vhost /studio");
    expect(s).toContain("rabbitmqctl -q set_permissions -p /studio crm '^$' '^studio\\.flow$' '^crm\\.studio$'");
    expect(s).toContain("rabbitmqctl -q set_permissions -p /studio aaa '^$' '^studio\\.flow$' '^aaa\\.studio$'");
    expect(s).toContain("rabbitmqctl -q set_permissions -p /studio studio '^$' '^studio\\.flow$' '^studio\\.in$'");
    expect(s).toContain("STUDIO_TOPIC_WRITE_crm='^(draft\\.request|draft\\.released|photos\\.info|photos\\.extract|mark\\.set|mark\\.clear|mark\\.list)$'");
    expect(s).toContain("STUDIO_TOPIC_WRITE_aaa='^(data\\.ready|photos\\.ready|photos\\.extracted|mark\\.result|mark\\.state|track\\.event)$'");
    expect(s).toContain("STUDIO_TOPIC_WRITE_studio='^(draft\\.started|data\\.request|data\\.received|draft\\.ready|draft\\.failed)$'");
    for (const u of ["crm", "aaa", "studio"]) expect(s).toContain(`rabbitmqctl -q set_topic_permissions -p /studio ${u} studio.flow "$STUDIO_TOPIC_WRITE_${u}" '.*'`);
    expect(s).toContain("clear_permissions -p /vector studio");
    expect(s).toContain("clear_permissions -p /crm studio");
    // the /studio dead letters are bounded by a policy (7 days · 1000, oldest dropped), applied with the topology
    expect(s).toContain(`STUDIO_DLQ_POLICY='{"message-ttl":604800000,"max-length":1000,"overflow":"drop-head"}'`);
    expect(s).toContain(`rabbitmqctl -q set_policy -p /studio --apply-to queues studio-dlq '^(studio\\.in|aaa\\.studio|crm\\.studio)\\.dlq$' "$STUDIO_DLQ_POLICY"`);
    expect(s.slice(s.indexOf("apply_topology() {"))).toContain("  apply_studio_dlq_policy\n}");
    const dlq = new RegExp(/set_policy -p \/studio --apply-to queues studio-dlq '([^']+)'/.exec(s)![1]!);
    for (const q of ["studio.in", "aaa.studio", "crm.studio"]) expect([dlq.test(`${q}.dlq`), dlq.test(q)], q).toEqual([true, false]);
    // the topic write patterns are exactly each party's types
    const pattern = (u: string) => new RegExp(/STUDIO_TOPIC_WRITE_\w+='([^']+)'/.exec(s.slice(s.indexOf(`STUDIO_TOPIC_WRITE_${u}=`)))![1]!);
    for (const t of STUDIO_TYPES) for (const u of ["crm", "aaa", "studio"] as const) expect(pattern(u).test(t), `${u} ${t}`).toBe(FROM_OF[t] === u);
  });

  it("the scripts parse (bash -n) and the CRM kit wires g9-crm-studio and the admin screen's MQ / web settings", () => {
    for (const f of ["cloud/setup_mq_vm.sh", "cloud/g9mq", "cloud/g9crm", "cloud/setup_crm_vm.sh", "cloud/bootstrap.sh", "cloud/make_kit.sh"]) {
      expect(spawnSync("bash", ["-n", join(ROOT, f)]).status, f).toBe(0);
    }
    const unit = read("cloud/systemd/g9-crm-studio.service");
    expect(unit).toContain("ConditionPathExists=/srv/g9-crm/.creds/mq.env");
    expect(unit).toContain("ExecStart=/opt/node/bin/node /srv/g9-crm/app/packages/agent/dist/cli.js studio events --interval 30");
    expect(unit).toContain("Environment=CRM_STUDIO_STATUS_FILE=/run/g9-crm-studio/status.json");
    // kit 0.12.4: the web functions address and secret for crmRemovePage, and the keep days (approving stays the admin screen's)
    expect(unit).toContain("EnvironmentFile=-/srv/g9-crm/.creds/web.env");
    expect(unit).toContain("EnvironmentFile=-/etc/g9-crm/studio-pages.env");
    const admin = read("cloud/systemd/g9-crm-admin.service");
    expect(admin).toContain("EnvironmentFile=-/srv/g9-crm/.creds/mq.env");
    expect(admin).toContain("EnvironmentFile=-/srv/g9-crm/.creds/web.env");
    for (const f of ["cloud/setup_crm_vm.sh", "cloud/g9crm"]) expect(read(f)).toMatch(/UNITS="g9-crm-admin g9-crm-sync g9-crm-wa-webhook g9-crm-wa-worker g9-crm-tg-webhook g9-crm-tg-worker g9-crm-tg-user g9-crm-web-posts g9-crm-studio g9-crm-stage g9-crm-kakao-webhook"/);
    const g9crm = read("cloud/g9crm");
    expect(g9crm).toContain('"CRM_STUDIO_AMQP_URL=amqps://$U:$P@$H:$N/%2Fstudio"');
    expect(g9crm).toContain("studio events --once");
    expect(read("cloud/g9mq")).toContain("crm|aaa|studio) ;;");
    expect(read("cloud/g9mq")).toContain("list_policies -p /studio");
    // the import lines bootstrap prints and the docs show: the STUDIO kit's own command, the collector VM and zone as set
    const boot = read("cloud/bootstrap.sh");
    expect(boot).toContain("gcloud compute ssh ${AAA_VM:-g9-collector} --zone $AAA_ZONE --quiet --command 'sudo g9 cred import-mq'");
    expect(boot).toContain("gcloud compute ssh g9-studio --zone $ZONE --tunnel-through-iap --quiet --command 'sudo g9studio cred import-mq'");
    for (const f of ["cloud/bootstrap.sh", "cloud/README.md", "PRD.md"]) expect(read(f), f).not.toContain("<STUDIO 키트의 가져오기 명령>");
  });

  const root = userInfo().uid === 0;
  const tools = ["jq", "openssl"].every((b) => spawnSync("sh", ["-c", `command -v ${b}`]).status === 0);
  it.skipIf(!root || !tools)("g9mq cred export: crm · aaa · studio with their vhosts; g9crm cred import-mq keeps the crm account only and writes the /studio address", () => {
    const dir = mkdtempSync(join(tmpdir(), "g9-kit-"));
    try {
      const mq = join(dir, "mq");
      mkdirSync(join(mq, "creds"), { recursive: true });
      mkdirSync(join(mq, "tls"));
      writeFileSync(join(mq, "host.env"), "MQ_FQDN=g9-mq.asia-northeast3-a.c.g9test.internal\nMQ_IP=10.178.0.9\nAMQPS_PORT=5671\n");
      execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", join(mq, "tls/ca.key"), "-out", join(mq, "tls/ca.pem"), "-days", "2", "-subj", "/O=G9/CN=G9 MQ CA test", "-addext", "basicConstraints=critical,CA:TRUE"], { stdio: "ignore" });
      const pw = { crm: "crmTESTpassword0123456789ab", aaa: "aaaTESTpassword0123456789ab", studio: "stuTESTpassword0123456789ab" };
      for (const [u, p] of Object.entries(pw)) writeFileSync(join(mq, "creds", `${u}.pass`), `${p}\n`, { mode: 0o600 });
      const exp = (u: string) => JSON.parse(execFileSync("bash", [join(ROOT, "cloud/g9mq"), "cred", "export", u], { env: { ...process.env, MQ_ROOT: mq }, encoding: "utf8" })) as Record<string, unknown>;
      expect(exp("crm")).toMatchObject({ user: "crm", password: pw.crm, vhost: "/vector", vhosts: ["/vector", "/crm", "/studio"], host: "g9-mq.asia-northeast3-a.c.g9test.internal", port: 5671 });
      expect(exp("aaa")).toMatchObject({ user: "aaa", vhost: "/vector", vhosts: ["/vector", "/studio"] });
      const studio = exp("studio");
      expect(studio).toMatchObject({ user: "studio", password: pw.studio, vhost: "/studio", vhosts: ["/studio"] });
      expect(String(studio.ca_pem)).toContain("-----BEGIN CERTIFICATE-----");
      expect(spawnSync("bash", [join(ROOT, "cloud/g9mq"), "cred", "export", "guest"], { env: { ...process.env, MQ_ROOT: mq } }).status).toBe(2);
      // the CRM side: a stub systemctl records what would be restarted
      const bin = join(dir, "bin");
      mkdirSync(bin);
      writeFileSync(join(bin, "systemctl"), `#!/bin/sh\necho "$*" >> ${join(dir, "systemctl.log")}\ncase "$1" in is-enabled) exit 0 ;; esac\nexit 0\n`);
      chmodSync(join(bin, "systemctl"), 0o755);
      const crmRoot = join(dir, "crm");
      const etc = join(dir, "etc");
      const imp = (u: string) =>
        spawnSync("bash", [join(ROOT, "cloud/g9crm"), "cred", "import-mq"], { input: JSON.stringify(exp(u)), env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, CRM_ROOT: crmRoot, ETC_DIR: etc }, encoding: "utf8" });
      const refused = imp("studio");
      expect(refused.status).toBe(2);
      expect(refused.stderr).toContain("CRM VM 에는 crm 계정 정보만 넣습니다");
      expect(existsSync(join(crmRoot, ".creds/mq.env"))).toBe(false);
      const ok = imp("crm");
      expect(ok.status).toBe(0);
      expect(ok.stdout).toContain("(/vector · /crm · /studio, 계정 crm — 비밀번호는 표시하지 않음)");
      expect(ok.stdout).not.toContain(pw.crm);
      expect(ok.stdout).not.toContain("주의");
      const env = readFileSync(join(crmRoot, ".creds/mq.env"), "utf8");
      expect(env).toContain(`CRM_STUDIO_AMQP_URL=amqps://crm:${pw.crm}@g9-mq.asia-northeast3-a.c.g9test.internal:5671/%2Fstudio\n`);
      expect(env).toContain(`CRM_AMQP_CA=${etc}/mq-ca.pem`);
      expect((readFileSync(join(dir, "systemctl.log"), "utf8").match(/^restart \S+/gm) ?? []).sort()).toEqual(["restart g9-crm-admin", "restart g9-crm-studio", "restart g9-crm-sync"]);
      // the settings the services derive from it
      const s = studioAmqpSettingsFromEnv(Object.fromEntries(env.trim().split("\n").map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)])))!;
      expect(s).toMatchObject({ vhost: "/studio", username: "crm", hostname: "g9-mq.asia-northeast3-a.c.g9test.internal" });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
