"""VECTOR GRAPH schema: the METHOD definitions as one property graph with vector properties.

Every vector-bearing node stores coordinates of the shared FeatureSpace
(``EmbeddingSpace``) in its ``embedding`` property, so one cosine vector index
per label serves vector search for every METHOD while relationships carry the
pipeline itself:

    METHOD 1 PROFILING             Customer -HAS_PROFILE-> CustomerProfile -IN_CLUSTER-> CustomerCluster
    AUTO AUCTION ANALYSIS          Vehicle -IN_CLUSTER-> VehicleCluster
    METHOD 2 MATCHING              CustomerCluster -MATCHES-> VehicleCluster
    METHOD 3 TARGETING&SEARCHING   Customer -MADE-> Inquiry -HAS_SEARCH-> Search -HIT-> VehicleCluster
                                   Search -RANKED-> Vehicle, Search -PRODUCED-> Dispatch -SENT_TO-> Customer
    METHOD 4 FEEDBACK LOOP         Customer -GAVE-> Feedback -ABOUT-> Vehicle, Feedback -RESPONDS_TO-> Dispatch

The schema is pure data: renderers (Mermaid / Markdown / JSON), the Neo4j DDL
and loader, the in-memory store and its validator all read it from here.
"""

from __future__ import annotations

import re
from typing import Any, Literal

from pydantic import BaseModel, Field

SCHEMA_VERSION = "1.0.0"
VECTOR_PROPERTY = "embedding"
SPACE_PROPERTY = "space_id"
SIMILARITY = "cosine"

METHODS: dict[str, str] = {
    "METHOD_1": "METHOD 1 · PROFILING",
    "AUCTION": "AUTO AUCTION ANALYSIS",
    "METHOD_2": "METHOD 2 · MATCHING",
    "METHOD_3": "METHOD 3 · TARGETING & SEARCHING",
    "METHOD_4": "METHOD 4 · FEEDBACK LOOP",
    "VECTORIZATION": "VECTORIZATION · 공유 벡터 공간",
}

PropType = Literal["string", "integer", "float", "boolean", "datetime", "date", "string[]", "integer[]", "float[]"]
Cardinality = Literal["1:1", "N:1", "1:N", "N:M"]


class PropertySpec(BaseModel):
    name: str
    type: PropType
    required: bool = False
    indexed: bool = False
    learned: bool = False  # updated online by METHOD 4 (feedback loop)
    description: str = ""


class VectorSpec(BaseModel):
    property: str = VECTOR_PROPERTY
    index_name: str
    similarity: Literal["cosine"] = SIMILARITY
    required: bool = True  # False -> the node may legitimately have no vector
    learned: bool = False  # moved online by METHOD 4
    source: str  # code path that computes it
    description: str = ""


class NodeSpec(BaseModel):
    label: str
    key: str
    method: str
    description: str
    properties: list[PropertySpec]
    vector: VectorSpec | None = None

    def prop(self, name: str) -> PropertySpec | None:
        return next((p for p in self.properties if p.name == name), None)

    @property
    def property_names(self) -> list[str]:
        return [p.name for p in self.properties]


class EdgeSpec(BaseModel):
    type: str
    source: str
    target: str
    method: str
    cardinality: Cardinality
    description: str
    properties: list[PropertySpec] = Field(default_factory=list)
    merge_key: str | None = None  # property that tells parallel edges between the same pair apart

    def prop(self, name: str) -> PropertySpec | None:
        return next((p for p in self.properties if p.name == name), None)

    @property
    def signature(self) -> str:
        return f"({self.source})-[:{self.type}]->({self.target})"


class QueryExample(BaseModel):
    name: str
    method: str
    title: str
    cypher: str
    params: list[str] = Field(default_factory=list)


class GraphSchema(BaseModel):
    version: str = SCHEMA_VERSION
    vector_property: str = VECTOR_PROPERTY
    space_property: str = SPACE_PROPERTY
    similarity: str = SIMILARITY
    nodes: list[NodeSpec]
    edges: list[EdgeSpec]
    queries: list[QueryExample] = Field(default_factory=list)

    # ------------------------------------------------------------ lookups
    def node(self, label: str) -> NodeSpec | None:
        return next((n for n in self.nodes if n.label == label), None)

    def edge(self, type_: str, source: str, target: str) -> EdgeSpec | None:
        return next((e for e in self.edges if e.type == type_ and e.source == source and e.target == target), None)

    def edges_of_type(self, type_: str) -> list[EdgeSpec]:
        return [e for e in self.edges if e.type == type_]

    @property
    def labels(self) -> list[str]:
        return [n.label for n in self.nodes]

    @property
    def edge_types(self) -> list[str]:
        seen: list[str] = []
        for e in self.edges:
            if e.type not in seen:
                seen.append(e.type)
        return seen

    def vector_nodes(self) -> list[NodeSpec]:
        return [n for n in self.nodes if n.vector is not None]

    def index_label(self, index_name: str) -> str | None:
        return next((n.label for n in self.vector_nodes() if n.vector and n.vector.index_name == index_name), None)

    def by_method(self) -> dict[str, dict[str, list[str]]]:
        out: dict[str, dict[str, list[str]]] = {m: {"nodes": [], "edges": []} for m in METHODS}
        for n in self.nodes:
            out[n.method]["nodes"].append(n.label)
        for e in self.edges:
            out[e.method]["edges"].append(e.signature)
        return out

    def learned_elements(self) -> list[str]:
        """Everything METHOD 4 updates online, as 'Label.property' / 'TYPE.property'."""
        out: list[str] = []
        for n in self.nodes:
            if n.vector is not None and n.vector.learned:
                out.append(f"{n.label}.{n.vector.property}")
            out.extend(f"{n.label}.{p.name}" for p in n.properties if p.learned)
        for e in self.edges:
            out.extend(f"{e.type}.{p.name}" for p in e.properties if p.learned)
        return out

    # ------------------------------------------------------- consistency
    def check(self) -> list[str]:
        """Self-consistency problems of the schema definition itself (empty list = OK)."""
        problems: list[str] = []
        labels = self.labels
        if len(set(labels)) != len(labels):
            problems.append("duplicate node labels")
        index_names: list[str] = []
        for n in self.nodes:
            if not re.fullmatch(r"[A-Z][A-Za-z0-9]*", n.label):
                problems.append(f"{n.label}: labels must be CamelCase identifiers")
            bad = [p.name for p in n.properties if not re.fullmatch(r"[a-z][a-z0-9_]*", p.name)]
            if bad:
                problems.append(f"{n.label}: property names must be lower_snake_case: {bad}")
            if n.method not in METHODS:
                problems.append(f"{n.label}: unknown method {n.method}")
            names = n.property_names
            if len(set(names)) != len(names):
                problems.append(f"{n.label}: duplicate property names")
            key = n.prop(n.key)
            if key is None or not key.required or key.type != "string":
                problems.append(f"{n.label}: key {n.key!r} must be a required string property")
            if n.vector is not None:
                index_names.append(n.vector.index_name)
                if n.vector.property in names:
                    problems.append(f"{n.label}: vector property {n.vector.property!r} must not be declared as a scalar property")
                if n.prop(SPACE_PROPERTY) is None:
                    problems.append(f"{n.label}: vector nodes need a {SPACE_PROPERTY!r} property")
        if len(set(index_names)) != len(index_names):
            problems.append("duplicate vector index names")
        signatures = [e.signature for e in self.edges]
        if len(set(signatures)) != len(signatures):
            problems.append("duplicate (source)-[:TYPE]->(target) definitions")
        for e in self.edges:
            if e.method not in METHODS:
                problems.append(f"{e.signature}: unknown method {e.method}")
            if e.source not in labels or e.target not in labels:
                problems.append(f"{e.signature}: endpoint label not defined")
            if not re.fullmatch(r"[A-Z][A-Z0-9_]*", e.type):
                problems.append(f"{e.signature}: relationship types must be UPPER_SNAKE_CASE")
            bad = [p.name for p in e.properties if not re.fullmatch(r"[a-z][a-z0-9_]*", p.name)]
            if bad:
                problems.append(f"{e.signature}: property names must be lower_snake_case: {bad}")
            if e.merge_key is not None:
                mk = e.prop(e.merge_key)
                if mk is None or not mk.required:
                    problems.append(f"{e.signature}: merge_key {e.merge_key!r} must be a required edge property")
        for m in METHODS:
            if not any(n.method == m for n in self.nodes) and not any(e.method == m for e in self.edges):
                problems.append(f"method {m} has no graph element")
        return problems

    # ------------------------------------------------------------- export
    def to_dict(self, *, dim: int | None = None, space_id: str | None = None) -> dict[str, Any]:
        data = self.model_dump(mode="json")
        data["methods"] = dict(METHODS)
        data["embedding_space"] = {
            "property": self.vector_property,
            "space_property": self.space_property,
            "similarity": self.similarity,
            "dimensions": dim,
            "space_id": space_id,
        }
        data["learned_by_feedback"] = self.learned_elements()
        return data


# --------------------------------------------------------------------------- #
# Definition
# --------------------------------------------------------------------------- #
def _p(name: str, type_: str, description: str = "", *, req: bool = False, idx: bool = False, learned: bool = False) -> PropertySpec:
    return PropertySpec(name=name, type=type_, required=req, indexed=idx, learned=learned, description=description)  # type: ignore[arg-type]


def _space_prop(note: str = "") -> PropertySpec:
    return _p(SPACE_PROPERTY, "string", "embedding 이 계산된 EmbeddingSpace.space_id" + (f" — {note}" if note else ""))


def _cluster_common(prefix: str) -> list[PropertySpec]:
    return [
        _p("cluster_key", "string", f"'{prefix}{{cluster_id}}' — 현재 클러스터링 내에서 유일", req=True),
        _p("cluster_id", "integer", "클러스터 번호 (재클러스터링 시 다시 매김)", req=True),
        _p("name", "string", "사람이 읽는 라벨", req=True),
        _space_prop(),
        _p("size", "integer", "멤버 수", req=True),
        _p("quality", "float", "클러스터 집합의 silhouette (cosine)"),
        _p("created_at", "datetime", "클러스터링 실행 시각 (generation)", req=True),
    ]


NODES: list[NodeSpec] = [
    # ---------------------------------------------------------------- shared
    NodeSpec(
        label="EmbeddingSpace",
        key="space_id",
        method="VECTORIZATION",
        description="차량·문의·프로파일·클러스터·검색 벡터가 공유하는 좌표계(FeatureSpace). 모든 ◆embedding 은 이 공간의 좌표이고 노드의 space_id 로 연결됩니다.",
        properties=[
            _p("space_id", "string", "FeatureSpace.fingerprint(): 레이아웃·어휘·통계·가중치 해시", req=True),
            _p("dim", "integer", "벡터 차원 = vector index 의 vector.dimensions", req=True),
            _p("groups", "string[]", "feature group 순서", req=True),
            _p("group_start", "integer[]", "group 별 시작 오프셋", req=True),
            _p("group_end", "integer[]", "group 별 끝 오프셋 (exclusive)", req=True),
            _p("weights", "float[]", "group 가중치", req=True, learned=True),
            _p("base_currency", "string", "가격 차원의 기준 통화", req=True),
            _p("text_dims", "integer", "텍스트 해싱 차원 수", req=True),
            _p("vocab_json", "string", "범주형 어휘 (JSON)", req=True),
            _p("numeric_stats_json", "string", "수치형 scaling 통계 p5/median/p95 (JSON)", req=True),
            _p("updated_at", "datetime", "에이전트 상태 갱신 시각"),
        ],
    ),
    # -------------------------------------------------------------- METHOD 1
    NodeSpec(
        label="Customer",
        key="customer_id",
        method="METHOD_1",
        description="CRM 고객(해외 딜러). METHOD 1 의 입력이자 METHOD 3 DISPATCH 의 수신자.",
        properties=[
            _p("customer_id", "string", req=True),
            _p("name", "string", req=True),
            _p("company", "string"),
            _p("country", "string", "ISO 국가 코드", idx=True),
            _p("email", "string"),
            _p("phone", "string"),
            _p("channel", "string", "선호 발송 채널 (email, whatsapp …)", req=True),
            _p("language", "string", "메시지 언어 (ko, en …)", req=True),
            _p("tier", "string", "영업 등급"),
            _p("created_at", "datetime"),
            _p("notes", "string"),
        ],
    ),
    NodeSpec(
        label="CustomerProfile",
        key="customer_id",
        method="METHOD_1",
        description="METHOD 1 PROFILING 결과: 문의·구매·피드백 벡터의 최근성 가중 평균 + RFM 지표.",
        vector=VectorSpec(
            index_name="customer_profile_embedding",
            source="ProfilingEngine.build_profiles → FeedbackLoop.apply",
            required=False,
            learned=True,
            description="이력이 없는 cold-start 고객은 embedding 이 없습니다. 피드백마다 차량 방향으로 이동합니다.",
        ),
        properties=[
            _p("customer_id", "string", req=True),
            _space_prop(),
            _p("has_history", "boolean", "문의·구매·피드백 이력 존재 여부", req=True),
            _p("n_inquiries", "integer", req=True),
            _p("n_purchases", "integer", req=True, learned=True),
            _p("conversion_rate", "float", "구매 수 / 문의 수", req=True, learned=True),
            _p("avg_budget", "float"),
            _p("total_spend", "float", req=True, learned=True),
            _p("last_active", "datetime", learned=True),
            _p("recency_score", "float", "0..1", req=True),
            _p("frequency_score", "float", "0..1", req=True),
            _p("monetary_score", "float", "0..1", req=True),
            _p("engagement_score", "float", "0.4·R + 0.3·F + 0.3·M", req=True, idx=True),
            _p("top_makes", "string[]"),
            _p("top_body_types", "string[]"),
            _p("top_fuels", "string[]"),
            _p("country", "string"),
            _p("segment_label", "string", "소속 고객 클러스터 라벨 또는 cold-start"),
            _p("updated_at", "datetime"),
        ],
    ),
    NodeSpec(
        label="CustomerCluster",
        key="cluster_key",
        method="METHOD_1",
        description="고객 profiling cluster (spherical k-means). embedding = 단위 centroid.",
        vector=VectorSpec(index_name="customer_cluster_embedding", source="ProfilingEngine.cluster_profiles", description="L2 정규화된 centroid"),
        properties=_cluster_common("CC")
        + [
            _p("avg_engagement", "float"),
            _p("avg_monetary", "float"),
            _p("avg_budget", "float"),
            _p("conversion_rate", "float"),
            _p("countries", "string[]"),
            _p("top_makes", "string[]"),
            _p("top_body_types", "string[]"),
            _p("top_fuels", "string[]"),
            _p("summary_json", "string", "전체 요약 (JSON)"),
        ],
    ),
    # --------------------------------------------------- AUTO AUCTION ANALYSIS
    NodeSpec(
        label="Vehicle",
        key="vehicle_id",
        method="AUCTION",
        description="오토옥션 출품 차량(lot). embedding = VECTORIZATION(FeatureSpace.transform_vehicle).",
        vector=VectorSpec(index_name="vehicle_embedding", source="FeatureSpace.transform_vehicle"),
        properties=[
            _p("vehicle_id", "string", req=True),
            _space_prop(),
            _p("make", "string", req=True, idx=True),
            _p("model", "string", req=True),
            _p("year", "integer", req=True),
            _p("mileage_km", "float", req=True),
            _p("price", "float", "예상가/낙찰가", req=True, idx=True),
            _p("currency", "string", req=True),
            _p("fuel", "string", idx=True),
            _p("transmission", "string"),
            _p("body_type", "string", idx=True),
            _p("displacement_cc", "float"),
            _p("color", "string"),
            _p("drive", "string"),
            _p("grade", "string", "경매 평가 등급"),
            _p("auction_house", "string"),
            _p("lot_no", "string"),
            _p("auction_date", "date"),
            _p("status", "string", "available | reserved | sold | withdrawn", req=True, idx=True, learned=True),
            _p("tags", "string[]"),
            _p("feedback_boost", "float", "차량별 학습 가산점 [-0.5, 0.5]", req=True, learned=True),
        ],
    ),
    NodeSpec(
        label="VehicleCluster",
        key="cluster_key",
        method="AUCTION",
        description="AUTO AUCTION ANALYSIS 차량 cluster. embedding = 단위 centroid.",
        vector=VectorSpec(index_name="vehicle_cluster_embedding", source="AuctionAnalyzer.analyze", description="L2 정규화된 centroid"),
        properties=_cluster_common("VC")
        + [
            _p("price_median", "float"),
            _p("price_min", "float"),
            _p("price_max", "float"),
            _p("year_median", "float"),
            _p("year_min", "integer"),
            _p("year_max", "integer"),
            _p("mileage_mean", "float"),
            _p("top_makes", "string[]"),
            _p("top_models", "string[]"),
            _p("top_body_types", "string[]"),
            _p("top_fuels", "string[]"),
            _p("auction_houses", "string[]"),
            _p("summary_json", "string", "전체 요약 (JSON)"),
        ],
    ),
    # -------------------------------------------------------------- METHOD 3
    NodeSpec(
        label="Inquiry",
        key="inquiry_id",
        method="METHOD_3",
        description="고객 INQUIRY 입력 정보. embedding = VECTORIZATION(FeatureSpace.transform_inquiry).",
        vector=VectorSpec(
            index_name="inquiry_embedding",
            source="FeatureSpace.transform_inquiry",
            required=False,
            description="조건이 하나도 없는 문의는 embedding 이 없습니다.",
        ),
        properties=[
            _p("inquiry_id", "string", req=True),
            _p("customer_id", "string", req=True),
            _space_prop(),
            _p("created_at", "datetime", req=True),
            _p("makes", "string[]"),
            _p("models", "string[]"),
            _p("year_min", "integer"),
            _p("year_max", "integer"),
            _p("budget_min", "float"),
            _p("budget_max", "float"),
            _p("currency", "string", req=True),
            _p("mileage_max", "float"),
            _p("fuels", "string[]"),
            _p("transmissions", "string[]"),
            _p("body_types", "string[]"),
            _p("quantity", "integer", req=True),
            _p("destination_country", "string"),
            _p("text", "string", "원문"),
            _p("source", "string", "email | whatsapp | web | rules | llm …", req=True),
            _p("status", "string", "new | processed | closed", req=True, idx=True),
        ],
    ),
    NodeSpec(
        label="Search",
        key="search_id",
        method="METHOD_3",
        description="METHOD 3 실행 1회. embedding = 문의 벡터와 고객 프로파일을 혼합한 query 벡터.",
        vector=VectorSpec(
            index_name="search_embedding",
            source="TargetingEngine.build_query",
            required=False,
            description="검색 당시 공간의 좌표 — space_id 가 현재와 다르면 stale 입니다.",
        ),
        properties=[
            _p("search_id", "string", req=True),
            _p("inquiry_id", "string", req=True),
            _p("customer_id", "string", req=True),
            _space_prop("검색 당시 공간; 현재 EmbeddingSpace 와 다르면 stale"),
            _p("created_at", "datetime", req=True),
            _p("relaxed", "boolean", "하드 제약을 모두 만족한 차량이 없어 유사도만으로 고른 결과", req=True),
            _p("n_cluster_hits", "integer", req=True),
            _p("n_results", "integer", req=True),
        ],
    ),
    NodeSpec(
        label="Dispatch",
        key="dispatch_id",
        method="METHOD_3",
        description="출력 정보 전송: 문의 고객 + 같은 고객 profiling cluster 의 유사 멤버에게 보낸 메시지.",
        properties=[
            _p("dispatch_id", "string", req=True),
            _p("inquiry_id", "string"),
            _p("channel", "string", req=True),
            _p("subject", "string", req=True),
            _p("message", "string", req=True),
            _p("created_at", "datetime", req=True),
            _p("n_recipients", "integer", req=True),
            _p("n_vehicles", "integer", req=True),
        ],
    ),
    # -------------------------------------------------------------- METHOD 4
    NodeSpec(
        label="Feedback",
        key="event_id",
        method="METHOD_4",
        description="결과 이벤트. score 가 프로파일·affinity·차량 boost·가중치를 갱신합니다.",
        properties=[
            _p("event_id", "string", req=True),
            _p("customer_id", "string", req=True),
            _p("outcome", "string", "sent | opened | replied | quoted | purchased | rejected | ignored", req=True, idx=True),
            _p("score", "float", "유효 점수 [-1, 1]", req=True),
            _p("explicit_score", "float", "수동 지정 점수 (있을 때만)"),
            _p("vehicle_id", "string"),
            _p("dispatch_id", "string"),
            _p("inquiry_id", "string"),
            _p("note", "string"),
            _p("created_at", "datetime", req=True),
        ],
    ),
]

_SIM = _p("similarity", "float", "cosine(embedding, centroid)", req=True)
_KNN = [_p("similarity", "float", "cosine", req=True), _p("rank", "integer", "1 = 가장 유사", req=True)]

EDGES: list[EdgeSpec] = [
    # -------------------------------------------------------------- METHOD 1
    EdgeSpec(type="HAS_PROFILE", source="Customer", target="CustomerProfile", method="METHOD_1", cardinality="1:1", description="고객의 현재 프로파일"),
    EdgeSpec(type="IN_CLUSTER", source="CustomerProfile", target="CustomerCluster", method="METHOD_1", cardinality="N:1", description="프로파일이 속한 고객 profiling cluster", properties=[_SIM]),
    EdgeSpec(
        type="PURCHASED",
        source="Customer",
        target="Vehicle",
        method="METHOD_1",
        cardinality="N:M",
        description="구매 이력 (프로파일 벡터에 purchase_weight 로 반영)",
        merge_key="purchase_id",
        properties=[_p("purchase_id", "string", req=True), _p("price", "float", req=True), _p("purchased_at", "datetime", req=True)],
    ),
    EdgeSpec(type="SIMILAR_TO", source="CustomerProfile", target="CustomerProfile", method="METHOD_1", cardinality="N:M", description="프로파일 kNN (top-k 유사 고객)", properties=list(_KNN)),
    # --------------------------------------------------- AUTO AUCTION ANALYSIS
    EdgeSpec(type="IN_CLUSTER", source="Vehicle", target="VehicleCluster", method="AUCTION", cardinality="N:1", description="차량이 속한 차량 cluster", properties=[_SIM]),
    EdgeSpec(type="SIMILAR_TO", source="Vehicle", target="Vehicle", method="AUCTION", cardinality="N:M", description="차량 kNN (대체 매물 추천)", properties=list(_KNN)),
    # -------------------------------------------------------------- METHOD 2
    EdgeSpec(
        type="MATCHES",
        source="CustomerCluster",
        target="VehicleCluster",
        method="METHOD_2",
        cardinality="N:M",
        description="score = cos(centroid, centroid) + λ·learned_adjustment. rank 는 고객 클러스터 기준 순위",
        properties=[
            _p("base_similarity", "float", "centroid cosine", req=True),
            _p("learned_adjustment", "float", "피드백 EMA [-1, 1]", req=True, learned=True),
            _p("score", "float", req=True, learned=True),
            _p("rank", "integer", "1 = 이 고객 클러스터에 가장 잘 맞는 차량 클러스터", req=True),
        ],
    ),
    # -------------------------------------------------------------- METHOD 3
    EdgeSpec(type="MADE", source="Customer", target="Inquiry", method="METHOD_3", cardinality="1:N", description="고객이 보낸 문의"),
    EdgeSpec(type="HAS_SEARCH", source="Inquiry", target="Search", method="METHOD_3", cardinality="1:N", description="문의에 대한 TARGETING & SEARCHING 실행"),
    EdgeSpec(type="FOR_SEGMENT", source="Search", target="CustomerCluster", method="METHOD_3", cardinality="N:1", description="검색 대상 고객 profiling cluster (문의 고객의 클러스터 또는 query 최근접)"),
    EdgeSpec(
        type="HIT",
        source="Search",
        target="VehicleCluster",
        method="METHOD_3",
        cardinality="N:M",
        description="query 벡터로 검색된 차량 cluster (top_clusters)",
        properties=[
            _p("rank", "integer", req=True),
            _p("similarity", "float", "cosine(query, centroid)", req=True),
            _p("affinity_bonus", "float", "λ·learned_adjustment", req=True),
            _p("score", "float", req=True),
        ],
    ),
    EdgeSpec(
        type="RANKED",
        source="Search",
        target="Vehicle",
        method="METHOD_3",
        cardinality="N:M",
        description="클러스터 내 차량 랭킹 결과",
        properties=[
            _p("rank", "integer", req=True),
            _p("score", "float", "similarity + boost + 0.1·cluster score (+ 모델/변속기 가산)", req=True),
            _p("similarity", "float", "cosine(query, vehicle)", req=True),
            _p("boost", "float", "feedback_boost 적용값", req=True),
            _p("reasons", "string[]", "선정 사유"),
            _p("relaxed", "boolean", req=True),
        ],
    ),
    EdgeSpec(type="PRODUCED", source="Search", target="Dispatch", method="METHOD_3", cardinality="1:1", description="검색 결과로 만든 전송"),
    EdgeSpec(type="TO_SEGMENT", source="Dispatch", target="CustomerCluster", method="METHOD_3", cardinality="N:1", description="전송 대상 고객 profiling cluster"),
    EdgeSpec(
        type="SENT_TO",
        source="Dispatch",
        target="Customer",
        method="METHOD_3",
        cardinality="N:M",
        description="수신 고객",
        properties=[_p("position", "integer", "수신자 순서 (1 = 문의 고객)", req=True), _p("is_originator", "boolean", req=True)],
    ),
    EdgeSpec(type="OFFERS", source="Dispatch", target="Vehicle", method="METHOD_3", cardinality="N:M", description="전송에 포함된 차량", properties=[_p("rank", "integer", req=True)]),
    # -------------------------------------------------------------- METHOD 4
    EdgeSpec(type="GAVE", source="Customer", target="Feedback", method="METHOD_4", cardinality="1:N", description="피드백을 준 고객"),
    EdgeSpec(type="ABOUT", source="Feedback", target="Vehicle", method="METHOD_4", cardinality="N:1", description="피드백 대상 차량"),
    EdgeSpec(type="RESPONDS_TO", source="Feedback", target="Dispatch", method="METHOD_4", cardinality="N:1", description="피드백이 응답한 전송"),
    EdgeSpec(type="FOR_INQUIRY", source="Feedback", target="Inquiry", method="METHOD_4", cardinality="N:1", description="피드백이 속한 문의"),
]

QUERIES: list[QueryExample] = [
    QueryExample(
        name="segment_roster",
        method="METHOD_1",
        title="고객 profiling cluster 의 멤버와 프로파일",
        params=["cluster_key"],
        cypher="""MATCH (c:Customer)-[:HAS_PROFILE]->(p:CustomerProfile)-[:IN_CLUSTER]->(cc:CustomerCluster {cluster_key: $cluster_key})
RETURN c.customer_id, c.name, c.country, p.engagement_score, p.conversion_rate
ORDER BY p.engagement_score DESC""",
    ),
    QueryExample(
        name="nearest_segment",
        method="METHOD_1",
        title="새 프로파일 벡터에 가장 가까운 고객 클러스터 (벡터 인덱스)",
        params=["embedding"],
        cypher="""CALL db.index.vector.queryNodes('customer_cluster_embedding', 1, $embedding)
YIELD node AS cc, score
RETURN cc.cluster_key, cc.name, score""",
    ),
    QueryExample(
        name="similar_lots",
        method="AUCTION",
        title="판매 가능한 유사 차량 (SIMILAR_TO kNN)",
        params=["vehicle_id"],
        cypher="""MATCH (v:Vehicle {vehicle_id: $vehicle_id})-[s:SIMILAR_TO]->(other:Vehicle)
WHERE other.status = 'available'
RETURN other.vehicle_id, other.make, other.model, other.year, other.price, s.similarity
ORDER BY s.rank""",
    ),
    QueryExample(
        name="segment_best_vehicle_clusters",
        method="METHOD_2",
        title="고객 클러스터에 가장 잘 맞는 차량 클러스터",
        params=["cluster_key"],
        cypher="""MATCH (cc:CustomerCluster {cluster_key: $cluster_key})-[m:MATCHES]->(vc:VehicleCluster)
RETURN vc.cluster_key, vc.name, m.base_similarity, m.learned_adjustment, m.score
ORDER BY m.score DESC
LIMIT 3""",
    ),
    QueryExample(
        name="segments_for_new_lot",
        method="METHOD_2",
        title="신규 출품 차량을 알릴 고객 클러스터 (역방향 매칭)",
        params=["vehicle_id"],
        cypher="""MATCH (v:Vehicle {vehicle_id: $vehicle_id})
CALL db.index.vector.queryNodes('customer_cluster_embedding', 3, v.embedding)
YIELD node AS cc, score
RETURN cc.cluster_key, cc.name, score""",
    ),
    QueryExample(
        name="inquiry_vector_search",
        method="METHOD_3",
        title="문의 query 벡터 → 차량 cluster 검색 → 제약 조건 내 차량 랭킹",
        params=["query", "segment", "top_clusters", "affinity_lambda", "budget_max", "year_min", "mileage_max", "top_vehicles"],
        cypher="""CALL db.index.vector.queryNodes('vehicle_cluster_embedding', $top_clusters, $query)
YIELD node AS vc, score AS cluster_sim
OPTIONAL MATCH (:CustomerCluster {cluster_key: $segment})-[m:MATCHES]->(vc)
WITH vc, cluster_sim + $affinity_lambda * coalesce(m.learned_adjustment, 0.0) AS cluster_score
MATCH (v:Vehicle)-[:IN_CLUSTER]->(vc)
WHERE v.status = 'available'
  AND ($budget_max IS NULL OR v.price <= $budget_max * 1.1)
  AND ($year_min IS NULL OR v.year >= $year_min - 1)
  AND ($mileage_max IS NULL OR v.mileage_km <= $mileage_max * 1.15)
WITH v, cluster_score, vector.similarity.cosine(v.embedding, $query) AS sim
RETURN v.vehicle_id, v.make, v.model, v.year, v.price,
       sim + v.feedback_boost + 0.1 * cluster_score AS score
ORDER BY score DESC
LIMIT $top_vehicles""",
    ),
    QueryExample(
        name="dispatch_audience",
        method="METHOD_3",
        title="검색 결과를 받을 고객 profiling cluster 멤버 (query 와 유사한 순)",
        params=["search_id", "min_similarity", "max_recipients"],
        cypher="""MATCH (s:Search {search_id: $search_id})-[:FOR_SEGMENT]->(cc:CustomerCluster)
MATCH (c:Customer)-[:HAS_PROFILE]->(p:CustomerProfile)-[:IN_CLUSTER]->(cc)
WITH c, vector.similarity.cosine(p.embedding, s.embedding) AS sim
WHERE sim >= $min_similarity
RETURN c.customer_id, c.name, c.channel, sim
ORDER BY sim DESC
LIMIT $max_recipients""",
    ),
    QueryExample(
        name="learned_affinity",
        method="METHOD_4",
        title="피드백으로 본 고객 클러스터 × 차량 클러스터 성과",
        cypher="""MATCH (c:Customer)-[:GAVE]->(f:Feedback)-[:ABOUT]->(v:Vehicle)-[:IN_CLUSTER]->(vc:VehicleCluster)
MATCH (c)-[:HAS_PROFILE]->(:CustomerProfile)-[:IN_CLUSTER]->(cc:CustomerCluster)
RETURN cc.cluster_key, vc.cluster_key, count(f) AS events, avg(f.score) AS mean_score
ORDER BY mean_score DESC""",
    ),
    QueryExample(
        name="dispatch_precision",
        method="METHOD_4",
        title="전송별 precision: 보낸 (고객, 차량) 쌍 중 긍정 피드백 비율",
        cypher="""MATCH (d:Dispatch)-[:SENT_TO]->(c:Customer)
MATCH (d)-[:OFFERS]->(v:Vehicle)
OPTIONAL MATCH (c)-[:GAVE]->(f:Feedback)-[:ABOUT]->(v)
WITH d, c, v, max(f.score) AS best
RETURN d.dispatch_id, count(*) AS offered, sum(CASE WHEN best > 0 THEN 1 ELSE 0 END) AS positive""",
    ),
    QueryExample(
        name="stale_embeddings",
        method="VECTORIZATION",
        title="현재 EmbeddingSpace 와 다른 공간에서 계산된 벡터 (재계산 대상)",
        cypher="""MATCH (es:EmbeddingSpace)
MATCH (n)
WHERE n.space_id IS NOT NULL AND n.space_id <> es.space_id
RETURN labels(n) AS labels, count(*) AS stale""",
    ),
]

SCHEMA = GraphSchema(nodes=NODES, edges=EDGES, queries=QUERIES)

__all__ = [
    "Cardinality",
    "EdgeSpec",
    "GraphSchema",
    "METHODS",
    "NodeSpec",
    "PropertySpec",
    "QueryExample",
    "SCHEMA",
    "SCHEMA_VERSION",
    "SIMILARITY",
    "SPACE_PROPERTY",
    "VECTOR_PROPERTY",
    "VectorSpec",
]
