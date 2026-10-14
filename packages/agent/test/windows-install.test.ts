/**
 * windows/g9crm-install.ps1 — the PC-side installer for kit 0.8.x (Cloud Shell upload + bootstrap with
 * WEBHOOK_MODE=cloudrun), checked locally without a cloud:
 * - always: the file is UTF-8 with a BOM and CRLF (Windows PowerShell 5.1 reads non-ASCII text right only with a BOM);
 *   the Cloud Shell runner it embeds (bash) passes `bash -n` and shellcheck; the runner itself in a fake Cloud Shell
 *   home with a stub kit: run · watch · a second run while one is going · a dropped connection · hash and version
 *   mismatch · a failing bootstrap;
 * - with PowerShell (pwsh on PATH or CRM_TEST_PWSH): the whole script against a fake gcloud — upload and run, the
 *   values it hands bootstrap.sh, -Watch, -Manual (and that its one-line command works in bash), no gcloud, not logged
 *   in, a hash mismatch, bad input, and which kit it picks.
 * All values are made up.
 */
import { spawn, spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";

const ROOT = fileURLToPath(new URL("../../../", import.meta.url));
const SCRIPT = join(ROOT, "windows", "g9crm-install.ps1");
const RAW = readFileSync(SCRIPT);
const TEXT = RAW.subarray(3).toString("utf8");
const SHELLCHECK = existsSync("/usr/bin/shellcheck") ? "/usr/bin/shellcheck" : null;

function which(bin: string): string | null {
  const r = spawnSync("bash", ["-c", `command -v ${bin}`], { encoding: "utf8" });
  return r.status === 0 ? r.stdout.trim() : null;
}
const PWSH = process.env.CRM_TEST_PWSH && existsSync(process.env.CRM_TEST_PWSH) ? process.env.CRM_TEST_PWSH : which("pwsh");

const dirs: string[] = [];
const tmp = (prefix: string) => {
  const d = mkdtempSync(join(tmpdir(), prefix));
  dirs.push(d);
  return d;
};
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

const sha256 = (path: string) => createHash("sha256").update(readFileSync(path)).digest("hex");

/** A kit tarball whose bootstrap.sh prints what it was given, counts its runs and exits with STUB_RC after STUB_SLEEP s. */
function stubKit(dir: string, version: string, fileVersion = version): string {
  const src = tmp("g9-kitsrc-");
  mkdirSync(join(src, "g9-crm-kit", "cloud"), { recursive: true });
  writeFileSync(join(src, "g9-crm-kit", "cloud", "VERSION"), `${version}\n`);
  writeFileSync(
    join(src, "g9-crm-kit", "cloud", "bootstrap.sh"),
    [
      "#!/usr/bin/env bash",
      'echo "stub bootstrap: PROJECT=$PROJECT CLOUDSDK_CORE_PROJECT=$CLOUDSDK_CORE_PROJECT WEBHOOK_MODE=${WEBHOOK_MODE-<unset>} APPROVERS=${APPROVERS-<unset>} AAA_NORM_BUCKET=${AAA_NORM_BUCKET-<unset>} AAA_VM=${AAA_VM-<unset>} WEBHOOK_HOST=${WEBHOOK_HOST-<unset>}"',
      'echo run >> "$HOME/stub-runs"',
      'sleep "${STUB_SLEEP:-0}"',
      'echo "   WhatsApp 웹훅: early summary line"',
      "echo; echo \"== 완료 — v$(cat \"$(dirname \"$0\")/VERSION\") crm-ok mq-ok\"",
      'echo "WhatsApp 웹훅: Cloud Run 전달(W2′) — https://g9-crm-wa-relay-123.asia-northeast3.run.app"',
      'echo "  Meta 콜백 URL:           https://g9-crm-wa-relay-123.asia-northeast3.run.app/webhooks/whatsapp"',
      'echo "다음: CRM 가상 머신에 접속해 자격 증명을 등록하세요 — 아직 없는 것: anthropic wa"',
      'exit "${STUB_RC:-0}"',
      "",
    ].join("\n"),
  );
  const out = join(dir, `g9-crm-kit-v${fileVersion}.tgz`);
  const r = spawnSync("tar", ["czf", out, "-C", src, "g9-crm-kit"]);
  expect(r.status).toBe(0);
  return out;
}

/** The runner template between `$RunnerTemplate = @'` and `'@`, filled in the way Get-RunnerText does. */
function runnerText(kitFile: string, sha: string, ver: string, envLines: string[]): string {
  const lines = TEXT.split("\r\n");
  const from = lines.indexOf("$RunnerTemplate = @'");
  const to = lines.indexOf("'@", from);
  expect(from).toBeGreaterThan(0);
  expect(to).toBeGreaterThan(from);
  return lines
    .slice(from + 1, to)
    .join("\n")
    .replace("__KIT_FILE__", kitFile)
    .replace("__KIT_SHA__", sha)
    .replace("__KIT_VER__", ver)
    .replace("__ENV__", envLines.map((l) => `  ${l}`).join("\n"));
}

const CLOUDRUN_ENV = [
  "export PROJECT='g9auto' CLOUDSDK_CORE_PROJECT='g9auto'",
  "unset WEBHOOK_HOST",
  "export WEBHOOK_MODE='cloudrun'",
  "unset APPROVERS",
  "export AAA_NORM_BUCKET='g9-g9auto-data'",
  "export AAA_VM='g9-collector'",
];

interface Run {
  status: number | null;
  out: string;
}

/** A fake Cloud Shell home with the kit and the runner, as the PowerShell script leaves it after the two uploads. */
function cloudShell(opts: { ver?: string; kitVersion?: string; sha?: string } = {}) {
  const home = tmp("g9-cshome-");
  const ver = opts.ver ?? "0.8.9";
  const kit = stubKit(home, opts.kitVersion ?? ver, ver);
  const name = `g9-crm-kit-v${ver}.tgz`;
  writeFileSync(join(home, "g9crm-install-run.sh"), runnerText(name, opts.sha ?? sha256(kit), ver, CLOUDRUN_ENV));
  const runner = (mode: string, env: Record<string, string> = {}): Run => {
    const r = spawnSync("bash", ["g9crm-install-run.sh", mode], { cwd: home, env: { ...process.env, HOME: home, ...env }, encoding: "utf8", timeout: 30_000 });
    return { status: r.status, out: `${r.stdout}${r.stderr}` };
  };
  const runs = () => (existsSync(join(home, "stub-runs")) ? readFileSync(join(home, "stub-runs"), "utf8").trim().split("\n").length : 0);
  return { home, kit, runner, runs };
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function until(cond: () => boolean, ms = 15_000): Promise<void> {
  const end = Date.now() + ms;
  while (!cond()) {
    if (Date.now() > end) throw new Error("timed out");
    await sleep(100);
  }
}

describe("windows/g9crm-install.ps1 — file and the Cloud Shell runner", () => {
  it("is UTF-8 with a BOM and CRLF line ends, ASCII-safe for Windows PowerShell 5.1", () => {
    expect([...RAW.subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    expect(TEXT.includes("\r\n")).toBe(true);
    expect(TEXT.replace(/\r\n/gu, "").includes("\n")).toBe(false);
    // no PowerShell 7-only null operators (syntax errors in 5.1) outside the bash runner; the full 5.1 check is
    // PSScriptAnalyzer's PSUseCompatibleSyntax / PSUseCompatibleCommands (README "PC 에서 설치")
    const lines = TEXT.split("\r\n");
    const from = lines.indexOf("$RunnerTemplate = @'");
    const to = lines.indexOf("'@", from);
    const ps = [...lines.slice(0, from), ...lines.slice(to + 1)].join("\n");
    expect(ps).not.toMatch(/\?\?|\?\./u);
    expect(ps).toContain("Set-StrictMode -Version 2.0");
    // never asks for a password or token
    expect(ps).not.toMatch(/Read-Host[^\n]*-AsSecureString|password|token/iu);
  });

  it("the runner passes bash -n and shellcheck", () => {
    const d = tmp("g9-runner-");
    const f = join(d, "g9crm-install-run.sh");
    writeFileSync(f, runnerText("g9-crm-kit-v0.8.9.tgz", "a".repeat(64), "0.8.9", CLOUDRUN_ENV));
    expect(spawnSync("bash", ["-n", f]).status).toBe(0);
    if (SHELLCHECK) {
      const r = spawnSync(SHELLCHECK, ["-S", "warning", f], { encoding: "utf8" });
      expect(r.stdout).toBe("");
      expect(r.status).toBe(0);
    }
  });

  it("run: checks the kit, runs bootstrap once with the values, and ends with the result and the summary", () => {
    const cs = cloudShell();
    const r = cs.runner("run");
    expect(r.status).toBe(0);
    expect(r.out).toContain("== 키트 확인: g9-crm-kit-v0.8.9.tgz");
    expect(r.out).toContain("stub bootstrap: PROJECT=g9auto CLOUDSDK_CORE_PROJECT=g9auto WEBHOOK_MODE=cloudrun APPROVERS=<unset> AAA_NORM_BUCKET=g9-g9auto-data AAA_VM=g9-collector WEBHOOK_HOST=<unset>");
    expect(r.out).toContain("== 설치 결과: 성공 (v0.8.9)");
    // the summary picks the final lines, not the early "   WhatsApp 웹훅:" one
    const summary = r.out.slice(r.out.indexOf("== 설치 결과"));
    expect(summary).toContain("== 완료 — v0.8.9 crm-ok mq-ok");
    expect(summary).toContain("Meta 콜백 URL:");
    expect(summary).not.toContain("early summary line");
    expect(cs.runs()).toBe(1);
    expect(readFileSync(join(cs.home, "g9crm-install.rc"), "utf8").trim()).toBe("0");
    // watch afterwards: the log tail and the same result
    const w = cs.runner("watch");
    expect(w.status).toBe(0);
    expect(w.out).toContain("== 설치 결과: 성공 (v0.8.9)");
    expect(cs.runs()).toBe(1);
  });

  it("a failing bootstrap: exit 1 and the failure line", () => {
    const cs = cloudShell();
    const r = cs.runner("run", { STUB_RC: "7" });
    expect(r.status).toBe(1);
    expect(r.out).toContain("!! 설치 결과: 실패(코드 7)");
  });

  it("refuses a kit whose SHA-256 differs from the PC's, or whose VERSION differs from its name", () => {
    const bad = cloudShell({ sha: "b".repeat(64) });
    const r = bad.runner("run");
    expect(r.status).toBe(3);
    expect(r.out).toContain("SHA-256 이 PC 의 값과 다릅니다");
    expect(bad.runs()).toBe(0);
    expect(existsSync(join(bad.home, "g9-crm-kit"))).toBe(false);

    const other = cloudShell({ ver: "0.8.9", kitVersion: "0.8.8" });
    const v = other.runner("run");
    expect(v.status).toBe(4);
    expect(v.out).toContain("키트 안의 버전(0.8.8)이 파일 이름(v0.8.9)과 다릅니다");
    expect(other.runs()).toBe(0);
  });

  it("watch with no install yet: exit 2", () => {
    const cs = cloudShell();
    const r = cs.runner("watch");
    expect(r.status).toBe(2);
    expect(r.out).toContain("설치 기록이 없습니다");
  });

  it("a second run while one is going follows it instead of starting another", async () => {
    const cs = cloudShell();
    const env = { ...process.env, HOME: cs.home, STUB_SLEEP: "3" };
    const first = spawn("bash", ["g9crm-install-run.sh", "run"], { cwd: cs.home, env });
    let firstOut = "";
    first.stdout.on("data", (b: Buffer) => (firstOut += b.toString()));
    const firstDone = new Promise<number | null>((res) => first.on("close", (c) => res(c)));
    await until(() => cs.runs() === 1);
    const second = await new Promise<Run>((res) => {
      const p = spawn("bash", ["g9crm-install-run.sh", "run"], { cwd: cs.home, env });
      let out = "";
      p.stdout.on("data", (b: Buffer) => (out += b.toString()));
      p.on("close", (c) => res({ status: c, out }));
    });
    expect(second.out).toContain("이미 설치가 돌고 있습니다");
    expect(second.status).toBe(0);
    expect(await firstDone).toBe(0);
    expect(firstOut).toContain("== 설치 결과: 성공");
    expect(cs.runs()).toBe(1);
  });

  it("a dropped connection (SIGHUP to the session) does not stop the install; watch shows it finished", async () => {
    const cs = cloudShell();
    const p = spawn("bash", ["g9crm-install-run.sh", "run"], { cwd: cs.home, env: { ...process.env, HOME: cs.home, STUB_SLEEP: "2" }, detached: true });
    p.stdout.resume();
    const closed = new Promise<void>((res) => p.on("close", () => res()));
    await until(() => cs.runs() === 1);
    process.kill(-p.pid!, "SIGHUP");
    await closed;
    expect(existsSync(join(cs.home, "g9crm-install.rc"))).toBe(false);
    await until(() => existsSync(join(cs.home, "g9crm-install.rc")));
    const w = cs.runner("watch");
    expect(w.status).toBe(0);
    expect(w.out).toContain("== 설치 결과: 성공 (v0.8.9)");
  });
});

describe.skipIf(!PWSH)("windows/g9crm-install.ps1 under PowerShell with a fake gcloud", () => {
  /** A fake gcloud: config get-value account · cloud-shell scp localhost:X cloudshell:Y · cloud-shell ssh --command=C. */
  function fakeGcloud(dir: string): string {
    const bin = join(dir, "bin");
    mkdirSync(bin, { recursive: true });
    writeFileSync(
      join(bin, "gcloud"),
      [
        "#!/usr/bin/env bash",
        'printf \'%s\\n\' "$*" >> "$FAKE_LOG"',
        'case "$1 $2" in',
        '  "config get-value") if [ -n "${FAKE_ACCOUNT:-}" ]; then echo "$FAKE_ACCOUNT"; else echo "(unset)" >&2; fi ;;',
        '  "cloud-shell scp") cp "${3#localhost:}" "$FAKE_HOME/${4#cloudshell:}" ;;',
        '  "cloud-shell ssh") cmd=""; for a in "$@"; do case "$a" in --command=*) cmd="${a#--command=}" ;; esac; done',
        '     cd "$FAKE_HOME" && HOME="$FAKE_HOME" bash -c "$cmd" ;;',
        '  *) echo "fake gcloud: $*" >&2; exit 9 ;;',
        "esac",
        "",
      ].join("\n"),
    );
    chmodSync(join(bin, "gcloud"), 0o755);
    return bin;
  }

  function setup(opts: { account?: string; gcloud?: boolean } = {}) {
    const d = tmp("g9-ps-");
    const pc = join(d, "pc");
    const home = join(d, "cloudshell");
    const user = join(d, "user");
    mkdirSync(pc);
    mkdirSync(home);
    mkdirSync(user);
    const kit = stubKit(pc, "0.8.9");
    const bin = fakeGcloud(d);
    const log = join(d, "gcloud.log");
    const run = (args: string[], env: Record<string, string> = {}): Run => {
      const path = opts.gcloud === false ? join(d, "empty") : [bin, "/usr/bin", "/bin"].join(delimiter);
      if (opts.gcloud === false) mkdirSync(join(d, "empty"), { recursive: true });
      const r = spawnSync(PWSH!, ["-NoProfile", "-NonInteractive", "-File", SCRIPT, ...args], {
        cwd: pc,
        env: { PATH: path, HOME: user, FAKE_LOG: log, FAKE_HOME: home, FAKE_ACCOUNT: opts.account ?? "owner@example.com", ...env },
        encoding: "utf8",
        timeout: 60_000,
      });
      return { status: r.status, out: `${r.stdout}${r.stderr}` };
    };
    const calls = () => (existsSync(log) ? readFileSync(log, "utf8").trim().split("\n") : []);
    return { d, pc, home, kit, run, calls };
  }

  it("uploads the kit and the runner, runs bootstrap with WEBHOOK_MODE=cloudrun and the AAA values, exit 0", () => {
    const s = setup();
    const sha = sha256(s.kit);
    const r = s.run(["-Kit", s.kit, "-ExpectedSha256", sha.slice(0, 8), "-Yes"]);
    expect(r.out).toContain(`SHA-256 ${sha}`);
    expect(r.out).toContain(`SHA-256 일치(${sha.slice(0, 8)})`);
    expect(r.out).toContain("stub bootstrap: PROJECT=g9auto CLOUDSDK_CORE_PROJECT=g9auto WEBHOOK_MODE=cloudrun APPROVERS=<unset> AAA_NORM_BUCKET=g9-g9auto-data AAA_VM=g9-collector WEBHOOK_HOST=<unset>");
    expect(r.out).toContain("== 설치 결과: 성공 (v0.8.9)");
    expect(r.out).toContain("유효한 OAuth 리디렉션 URI");
    expect(r.status).toBe(0);
    expect(s.calls()).toEqual([
      "config get-value account",
      "cloud-shell scp localhost:g9-crm-kit-v0.8.9.tgz cloudshell:g9-crm-kit-v0.8.9.tgz",
      "cloud-shell scp localhost:g9crm-install-run.sh cloudshell:g9crm-install-run.sh",
      "cloud-shell ssh --authorize-session --command=bash g9crm-install-run.sh run",
    ]);
    // the uploaded runner: LF only, no BOM, the checked values, nothing secret
    const runner = readFileSync(join(s.home, "g9crm-install-run.sh"));
    expect([...runner.subarray(0, 2)]).toEqual([0x23, 0x21]);
    const text = runner.toString("utf8");
    expect(text.includes("\r")).toBe(false);
    expect(text).toContain(`KIT_SHA='${sha}'`);
    expect(text).toContain("  export WEBHOOK_MODE='cloudrun'");
    expect(sha256(join(s.home, "g9-crm-kit-v0.8.9.tgz"))).toBe(sha);

    // -Watch afterwards
    const w = s.run(["-Watch"]);
    expect(w.status).toBe(0);
    expect(w.out).toContain("== 설치 결과: 성공 (v0.8.9)");
    expect(s.calls().at(-1)).toBe("cloud-shell ssh --authorize-session --command=bash g9crm-install-run.sh watch");
  });

  it("keep mode, approvers and no AAA values: the variables bootstrap.sh gets", () => {
    const s = setup();
    const r = s.run(["-Kit", s.kit, "-Yes", "-WebhookMode", "keep", "-Approvers", "Owner@Example.com,b@example.com", "-AaaNormBucket", "none", "-AaaVm", "NONE"]);
    expect(r.status).toBe(0);
    expect(r.out).toContain("승인자: owner@example.com, b@example.com");
    expect(r.out).toContain("stub bootstrap: PROJECT=g9auto CLOUDSDK_CORE_PROJECT=g9auto WEBHOOK_MODE=<unset> APPROVERS=owner@example.com b@example.com AAA_NORM_BUCKET=<unset> AAA_VM=<unset> WEBHOOK_HOST=<unset>");
  });

  it("a failing install: non-zero exit and how to go on (-Watch, -Manual)", () => {
    const s = setup();
    const r = s.run(["-Kit", s.kit, "-Yes"], { STUB_RC: "1" });
    expect(r.status).not.toBe(0);
    expect(r.out).toContain("!! 설치 결과: 실패(코드 1)");
    expect(r.out).toContain("-Watch");
    expect(r.out).toContain("-Manual");
  });

  it("refuses before any gcloud call: SHA-256 mismatch, a bad approver, a bad project, a bad VM name", () => {
    const s = setup();
    for (const [args, msg] of [
      [["-ExpectedSha256", "deadbeef"], "SHA-256 이 다릅니다"],
      [["-Approvers", "not-an-email"], "승인자 계정이 이메일 주소가 아닙니다"],
      [["-Project", "x"], "프로젝트 ID 가 이상합니다"],
      [["-AaaVm", "g9-crm"], "AaaVm 은 AUTO AUCTION ANALYSIS 가상 머신입니다"],
      [["-AaaNormBucket", "Bad Bucket!"], "AaaNormBucket 은 버킷 이름이어야 합니다"],
    ] as const) {
      const r = s.run(["-Kit", s.kit, "-Yes", ...args]);
      expect(r.status, msg).toBe(1);
      expect(r.out).toContain(msg);
    }
    expect(s.calls()).toEqual([]);
  });

  it("not logged in to gcloud: stops after the account check, uploads nothing", () => {
    const s = setup({ account: "" });
    const r = s.run(["-Kit", s.kit, "-Yes"]);
    expect(r.status).toBe(1);
    expect(r.out).toContain("gcloud 에 로그인되어 있지 않습니다");
    expect(s.calls()).toEqual(["config get-value account"]);
    expect(existsSync(join(s.home, "g9-crm-kit-v0.8.9.tgz"))).toBe(false);
  });

  it("without gcloud: falls back to -Manual, and its one-line command installs in a Cloud Shell-like bash", () => {
    const s = setup({ gcloud: false });
    const sha = sha256(s.kit);
    const r = s.run(["-Kit", s.kit]);
    expect(r.status).toBe(0);
    expect(r.out).toContain("gcloud(Google Cloud SDK)가 이 PC 에 없습니다");
    const line = r.out.split("\n").find((l) => l.startsWith("echo '"));
    expect(line).toBe(
      `echo '${sha}  g9-crm-kit-v0.8.9.tgz' | sha256sum -c && rm -rf g9-crm-kit && tar xzf g9-crm-kit-v0.8.9.tgz && ` +
        "PROJECT='g9auto' CLOUDSDK_CORE_PROJECT='g9auto' WEBHOOK_MODE='cloudrun' AAA_NORM_BUCKET='g9-g9auto-data' AAA_VM='g9-collector' bash g9-crm-kit/cloud/bootstrap.sh",
    );
    // what the user does in Cloud Shell: upload the kit to the home folder and paste the line
    copyFileSync(s.kit, join(s.home, "g9-crm-kit-v0.8.9.tgz"));
    const b = spawnSync("bash", ["-c", line!], { cwd: s.home, env: { ...process.env, HOME: s.home }, encoding: "utf8" });
    expect(b.stdout).toContain("g9-crm-kit-v0.8.9.tgz: OK");
    expect(b.stdout).toContain("stub bootstrap: PROJECT=g9auto CLOUDSDK_CORE_PROJECT=g9auto WEBHOOK_MODE=cloudrun");
    expect(b.status).toBe(0);
  });

  it("picks the highest 0.8.x kit next to the script (0.8.10 over 0.8.9), ignoring other names", () => {
    const s = setup({ gcloud: false });
    const here = join(s.d, "here");
    mkdirSync(here);
    copyFileSync(SCRIPT, join(here, "g9crm-install.ps1"));
    stubKit(here, "0.8.9");
    stubKit(here, "0.8.10");
    stubKit(here, "0.9.0");
    writeFileSync(join(here, "g9-crm-kit-v0.8.11.tgz.part"), "partial");
    const r = spawnSync(PWSH!, ["-NoProfile", "-NonInteractive", "-File", join(here, "g9crm-install.ps1"), "-Manual"], {
      cwd: s.home,
      env: { PATH: join(s.d, "empty"), HOME: join(s.d, "user") },
      encoding: "utf8",
      timeout: 60_000,
    });
    expect(r.status).toBe(0);
    expect(r.stdout).toContain(`== 키트: ${join(here, "g9-crm-kit-v0.8.10.tgz")}`);
  });
});
