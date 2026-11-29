import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import { main } from "../src/cli.js";
import { keyFingerprint } from "../src/parser/claude.js";
import { openPglite, SettingsStore } from "../src/storage/index.js";

describe("crm CLI", () => {
  it("migrates, pins only the key fingerprint and keeps the admin markup", { timeout: 90_000 }, async () => {
    const root = mkdtempSync(join(tmpdir(), "crm-cli-"));
    onTestFinished(() => rmSync(root, { recursive: true, force: true }));
    const dir = join(root, "db");
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      expect(await main(["--pglite", dir, "migrate"])).toBe(0);
      let db = await openPglite(dir);
      await new SettingsStore(db, "t").setOfferMarkup("1.6");
      await db.close();
      expect(await main(["--pglite", dir, "llm-pin", "--save"], { ANTHROPIC_API_KEY: "sk-ant-company" })).toBe(0);
      expect(log).toHaveBeenCalledWith(keyFingerprint("sk-ant-company"));
      db = await openPglite(dir);
      const cfg = await new SettingsStore(db, "t").loadConfig();
      const raw = JSON.stringify((await db.query("SELECT value FROM crm_settings")).rows);
      await db.close();
      expect(cfg.llm_api_key_sha256).toBe(keyFingerprint("sk-ant-company"));
      expect(cfg.offer_markup).toBe(1.6);
      expect(raw).not.toContain("sk-ant-company");
      expect(await main(["llm-pin"], {})).toBe(2);
      expect(await main(["migrate"], {})).toBe(2);
      expect(await main(["bogus"], {})).toBe(2);
      // the trial console needs its own PGlite folder and an encoder-output folder
      expect(await main(["trial", "--data", "x"], { CRM_DATABASE_URL: "postgresql://h/db" })).toBe(2);
      expect(await main(["--pglite", dir, "trial"], {})).toBe(2);
      expect(await main(["--pglite", dir, "trial", "--data", "x", "--date", "10/06"], {})).toBe(2);
    } finally {
      log.mockRestore();
      err.mockRestore();
    }
  });
});
