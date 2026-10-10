/**
 * 발송 승인 (PRD Q24): METHOD 3 dispatch plans wait here until a person approves them.
 * Approving enqueues the claim-check outbox message; the channel adapter then sends the
 * auction-lot information (and photos, once the adapters attach them). Rejecting sends nothing.
 * Same guards as the rest of the admin screen (the caller checks the Host header; every
 * form carries the CSRF token).
 */
import type { IncomingMessage, ServerResponse } from "node:http";
import { DispatchStateError, type DispatchRow } from "../storage/repository.js";
import { ConsentWithdrawnError, type DispatchApprovals } from "../v6/approvals.js";
import { readForm, safeEqual, send } from "./http.js";
import { ADMIN_CSS, adminNav, esc, type NavLink } from "./page.js";

const MAX_FORM_BYTES = 4096;
const DONE: Readonly<Record<string, string>> = { approved: "승인했습니다 — 발송 대기열에 넣었습니다", rejected: "반려했습니다 — 보내지 않습니다" };

export interface ApprovalPaths {
  page: string;
  post: string;
  back?: { href: string; label: string };
}

export const APPROVAL_PATHS: ApprovalPaths = { page: "/approvals", post: "/approvals/decide", back: { href: "/", label: "관리 화면" } };

const list = (xs: unknown): string[] => (Array.isArray(xs) ? xs.map(String) : []);

function card(d: DispatchRow, csrf: string, post: string): string {
  const recipients = list(d.recipient_ids);
  const lots = list(d.lot_keys);
  return `<section class="card">
  <h2>${esc(String(d.subject ?? d.dispatch_id))}</h2>
  <p class="muted"><code>${esc(d.dispatch_id)}</code> · ${esc(String(d.created_at ?? "").slice(0, 16).replace("T", " "))} UTC · 채널 ${esc(String(d.channel ?? "-"))} · 견적 통화 ${esc(String(d.currency ?? "KRW"))} · 받는 사람 ${recipients.length}명 (<code>${esc(recipients.join(", "))}</code>) · 차량 ${lots.length}대</p>
  <pre>${esc(String(d.body ?? ""))}</pre>
  <p class="muted">사진: 승인한 뒤 채널 어댑터가 경매장 사진을 붙여 보낼 수 있습니다(차량번호 가림 확인). 차량: <code>${esc(lots.join(", "))}</code></p>
  <form method="post" action="${esc(post)}">
    <input type="hidden" name="csrf" value="${esc(csrf)}">
    <input type="hidden" name="dispatch_id" value="${esc(d.dispatch_id)}">
    <div class="row">
      <label>승인자 (필수)
        <input name="by" maxlength="80" required autocomplete="name">
      </label>
      <label>메모
        <input name="note" maxlength="200">
      </label>
    </div>
    <div class="row">
      <button type="submit" name="decision" value="approve">승인 — 보내기</button>
      <button type="submit" name="decision" value="reject" class="sec">반려</button>
    </div>
  </form>
</section>`;
}

export function renderApprovals(p: { pending: DispatchRow[]; decided: DispatchRow[]; csrf: string; paths: ApprovalPaths; message?: string | null; error?: string | null; nav?: readonly NavLink[] | null }): string {
  let banner = "";
  if (p.message) banner = `<p class="banner ok" role="status">${esc(p.message)}</p>`;
  if (p.error) banner = `<p class="banner err" role="alert">${esc(p.error)}</p>`;
  const decided =
    p.decided
      .map((d) => `<tr><td class="nowrap">${esc(String(d.decided_at ?? "").slice(0, 16).replace("T", " "))}</td><td><code>${esc(d.dispatch_id)}</code></td><td>${esc(d.status === "approved" ? "승인" : "반려")}</td><td>${esc(d.decided_by ?? "-")}</td><td>${esc(d.decision_note ?? "")}</td></tr>`)
      .join("\n") || '<tr><td colspan="5" class="muted">아직 없습니다</td></tr>';
  return `<!doctype html>
<html lang="ko">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>CRM 관리 — 발송 승인</title>
<style>${ADMIN_CSS}
pre { white-space:pre-wrap; background:var(--bg); border:1px solid var(--line); border-radius:8px; padding:10px; font-size:13px; }
button.sec { background:var(--bg); color:var(--text); border:1px solid var(--line); }</style>
</head>
<body>
<main>
<h1>CRM 관리 — 발송 승인</h1>
${adminNav(p.nav)}${p.paths.back ? `<p><a href="${esc(p.paths.back.href)}">← ${esc(p.paths.back.label)}</a></p>` : ""}
<p class="muted">경매 출품 차량 정보·사진은 여기서 승인한 뒤에만 고객에게 보냅니다(PRD Q24). 승인하면 발송 대기열(outbox)에 들어가고, 반려하면 보내지 않습니다.</p>
${banner}
<h2>승인 대기 ${p.pending.length}건</h2>
${p.pending.map((d) => card(d, p.csrf, p.paths.post)).join("\n") || '<p class="muted">승인을 기다리는 발송이 없습니다.</p>'}
<section class="card"><h2>최근 결정</h2>
<div class="table-wrap"><table><thead><tr><th>시각 (UTC)</th><th>발송</th><th>결정</th><th>승인자</th><th>메모</th></tr></thead><tbody>
${decided}
</tbody></table></div></section>
<p class="muted">내부 매입 검토용 — 외부 공유 금지</p>
</main>
</body>
</html>
`;
}

/** The approval routes as a handler: false when the request is not one of them. */
export function approvalRoutes(
  approvals: DispatchApprovals,
  csrf: string,
  paths: ApprovalPaths = APPROVAL_PATHS,
  nav: (current: string) => Promise<NavLink[]> = async () => [],
): (req: IncomingMessage, res: ServerResponse, url: URL) => Promise<boolean> {
  const page = async (status: number, res: ServerResponse, extra: { message?: string | null; error?: string | null } = {}) => {
    const all = await approvals.repo.listDispatches();
    const decided = all.filter((d) => d.status !== "pending_approval").sort((a, b) => String(b.decided_at).localeCompare(String(a.decided_at))).slice(0, 20);
    send(res, status, renderApprovals({ pending: all.filter((d) => d.status === "pending_approval"), decided, csrf, paths, nav: await nav(paths.page), ...extra }));
  };
  return async (req, res, url) => {
    if (req.method === "GET" && url.pathname === paths.page) {
      const done = url.searchParams.get("done") ?? "";
      await page(200, res, { message: DONE[done] ?? null });
      return true;
    }
    if (req.method === "POST" && url.pathname === paths.post) {
      const form = await readForm(req, MAX_FORM_BYTES);
      if (!form) {
        await page(400, res, { error: "잘못된 요청입니다" });
        return true;
      }
      if (!safeEqual(form.get("csrf") ?? "", csrf)) {
        await page(403, res, { error: "화면을 새로 고친 뒤 다시 시도해 주세요" });
        return true;
      }
      const id = form.get("dispatch_id") ?? "";
      const who = { by: form.get("by") ?? "", note: form.get("note") ?? "" };
      const decision = form.get("decision");
      try {
        if (decision === "approve") await approvals.approve(id, who);
        else if (decision === "reject") await approvals.reject(id, who);
        else throw new RangeError("승인 또는 반려를 고르세요");
      } catch (err) {
        if (err instanceof DispatchStateError || err instanceof RangeError || err instanceof ConsentWithdrawnError) {
          await page(400, res, { error: err instanceof RangeError && /approver/.test(err.message) ? "승인자 이름을 적어 주세요" : err.message });
          return true;
        }
        throw err;
      }
      send(res, 303, "", "text/plain; charset=utf-8", { Location: `${paths.page}?done=${decision === "approve" ? "approved" : "rejected"}` });
      return true;
    }
    return false;
  };
}
