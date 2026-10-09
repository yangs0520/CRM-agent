"""Human-readable renderings of the vector graph schema: Mermaid, Markdown, JSON.

``reference_files`` produces the committed reference copies under ``schema/``
and ``docs/`` (fitted on ``data/sample``); a test keeps them in sync with the
code, and ``scripts/export_graph_schema.py`` regenerates them.
"""

from __future__ import annotations

import json
from pathlib import Path

from ..models import AgentConfig
from ..storage import Workspace
from ..vectorize import FeatureSpace
from .neo4j import ddl_statements, render_ddl
from .schema import METHODS, SCHEMA, GraphSchema, NodeSpec

GROUP_ORDER = ["METHOD_1", "AUCTION", "METHOD_3", "METHOD_4", "VECTORIZATION"]


def render_mermaid(schema: GraphSchema = SCHEMA) -> str:
    lines = ["flowchart LR"]
    for method in GROUP_ORDER:
        members = [n for n in schema.nodes if n.method == method]
        if not members:
            continue
        lines.append(f'  subgraph {method}["{METHODS[method]}"]')
        for n in members:
            text = f"{n.label}<br/>key: {n.key}"
            if n.vector is not None:
                text += f"<br/>◆ {n.vector.property}"
            lines.append(f'    {n.label}["{text}"]')
        lines.append("  end")
    for e in schema.edges:
        if e.method == "METHOD_2":
            lines.append(f'  {e.source} ==>|"{e.type} · METHOD 2"| {e.target}')
        elif e.method == "METHOD_4":
            lines.append(f'  {e.source} -.->|"{e.type}"| {e.target}')
        else:
            lines.append(f'  {e.source} -->|"{e.type}"| {e.target}')
    return "\n".join(lines)


def render_schema_json(schema: GraphSchema = SCHEMA, *, dim: int | None, space_id: str | None) -> str:
    return json.dumps(schema.to_dict(dim=dim, space_id=space_id), ensure_ascii=False, indent=2) + "\n"


def _flags(p) -> str:
    out = []
    if p.required:
        out.append("필수")
    if p.indexed:
        out.append("인덱스")
    if p.learned:
        out.append("⟳ 학습")
    return ", ".join(out)


def _node_section(n: NodeSpec, dim: int) -> list[str]:
    lines = [f"### {n.label}", "", f"*{METHODS[n.method]}* · key `{n.key}`", "", n.description, ""]
    if n.vector is not None:
        v = n.vector
        need = "필수" if v.required else "선택"
        learned = " · ⟳ METHOD 4 가 갱신" if v.learned else ""
        lines += [
            f"◆ **`{v.property}`** `float[{dim}]` · {v.similarity} · index `{v.index_name}` · {need}{learned} — 계산: `{v.source}`."
            + (f" {v.description}" if v.description else ""),
            "",
        ]
    lines += ["| 속성 | 타입 | 플래그 | 설명 |", "| --- | --- | --- | --- |"]
    for p in n.properties:
        lines.append(f"| `{p.name}` | {p.type} | {_flags(p)} | {p.description} |")
    lines.append("")
    return lines


def render_markdown(schema: GraphSchema = SCHEMA, *, dim: int, space_id: str | None = None, source: str = "data/sample") -> str:
    L: list[str] = [
        f"# VECTOR GRAPH schema v{schema.version}",
        "",
        "> 자동 생성 문서입니다. 정의는 `crm_agent/graph/schema.py`, 재생성은 `python scripts/export_graph_schema.py`.",
        "",
        "METHOD 정의(PROFILING → MATCHING → TARGETING & SEARCHING → FEEDBACK LOOP)를 하나의 property graph 로 표현한 스키마입니다.",
        "고객 프로파일, 고객·차량 클러스터 centroid, 차량, 문의, 검색 query 는 모두 같은 벡터 공간(`EmbeddingSpace`)의 좌표를",
        f"`{schema.vector_property}` 속성(◆)으로 가집니다. 그래서 라벨별 {schema.similarity} 벡터 인덱스 하나로 METHOD 3 의 검색과",
        "METHOD 2 의 매칭을 그래프 순회와 함께 수행할 수 있고, METHOD 4 의 학습 결과(⟳)는 노드·관계 속성으로 남습니다.",
        "",
        "## 다이어그램",
        "",
        "```mermaid",
        render_mermaid(schema),
        "```",
        "",
        "실선은 METHOD 1·3 과 AUTO AUCTION ANALYSIS, 굵은 선은 METHOD 2 MATCHING, 점선은 METHOD 4 FEEDBACK LOOP 관계입니다.",
        "",
        "## METHOD ↔ 그래프 요소",
        "",
        "| METHOD | 노드 | 관계 |",
        "| --- | --- | --- |",
    ]
    for m, d in schema.by_method().items():
        nodes = ", ".join(f"`{x}`" for x in d["nodes"]) or "—"
        edges = "<br/>".join(f"`{x}`" for x in d["edges"]) or "—"
        L.append(f"| {METHODS[m]} | {nodes} | {edges} |")
    L += [
        "",
        "METHOD 4 FEEDBACK LOOP 가 온라인으로 갱신하는 요소(⟳): " + ", ".join(f"`{x}`" for x in schema.learned_elements()) + ".",
        "",
        "## 벡터 규칙",
        "",
        f"- 차원은 `EmbeddingSpace.dim` 입니다. 이 문서는 `{source}` 로 학습한 공간 기준으로 dim = **{dim}**"
        + (f", space_id = `{space_id}`" if space_id else "")
        + " 입니다. 어휘(브랜드·연료·차종 수)가 바뀌면 차원이 바뀌므로 벡터 인덱스를 다시 만들어야 합니다.",
        f"- 모든 벡터 노드는 `{schema.space_property}` 를 가집니다. 현재 `EmbeddingSpace.space_id` 와 다르면 stale 이며, 피드백으로 가중치가 바뀌기 전의 `Search` 가 대표적입니다.",
        "- 클러스터 키(`CC0`, `VC3` …)는 재클러스터링 때 다시 매겨집니다. 내보내기는 스냅샷이며, 현재 클러스터 생성 시각 이전의 `Search`·`Dispatch` 에는 `FOR_SEGMENT`·`HIT`·`TO_SEGMENT` 를 만들지 않습니다.",
        "- `MATCHES` 는 내보낼 때 현재 centroid 와 학습된 affinity 로 다시 계산합니다.",
        "- Neo4j 속성은 원시값과 배열만 허용하므로 dict 는 `*_json` 문자열로 저장합니다.",
        "- Neo4j 벡터 인덱스 점수와 `vector.similarity.cosine()` 은 (1 + cos) / 2 로 정규화된 값입니다. 에이전트 내부 cosine 임계값 t 는 (1 + t) / 2 로 환산하세요. 예: `broadcast_min_similarity` 0.5 → 0.75.",
        "",
        "## 벡터 인덱스",
        "",
        "| 라벨 | 속성 | 인덱스 | 유사도 | 필수 | 계산 |",
        "| --- | --- | --- | --- | --- | --- |",
    ]
    for n in schema.vector_nodes():
        v = n.vector
        assert v is not None
        L.append(f"| `{n.label}` | `{v.property}` | `{v.index_name}` | {v.similarity} | {'예' if v.required else '아니오'} | `{v.source}` |")
    L += ["", "## 노드", ""]
    for n in schema.nodes:
        L += _node_section(n, dim)
    L += [
        "## 관계",
        "",
        "| 관계 | 카디널리티 | METHOD | 속성 | 설명 |",
        "| --- | --- | --- | --- | --- |",
    ]
    for e in schema.edges:
        props = ", ".join(f"`{p.name}`{'⟳' if p.learned else ''}: {p.type}" for p in e.properties) or "—"
        if e.merge_key:
            props += f" (병렬 관계 구분 키 `{e.merge_key}`)"
        L.append(f"| `{e.signature}` | {e.cardinality} | {METHODS[e.method]} | {props} | {e.description} |")
    L += [
        "",
        "카디널리티 `N:1` 은 시작 노드당 관계 1개 이하, `1:N` 은 끝 노드당 1개 이하, `1:1` 은 둘 다를 뜻합니다. `VectorGraph.validate()` 가 검사합니다.",
        "",
        "## Neo4j DDL",
        "",
        "```cypher",
        ";\n".join(ddl_statements(schema, dim=dim)) + ";",
        "```",
        "",
        "## METHOD 별 질의 예시 (Cypher)",
        "",
    ]
    for q in schema.queries:
        params = ", ".join(f"`${p}`" for p in q.params)
        L += [f"### {METHODS[q.method]} — {q.title}", ""]
        if params:
            L += [f"파라미터: {params}", ""]
        L += ["```cypher", q.cypher, "```", ""]
    L += [
        "## 내보내기 · 검증 · 적재",
        "",
        "```bash",
        "crm-agent -w data/demo cycle                                   # 클러스터·매칭·검색 상태 만들기",
        "crm-agent -w data/demo graph validate                          # 스키마 검증 (오류 시 exit 1)",
        "crm-agent -w data/demo graph export --out data/demo/graph      # nodes.jsonl, edges.jsonl, schema.json, schema.cypher, summary.json",
        "crm-agent -w data/demo graph schema --format cypher            # 워크스페이스 차원으로 DDL 생성",
        'pip install -e ".[graph]"',
        "NEO4J_PASSWORD=... crm-agent -w data/demo graph push --uri neo4j://localhost:7687 --user neo4j --replace",
        "```",
        "",
    ]
    return "\n".join(L)


# --------------------------------------------------------------------------- #
# Reference files committed to the repository
# --------------------------------------------------------------------------- #
def reference_space(sample_dir: Path) -> FeatureSpace:
    cfg = AgentConfig()
    return FeatureSpace(text_dims=cfg.text_dims, fx_rates=cfg.fx_rates).fit(Workspace(sample_dir).load_vehicles())


def reference_files(repo_root: Path, schema: GraphSchema = SCHEMA) -> dict[Path, str]:
    root = Path(repo_root)
    space = reference_space(root / "data" / "sample")
    dim, sid = space.dim, space.fingerprint()
    return {
        root / "schema" / "vector_graph.schema.json": render_schema_json(schema, dim=dim, space_id=sid),
        root / "schema" / "vector_graph.cypher": render_ddl(schema, dim=dim, space_id=sid, source="data/sample"),
        root / "docs" / "vector_graph_schema.md": render_markdown(schema, dim=dim, space_id=sid, source="data/sample"),
    }


__all__ = ["reference_files", "reference_space", "render_markdown", "render_mermaid", "render_schema_json"]
