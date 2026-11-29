/**
 * VECTOR GRAPH schema on v6 inputs: METHOD 1-4 as one property graph with vector
 * properties (PRD §3 R6, Q23). Vectors are v6 vectors of one encoder release
 * (`VectorRelease`, key release_id): 576 in the v6 layout, or the 256 T block for
 * query-side vectors. Pure data - renderers, Neo4j DDL / loader, the in-memory graph
 * and its validator all read it from here.
 *
 *   METHOD 1  Customer -HAS_PROFILE-> CustomerProfile -IN_CLUSTER-> CustomerCluster
 *   AUCTION   Lot -IN_CLUSTER-> VehicleCluster (v6 D node)
 *   METHOD 2  CustomerCluster -MATCHES-> VehicleCluster
 *   METHOD 3  Customer -MADE-> Inquiry -HAS_SEARCH-> Search -HIT-> VehicleCluster,
 *             Search -RANKED-> Lot, Search -PRODUCED-> Dispatch -SENT_TO-> Customer
 *   METHOD 4  Customer -GAVE-> Feedback -ABOUT-> Lot, Feedback -RESPONDS_TO-> Dispatch
 */
export const SCHEMA_VERSION = "2.1.0";
export const RELEASE_PROPERTY = "release_id";
export const SIMILARITY = "cosine";

export const METHODS = {
  METHOD_1: "METHOD 1 · PROFILING",
  AUCTION: "AUTO AUCTION ANALYSIS",
  METHOD_2: "METHOD 2 · MATCHING",
  METHOD_3: "METHOD 3 · TARGETING & SEARCHING",
  METHOD_4: "METHOD 4 · FEEDBACK LOOP",
  VECTORIZATION: "VECTORIZATION · v6 벡터 릴리스",
} as const;
export type MethodId = keyof typeof METHODS;

export type PropType = "string" | "integer" | "float" | "boolean" | "datetime" | "date" | "string[]" | "integer[]" | "float[]";
export type Cardinality = "1:1" | "N:1" | "1:N" | "N:M";

export interface PropertySpec {
  name: string;
  type: PropType;
  required: boolean;
  indexed: boolean;
  /** Updated online by METHOD 4. */
  learned: boolean;
  description: string;
}

export interface VectorSpec {
  property: string;
  index_name: string;
  dimensions: 576 | 256;
  similarity: "cosine";
  required: boolean;
  learned: boolean;
  source: string;
  description: string;
}

export interface NodeSpec {
  label: string;
  key: string;
  method: MethodId;
  description: string;
  properties: PropertySpec[];
  vectors: VectorSpec[];
}

export interface EdgeSpec {
  type: string;
  source: string;
  target: string;
  method: MethodId;
  cardinality: Cardinality;
  description: string;
  properties: PropertySpec[];
  /** Property that tells parallel edges between the same pair apart. */
  merge_key: string | null;
}

export interface QueryExample {
  name: string;
  method: MethodId;
  title: string;
  cypher: string;
  params: string[];
}

export interface GraphSchema {
  version: string;
  release_property: string;
  similarity: string;
  nodes: NodeSpec[];
  edges: EdgeSpec[];
  queries: QueryExample[];
}

const p = (name: string, type: PropType, description = "", o: { req?: boolean; idx?: boolean; learned?: boolean } = {}): PropertySpec => ({
  name,
  type,
  required: o.req ?? false,
  indexed: o.idx ?? false,
  learned: o.learned ?? false,
  description,
});
const releaseProp = (note = "") => p(RELEASE_PROPERTY, "string", "벡터가 속한 v6 벡터 릴리스(VectorRelease.release_id)" + (note ? ` — ${note}` : ""));
const v = (property: string, index_name: string, dimensions: 576 | 256, source: string, o: { required?: boolean; learned?: boolean; description?: string } = {}): VectorSpec => ({
  property,
  index_name,
  dimensions,
  similarity: "cosine",
  required: o.required ?? true,
  learned: o.learned ?? false,
  source,
  description: o.description ?? "",
});

const NODES: NodeSpec[] = [
  {
    label: "VectorRelease",
    key: "release_id",
    method: "VECTORIZATION",
    description: "모든 벡터가 속한 v6 벡터 릴리스(코드북 · 인코더 · 임베더 묶음, PRD §3 R2). 벡터 노드는 release_id 로 이어지며, 다른 릴리스의 벡터는 섞지 않습니다.",
    properties: [
      p("release_id", "string", "예 vr-6.0.0-e1", { req: true }),
      p("codebook_version", "string", "예 6.0.0", { req: true }),
      p("layout_sha256", "string", "576 배치 해시", { req: true }),
      p("space_id", "string", "규격 공간 id", { req: true }),
      p("encoder_version", "string", "예 enc-2.1.0", { req: true }),
      p("embedder_fingerprint", "string", "임베더 절의 sha256"),
      p("dim", "integer", "벡터 차원 576", { req: true }),
      p("blocks", "string[]", "블록 순서 V C O T N S", { req: true }),
      p("block_offsets", "integer[]", "블록 시작 오프셋", { req: true }),
      p("block_dims", "integer[]", "블록 차원", { req: true }),
      p("weight_profile", "string", "가중 공간에 쓴 가중치 프로필", { req: true }),
      p("weights", "float[]", "그 프로필의 블록 가중치(V C O T N S 순)", { req: true }),
      p("updated_at", "datetime"),
    ],
    vectors: [],
  },
  {
    label: "Customer",
    key: "customer_id",
    method: "METHOD_1",
    description: "CRM 고객(해외 딜러). METHOD 1 의 입력이자 METHOD 3 전송의 수신자.",
    properties: [
      p("customer_id", "string", "", { req: true }),
      p("name", "string", "", { req: true }),
      p("company", "string"),
      p("country", "string", "ISO 국가 코드", { idx: true }),
      p("channel", "string", "채널 키 = 등록된 채널 어댑터(PRD FR-1.5)", { req: true, idx: true }),
      p("language", "string", "메시지 언어", { req: true }),
      p("tier", "string", "영업 등급"),
      p("created_at", "datetime"),
    ],
    vectors: [],
  },
  {
    label: "CustomerProfile",
    key: "customer_id",
    method: "METHOD_1",
    description: "METHOD 1 결과: 문의 T · 구매 lot · 반응 lot 벡터의 블록별 가중 평균(v6 배치) + RFM + 고객 블록(cb1, 576 밖).",
    properties: [
      p("customer_id", "string", "", { req: true }),
      releaseProp(),
      p("has_history", "boolean", "", { req: true }),
      p("n_inputs", "integer", "선호 벡터를 만든 입력 수", { req: true, learned: true }),
      p("n_inquiries", "integer", "", { req: true }),
      p("n_purchases", "integer", "", { req: true, learned: true }),
      p("conversion_rate", "float", "구매 수 / 문의 수", { req: true, learned: true }),
      p("avg_budget", "float", "원화"),
      p("total_spend", "float", "", { req: true }),
      p("last_active", "datetime", "", { learned: true }),
      p("recency_score", "float", "0..1", { req: true }),
      p("frequency_score", "float", "0..1", { req: true }),
      p("monetary_score", "float", "0..1", { req: true }),
      p("engagement_score", "float", "0.4·R + 0.3·F + 0.3·M", { req: true, idx: true }),
      p("top_makes", "string[]"),
      p("top_body_types", "string[]"),
      p("top_fuels", "string[]"),
      p("customer_block", "float[]", "고객 블록 값(576 배치 밖)", { req: true }),
      p("customer_block_version", "string", "예 cb1", { req: true }),
      p("segment_label", "string", "고객 클러스터 라벨 또는 cold-start"),
    ],
    vectors: [v("embedding", "customer_profile_embedding", 576, "buildProfiles -> applyFeedback", { required: false, learned: true, description: "이력이 없으면 없음. 피드백마다 lot 방향으로 이동" })],
  },
  {
    label: "CustomerCluster",
    key: "cluster_key",
    method: "METHOD_1",
    description: "고객 profiling cluster (구면 k-means, [가중 선호 ⊕ 고객 블록]). embedding = 가중 공간 centroid.",
    properties: [
      p("cluster_key", "string", "'CC{cluster_id}' — 현재 클러스터링 안에서 유일", { req: true }),
      p("cluster_id", "integer", "", { req: true }),
      releaseProp(),
      p("name", "string", "라벨", { req: true }),
      p("size", "integer", "", { req: true }),
      p("quality", "float", "silhouette (cosine)"),
      p("avg_engagement", "float"),
      p("avg_budget", "float"),
      p("countries", "string[]"),
      p("top_makes", "string[]"),
      p("summary_json", "string", "전체 요약(JSON)"),
    ],
    vectors: [v("embedding", "customer_cluster_embedding", 576, "clusterProfiles")],
  },
  {
    label: "Lot",
    key: "lot_key",
    method: "AUCTION",
    description: "AUTO AUCTION ANALYSIS 의 v6 lot (X5). embedding = 576 lot 벡터, t_embedding = 그 T 블록(256).",
    properties: [
      p("lot_key", "string", "", { req: true }),
      releaseProp(),
      p("maker", "string", "정규화한 제조사", { req: true, idx: true }),
      p("model", "string", "정규화한 모델", { req: true }),
      p("year", "integer", "", { req: true }),
      p("mileage_km", "float"),
      p("fuel", "string", "", { idx: true }),
      p("auction_house", "string"),
      p("lot_no", "string"),
      p("auction_date", "date"),
      p("node_w", "string", "v6 W 노드"),
      p("node_d", "string", "v6 D 노드(차량 군집)", { idx: true }),
      p("node_i", "string"),
      p("node_c", "string"),
      p("price_status", "string", "낙찰가 | 실거래가 | 거래 가격 없음"),
      p("auction_result", "string", "차량 상태(PRD §3 D4), 판정 불가면 없음"),
      p("offer_price", "float", "제시 가격(원화, 그래프를 만든 시점의 가산 비율)"),
      p("status", "string", "available | reserved | sold | withdrawn", { req: true, idx: true, learned: true }),
      p("feedback_boost", "float", "lot 별 학습 가산점 [-0.5, 0.5]", { req: true, learned: true }),
    ],
    vectors: [
      v("embedding", "lot_embedding", 576, "X5 (AUTO AUCTION ANALYSIS encoder)", { required: false, description: "X5 에 벡터가 없으면 없음" }),
      v("t_embedding", "lot_t_embedding", 256, "T block of the lot vector", { required: false }),
    ],
  },
  {
    label: "VehicleCluster",
    key: "node_id",
    method: "AUCTION",
    description: "차량 군집 = v6 그래프 D 노드(모델·플랫폼). 내용 주소라 릴리스가 바뀌어도 같은 id. embedding = 멤버 lot 의 가중 공간 평균.",
    properties: [
      p("node_id", "string", "v6 D 노드 id", { req: true }),
      releaseProp(),
      p("name", "string", "라벨", { req: true }),
      p("size", "integer", "", { req: true }),
      p("year_min", "integer"),
      p("year_max", "integer"),
      p("year_median", "float"),
      p("mileage_median", "float"),
      p("offerable", "integer", "제시 가능한 멤버 수", { req: true }),
      p("offer_price_median", "float"),
      p("analyzed_at", "datetime"),
    ],
    vectors: [v("embedding", "vehicle_cluster_embedding", 576, "buildVehicleClusters")],
  },
  {
    label: "Inquiry",
    key: "inquiry_id",
    method: "METHOD_3",
    description: "고객 문의. 원문은 개인정보가 있어 그래프에 넣지 않습니다(FR-2.1).",
    properties: [
      p("inquiry_id", "string", "", { req: true }),
      p("customer_id", "string", "", { req: true }),
      p("created_at", "datetime", "", { req: true }),
      p("makes", "string[]"),
      p("models", "string[]"),
      p("year_min", "integer"),
      p("year_max", "integer"),
      p("budget_min", "float"),
      p("budget_max", "float"),
      p("currency", "string", "", { req: true }),
      p("mileage_max", "float"),
      p("fuels", "string[]"),
      p("body_types", "string[]"),
      p("quantity", "integer", "", { req: true }),
      p("destination_country", "string"),
      p("source", "string", "", { req: true }),
      p("status", "string", "new | processed | closed", { req: true, idx: true }),
    ],
    vectors: [],
  },
  {
    label: "Search",
    key: "search_id",
    method: "METHOD_3",
    description: "METHOD 3 실행 1회 (X2 → X3). t_embedding = X2 로 보낸 질의 T.",
    properties: [
      p("search_id", "string", "", { req: true }),
      p("request_id", "string", "X2 request_id", { req: true }),
      p("inquiry_id", "string", "", { req: true }),
      p("customer_id", "string", "", { req: true }),
      releaseProp("검색 당시 릴리스"),
      p("created_at", "datetime", "", { req: true }),
      p("language", "string", "", { req: true }),
      p("handoff", "string", "LANGUAGE = 영업 담당자에게"),
      p("relaxed", "boolean", "", { req: true }),
      p("n_results", "integer", "", { req: true }),
      p("n_excluded", "integer", "", { req: true }),
      p("warnings", "string[]", "버전 차이 경고 코드"),
    ],
    vectors: [v("t_embedding", "search_t_embedding", 256, "embedder sidecar (query side)", { required: false })],
  },
  {
    label: "Dispatch",
    key: "dispatch_id",
    method: "METHOD_3",
    description: "출력 정보 전송(채널·견적 통화별 하나). 사람이 CRM 에서 승인해야 outbox 에 들어갑니다(Q24). 본문은 CRM DB 에만 있고 outbox 메시지는 dispatch_id 만 싣습니다.",
    properties: [
      p("dispatch_id", "string", "", { req: true }),
      p("inquiry_id", "string"),
      p("status", "string", "pending_approval | approved | rejected (승인 전에는 보내지 않음)", { req: true }),
      p("channel", "string", "", { req: true }),
      p("currency", "string", "견적 통화: KRW(기본) · USD · EUR"),
      p("subject", "string", "", { req: true }),
      p("created_at", "datetime", "", { req: true }),
      p("n_recipients", "integer", "", { req: true }),
      p("n_lots", "integer", "", { req: true }),
    ],
    vectors: [],
  },
  {
    label: "Feedback",
    key: "event_id",
    method: "METHOD_4",
    description: "결과 이벤트. 점수가 선호 · affinity · lot boost 를 갱신합니다.",
    properties: [
      p("event_id", "string", "", { req: true }),
      p("customer_id", "string", "", { req: true }),
      p("outcome", "string", "sent | opened | replied | quoted | purchased | rejected | ignored", { req: true, idx: true }),
      p("score", "float", "유효 점수 [-1, 1]", { req: true }),
      p("lot_key", "string"),
      p("dispatch_id", "string"),
      p("inquiry_id", "string"),
      p("created_at", "datetime", "", { req: true }),
    ],
    vectors: [],
  },
];

const SIM = p("similarity", "float", "가중 점수(공통 블록)", { req: true });
const KNN = [p("similarity", "float", "가중 점수", { req: true }), p("rank", "integer", "1 = 가장 유사", { req: true })];
const e = (type: string, source: string, target: string, method: MethodId, cardinality: Cardinality, description: string, properties: PropertySpec[] = [], merge_key: string | null = null): EdgeSpec => ({
  type,
  source,
  target,
  method,
  cardinality,
  description,
  properties,
  merge_key,
});

const EDGES: EdgeSpec[] = [
  e("HAS_PROFILE", "Customer", "CustomerProfile", "METHOD_1", "1:1", "고객의 현재 프로파일"),
  e("IN_CLUSTER", "CustomerProfile", "CustomerCluster", "METHOD_1", "N:1", "프로파일이 속한 고객 profiling cluster"),
  e("PURCHASED", "Customer", "Lot", "METHOD_1", "N:M", "구매 이력(선호에 purchase_weight 로 반영)", [p("purchase_id", "string", "", { req: true }), p("price", "float", "", { req: true }), p("purchased_at", "datetime", "", { req: true })], "purchase_id"),
  e("SIMILAR_TO", "CustomerProfile", "CustomerProfile", "METHOD_1", "N:M", "프로파일 kNN(가중 점수)", [...KNN]),
  e("IN_CLUSTER", "Lot", "VehicleCluster", "AUCTION", "N:1", "lot 이 속한 D 노드", [SIM]),
  e("SIMILAR_TO", "Lot", "Lot", "AUCTION", "N:M", "lot kNN(대체 매물)", [...KNN]),
  e("MATCHES", "CustomerCluster", "VehicleCluster", "METHOD_2", "N:M", "score = cos(centroid, centroid) + λ·learned_adjustment", [
    p("base_similarity", "float", "가중 공간 centroid cosine", { req: true }),
    p("learned_adjustment", "float", "피드백 EMA [-1, 1]", { req: true, learned: true }),
    p("score", "float", "", { req: true, learned: true }),
    p("rank", "integer", "고객 클러스터 기준 순위", { req: true }),
  ]),
  e("MADE", "Customer", "Inquiry", "METHOD_3", "1:N", "고객이 보낸 문의"),
  e("HAS_SEARCH", "Inquiry", "Search", "METHOD_3", "1:N", "문의에 대한 METHOD 3 실행"),
  e("FOR_SEGMENT", "Search", "CustomerCluster", "METHOD_3", "N:1", "문의 고객의 고객 클러스터"),
  e("HIT", "Search", "VehicleCluster", "METHOD_3", "N:M", "X3 결과가 속한 D 노드", [p("rank", "integer", "", { req: true }), p("count", "integer", "그 노드의 결과 수", { req: true }), p("best_score", "float", "", { req: true })]),
  e("RANKED", "Search", "Lot", "METHOD_3", "N:M", "CRM 최종 순위(제시 가격·제약 확인 뒤)", [
    p("rank", "integer", "", { req: true }),
    p("score", "float", "X3 점수 + 선호 + affinity + boost (+ 모델 일치)", { req: true }),
    p("search_score", "float", "X3 점수", { req: true }),
    p("profile_similarity", "float", "", { req: true }),
    p("affinity_bonus", "float", "", { req: true }),
    p("boost", "float", "", { req: true }),
    p("offer_price", "float", "", { req: true }),
    p("reasons", "string[]"),
    p("relaxed", "boolean", "", { req: true }),
  ]),
  e("PRODUCED", "Search", "Dispatch", "METHOD_3", "1:N", "검색 결과로 만든 전송(채널별)"),
  e("TO_SEGMENT", "Dispatch", "CustomerCluster", "METHOD_3", "N:1", "전송 대상 고객 클러스터"),
  e("SENT_TO", "Dispatch", "Customer", "METHOD_3", "N:M", "수신 고객", [p("position", "integer", "수신자 순서", { req: true }), p("is_originator", "boolean", "", { req: true })]),
  e("OFFERS", "Dispatch", "Lot", "METHOD_3", "N:M", "전송에 담긴 lot", [p("rank", "integer", "", { req: true })]),
  e("GAVE", "Customer", "Feedback", "METHOD_4", "1:N", "피드백을 준 고객"),
  e("ABOUT", "Feedback", "Lot", "METHOD_4", "N:1", "피드백 대상 lot"),
  e("RESPONDS_TO", "Feedback", "Dispatch", "METHOD_4", "N:1", "피드백이 응답한 전송"),
  e("FOR_INQUIRY", "Feedback", "Inquiry", "METHOD_4", "N:1", "피드백이 속한 문의"),
];

const QUERIES: QueryExample[] = [
  {
    name: "segment_roster",
    method: "METHOD_1",
    title: "고객 profiling cluster 의 멤버와 프로파일",
    params: ["cluster_key"],
    cypher: `MATCH (c:Customer)-[:HAS_PROFILE]->(p:CustomerProfile)-[:IN_CLUSTER]->(cc:CustomerCluster {cluster_key: $cluster_key})
RETURN c.customer_id, c.name, c.country, p.engagement_score, p.conversion_rate
ORDER BY p.engagement_score DESC`,
  },
  {
    name: "lots_like_query",
    method: "METHOD_3",
    title: "질의 T 와 비슷한 제시 가능 lot (T 블록 벡터 인덱스)",
    params: ["query_t", "k"],
    cypher: `CALL db.index.vector.queryNodes('lot_t_embedding', $k, $query_t)
YIELD node AS lot, score
WHERE lot.status = 'available' AND lot.offer_price IS NOT NULL
RETURN lot.lot_key, lot.maker, lot.model, lot.year, lot.offer_price, score
ORDER BY score DESC`,
  },
  {
    name: "segment_best_vehicle_clusters",
    method: "METHOD_2",
    title: "고객 클러스터에 가장 잘 맞는 D 노드",
    params: ["cluster_key"],
    cypher: `MATCH (cc:CustomerCluster {cluster_key: $cluster_key})-[m:MATCHES]->(vc:VehicleCluster)
RETURN vc.node_id, vc.name, m.base_similarity, m.learned_adjustment, m.score
ORDER BY m.score DESC
LIMIT 3`,
  },
  {
    name: "segments_for_new_lot",
    method: "METHOD_2",
    title: "새 lot 을 알릴 고객 클러스터 (역방향 매칭)",
    params: ["lot_key"],
    cypher: `MATCH (l:Lot {lot_key: $lot_key})-[:IN_CLUSTER]->(vc:VehicleCluster)<-[m:MATCHES]-(cc:CustomerCluster)
RETURN cc.cluster_key, cc.name, m.score
ORDER BY m.score DESC`,
  },
  {
    name: "search_explained",
    method: "METHOD_3",
    title: "검색 1회의 순위와 사유",
    params: ["search_id"],
    cypher: `MATCH (s:Search {search_id: $search_id})-[r:RANKED]->(l:Lot)
RETURN r.rank, l.lot_key, l.maker, l.model, r.offer_price, r.search_score, r.profile_similarity, r.affinity_bonus, r.boost, r.reasons
ORDER BY r.rank`,
  },
  {
    name: "learned_affinity",
    method: "METHOD_4",
    title: "피드백으로 본 고객 클러스터 × D 노드 성과",
    params: [],
    cypher: `MATCH (c:Customer)-[:GAVE]->(f:Feedback)-[:ABOUT]->(:Lot)-[:IN_CLUSTER]->(vc:VehicleCluster)
MATCH (c)-[:HAS_PROFILE]->(:CustomerProfile)-[:IN_CLUSTER]->(cc:CustomerCluster)
RETURN cc.cluster_key, vc.node_id, count(f) AS events, avg(f.score) AS mean_score
ORDER BY mean_score DESC`,
  },
  {
    name: "dispatch_precision",
    method: "METHOD_4",
    title: "전송별 precision: 보낸 (고객, lot) 쌍 중 긍정 피드백 비율",
    params: [],
    cypher: `MATCH (d:Dispatch)-[:SENT_TO]->(c:Customer)
MATCH (d)-[:OFFERS]->(l:Lot)
OPTIONAL MATCH (c)-[:GAVE]->(f:Feedback)-[:ABOUT]->(l)
WITH d, c, l, max(f.score) AS best
RETURN d.dispatch_id, count(*) AS offered, sum(CASE WHEN best > 0 THEN 1 ELSE 0 END) AS positive`,
  },
  {
    name: "other_release_vectors",
    method: "VECTORIZATION",
    title: "현재 릴리스가 아닌 벡터 (새 릴리스로 다시 계산할 대상)",
    params: [],
    cypher: `MATCH (r:VectorRelease)
MATCH (n)
WHERE n.release_id IS NOT NULL AND n.release_id <> r.release_id
RETURN labels(n) AS labels, count(*) AS other_release`,
  },
];

export const SCHEMA: GraphSchema = { version: SCHEMA_VERSION, release_property: RELEASE_PROPERTY, similarity: SIMILARITY, nodes: NODES, edges: EDGES, queries: QUERIES };

export const nodeSpec = (schema: GraphSchema, label: string): NodeSpec | undefined => schema.nodes.find((n) => n.label === label);
export const edgeSpec = (schema: GraphSchema, type: string, source: string, target: string): EdgeSpec | undefined =>
  schema.edges.find((x) => x.type === type && x.source === source && x.target === target);
export const signature = (x: EdgeSpec): string => `(${x.source})-[:${x.type}]->(${x.target})`;

/** Everything METHOD 4 updates online, as 'Label.property' / 'TYPE.property'. */
export function learnedElements(schema: GraphSchema = SCHEMA): string[] {
  const out: string[] = [];
  for (const n of schema.nodes) {
    for (const vs of n.vectors) if (vs.learned) out.push(`${n.label}.${vs.property}`);
    for (const pr of n.properties) if (pr.learned) out.push(`${n.label}.${pr.name}`);
  }
  for (const x of schema.edges) for (const pr of x.properties) if (pr.learned) out.push(`${x.type}.${pr.name}`);
  return out;
}

/** Self-consistency problems of the schema itself (empty = OK). */
export function checkSchema(schema: GraphSchema = SCHEMA): string[] {
  const problems: string[] = [];
  const labels = schema.nodes.map((n) => n.label);
  if (new Set(labels).size !== labels.length) problems.push("duplicate node labels");
  const indexes: string[] = [];
  for (const n of schema.nodes) {
    if (!/^[A-Z][A-Za-z0-9]*$/.test(n.label)) problems.push(`${n.label}: labels must be CamelCase identifiers`);
    const bad = n.properties.filter((x) => !/^[a-z][a-z0-9_]*$/.test(x.name)).map((x) => x.name);
    if (bad.length) problems.push(`${n.label}: property names must be lower_snake_case: ${bad.join(", ")}`);
    const names = n.properties.map((x) => x.name);
    if (new Set(names).size !== names.length) problems.push(`${n.label}: duplicate property names`);
    const key = n.properties.find((x) => x.name === n.key);
    if (!key || !key.required || key.type !== "string") problems.push(`${n.label}: key ${n.key} must be a required string property`);
    for (const vs of n.vectors) {
      indexes.push(vs.index_name);
      if (names.includes(vs.property)) problems.push(`${n.label}: vector property ${vs.property} must not be declared as a scalar property`);
    }
    if (n.vectors.length && !names.includes(RELEASE_PROPERTY)) problems.push(`${n.label}: vector nodes need a ${RELEASE_PROPERTY} property`);
  }
  if (new Set(indexes).size !== indexes.length) problems.push("duplicate vector index names");
  const sigs = schema.edges.map(signature);
  if (new Set(sigs).size !== sigs.length) problems.push("duplicate (source)-[:TYPE]->(target) definitions");
  for (const x of schema.edges) {
    if (!labels.includes(x.source) || !labels.includes(x.target)) problems.push(`${signature(x)}: endpoint label not defined`);
    if (!/^[A-Z][A-Z0-9_]*$/.test(x.type)) problems.push(`${signature(x)}: relationship types must be UPPER_SNAKE_CASE`);
    if (x.merge_key && !x.properties.find((pr) => pr.name === x.merge_key && pr.required)) problems.push(`${signature(x)}: merge_key ${x.merge_key} must be a required edge property`);
  }
  for (const m of Object.keys(METHODS)) {
    if (!schema.nodes.some((n) => n.method === m) && !schema.edges.some((x) => x.method === m)) problems.push(`method ${m} has no graph element`);
  }
  return problems;
}
