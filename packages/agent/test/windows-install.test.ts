/**
 * windows/g9crm-install.ps1 — the PC-side installer for kit 0.12.x (0.11.x, 0.10.x, 0.9.x and 0.8.x still taken) (Cloud Shell upload +
 * bootstrap with WEBHOOK_MODE=cloudrun), checked locally without a cloud:
 * - always: the file is UTF-8 with a BOM and CRLF (Windows PowerShell 5.1 reads non-ASCII text right only with a BOM);
 *   the Cloud Shell runner it embeds (bash) passes `bash -n` and shellcheck; the runner itself in a fake Cloud Shell
 *   home with a stub kit — run · watch · its verdict line "G9CRM-RESULT" (success only with "crm-ok mq-ok", warnings
 *   counted, the WhatsApp, Telegram and ERP share-address summary lines shown) · a second run while one is going (same
 *   or different upload) · a newer upload of the runner mid-install · a stale pid file · a dropped connection · hash
 *   and version mismatch · a failing bootstrap;
 * - with PowerShell (pwsh on PATH or CRM_TEST_PWSH): the whole script against a fake gcloud whose `cloud-shell ssh`
 *   exits like the real one on Windows (plink: only remote 1 comes through) or elsewhere (OpenSSH: always 0) — upload
 *   and run, the values bootstrap.sh gets, the verdict decides success (and the next steps - Telegram's only for a 0.9
 *   kit or later, the ERP folder's and the company account's only for 0.10 or later, PR #2's web step (cred set web
 *   turns the web posts hand-off on) only for 0.11.x, the boilerplate texts' and the STUDIO approval's only for 0.12 or
 *   later, the version from the kit or, with -Watch, from the runner's result line), -Watch, -Manual (and that its
 *   one-line command works in bash), no gcloud, not logged in / no project, Y/N answers (also Hangul keys), a hash
 *   mismatch, bad input, which kit it picks (the highest 0.12.x / 0.11.x / 0.10.x / 0.9.x / 0.8.x, compared as versions:
 *   0.10.0 > 0.9.10; 0.13.0 and later never), and that the staging folder is gone.
 * The 5.1 language check is PSScriptAnalyzer's PSUseCompatibleSyntax / PSUseCompatibleCommands (cloud/README 13장).
 * All values are made up.
 */
import { spawn, spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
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

/**
 * A kit tarball whose bootstrap.sh prints what it was given, counts its runs, prints STUB_WARN as a "!!" line, ends
 * with "== 완료 — v<VERSION> <STUB_DONE or crm-ok mq-ok>" and exits with STUB_RC after STUB_SLEEP seconds.
 */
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
      '[ -z "${STUB_WARN:-}" ] || echo "!! $STUB_WARN"',
      'echo "   WhatsApp 웹훅: early summary line"',
      'echo; echo "== 완료 — v$(cat "$(dirname "$0")/VERSION") ${STUB_DONE:-crm-ok mq-ok}"',
      'echo "ERP 원장 폴더 공유 대상(뷰어): g9-crm-drive@g9auto.iam.gserviceaccount.com"',
      'echo "  ERP 마감 원장이 있는 Google Drive 폴더를 위 주소에 뷰어로 공유 → sudo g9crm erp drive <폴더 URL>"',
      'echo "WhatsApp 웹훅: Cloud Run 전달(W2′) — https://g9-crm-wa-relay-123.asia-northeast3.run.app"',
      'echo "  Meta 콜백 URL:           https://g9-crm-wa-relay-123.asia-northeast3.run.app/webhooks/whatsapp"',
      'echo "Telegram 웹훅: https://g9-crm-wa-relay-123.asia-northeast3.run.app/webhooks/telegram (같은 중계 — 재배포 없음)"',
      'echo "  Telegram 순서(WhatsApp 과 따로 — 받기만, 회사 Telegram 계정의 1:1 대화):"',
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
  const write = (envLines = CLOUDRUN_ENV) => writeFileSync(join(home, "g9crm-install-run.sh"), runnerText(name, opts.sha ?? sha256(kit), ver, envLines));
  write();
  const env = (extra: Record<string, string> = {}) => ({ ...process.env, HOME: home, ...extra });
  const runner = (mode: string, extra: Record<string, string> = {}): Run => {
    const r = spawnSync("bash", ["g9crm-install-run.sh", mode], { cwd: home, env: env(extra), encoding: "utf8", timeout: 30_000 });
    return { status: r.status, out: `${r.stdout}${r.stderr}` };
  };
  const background = (mode: string, extra: Record<string, string> = {}) => {
    const p = spawn("bash", ["g9crm-install-run.sh", mode], { cwd: home, env: env(extra), detached: true });
    let out = "";
    p.stdout.on("data", (b: Buffer) => (out += b.toString()));
    p.stderr.on("data", (b: Buffer) => (out += b.toString()));
    const done = new Promise<Run>((res) => p.on("close", (c) => res({ status: c, out })));
    return { p, done };
  };
  const runs = () => (existsSync(join(home, "stub-runs")) ? readFileSync(join(home, "stub-runs"), "utf8").trim().split("\n").length : 0);
  const log = () => readFileSync(join(home, "g9crm-install.log"), "utf8");
  return { home, kit, write, runner, background, runs, log };
}

const lastLine = (out: string) => out.trimEnd().split("\n").at(-1);

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function until(cond: () => boolean, ms = 15_000): Promise<void> {
  const end = Date.now() + ms;
  while (!cond()) {
    if (Date.now() > end) throw new Error("timed out");
    await sleep(100);
  }
}

describe("windows/g9crm-install.ps1 — file and the Cloud Shell runner", () => {
  it("is UTF-8 with a BOM and CRLF line ends, without PowerShell 7-only operators, and asks for no secret", () => {
    expect([...RAW.subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    expect(TEXT.startsWith("<#")).toBe(true); // one BOM: a second one would make "<#" a command and the help block code
    expect(TEXT.includes("\r\n")).toBe(true);
    expect(TEXT.replace(/\r\n/gu, "").includes("\n")).toBe(false);
    const lines = TEXT.split("\r\n");
    const from = lines.indexOf("$RunnerTemplate = @'");
    const to = lines.indexOf("'@", from);
    const ps = [...lines.slice(0, from), ...lines.slice(to + 1)].join("\n");
    expect(ps).not.toMatch(/\?\?|\?\./u);
    expect(ps).toContain("Set-StrictMode -Version 2.0");
    // Hangul letters are identifier characters in PowerShell: "$Warn건" is the variable "Warn건" — write "$($Warn)건"
    expect(TEXT).not.toMatch(/\$[A-Za-z_][A-Za-z0-9_]*[\uac00-\ud7a3\u3131-\u318e]/u);
    expect(ps).not.toMatch(/Read-Host[^\n]*-AsSecureString|password|token/iu);
    // gcloud.cmd, never a bare gcloud the execution policy could block (gcloud.ps1), in what the user is told to type
    expect(ps).not.toMatch(/[^.\w]gcloud (auth|compute)/u);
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

  it("run: checks the kit, runs bootstrap once with the values, ends with the result, the summary and G9CRM-RESULT 0", () => {
    const cs = cloudShell();
    const r = cs.runner("run");
    expect(r.status).toBe(0);
    expect(r.out).toContain("== 키트 확인: g9-crm-kit-v0.8.9.tgz");
    expect(r.out).toContain("stub bootstrap: PROJECT=g9auto CLOUDSDK_CORE_PROJECT=g9auto WEBHOOK_MODE=cloudrun APPROVERS=<unset> AAA_NORM_BUCKET=g9-g9auto-data AAA_VM=g9-collector WEBHOOK_HOST=<unset>");
    expect(r.out).toContain("== 설치 결과: 성공 (v0.8.9)");
    const summary = r.out.slice(r.out.indexOf("== 설치 결과"));
    expect(summary).toContain("== 완료 — v0.8.9 crm-ok mq-ok");
    expect(summary).toContain("Meta 콜백 URL:");
    expect(summary).not.toContain("early summary line");
    // the summary lines in the order bootstrap printed them, Telegram's first line among them (not its steps), and the
    // address to share the ERP folder with (not how)
    expect(summary.split("\n").slice(1, 7)).toEqual([
      "== 완료 — v0.8.9 crm-ok mq-ok",
      "ERP 원장 폴더 공유 대상(뷰어): g9-crm-drive@g9auto.iam.gserviceaccount.com",
      "WhatsApp 웹훅: Cloud Run 전달(W2′) — https://g9-crm-wa-relay-123.asia-northeast3.run.app",
      "  Meta 콜백 URL:           https://g9-crm-wa-relay-123.asia-northeast3.run.app/webhooks/whatsapp",
      "Telegram 웹훅: https://g9-crm-wa-relay-123.asia-northeast3.run.app/webhooks/telegram (같은 중계 — 재배포 없음)",
      "다음: CRM 가상 머신에 접속해 자격 증명을 등록하세요 — 아직 없는 것: anthropic wa",
    ]);
    expect(summary).not.toContain("Telegram 순서");
    expect(summary).not.toContain("뷰어로 공유 →");
    expect(lastLine(r.out)).toBe("G9CRM-RESULT 0");
    expect(cs.runs()).toBe(1);
    expect(readFileSync(join(cs.home, "g9crm-install.rc"), "utf8").trim()).toBe("0");
    const w = cs.runner("watch");
    expect(w.status).toBe(0);
    expect(w.out).toContain("== 설치 결과: 성공 (v0.8.9)");
    expect(lastLine(w.out)).toBe("G9CRM-RESULT 0");
    expect(cs.runs()).toBe(1);
  });

  it("success with warnings: '!!' lines from bootstrap are counted and shown next to the verdict", () => {
    const cs = cloudShell();
    const r = cs.runner("run", { STUB_WARN: "MQ 접속 정보를 옮기지 못했습니다 — 다시 실행하세요" });
    expect(r.status).toBe(0);
    expect(r.out).toContain("== 설치 결과: 성공 (v0.8.9) — 경고 1건(아래 !! 줄을 먼저 확인)");
    expect(r.out.slice(r.out.indexOf("== 설치 결과"))).toContain("!! MQ 접속 정보를 옮기지 못했습니다");
    expect(lastLine(r.out)).toBe("G9CRM-RESULT 0 WARN=1");
  });

  it("not a success: bootstrap exit 0 but the 완료 line is not crm-ok mq-ok (버전다름)", () => {
    const cs = cloudShell();
    const r = cs.runner("run", { STUB_DONE: "crm-버전다름(0.8.1) mq-ok" });
    expect(r.status).toBe(1);
    expect(r.out).toContain("!! 설치는 끝났지만 완료 줄이 'v0.8.9 crm-ok mq-ok' 가 아닙니다:");
    expect(r.out).not.toContain("설치 결과: 성공");
    expect(lastLine(r.out)).toBe("G9CRM-RESULT 1");
  });

  it("a failing bootstrap: exit 1, the failure line and how to go on", () => {
    const cs = cloudShell();
    const r = cs.runner("run", { STUB_RC: "7" });
    expect(r.status).toBe(1);
    expect(r.out).toContain("!! 설치 결과: 실패(코드 7)");
    expect(r.out).toContain("같은 설치 명령을 다시 실행하면");
    expect(lastLine(r.out)).toBe("G9CRM-RESULT 1");
    // watch names the install command, not "the same command" (which would be watch again)
    const w = cs.runner("watch");
    expect(w.status).toBe(1);
    expect(w.out).toContain("설치 명령을 다시 실행하세요(-Watch 없이");
  });

  it("refuses a kit whose SHA-256 differs from the PC's, or whose VERSION differs from its name — exit 1 for any failure", () => {
    const bad = cloudShell({ sha: "b".repeat(64) });
    const r = bad.runner("run");
    expect(r.status).toBe(1);
    expect(r.out).toContain("SHA-256 이 PC 의 값과 다릅니다");
    expect(lastLine(r.out)).toBe("G9CRM-RESULT 1");
    expect(bad.runs()).toBe(0);
    expect(existsSync(join(bad.home, "g9-crm-kit"))).toBe(false);

    const other = cloudShell({ ver: "0.8.9", kitVersion: "0.8.8" });
    const v = other.runner("run");
    expect(v.status).toBe(1);
    expect(v.out).toContain("키트 안의 버전(0.8.8)이 파일 이름(v0.8.9)과 다릅니다");
    expect(other.runs()).toBe(0);
  });

  it("watch with no install yet: exit 1 and G9CRM-RESULT 1", () => {
    const cs = cloudShell();
    const r = cs.runner("watch");
    expect(r.status).toBe(1);
    expect(r.out).toContain("설치 기록이 없습니다");
    expect(lastLine(r.out)).toBe("G9CRM-RESULT 1");
  });

  it("a stale pid file pointing at another process (even one named like the runner) is not taken for the install", () => {
    const cs = cloudShell();
    const decoy = spawn("bash", ["-c", "sleep 20; true", "g9crm-install-run.sh"], { cwd: cs.home });
    writeFileSync(join(cs.home, "g9crm-install.pid"), `${decoy.pid}\n`);
    const r = cs.runner("watch");
    decoy.kill();
    expect(r.status).toBe(1);
    expect(r.out).toContain("설치 기록이 없습니다");
  });

  it("a second run while one is going follows it instead of starting another", async () => {
    const cs = cloudShell();
    const first = cs.background("run", { STUB_SLEEP: "3" });
    await until(() => cs.runs() === 1);
    const second = await cs.background("run", { STUB_SLEEP: "3" }).done;
    expect(second.out).toContain("이미 설치가 돌고 있습니다");
    expect(second.status).toBe(0);
    expect(lastLine(second.out)).toBe("G9CRM-RESULT 0");
    const f = await first.done;
    expect(f.status).toBe(0);
    expect(f.out).toContain("== 설치 결과: 성공");
    expect(cs.runs()).toBe(1);
  });

  it("a different upload (other values) while one is going: follows it, then says the new values are not applied", async () => {
    const cs = cloudShell();
    const first = cs.background("run", { STUB_SLEEP: "3" });
    await until(() => cs.runs() === 1);
    // what a second PowerShell run with -Approvers leaves: the same file name, a longer file, rewritten in place
    cs.write([...CLOUDRUN_ENV.filter((l) => l !== "unset APPROVERS"), "export APPROVERS='owner@example.com other@example.com'"]);
    const second = await cs.background("run").done;
    expect(second.out).toContain("이미 설치가 돌고 있습니다");
    expect(second.out).toContain("!! 위는 앞서 시작한 설치(v0.8.9)의 결과입니다 — 이번에 올린 키트 · 설정(v0.8.9)은 아직 적용되지 않았습니다");
    expect(second.status).toBe(1);
    expect(lastLine(second.out)).toBe("G9CRM-RESULT 1");
    await first.done;
    // the running bash scripts did not read the rewritten file past main: one bootstrap, no syntax errors
    expect(cs.runs()).toBe(1);
    expect(cs.log()).not.toMatch(/syntax error|unexpected/u);
    // after it ends, running the new upload starts the new install
    const again = cs.runner("run");
    expect(again.status).toBe(0);
    expect(again.out).toContain("APPROVERS=owner@example.com other@example.com");
    expect(cs.runs()).toBe(2);
  });

  it("a dropped connection (SIGHUP to the session) does not stop the install; watch shows it finished", async () => {
    const cs = cloudShell();
    const { p, done } = cs.background("run", { STUB_SLEEP: "2" });
    await until(() => cs.runs() === 1);
    process.kill(-p.pid!, "SIGHUP");
    await done;
    expect(existsSync(join(cs.home, "g9crm-install.rc"))).toBe(false);
    await until(() => existsSync(join(cs.home, "g9crm-install.rc")));
    const w = cs.runner("watch");
    expect(w.status).toBe(0);
    expect(w.out).toContain("== 설치 결과: 성공 (v0.8.9)");
  });
});

describe.skipIf(!PWSH)("windows/g9crm-install.ps1 under PowerShell with a fake gcloud", () => {
  /**
   * A fake gcloud: config get-value account · projects describe P --format=json · cloud-shell scp localhost:X
   * cloudshell:Y (FAKE_CORRUPT=1 damages the kit) · cloud-shell ssh --command=C, exiting like real gcloud: with plink
   * (Windows, the default here) only a remote 1 comes back as 1, with OpenSSH (FAKE_SSH=openssh) always 0.
   */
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
        '  "projects describe") if [ -n "${FAKE_NOPROJECT:-}" ]; then echo "ERROR: (gcloud.projects.describe) permission denied" >&2; exit 1; fi',
        '     printf \'{\\n  "projectId": "%s",\\n  "lifecycleState": "ACTIVE"\\n}\\n\' "$3" ;;',
        '  "cloud-shell scp") if [ -n "${FAKE_SCP_FAIL:-}" ]; then echo "ERROR: (gcloud.cloud-shell.scp) [pscp.exe] exited with return code [1]." >&2; exit 1; fi',
        '     cp "${3#localhost:}" "$FAKE_HOME/${4#cloudshell:}"',
        '     if [ -n "${FAKE_CORRUPT:-}" ] && [[ "$4" == *.tgz ]]; then printf x >> "$FAKE_HOME/${4#cloudshell:}"; fi ;;',
        '  "cloud-shell ssh") cmd=""; for a in "$@"; do case "$a" in --command=*) cmd="${a#--command=}" ;; esac; done',
        '     ( cd "$FAKE_HOME" && HOME="$FAKE_HOME" bash -c "$cmd" ); rc=$?',
        '     if [ "${FAKE_SSH:-putty}" = putty ] && [ "$rc" = 1 ]; then echo "ERROR: (gcloud.cloud-shell.ssh) [plink.exe] exited with return code [1]." >&2; exit 1; fi',
        "     exit 0 ;;",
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
    const temp = join(d, "temp");
    for (const x of [pc, home, user, temp, join(d, "empty")]) mkdirSync(x);
    const kit = stubKit(pc, "0.8.9");
    const bin = fakeGcloud(d);
    const log = join(d, "gcloud.log");
    const run = (args: string[], env: Record<string, string> = {}, input?: string): Run => {
      const path = opts.gcloud === false ? join(d, "empty") : [bin, "/usr/bin", "/bin"].join(delimiter);
      const r = spawnSync(PWSH!, ["-NoProfile", ...(input === undefined ? ["-NonInteractive"] : []), "-File", SCRIPT, ...args], {
        cwd: pc,
        env: { PATH: path, HOME: user, TMPDIR: temp, FAKE_LOG: log, FAKE_HOME: home, FAKE_ACCOUNT: opts.account ?? "owner@example.com", ...env },
        encoding: "utf8",
        input: input ?? "",
        timeout: 60_000,
      });
      return { status: r.status, out: `${r.stdout}${r.stderr}` };
    };
    const calls = () => (existsSync(log) ? readFileSync(log, "utf8").trim().split("\n") : []);
    return { d, pc, home, temp, kit, run, calls };
  }

  const UPLOAD_AND_RUN = [
    "config get-value account",
    "projects describe g9auto --format=json --quiet",
    "cloud-shell scp localhost:g9-crm-kit-v0.8.9.tgz cloudshell:g9-crm-kit-v0.8.9.tgz",
    "cloud-shell scp localhost:g9crm-install-run.sh cloudshell:g9crm-install-run.sh",
    "cloud-shell ssh --authorize-session --command=bash g9crm-install-run.sh run",
  ];

  it("uploads the kit and the runner, runs bootstrap with WEBHOOK_MODE=cloudrun and the AAA values, exit 0", () => {
    const s = setup();
    const sha = sha256(s.kit);
    const r = s.run(["-Kit", s.kit, "-ExpectedSha256", sha.slice(0, 8), "-Yes"]);
    expect(r.out).toContain(`SHA-256 ${sha}`);
    expect(r.out).toContain(`SHA-256 일치(${sha.slice(0, 8)})`);
    expect(r.out).toContain("gcloud 계정: owner@example.com · 프로젝트 g9auto 확인");
    expect(r.out).toContain("stub bootstrap: PROJECT=g9auto CLOUDSDK_CORE_PROJECT=g9auto WEBHOOK_MODE=cloudrun APPROVERS=<unset> AAA_NORM_BUCKET=g9-g9auto-data AAA_VM=g9-collector WEBHOOK_HOST=<unset>");
    expect(r.out).toContain("== 설치 결과: 성공 (v0.8.9)");
    expect(r.out).not.toContain("G9CRM-RESULT"); // the verdict line is read, not shown
    expect(r.out).toContain("유효한 OAuth 리디렉션 URI");
    expect(r.out).toContain("gcloud.cmd compute ssh g9-crm --project g9auto --zone asia-northeast3-a --tunnel-through-iap");
    // Telegram: bootstrap's line reaches the PC; a 0.8.x kit has no Telegram commands, so the next steps leave them out
    expect(r.out).toContain("Telegram 웹훅: https://g9-crm-wa-relay-123.asia-northeast3.run.app/webhooks/telegram (같은 중계 — 재배포 없음)");
    expect(r.out).toContain("3. CRM VM 에서: sudo g9crm cred set wa-hook");
    for (const s of ["4. Telegram", "sudo g9crm cred set telegram", "sudo g9crm tg "]) expect(r.out).not.toContain(s);
    expect(r.status).toBe(0);
    expect(s.calls()).toEqual(UPLOAD_AND_RUN);
    // the uploaded runner: LF only, no BOM, the checked values; the PC staging folder is gone
    const runner = readFileSync(join(s.home, "g9crm-install-run.sh"));
    expect([...runner.subarray(0, 2)]).toEqual([0x23, 0x21]);
    const text = runner.toString("utf8");
    expect(text.includes("\r")).toBe(false);
    expect(text).toContain(`KIT_SHA='${sha}'`);
    expect(text).toContain("  export WEBHOOK_MODE='cloudrun'");
    expect(sha256(join(s.home, "g9-crm-kit-v0.8.9.tgz"))).toBe(sha);
    expect(readdirSync(s.temp)).toEqual([]);

    const w = s.run(["-Watch"]);
    expect(w.status).toBe(0);
    expect(w.out).toContain("== 설치 결과: 성공 (v0.8.9)");
    expect(s.calls().at(-1)).toBe("cloud-shell ssh --authorize-session --command=bash g9crm-install-run.sh watch");
    // -Watch knows the version only from the runner's result line: 0.8.9 there, so no Telegram step either
    expect(w.out).toContain("3. CRM VM 에서: sudo g9crm cred set wa-hook");
    expect(w.out).not.toContain("4. Telegram");
  });

  // many PowerShell runs (about 20 s alone, more when the suite runs in parallel)
  it("the Telegram next step comes with a 0.9 kit or later only, the ERP folder's and the company account's with 0.10 or later only, PR #2's web step with 0.11.x only, the boilerplate texts' and the STUDIO approval's with 0.12 or later only (run, -Watch, -Manual): the bot shown before saving, allowing by the account's id", () => {
    const TG_STEP = [
      "4. Telegram(WhatsApp 과 따로 — 받기만): 경매 분석 알림 봇이 아닌 봇(없으면 @BotFather 에서 새로 — Business Mode 켬) → CRM VM 에서 sudo g9crm cred set telegram(저장 전에 그 봇을 보여 주고 yes 를 받음)",
      "   → 회사 Telegram 계정 앱 › 설정 › Telegram Business › 챗봇에 그 봇 연결 → sudo g9crm tg status → sudo g9crm tg allow <사용자 ID>",
      // kit 0.12.11: every 1:1 chat with an exclusion list - 'only selected chats' silently leaves buyer chats out
      "     대화 범위: '모든 1:1 대화'(제외 목록) — 개인 대화만 '제외'에 추가. '선택한 대화만'은 쓰지 않음. 권한: 모두 끔(잠겨 켜진 항목은 그대로).",
    ];
    const NEW_STEPS = [
      "5. ERP 마감 원장(Google Drive): 원장 폴더를 위 'ERP 원장 폴더 공유 대상(뷰어)' 주소에 뷰어로 공유 → CRM VM 에서 sudo g9crm erp drive <폴더 URL>",
      "6. (선택) Telegram 회사 계정 — 연락처를 바이어와 잇기 · 승인한 메시지 발송: CRM VM 에서 sudo g9crm cred set tg-user → sudo g9crm tg send on",
    ];
    // kit 0.11.0 (PR #2): cred set web turns the web posts hand-off on
    const WEB_STEP_011 = [
      "7. 웹 게시 인계 · 웹 시안(MQ /studio): 위 로그 끝의 한 줄 명령 2개(수집기 aaa · STUDIO VM studio)를 Cloud Shell 에서 각각 실행 → 웹 플랫폼이 배포된 뒤 CRM VM 에서 sudo g9crm cred set web → sudo g9crm status 의 [웹 게시 인계] · [웹 시안] → 관리 화면 웹 시안",
    ];
    const STEPS_012 = [
      "7. 정형 문구(v1 초안 · 승인 대기): CRM VM 에서 sudo g9crm templates 로 문구를 읽고 → sudo g9crm templates approve all(승인하는 사람 이름을 물음)",
      // kit 0.12.0 (OPERATIONS-5 of its review): cred set web is the STUDIO approval; the web posts hand-off is its own switch
      "8. (선택) 웹 시안(MQ /studio) · STUDIO 사진 페이지 승인: 위 로그 끝의 한 줄 명령 2개(수집기 aaa · STUDIO VM studio)를 Cloud Shell 에서 각각 실행 → 웹 플랫폼이 배포된 뒤 CRM VM 에서 sudo g9crm cred set web(웹 함수 주소 · CRM_WEBHOOK_SECRET) → sudo g9crm status 의 [STUDIO] — 웹 게시 인계는 쓸 때만 따로 sudo g9crm web-posts on",
    ];
    // the Apps Script screen of the kit: 0.12.0 · 0.12.1 crm-0.12.0, 0.12.2 and later crm-0.12.2 (the STUDIO page progress)
    const SCREEN_0120 = ["   Apps Script 화면은 crm-0.12.0 — Code.gs · Index.html 을 다시 붙여넣고 새 버전으로 배포"];
    const SCREEN_0122 = ["   Apps Script 화면은 crm-0.12.2 — Code.gs · Index.html 을 다시 붙여넣고 새 버전으로 배포"];
    const SCREEN_0123 = ["   Apps Script 화면은 crm-0.12.3 — Code.gs · Index.html 을 다시 붙여넣고 새 버전으로 배포"];
    const SCREEN_0124 = ["   Apps Script 화면은 crm-0.12.4 — Code.gs · Index.html 을 다시 붙여넣고 새 버전으로 배포"];
    const SCREEN_0125 = ["   Apps Script 화면은 crm-0.12.5 — Code.gs · Index.html 을 다시 붙여넣고 새 버전으로 배포"];
    const SCREEN_0126 = ["   Apps Script 화면은 crm-0.12.6 — Code.gs · Index.html 을 다시 붙여넣고 새 버전으로 배포"];
    const has = (steps: string[], out: string) => steps.every((l) => out.split("\n").some((x) => x.trimEnd() === `   ${l}`));
    const hasStep = (out: string) => has(TG_STEP, out);
    const s = setup();
    const nine = stubKit(s.pc, "0.9.0");
    const r = s.run(["-Kit", nine, "-Yes"]);
    expect(r.status).toBe(0);
    expect(hasStep(r.out)).toBe(true);
    expect(r.out.indexOf("sudo g9crm cred set telegram")).toBeGreaterThan(r.out.indexOf("3. CRM VM 에서: sudo g9crm cred set wa-hook"));
    // 0.9.x has no ERP folder nor company account commands (the next steps after the log say nothing of them)
    const next = (out: string) => out.slice(out.lastIndexOf("== 다음 (cloud/README.md 10장 순서)"));
    expect(next(r.out)).toContain("4. Telegram");
    for (const x of ["5. ERP", "sudo g9crm erp drive", "cred set tg-user"]) expect(next(r.out)).not.toContain(x);
    // never a bare `tg allow`, never "a new bot" as the only choice
    expect(r.out).not.toMatch(/sudo g9crm tg allow(?! <사용자 ID>)/u);
    expect(r.out).not.toContain("CRM 전용 새 봇");
    const w = s.run(["-Watch"]);
    expect(w.status).toBe(0);
    expect(w.out).toContain("== 설치 결과: 성공 (v0.9.0)");
    expect(hasStep(w.out)).toBe(true);
    expect(w.out).not.toContain("5. ERP");

    // 0.10.0: all of them, in order, after the result line that names the address to share the folder with
    const ten = stubKit(s.pc, "0.10.0");
    const t = s.run(["-Kit", ten, "-Yes"]);
    expect(t.status).toBe(0);
    expect(t.out).toContain("== 설치 결과: 성공 (v0.10.0)");
    expect(hasStep(t.out) && has(NEW_STEPS, t.out)).toBe(true);
    expect(t.out.indexOf("5. ERP 마감 원장")).toBeGreaterThan(t.out.indexOf("4. Telegram"));
    expect(t.out.indexOf("5. ERP 마감 원장")).toBeGreaterThan(t.out.lastIndexOf("ERP 원장 폴더 공유 대상(뷰어): g9-crm-drive@g9auto.iam.gserviceaccount.com"));
    // -Watch knows 0.10.0 from the runner's result line (0.10 > 0.9 as versions)
    const tw = s.run(["-Watch"]);
    expect(tw.status).toBe(0);
    expect(tw.out).toContain("== 설치 결과: 성공 (v0.10.0)");
    expect(has(NEW_STEPS, tw.out)).toBe(true);
    // 0.10.x has no web step, no boilerplate texts nor STUDIO approval
    for (const x of ["7. ", "sudo g9crm templates", "cred set web"]) expect(next(tw.out)).not.toContain(x);

    // 0.11.x (PR #2 - 0.11.1; 0.11.0 itself is withdrawn): its web step after the 0.10 steps - no boilerplate texts
    const eleven = stubKit(s.pc, "0.11.1");
    const e = s.run(["-Kit", eleven, "-Yes"]);
    expect(e.status).toBe(0);
    expect(e.out).toContain("== 설치 결과: 성공 (v0.11.1)");
    expect(hasStep(e.out) && has(NEW_STEPS, e.out) && has(WEB_STEP_011, e.out)).toBe(true);
    expect(next(e.out).indexOf("7. 웹 게시 인계")).toBeGreaterThan(next(e.out).indexOf("6. (선택) Telegram 회사 계정"));
    for (const x of ["정형 문구", "sudo g9crm templates", "web-posts on", "crm-0.12."]) expect(next(e.out)).not.toContain(x);
    const ew = s.run(["-Watch"]);
    expect(ew.status).toBe(0);
    expect(has(WEB_STEP_011, ew.out) && !has(STEPS_012, ew.out)).toBe(true);

    // 0.12.x (0.12.1; 0.12.0 itself is withdrawn): the boilerplate texts' approval and the web functions (STUDIO page
    // approval) after the 0.10 steps
    const twelve = stubKit(s.pc, "0.12.1");
    const z = s.run(["-Kit", twelve, "-Yes"]);
    expect(z.status).toBe(0);
    expect(z.out).toContain("== 설치 결과: 성공 (v0.12.1)");
    expect(hasStep(z.out) && has(NEW_STEPS, z.out) && has(STEPS_012, z.out) && has(SCREEN_0120, z.out) && !has(SCREEN_0122, z.out) && !has(WEB_STEP_011, z.out)).toBe(true);
    expect(next(z.out).indexOf("7. 정형 문구")).toBeGreaterThan(next(z.out).indexOf("6. (선택) Telegram 회사 계정"));
    const zw = s.run(["-Watch"]);
    expect(zw.status).toBe(0);
    expect(has(STEPS_012, zw.out) && has(SCREEN_0120, zw.out) && !has(WEB_STEP_011, zw.out)).toBe(true);

    // -Manual: the version of the kit it hands over
    const m = setup({ gcloud: false });
    const manual8 = m.run(["-Kit", m.kit]);
    expect(manual8.status).toBe(0);
    expect(manual8.out).toContain("3. CRM VM 에서: sudo g9crm cred set wa-hook");
    expect(manual8.out).not.toContain("4. Telegram");
    expect(manual8.out).not.toContain("5. ERP");
    const manual9 = m.run(["-Kit", stubKit(m.pc, "0.9.10")]);
    expect(manual9.status).toBe(0);
    expect(hasStep(manual9.out)).toBe(true);
    expect(manual9.out).not.toContain("5. ERP");
    const manual10 = m.run(["-Kit", stubKit(m.pc, "0.10.2")]);
    expect(manual10.status).toBe(0);
    expect(hasStep(manual10.out) && has(NEW_STEPS, manual10.out)).toBe(true);
    // the web step (cred set web · the /studio one-liners) with 0.11 or later only
    expect(has(WEB_STEP_011, manual10.out) || has(STEPS_012, manual10.out)).toBe(false);
    expect(manual10.out).not.toContain("7. ");
    expect(has(WEB_STEP_011, t.out)).toBe(false);
    const manual11 = m.run(["-Kit", stubKit(m.pc, "0.11.1")]);
    expect(manual11.status).toBe(0);
    expect(hasStep(manual11.out) && has(NEW_STEPS, manual11.out) && has(WEB_STEP_011, manual11.out) && !has(STEPS_012, manual11.out)).toBe(true);
    expect(manual11.out.indexOf("7. 웹 게시 인계")).toBeGreaterThan(manual11.out.indexOf("6. (선택) Telegram 회사 계정"));
    const manual12 = m.run(["-Kit", stubKit(m.pc, "0.12.6")]);
    expect(manual12.status).toBe(0);
    expect(hasStep(manual12.out) && has(NEW_STEPS, manual12.out) && has(STEPS_012, manual12.out) && has(SCREEN_0126, manual12.out) && !has(SCREEN_0125, manual12.out) && !has(SCREEN_0124, manual12.out) && !has(SCREEN_0123, manual12.out) && !has(SCREEN_0122, manual12.out) && !has(SCREEN_0120, manual12.out) && !has(WEB_STEP_011, manual12.out)).toBe(true);
  }, 90_000);

  it("Cloud Shell-side failures that gcloud reports as exit 0 are failures here: a damaged upload, -Watch with nothing there", () => {
    const s = setup();
    const r = s.run(["-Kit", s.kit, "-Yes"], { FAKE_CORRUPT: "1" });
    expect(r.out).toContain("SHA-256 이 PC 의 값과 다릅니다");
    expect(r.out).toContain("설치가 끝나지 않았거나 실패했습니다");
    expect(r.out).not.toContain("유효한 OAuth 리디렉션 URI");
    expect(r.status).toBe(1);

    const empty = setup();
    const w = empty.run(["-Watch"]);
    expect(w.out).toContain("Cloud Shell 에서 결과를 받지 못했습니다");
    expect(w.out).toContain(`다시 이어 보기: powershell -NoProfile -ExecutionPolicy Bypass -File '${SCRIPT}' -Watch`);
    // nothing started from this script in that Cloud Shell: the install command too, not only -Watch again
    expect(w.out).toContain(`설치가 없으면 설치 명령(-Watch 없이, 처음과 같은 옵션 — 기본값이었다면 이대로): powershell -NoProfile -ExecutionPolicy Bypass -File '${SCRIPT}'\n`);
    expect(w.out).not.toContain("유효한 OAuth 리디렉션 URI");
    expect(w.status).toBe(1);
  });

  it("a failing install, with plink's or OpenSSH's exit codes: non-zero exit and how to go on", () => {
    for (const ssh of ["putty", "openssh"]) {
      const s = setup();
      const r = s.run(["-Kit", s.kit, "-Yes"], { STUB_RC: "1", FAKE_SSH: ssh });
      expect(r.status, ssh).toBe(1);
      expect(r.out).toContain("!! 설치 결과: 실패(코드 1)");
      expect(r.out).toContain(`-File '${SCRIPT}' -Kit '${s.kit}' -Manual`);
      // bootstrap's own hints say "gcloud compute ssh …"; in PowerShell that has to be gcloud.cmd
      expect(r.out).toContain("로그에 나온 gcloud 명령은 이 PowerShell 에서 gcloud.cmd 로 입력합니다. 예: gcloud.cmd compute ssh g9-crm --project g9auto");
      expect(r.out).not.toContain("유효한 OAuth 리디렉션 URI");
    }
    const s = setup();
    const v = s.run(["-Kit", s.kit, "-Yes"], { STUB_DONE: "crm-버전다름(0.8.1) mq-ok", FAKE_SSH: "openssh" });
    expect(v.status).toBe(1);
    expect(v.out).toContain("완료 줄이 'v0.8.9 crm-ok mq-ok' 가 아닙니다");
  });

  it("re-run hints keep the options this run was given (and quote the paths for PowerShell)", () => {
    const s = setup();
    const r = s.run(["-Kit", s.kit, "-Yes", "-ExpectedSha256", sha256(s.kit).slice(0, 8), "-WebhookMode", "keep", "-Approvers", "A@example.com,b@example.com", "-AaaVm", "none"], { FAKE_SCP_FAIL: "1" });
    expect(r.status).toBe(1);
    expect(r.out).toContain("올리지 못했습니다(gcloud cloud-shell scp 코드 1)");
    expect(r.out).toContain(
      `안 되면: powershell -NoProfile -ExecutionPolicy Bypass -File '${SCRIPT}' -Kit '${s.kit}' -ExpectedSha256 ${sha256(s.kit).slice(0, 8)} -WebhookMode keep -Approvers a@example.com,b@example.com -AaaVm none -Manual`,
    );
    expect(readdirSync(s.temp)).toEqual([]);
  });

  it("warnings: exit 0 with the next steps, after a red line pointing at the '!!' lines", () => {
    const s = setup();
    const r = s.run(["-Kit", s.kit, "-Yes"], { STUB_WARN: "https://g9-crm-wa-relay-123.asia-northeast3.run.app 이 502" });
    expect(r.status).toBe(0);
    expect(r.out).toContain("경고 1건 — 위 !! 줄을 먼저 확인하세요");
    expect(r.out).toContain("유효한 OAuth 리디렉션 URI");
  });

  it("keep mode, approvers and no AAA values: the variables bootstrap.sh gets", () => {
    const s = setup();
    const r = s.run(["-Kit", s.kit, "-Yes", "-WebhookMode", "keep", "-Approvers", "Owner@Example.com,b@example.com", "-AaaNormBucket", "none", "-AaaVm", "NONE"]);
    expect(r.status).toBe(0);
    expect(r.out).toContain("승인자: owner@example.com, b@example.com");
    expect(r.out).toContain("stub bootstrap: PROJECT=g9auto CLOUDSDK_CORE_PROJECT=g9auto WEBHOOK_MODE=<unset> APPROVERS=owner@example.com b@example.com AAA_NORM_BUCKET=<unset> AAA_VM=<unset> WEBHOOK_HOST=<unset>");
  });

  it("Y/N: y in Hangul mode (ㅛ) goes on; unclear answers are asked again, n stops before any upload", () => {
    const s = setup();
    const r = s.run(["-Kit", s.kit], {}, "ㅛ\n");
    expect(r.status).toBe(0);
    expect(r.out).toContain("== 설치 결과: 성공 (v0.8.9)");

    const t = setup();
    const n = t.run(["-Kit", t.kit], {}, "maybe\nㅜ\n");
    expect(n.status).toBe(0);
    expect(n.out).toContain("Y(예) 또는 N(아니오)로 답하세요.");
    expect(n.out).toContain("그만둠 — 아무것도 올리지 않았습니다.");
    expect(t.calls()).toEqual(UPLOAD_AND_RUN.slice(0, 2));
  });

  it("refuses before any gcloud call: SHA-256 mismatch (with what to do), a bad approver, a bad project, a bad VM name", () => {
    const s = setup();
    for (const [args, msg] of [
      [["-ExpectedSha256", "deadbeef"], "을 지우고 키트를 다시 받으세요 — 새 파일 이름이 '… (1).tgz' 이면 g9-crm-kit-v0.8.9.tgz 로 바꾸세요"],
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

  it("not logged in, or the login cannot reach the project: stops before uploading", () => {
    const s = setup({ account: "" });
    const r = s.run(["-Kit", s.kit, "-Yes"]);
    expect(r.status).toBe(1);
    expect(r.out).toContain("gcloud 에 로그인되어 있지 않습니다 — 먼저 PowerShell 에서 gcloud.cmd auth login");
    expect(s.calls()).toEqual(UPLOAD_AND_RUN.slice(0, 1));

    const t = setup();
    const p = t.run(["-Kit", t.kit, "-Yes"], { FAKE_NOPROJECT: "1" });
    expect(p.status).toBe(1);
    expect(p.out).toContain("gcloud 계정 owner@example.com 로 프로젝트 g9auto 에 닿지 못했습니다");
    expect(t.calls()).toEqual(UPLOAD_AND_RUN.slice(0, 2));
    expect(existsSync(join(t.home, "g9-crm-kit-v0.8.9.tgz"))).toBe(false);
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
    copyFileSync(s.kit, join(s.home, "g9-crm-kit-v0.8.9.tgz"));
    const b = spawnSync("bash", ["-c", line!], { cwd: s.home, env: { ...process.env, HOME: s.home }, encoding: "utf8" });
    expect(b.stdout).toContain("g9-crm-kit-v0.8.9.tgz: OK");
    expect(b.stdout).toContain("stub bootstrap: PROJECT=g9auto CLOUDSDK_CORE_PROJECT=g9auto WEBHOOK_MODE=cloudrun");
    expect(b.status).toBe(0);
  });

  it("picks the highest kit next to the script as a version, not as text (0.12.1 over 0.11.1 over 0.10.10 over 0.10.0 over 0.9.10 over 0.9.0 over 0.8.10), lists the others, never picks the withdrawn 0.11.0 · 0.12.0 (listed apart; alone they stop it), ignores other names and versions (0.13.0 and later too)", () => {
    const s = setup({ gcloud: false });
    const here = join(s.d, "here");
    mkdirSync(here);
    copyFileSync(SCRIPT, join(here, "g9crm-install.ps1"));
    stubKit(here, "0.8.9");
    stubKit(here, "0.8.10");
    stubKit(here, "0.9.0");
    stubKit(here, "0.9.10");
    stubKit(here, "0.7.9");
    stubKit(here, "0.10.0");
    stubKit(here, "0.13.0");
    stubKit(here, "1.0.0");
    writeFileSync(join(here, "g9-crm-kit-v0.10.1.tgz.part"), "partial");
    writeFileSync(join(here, "g9-crm-kit-v0.10.2 (1).tgz"), "a browser's second copy");
    const run = () =>
      spawnSync(PWSH!, ["-NoProfile", "-NonInteractive", "-File", join(here, "g9crm-install.ps1"), "-Manual"], {
        cwd: s.home,
        env: { PATH: join(s.d, "empty"), HOME: join(s.d, "user") },
        encoding: "utf8",
        timeout: 60_000,
      });
    const r = run();
    expect(r.status).toBe(0);
    expect(r.stdout).toContain(`== 키트: ${join(here, "g9-crm-kit-v0.10.0.tgz")}`);
    expect(r.stdout).toContain(`다른 키트(쓰지 않음): ${["0.9.10", "0.9.0", "0.8.10", "0.8.9"].map((v) => join(here, `g9-crm-kit-v${v}.tgz`)).join(", ")}\n`);
    expect(r.stdout).toContain("프로젝트 g9auto · 키트 v0.10.0");
    expect(r.stdout).toContain(`'${sha256(join(here, "g9-crm-kit-v0.10.0.tgz"))}  g9-crm-kit-v0.10.0.tgz' | sha256sum -c && rm -rf g9-crm-kit && tar xzf g9-crm-kit-v0.10.0.tgz && `);
    // 0.10.10 over 0.10.9; a 0.11.x over all of them and a 0.12.x over that; without 0.10.x the highest 0.9.x (0.9.10 over
    // 0.9.0), and 0.8.x when it is all there is
    stubKit(here, "0.10.9");
    stubKit(here, "0.10.10");
    expect(run().stdout).toContain(`== 키트: ${join(here, "g9-crm-kit-v0.10.10.tgz")}`);
    // the withdrawn kits (they stop at the DB migration on the owner's VM - kit 0.12.1 review): never picked, said apart
    const WITHDRAWN = "쓰지 않는 키트(사용자 VM 에서 DB 마이그레이션이 멈추는 판 — 0.11.0 은 0.11.1, 0.12.0 은 0.12.1 로): ";
    stubKit(here, "0.11.0");
    const eleven0 = run().stdout;
    expect(eleven0).toContain(`== 키트: ${join(here, "g9-crm-kit-v0.10.10.tgz")}`);
    expect(eleven0).toContain(`${WITHDRAWN}${join(here, "g9-crm-kit-v0.11.0.tgz")}\n`);
    stubKit(here, "0.11.1");
    const eleven = run().stdout;
    expect(eleven).toContain(`== 키트: ${join(here, "g9-crm-kit-v0.11.1.tgz")}`);
    expect(eleven).toContain("프로젝트 g9auto · 키트 v0.11.1");
    stubKit(here, "0.12.0");
    const twelve0 = run().stdout;
    expect(twelve0).toContain(`== 키트: ${join(here, "g9-crm-kit-v0.11.1.tgz")}`);
    expect(twelve0).toContain(`${WITHDRAWN}${["0.11.0", "0.12.0"].map((v) => join(here, `g9-crm-kit-v${v}.tgz`)).join(", ")}\n`);
    // kit 0.12.1 (the owner's VM: 0.12.0 must not be installed there); the withdrawn ones are not among the others
    stubKit(here, "0.12.1");
    const patch = run().stdout;
    expect(patch).toContain(`== 키트: ${join(here, "g9-crm-kit-v0.12.1.tgz")}`);
    expect(patch).toContain("프로젝트 g9auto · 키트 v0.12.1");
    expect(patch).toContain(`다른 키트(쓰지 않음): ${join(here, "g9-crm-kit-v0.11.1.tgz")}, ${join(here, "g9-crm-kit-v0.10.10.tgz")}, `);
    expect(patch).toContain(`${WITHDRAWN}${["0.11.0", "0.12.0"].map((v) => join(here, `g9-crm-kit-v${v}.tgz`)).join(", ")}\n`);
    // only withdrawn kits there: it stops, naming the kit to get instead
    const alone = join(s.d, "alone");
    mkdirSync(alone);
    copyFileSync(SCRIPT, join(alone, "g9crm-install.ps1"));
    stubKit(alone, "0.12.0");
    const stopped = spawnSync(PWSH!, ["-NoProfile", "-NonInteractive", "-File", join(alone, "g9crm-install.ps1"), "-Manual"], { cwd: s.home, env: { PATH: join(s.d, "empty"), HOME: join(s.d, "user") }, encoding: "utf8", timeout: 60_000 });
    expect(stopped.status).toBe(1);
    expect(stopped.stdout + stopped.stderr).toContain("키트 0.12.0 은 쓰지 않습니다 — 사용자 VM 의 DB(웹 표가 0.8.0 전의 이름 007_web_posts · 008_web_drafts 로 적힘)에서 DB 마이그레이션이 멈춥니다. 키트 0.12.1 이상으로 하세요(cloud/README.md v0.12.1) — 그 키트를 받아 이 폴더에 두거나 -Kit <경로> 로 정하세요");
    expect(stopped.stdout).not.toContain("== 키트:");
    for (const v of ["0.12.1", "0.12.0", "0.11.1", "0.11.0", "0.10.0", "0.10.9", "0.10.10"]) rmSync(join(here, `g9-crm-kit-v${v}.tgz`));
    expect(run().stdout).toContain(`== 키트: ${join(here, "g9-crm-kit-v0.9.10.tgz")}`);
    for (const v of ["0.9.0", "0.9.10"]) rmSync(join(here, `g9-crm-kit-v${v}.tgz`));
    expect(run().stdout).toContain(`== 키트: ${join(here, "g9-crm-kit-v0.8.10.tgz")}`);
  });

  // many PowerShell runs (about 20 s alone, more when the suite runs in parallel)
  it("-Kit takes a 0.12.x, 0.11.x, 0.10.x, 0.9.x or 0.8.x kit name and refuses any other version and the withdrawn 0.11.0 · 0.12.0, before any gcloud call", () => {
    const s = setup();
    for (const v of ["0.9.0", "0.10.0", "0.11.1", "0.12.1", "0.12.2", "0.12.3", "0.12.4", "0.12.5", "0.12.6"]) {
      const r = s.run(["-Kit", stubKit(s.pc, v), "-Yes"]);
      expect([v, r.status]).toEqual([v, 0]);
      expect(r.out).toContain(`== 설치 결과: 성공 (v${v})`);
      // 0.12.1 changed no Apps Script file: its screen is still crm-0.12.0; 0.12.2's is crm-0.12.2 (the STUDIO page progress)
      if (v === "0.12.1") expect(r.out).toContain("   Apps Script 화면은 crm-0.12.0 — Code.gs · Index.html 을 다시 붙여넣고 새 버전으로 배포");
      if (v === "0.12.2") expect(r.out).toContain("   Apps Script 화면은 crm-0.12.2 — Code.gs · Index.html 을 다시 붙여넣고 새 버전으로 배포");
      if (v === "0.12.3") expect(r.out).toContain("   Apps Script 화면은 crm-0.12.3 — Code.gs · Index.html 을 다시 붙여넣고 새 버전으로 배포");
      if (v === "0.12.4") expect(r.out).toContain("   Apps Script 화면은 crm-0.12.4 — Code.gs · Index.html 을 다시 붙여넣고 새 버전으로 배포");
      if (v === "0.12.5") expect(r.out).toContain("   Apps Script 화면은 crm-0.12.5 — Code.gs · Index.html 을 다시 붙여넣고 새 버전으로 배포");
      if (v === "0.12.6") expect(r.out).toContain("   Apps Script 화면은 crm-0.12.6 — Code.gs · Index.html 을 다시 붙여넣고 새 버전으로 배포");
      if (v.startsWith("0.12.")) expect(r.out.match(/Apps Script 화면은 crm-/gu)).toHaveLength(1);
    }
    for (const v of ["0.13.0", "1.0.0", "0.7.9"]) {
      const kit = stubKit(s.pc, v);
      const bad = s.run(["-Kit", kit, "-Yes"]);
      expect([v, bad.status]).toEqual([v, 1]);
      expect(bad.out).toContain(`키트 파일 이름이 g9-crm-kit-v0.12.<번호>.tgz(또는 0.11.<번호> · 0.10.<번호> · 0.9.<번호> · 0.8.<번호>) 가 아닙니다: g9-crm-kit-v${v}.tgz`);
    }
    // kit 0.12.1 review: the kits that stop at the DB migration on the owner's VM, each with the one that replaces it
    for (const [v, instead] of [["0.11.0", "0.11.1"], ["0.12.0", "0.12.1"]]) {
      const bad = s.run(["-Kit", stubKit(s.pc, v), "-Yes"]);
      expect([v, bad.status]).toEqual([v, 1]);
      expect(bad.out).toContain(`키트 ${v} 은 쓰지 않습니다 — 사용자 VM 의 DB(웹 표가 0.8.0 전의 이름 007_web_posts · 008_web_drafts 로 적힘)에서 DB 마이그레이션이 멈춥니다. 키트 ${instead} 이상으로 하세요(cloud/README.md v0.12.1)`);
    }
    expect(s.calls().filter((c) => c.startsWith("cloud-shell"))).toHaveLength(27); // the 0.9.0, 0.10.0, 0.11.1, 0.12.1, 0.12.2, 0.12.3, 0.12.4, 0.12.5 and 0.12.6 runs only
  }, 90_000);
});
