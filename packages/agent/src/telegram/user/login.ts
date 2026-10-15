/**
 * `crm tg-user-login --result-fd 3` (kit 0.10.0, spec §3.3): a new session of the company Telegram account, made on
 * the VM while `sudo g9crm cred set tg-user` runs (before the tg-user service starts). Telegram sends a login code
 * (to the account's app, else by SMS, a call or e-mail - a line says which); the operator types it at the prompt,
 * then - when 2-step verification is on - the password, which is not echoed. Prompts go to stderr; the session string
 * goes to the result descriptor only (one line), never to the terminal, a log or the database; stdout gets one line,
 * the account:
 *
 *   계정: <이름> @<username> · 사용자 ID …1234
 *
 * A wrong code or password may be typed again (three tries each). Exit 0 logged in; 1 Telegram refused or could not
 * be reached (the reason in Korean: 코드가 틀림 · 코드가 만료됨 · 비밀번호 틀림 · 너무 잦음 n초 …); 2 bad input
 * (variables, the result descriptor, no code typed - the CLI's ConfigError or this flow). Nothing is signed up: a
 * number without an account is refused. When the session cannot be handed over, it is logged out again.
 */
import { fstatSync, writeSync } from "node:fs";
import { StringDecoder } from "node:string_decoder";
import { isatty } from "node:tty";
import { ConfigError } from "../../whatsapp/config.js";
import { plain } from "../../whatsapp/onboarding.js";
import { last4, TG_USERNAME_RE, TgUserError, type TgCodeVia, type TgUserLoginApi, type TgUserMe } from "./api.js";

/** Where the code went is said on the line before (VIA); the prompt itself names every way it can come. */
export const CODE_PROMPT = "로그인 코드(Telegram 앱 · SMS · 전화 · 이메일로 온 것):";
export const PASSWORD_PROMPT = "2단계 인증 비밀번호(화면에 안 보임):";
/** Tries for the code and for the password. */
export const LOGIN_TRIES = 3;

const VIA: Readonly<Record<TgCodeVia, string>> = {
  app: "로그인 코드를 보냈습니다 — 회사 계정으로 로그인된 Telegram 앱(휴대폰 · PC)의 'Telegram' 대화에서 확인하세요",
  sms: "로그인 코드를 SMS 로 보냈습니다 — 회사 계정 번호의 휴대폰에서 확인하세요",
  call: "로그인 코드를 전화로 알려 줍니다 — 회사 계정 번호의 휴대폰을 받으세요",
  email: "로그인 코드를 계정의 로그인 이메일로 보냈습니다",
  other: "로그인 코드를 보냈습니다 — 회사 계정의 Telegram 앱에서 확인하세요",
};

/** Asks the operator; null = end of input. */
export interface Prompter {
  ask(prompt: string): Promise<string | null>;
  /** The same without echo on a terminal. */
  askHidden(prompt: string): Promise<string | null>;
}

/** Ctrl+C at a hidden prompt (raw mode: no SIGINT then). */
export class PromptInterrupted extends Error {
  override name = "PromptInterrupted";
}

/**
 * Prompts on stderr, answers from stdin. On a terminal the hidden prompt switches stdin to raw mode and echoes
 * nothing (backspace works, Ctrl+C stops); elsewhere (a pipe) lines are read as they come - nothing echoes there.
 */
export class TerminalPrompter implements Prompter {
  #buffer = "";
  #ended = false;
  /** The read waiting when the input ends (the end can come between two reads, too). */
  #onEnd: (() => void) | null = null;
  readonly #decoder = new StringDecoder("utf8");

  constructor(
    private readonly input: NodeJS.ReadStream | NodeJS.ReadableStream = process.stdin,
    private readonly output: NodeJS.WritableStream = process.stderr,
  ) {
    input.once("end", () => {
      this.#ended = true;
      const waiting = this.#onEnd;
      this.#onEnd = null;
      waiting?.();
    });
  }

  ask(prompt: string): Promise<string | null> {
    this.output.write(`${prompt} `);
    return this.#read(false);
  }

  async askHidden(prompt: string): Promise<string | null> {
    this.output.write(`${prompt} `);
    const tty = this.input as NodeJS.ReadStream;
    if (tty.isTTY !== true || typeof tty.setRawMode !== "function") return this.#read(false);
    tty.setRawMode(true);
    try {
      return await this.#read(true);
    } finally {
      tty.setRawMode(false);
      this.output.write("\n");
    }
  }

  #read(raw: boolean): Promise<string | null> {
    return new Promise<string | null>((resolve, reject) => {
      let line = "";
      const finish = (v: string | null, err?: Error) => {
        this.input.removeListener("data", onData);
        this.#onEnd = null;
        this.input.pause();
        if (err) reject(err);
        else resolve(v);
      };
      // raw mode: one character at a time - Enter ends, backspace deletes, Ctrl+C stops, Ctrl+D on an empty line ends
      const takeRaw = (): boolean => {
        while (this.#buffer.length) {
          const ch = String.fromCodePoint(this.#buffer.codePointAt(0)!);
          this.#buffer = this.#buffer.slice(ch.length);
          if (ch === "\r" || ch === "\n") {
            if (ch === "\r" && this.#buffer.startsWith("\n")) this.#buffer = this.#buffer.slice(1);
            finish(line);
            return true;
          }
          if (ch === "\u0003") {
            finish(null, new PromptInterrupted("interrupted"));
            return true;
          }
          if (ch === "\u0004") {
            if (!line) {
              finish(null);
              return true;
            }
            continue;
          }
          if (ch === "\u007f" || ch === "\b") {
            line = Array.from(line).slice(0, -1).join("");
            continue;
          }
          if (ch < " ") continue;
          line += ch;
        }
        return false;
      };
      const takeLine = (): boolean => {
        const nl = this.#buffer.indexOf("\n");
        if (nl < 0) return false;
        const got = this.#buffer.slice(0, nl).replace(/\r$/u, "");
        this.#buffer = this.#buffer.slice(nl + 1);
        finish(got);
        return true;
      };
      const take = () => (raw ? takeRaw() : takeLine());
      const onData = (chunk: Buffer | string) => {
        this.#buffer += typeof chunk === "string" ? chunk : this.#decoder.write(chunk);
        take();
      };
      const onEnd = () => {
        if (take()) return;
        // the last line without a newline still counts; nothing at all is the end of input
        const rest = this.#buffer;
        this.#buffer = "";
        finish(raw ? line || null : rest ? rest.replace(/\r$/u, "") : null);
      };
      if (take()) return;
      if (this.#ended || (this.input as { readableEnded?: boolean }).readableEnded === true) {
        onEnd();
        return;
      }
      this.#onEnd = onEnd;
      this.input.on("data", onData);
      this.input.resume();
    });
  }
}

/** "계정: G9 Motors @g9_motors · 사용자 ID …0001" - the one stdout line of login and whoami. */
export function accountLine(me: TgUserMe): string {
  const name = plain([me.first_name, me.last_name].filter(Boolean).join(" "), 80) ?? "(이름 없음)";
  const user = me.username && TG_USERNAME_RE.test(me.username) ? ` @${me.username}` : "";
  return `계정: ${name}${user} · 사용자 ID …${last4(me.user_id) ?? "?"}`;
}

/** Why Telegram refused, in Korean (no value of the request). */
export function loginReason(err: unknown): string {
  if (!(err instanceof TgUserError)) return `오류(${(err as Error)?.name || "Error"})`;
  switch (err.rpc) {
    case "PHONE_CODE_INVALID":
      return "코드가 틀림";
    case "PHONE_CODE_EXPIRED":
      return "코드가 만료됨 — 다시 실행해 새 코드를 받으세요";
    case "PHONE_CODE_EMPTY":
      return "코드가 비어 있음";
    case "PASSWORD_HASH_INVALID":
      return "비밀번호 틀림";
    case "PHONE_NUMBER_INVALID":
      return "전화번호가 틀림(TG_USER_PHONE)";
    case "PHONE_NUMBER_BANNED":
      return "이 번호는 Telegram 에서 막혔습니다";
    case "PHONE_NUMBER_UNOCCUPIED":
    case "SIGN_UP_REQUIRED":
      return "이 번호의 Telegram 계정이 없음";
    case "API_ID_INVALID":
    case "API_ID_PUBLISHED_FLOOD":
      return "api_id · api_hash 가 맞지 않음(my.telegram.org 의 회사 계정 값)";
    case "PHONE_NUMBER_FLOOD":
      return "코드 요청이 너무 잦음 — 몇 시간 뒤 다시";
    case "PHONE_PASSWORD_FLOOD":
      return "비밀번호 시도가 너무 잦음 — 몇 시간 뒤 다시";
    case "EMAIL_SETUP_REQUIRED":
      return "이 계정은 로그인 이메일을 먼저 설정해야 함(휴대폰 앱 › 설정 › 개인정보 및 보안)";
    case "AUTH_RESTART":
      return "Telegram 이 로그인을 처음부터 다시 하라고 함 — 다시 실행하세요";
    default:
      break;
  }
  if (err.kind === "FLOOD") return err.seconds !== null ? `너무 잦음 ${err.seconds}초` : "너무 잦음 — 잠시 뒤 다시";
  if (err.kind === "NETWORK") return `Telegram 에 닿지 못함(${err.message})`;
  return `Telegram 이 거절함(${err.rpc ?? err.kind})`;
}

/** The code as typed: spaces and hyphens dropped; 4-8 digits, else null. */
const cleanCode = (raw: string): string | null => {
  const code = raw.replace(/[\s-]/gu, "");
  return /^[0-9]{4,8}$/u.test(code) ? code : null;
};

/**
 * The login: code, then the password when asked, three tries each; the session goes to `handOver` (the result
 * descriptor) and the account line to stdout. The client is closed in every case.
 */
export async function runTgUserLogin(
  api: TgUserLoginApi,
  prompter: Prompter,
  io: { out: (line: string) => void; err: (line: string) => void },
  handOver: (session: string) => void,
): Promise<number> {
  try {
    let via: TgCodeVia;
    try {
      via = await api.sendCode();
    } catch (err) {
      io.err(`로그인 코드를 보내지 못했습니다: ${loginReason(err)}`);
      return 1;
    }
    io.err(VIA[via]);
    let me: TgUserMe | "password" | null = null;
    for (let i = 1; i <= LOGIN_TRIES && me === null; i += 1) {
      const left = LOGIN_TRIES - i;
      const raw = await prompter.ask(CODE_PROMPT);
      if (raw === null) {
        io.err("입력이 끝났습니다 — 그만둡니다(저장한 것 없음)");
        return 2;
      }
      const code = cleanCode(raw);
      if (code === null) {
        if (left) {
          io.err(`코드는 숫자입니다 — 다시 입력하세요(남은 ${left}번)`);
          continue;
        }
        io.err("로그인하지 못했습니다: 코드 형식이 아님");
        return 2;
      }
      try {
        me = await api.signIn(code);
      } catch (err) {
        if (err instanceof TgUserError && (err.rpc === "PHONE_CODE_INVALID" || err.rpc === "PHONE_CODE_EMPTY") && left) {
          io.err(`${loginReason(err)} — 다시 입력하세요(남은 ${left}번)`);
          continue;
        }
        io.err(`로그인하지 못했습니다: ${loginReason(err)}`);
        return 1;
      }
    }
    if (me === "password") {
      me = null;
      for (let i = 1; i <= LOGIN_TRIES && me === null; i += 1) {
        const left = LOGIN_TRIES - i;
        const password = await prompter.askHidden(PASSWORD_PROMPT);
        if (password === null) {
          io.err("입력이 끝났습니다 — 그만둡니다(저장한 것 없음)");
          return 2;
        }
        if (!password) {
          if (left) {
            io.err(`비밀번호가 비어 있습니다 — 다시 입력하세요(남은 ${left}번)`);
            continue;
          }
          io.err("로그인하지 못했습니다: 비밀번호를 입력하지 않음");
          return 2;
        }
        try {
          me = await api.checkPassword(password);
        } catch (err) {
          if (err instanceof TgUserError && err.rpc === "PASSWORD_HASH_INVALID" && left) {
            io.err(`${loginReason(err)} — 다시 입력하세요(남은 ${left}번)`);
            continue;
          }
          io.err(`로그인하지 못했습니다: ${loginReason(err)}`);
          return 1;
        }
      }
    }
    if (me === null) return 1;
    let session: string;
    try {
      session = api.session();
    } catch (err) {
      io.err(`로그인했지만 세션을 만들지 못했습니다: ${loginReason(err)}`);
      return 1;
    }
    try {
      handOver(session);
    } catch {
      io.err("세션을 넘기지 못했습니다(결과 디스크립터) — 방금 만든 세션은 로그아웃합니다");
      await api.logout().catch(() => {});
      return 1;
    }
    io.out(accountLine(me));
    return 0;
  } catch (err) {
    if (err instanceof PromptInterrupted) {
      io.err("그만뒀습니다(저장한 것 없음)");
      return 2;
    }
    throw err;
  } finally {
    await api.close();
  }
}

// ------------------------------------------------------------------ the result descriptor

/** The result fd: an integer ≥ 3, open, writable and not a terminal (the session must never reach a screen). */
export function checkTgResultFd(fd: number): void {
  if (!Number.isInteger(fd) || fd < 3) throw new ConfigError("--result-fd 는 3 이상의 정수입니다(세션을 받을 파일 디스크립터 — sudo g9crm cred set tg-user 가 붙임)");
  try {
    fstatSync(fd);
  } catch {
    throw new ConfigError(`--result-fd ${fd} 이 열려 있지 않습니다`);
  }
  try {
    writeSync(fd, Buffer.alloc(0));
  } catch {
    throw new ConfigError(`--result-fd ${fd} 에 쓸 수 없습니다`);
  }
  if (isatty(fd)) throw new ConfigError(`--result-fd ${fd} 이 터미널입니다 — 세션이 화면에 나오지 않도록 sudo g9crm cred set tg-user 로 실행하세요`);
}

/** The session and a newline to `fd`, all of it; the buffer is zeroed afterwards. */
export function writeSession(fd: number, session: string): void {
  const buf = Buffer.from(`${session}\n`, "utf8");
  try {
    let off = 0;
    while (off < buf.length) {
      const n = writeSync(fd, buf, off, buf.length - off);
      if (n <= 0) throw Object.assign(new Error("short write"), { code: "ESHORT" });
      off += n;
    }
  } finally {
    buf.fill(0);
  }
}
