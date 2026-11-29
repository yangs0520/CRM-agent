/**
 * Human-readable renderings of the vector graph schema: Mermaid, Markdown, JSON. The
 * committed copies under schema/ and docs/ are regenerated with `npm run graph-schema`;
 * a test keeps them in sync with the code.
 */
import { AAA_BASELINE } from "@crm/contracts";
import { ddlStatements, renderDdl } from "./neo4j.js";
import { learnedElements, METHODS, SCHEMA, signature, type GraphSchema, type MethodId, type NodeSpec, type PropertySpec } from "./schema.js";

const GROUP_ORDER: MethodId[] = ["METHOD_1", "AUCTION", "METHOD_3", "METHOD_4", "VECTORIZATION"];

export function renderMermaid(schema: GraphSchema = SCHEMA): string {
  const lines = ["flowchart LR"];
  for (const m of GROUP_ORDER) {
    const members = schema.nodes.filter((n) => n.method === m);
    if (!members.length) continue;
    lines.push(`  subgraph ${m}["${METHODS[m]}"]`);
    for (const n of members) lines.push(`    ${n.label}["${n.label}<br/>key: ${n.key}${n.vectors.map((v) => `<br/>◆ ${v.property} [${v.dimensions}]`).join("")}"]`);
    lines.push("  end");
  }
  for (const x of schema.edges) {
    if (x.method === "METHOD_2") lines.push(`  ${x.source} ==>|"${x.type} · METHOD 2"| ${x.target}`);
    else if (x.method === "METHOD_4") lines.push(`  ${x.source} -.->|"${x.type}"| ${x.target}`);
    else lines.push(`  ${x.source} -->|"${x.type}"| ${x.target}`);
  }
  return lines.join("\n");
}

export function renderSchemaJson(schema: GraphSchema = SCHEMA): string {
  return JSON.stringify({ ...schema, methods: METHODS, baseline: AAA_BASELINE, learned_by_feedback: learnedElements(schema) }, null, 2) + "\n";
}

const flags = (pr: PropertySpec) => [pr.required && "필수", pr.indexed && "인덱스", pr.learned && "⟳ 학습"].filter(Boolean).join(", ");

function nodeSection(n: NodeSpec): string[] {
  const out = [`### ${n.label}`, "", `*${METHODS[n.method]}* · key \`${n.key}\``, "", n.description, ""];
  for (const v of n.vectors) {
    out.push(`◆ **\`${v.property}\`** \`float[${v.dimensions}]\` · ${v.similarity} · index \`${v.index_name}\` · ${v.required ? "필수" : "선택"}${v.learned ? " · ⟳ METHOD 4 가 갱신" : ""} — 계산: \`${v.source}\`.${v.description ? ` ${v.description}` : ""}`, "");
  }
  out.push("| 속성 | 타입 | 플래그 | 설명 |", "| --- | --- | --- | --- |");
  for (const pr of n.properties) out.push(`| \`${pr.name}\` | ${pr.type} | ${flags(pr)} | ${pr.description} |`);
  out.push("");
  return out;
}

export function renderMarkdown(schema: GraphSchema = SCHEMA): string {
  const byMethod = Object.keys(METHODS).map((m) => ({
    m: m as MethodId,
    nodes: schema.nodes.filter((n) => n.method === m).map((n) => `\`${n.label}\``),
    edges: schema.edges.filter((x) => x.method === m).map((x) => `\`${signature(x)}\``),
  }));
  const L: string[] = [
    `# VECTOR GRAPH schema v${schema.version}`,
    "",
    "> 자동 생성 문서입니다. 정의는 `packages/agent/src/graph/schema.ts`, 재생성은 `npm run graph-schema`.",
    "",
    "METHOD 정의(PROFILING → MATCHING → TARGETING & SEARCHING → FEEDBACK LOOP)를 v6 입력(PRD §3 R6) 위의 property graph 로 표현한 스키마입니다.",
    `벡터는 모두 한 v6 벡터 릴리스(\`VectorRelease\`, 현재 기준 \`${AAA_BASELINE.release_id}\` = 코드북 ${AAA_BASELINE.codebook.version} · 인코더 ${AAA_BASELINE.encoder_version})에 속하며,`,
    "576 차원(v6 배치 V·C·O·T·N·S) 또는 질의 쪽 256 차원(T 블록)입니다. 차량 군집은 v6 D 노드이고, METHOD 4 의 학습 결과(⟳)는 노드·관계 속성으로 남습니다.",
    "",
    "## 다이어그램",
    "",
    "```mermaid",
    renderMermaid(schema),
    "```",
    "",
    "실선은 METHOD 1·3 과 AUTO AUCTION ANALYSIS, 굵은 선은 METHOD 2 MATCHING, 점선은 METHOD 4 FEEDBACK LOOP 관계입니다.",
    "",
    "## METHOD ↔ 그래프 요소",
    "",
    "| METHOD | 노드 | 관계 |",
    "| --- | --- | --- |",
    ...byMethod.map((x) => `| ${METHODS[x.m]} | ${x.nodes.join(", ") || "—"} | ${x.edges.join("<br/>") || "—"} |`),
    "",
    `METHOD 4 FEEDBACK LOOP 가 온라인으로 갱신하는 요소(⟳): ${learnedElements(schema).map((x) => `\`${x}\``).join(", ")}.`,
    "",
    "## 벡터 규칙",
    "",
    `- 모든 벡터 노드는 \`${schema.release_property}\` 를 가지며, 그래프 안에서는 \`VectorRelease\` 하나의 릴리스만 허용합니다. 다른 릴리스의 벡터가 있으면 \`validate()\` 가 오류로 막습니다(PRD §3 R4 — 릴리스를 섞지 않음).`,
    "- 576 벡터는 블록별로 길이가 다르므로, 에이전트 안의 유사도는 공통 블록에 대한 가중 점수 Σw²·cos ÷ Σw² 입니다. Neo4j 벡터 인덱스는 전체 cosine 이라, 정밀한 순위는 에이전트에서 다시 계산하세요.",
    "- T 블록 검색은 256 차원 인덱스(`lot_t_embedding` · `search_t_embedding`)로 합니다 — AUTO AUCTION ANALYSIS 의 `buyer_text` 프로필과 같은 기준입니다.",
    "- 클러스터 키(`CC0` …)는 재클러스터링 때 다시 매겨지지만, 차량 군집 `node_id` 는 v6 D 노드의 내용 주소라 그대로입니다.",
    "- 문의 원문과 연락처는 개인정보라 그래프에 넣지 않습니다(PRD FR-2.1).",
    "- Neo4j 벡터 인덱스 점수와 `vector.similarity.cosine()` 은 (1 + cos) / 2 로 정규화된 값입니다. 에이전트의 cosine 임계값 t 는 (1 + t) / 2 로 환산하세요.",
    "",
    "## 벡터 인덱스",
    "",
    "| 라벨 | 속성 | 인덱스 | 차원 | 유사도 | 필수 | 계산 |",
    "| --- | --- | --- | --- | --- | --- | --- |",
    ...schema.nodes.flatMap((n) => n.vectors.map((v) => `| \`${n.label}\` | \`${v.property}\` | \`${v.index_name}\` | ${v.dimensions} | ${v.similarity} | ${v.required ? "예" : "아니오"} | \`${v.source}\` |`)),
    "",
    "## 노드",
    "",
    ...schema.nodes.flatMap(nodeSection),
    "## 관계",
    "",
    "| 관계 | 카디널리티 | METHOD | 속성 | 설명 |",
    "| --- | --- | --- | --- | --- |",
    ...schema.edges.map((x) => {
      let props = x.properties.map((pr) => `\`${pr.name}\`${pr.learned ? "⟳" : ""}: ${pr.type}`).join(", ") || "—";
      if (x.merge_key) props += ` (병렬 관계 구분 키 \`${x.merge_key}\`)`;
      return `| \`${signature(x)}\` | ${x.cardinality} | ${METHODS[x.method]} | ${props} | ${x.description} |`;
    }),
    "",
    "카디널리티 `N:1` 은 시작 노드당 관계 1개 이하, `1:N` 은 끝 노드당 1개 이하, `1:1` 은 둘 다를 뜻합니다. `VectorGraph.validate()` 가 검사합니다.",
    "",
    "## Neo4j DDL",
    "",
    "```cypher",
    ddlStatements(schema).join(";\n") + ";",
    "```",
    "",
    "## METHOD 별 질의 예시 (Cypher)",
    "",
  ];
  for (const q of schema.queries) {
    L.push(`### ${METHODS[q.method]} — ${q.title}`, "");
    if (q.params.length) L.push(`파라미터: ${q.params.map((x) => `\`$${x}\``).join(", ")}`, "");
    L.push("```cypher", q.cypher, "```", "");
  }
  L.push(
    "## 만들기 · 검증 · 적재",
    "",
    "그래프는 `CRMAgent.graph()` 가 PostgreSQL 의 CRM 기록, 에이전트 상태, X5 의 lot 벡터로 만듭니다(`buildVectorGraph`).",
    "`validate()` 로 스키마를 검사하고, `writeJsonl()` 로 내보내거나 `pushToNeo4j()`(선택 의존성 `neo4j-driver`)로 적재합니다.",
    "",
  );
  return L.join("\n");
}

/** Committed reference copies (paths relative to the repository root). */
export function referenceFiles(schema: GraphSchema = SCHEMA): Record<string, string> {
  return {
    "schema/vector_graph.schema.json": renderSchemaJson(schema),
    "schema/vector_graph.cypher": renderDdl(schema, AAA_BASELINE),
    "docs/vector_graph_schema.md": renderMarkdown(schema),
  };
}
