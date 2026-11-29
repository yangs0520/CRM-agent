/**
 * The active vector release as AUTO AUCTION ANALYSIS announces it on vector.control (PRD §3 R2 M7 · R3 · D18), plugged
 * into the CRM's existing release handling: METHOD 3 takes the release of an X2 from `EmbedderClient.release()`
 * (v6/targeting.ts) and compares versions with `observeRelease` (observe-only, §3 R4) - so the MQ backend wraps its
 * embedder and answers `release()` with the announced release instead of keeping a second release store.
 *
 *   manifest.published  ReleaseManifest - kept per release (the newest 4); the signature is not checked yet (PRD Q59)
 *   space.ready         SpaceReadyEvent - the release's lot vectors are searchable
 *   release.activated   ReleaseActivatedEvent - X2 goes to this release from now on
 *
 * Until an event arrives the active release is the configured default (CRM_RELEASE_ID, else the AAA baseline
 * vr-6.0.0-e1) and says so (`source: "default"`).
 */
import { AAA_BASELINE, ReleaseActivatedEvent, ReleaseManifest, SpaceReadyEvent, type SidecarRelease } from "@crm/contracts";
import { observeRelease, type EmbedderClient, type VersionWarning } from "@crm/encoding";

export const CONTROL_EVENTS = ["manifest.published", "space.ready", "release.activated"] as const;
export type ControlEvent = (typeof CONTROL_EVENTS)[number];

/** Release ids as they appear in routing keys and queue names (no dots-only, no spaces, at most 64). */
export const RELEASE_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

export interface ActiveRelease {
  release_id: string;
  /** control = announced on vector.control; default = no announcement seen since the process started. */
  source: "control" | "default";
  /** When the announcement arrived (ISO), null for the default. */
  at: string | null;
  space_ready: boolean;
  manifest: { published_at: string; publisher: string; encoder: string; codebook: string; embedder_fingerprint: string; signature_checked: false } | null;
}

/** Which event a routing key names (`release.activated` or `release.activated.<release>`); null for anything else. */
export function controlEventOf(routingKey: string): ControlEvent | null {
  return CONTROL_EVENTS.find((e) => routingKey === e || routingKey.startsWith(`${e}.`)) ?? null;
}

export class ReleaseTracker {
  private active: { release_id: string; at: string } | null = null;
  private readonly manifests = new Map<string, ReleaseManifest>();
  private readonly ready = new Set<string>();
  readonly defaultRelease: string;

  constructor(defaultRelease: string = AAA_BASELINE.release_id, private readonly now: () => Date = () => new Date()) {
    if (!RELEASE_ID_RE.test(defaultRelease)) throw new Error(`invalid release id ${JSON.stringify(defaultRelease)}`);
    this.defaultRelease = defaultRelease;
  }

  /**
   * One vector.control message. Returns what it changed, or why it was ignored (an unknown key, a body that is not
   * JSON or does not match the contract, a release id that cannot be a routing key) - the caller logs that word only.
   */
  handle(routingKey: string, body: Buffer | string): ControlEvent | "ignored" | "invalid" {
    const event = controlEventOf(routingKey);
    if (!event) return "ignored";
    let json: unknown;
    try {
      json = JSON.parse(typeof body === "string" ? body : body.toString("utf8"));
    } catch {
      return "invalid";
    }
    const at = this.now().toISOString();
    if (event === "manifest.published") {
      const m = ReleaseManifest.safeParse(json);
      if (!m.success || !RELEASE_ID_RE.test(m.data.release_id)) return "invalid";
      this.manifests.set(m.data.release_id, m.data);
      while (this.manifests.size > 4) this.manifests.delete(this.manifests.keys().next().value!);
      return event;
    }
    if (event === "space.ready") {
      const s = SpaceReadyEvent.safeParse(json);
      if (!s.success || !RELEASE_ID_RE.test(s.data.release_id)) return "invalid";
      this.ready.add(s.data.release_id);
      return event;
    }
    const r = ReleaseActivatedEvent.safeParse(json);
    if (!r.success || !RELEASE_ID_RE.test(r.data.release_id)) return "invalid";
    this.active = { release_id: r.data.release_id, at };
    return event;
  }

  current(): ActiveRelease {
    const id = this.active?.release_id ?? this.defaultRelease;
    const m = this.manifests.get(id);
    return {
      release_id: id,
      source: this.active ? "control" : "default",
      at: this.active?.at ?? null,
      space_ready: this.ready.has(id),
      manifest: m
        ? { published_at: m.published_at, publisher: m.publisher, encoder: m.encoder.version, codebook: m.codebook.version, embedder_fingerprint: m.embedder_fingerprint, signature_checked: false }
        : null,
    };
  }

  /** The manifest of a release, when one was published since the process started. */
  manifest(releaseId: string): ReleaseManifest | null {
    return this.manifests.get(releaseId) ?? null;
  }
}

/**
 * The embedder of the MQ backend: T from `inner` (the embedder sidecar, or the stand-in hash when there is none), the
 * release from the tracker. Codebook, space and encoder come from the release's manifest when it was published,
 * else from the inner embedder; the fingerprint is always the inner embedder's (it made the T).
 */
export class ReleaseAwareEmbedder implements EmbedderClient {
  constructor(
    readonly inner: EmbedderClient,
    readonly tracker: ReleaseTracker,
  ) {}

  embedQueries(texts: readonly string[]): Promise<Float32Array[]> {
    return this.inner.embedQueries(texts);
  }

  async release(): Promise<SidecarRelease> {
    const own = await this.inner.release();
    const active = this.tracker.current();
    const m = this.tracker.manifest(active.release_id);
    return {
      release_id: active.release_id,
      embedder_fingerprint: own.embedder_fingerprint,
      space_id: m?.codebook.space_id ?? own.space_id,
      codebook_version: m?.codebook.version ?? own.codebook_version,
      encoder_version: m?.encoder.version ?? own.encoder_version,
    };
  }

  /**
   * Version differences between the active release's manifest and this embedder (observe-only warnings - a stand-in T
   * always differs in fingerprint). Empty without a manifest.
   */
  async warnings(): Promise<VersionWarning[]> {
    const active = this.tracker.current();
    const m = this.tracker.manifest(active.release_id);
    if (!m) return [];
    const own = await this.inner.release();
    return observeRelease(
      { codebook: { version: m.codebook.version, layout_sha256: m.codebook.layout_sha256, space_id: m.codebook.space_id }, encoder_version: m.encoder.version, release_id: m.release_id, embedder_fingerprint: m.embedder_fingerprint },
      { codebook: { version: own.codebook_version, space_id: own.space_id }, encoder_version: own.encoder_version, embedder_fingerprint: own.embedder_fingerprint },
    );
  }
}
