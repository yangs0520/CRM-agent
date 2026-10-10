/**
 * In-memory vector graph: nodes with optional vectors, typed edges, validation against
 * the schema, JSONL IO and brute-force vector search. The builder writes into it and
 * the Neo4j loader reads it.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { edgeSpec, nodeSpec, RELEASE_PROPERTY, SCHEMA, type GraphSchema, type PropertySpec } from "./schema.js";

export type Props = Record<string, unknown>;

export interface GraphNode {
  label: string;
  key: string;
  properties: Props;
  /** vector property -> values */
  vectors: Record<string, number[]>;
}

export interface GraphEdge {
  type: string;
  source: { label: string; key: string };
  target: { label: string; key: string };
  properties: Props;
}

export interface ValidationReport {
  ok: boolean;
  errors: string[];
  warnings: string[];
}

const ref = (label: string, key: string) => `${label}\u0000${key}`;
const clean = (p: Props | undefined): Props => Object.fromEntries(Object.entries(p ?? {}).filter(([, v]) => v !== null && v !== undefined));

export class VectorGraph {
  private readonly nodeMap = new Map<string, GraphNode>();
  readonly edges: GraphEdge[] = [];
  /** References the builder had to skip. */
  readonly notes: string[] = [];

  constructor(readonly schema: GraphSchema = SCHEMA) {}

  addNode(label: string, key: string, properties: Props = {}, vectors: Record<string, ArrayLike<number> | null | undefined> = {}): GraphNode {
    const r = ref(label, key);
    if (this.nodeMap.has(r)) throw new Error(`duplicate node ${label}:${key}`);
    const vs: Record<string, number[]> = {};
    for (const [k, v] of Object.entries(vectors)) if (v) vs[k] = Array.from(v);
    const node = { label, key, properties: clean(properties), vectors: vs };
    this.nodeMap.set(r, node);
    return node;
  }

  addEdge(type: string, source: [string, string], target: [string, string], properties: Props = {}): GraphEdge {
    const edge = { type, source: { label: source[0], key: source[1] }, target: { label: target[0], key: target[1] }, properties: clean(properties) };
    this.edges.push(edge);
    return edge;
  }

  hasNode(label: string, key: string): boolean {
    return this.nodeMap.has(ref(label, key));
  }

  node(label: string, key: string): GraphNode | undefined {
    return this.nodeMap.get(ref(label, key));
  }

  nodes(label?: string): GraphNode[] {
    const all = [...this.nodeMap.values()];
    return label ? all.filter((n) => n.label === label) : all;
  }

  edgesOf(type: string, sourceLabel?: string, targetLabel?: string): GraphEdge[] {
    return this.edges.filter((x) => x.type === type && (!sourceLabel || x.source.label === sourceLabel) && (!targetLabel || x.target.label === targetLabel));
  }

  get release(): GraphNode | undefined {
    const r = this.nodes("VectorRelease");
    return r.length === 1 ? r[0] : undefined;
  }

  /** Brute-force cosine search over one vector property of a label. */
  vectorSearch(label: string, property: string, query: ArrayLike<number>, k = 5, where?: (n: GraphNode) => boolean): Array<{ node: GraphNode; similarity: number }> {
    const q = Array.from(query);
    const qn = Math.hypot(...q);
    return this.nodes(label)
      .filter((n) => n.vectors[property] && (!where || where(n)))
      .map((n) => {
        const v = n.vectors[property]!;
        let dot = 0;
        for (let i = 0; i < v.length; i++) dot += v[i]! * (q[i] ?? 0);
        const vn = Math.hypot(...v);
        return { node: n, similarity: qn && vn ? dot / (qn * vn) : 0 };
      })
      .sort((a, b) => b.similarity - a.similarity)
      .slice(0, Math.max(0, k));
  }

  stats(): Record<string, unknown> {
    const count = (xs: string[]) => xs.reduce<Record<string, number>>((m, x) => ((m[x] = (m[x] ?? 0) + 1), m), {});
    return {
      nodes: count(this.nodes().map((n) => n.label)),
      edges: count(this.edges.map((x) => `${x.source.label}-${x.type}->${x.target.label}`)),
      vectors: count(this.nodes().flatMap((n) => Object.keys(n.vectors).map((k) => `${n.label}.${k}`))),
      n_nodes: this.nodeMap.size,
      n_edges: this.edges.length,
      release_id: this.release?.key ?? null,
      notes: this.notes.length,
    };
  }

  validate(): ValidationReport {
    const errors: string[] = [];
    const warnings: string[] = [];
    const releases = this.nodes("VectorRelease");
    if (releases.length > 1) errors.push(`${releases.length} VectorRelease nodes (expected exactly one)`);
    const anyVector = this.nodes().some((n) => Object.keys(n.vectors).length);
    if (!releases.length && anyVector) errors.push("vectors present but no VectorRelease node");
    const current = releases[0]?.key;
    const otherRelease = new Map<string, number>();
    for (const n of this.nodes()) {
      const where = `${n.label}:${n.key}`;
      const spec = nodeSpec(this.schema, n.label);
      if (!spec) {
        errors.push(`${where}: label not in schema`);
        continue;
      }
      if (n.properties[spec.key] !== n.key) errors.push(`${where}: key property ${spec.key} must equal the node key`);
      checkProps(where, n.properties, spec.properties, errors);
      for (const vname of Object.keys(n.vectors)) if (!spec.vectors.some((x) => x.property === vname)) errors.push(`${where}: vector ${vname} not in schema`);
      for (const vs of spec.vectors) {
        const vec = n.vectors[vs.property];
        if (!vec) {
          if (vs.required) errors.push(`${where}: missing required ${vs.property}`);
          continue;
        }
        if (vec.length !== vs.dimensions) errors.push(`${where}: ${vs.property} has ${vec.length} dims, the index expects ${vs.dimensions}`);
        if (!vec.every(Number.isFinite)) errors.push(`${where}: ${vs.property} has non-finite values`);
        else if (!vec.some((x) => x !== 0)) errors.push(`${where}: zero ${vs.property} (cosine undefined)`);
      }
      if (spec.vectors.length && Object.keys(n.vectors).length) {
        const rid = n.properties[RELEASE_PROPERTY];
        if (rid === undefined) warnings.push(`${where}: vector without ${RELEASE_PROPERTY}`);
        else if (current && rid !== current) otherRelease.set(n.label, (otherRelease.get(n.label) ?? 0) + 1);
      }
    }
    for (const [label, n] of [...otherRelease].sort()) errors.push(`${label}: ${n} vector(s) from another release - releases are never mixed`);

    const outDeg = new Map<string, number>();
    const inDeg = new Map<string, number>();
    const pairs = new Map<string, number>();
    for (const x of this.edges) {
      const where = `${x.source.label}:${x.source.key}-[${x.type}]->${x.target.label}:${x.target.key}`;
      const spec = edgeSpec(this.schema, x.type, x.source.label, x.target.label);
      if (!spec) {
        errors.push(`${where}: relationship not in schema`);
        continue;
      }
      if (!this.hasNode(x.source.label, x.source.key)) errors.push(`${where}: source node missing`);
      if (!this.hasNode(x.target.label, x.target.key)) errors.push(`${where}: target node missing`);
      checkProps(where, x.properties, spec.properties, errors);
      const sig = `${x.type}|${x.source.label}|${x.target.label}`;
      outDeg.set(`${sig}|${x.source.key}`, (outDeg.get(`${sig}|${x.source.key}`) ?? 0) + 1);
      inDeg.set(`${sig}|${x.target.key}`, (inDeg.get(`${sig}|${x.target.key}`) ?? 0) + 1);
      const mk = spec.merge_key ? String(x.properties[spec.merge_key]) : "";
      const pk = `${sig}|${x.source.key}|${x.target.key}|${mk}`;
      pairs.set(pk, (pairs.get(pk) ?? 0) + 1);
      if (x.type === "SIMILAR_TO" && x.source.key === x.target.key && x.source.label === x.target.label) errors.push(`${where}: self loop`);
    }
    for (const spec of this.schema.edges) {
      const sig = `${spec.type}|${spec.source}|${spec.target}|`;
      if (spec.cardinality === "1:1" || spec.cardinality === "N:1") for (const [k, n] of outDeg) if (k.startsWith(sig) && n > 1) errors.push(`(${spec.source})-[:${spec.type}]->(${spec.target}) is ${spec.cardinality} but ${spec.source}:${k.slice(sig.length)} has ${n}`);
      if (spec.cardinality === "1:1" || spec.cardinality === "1:N") for (const [k, n] of inDeg) if (k.startsWith(sig) && n > 1) errors.push(`(${spec.source})-[:${spec.type}]->(${spec.target}) is ${spec.cardinality} but ${spec.target}:${k.slice(sig.length)} has ${n}`);
    }
    for (const [k, n] of pairs) if (n > 1) errors.push(`${k}: ${n} parallel edges`);
    return { ok: errors.length === 0, errors, warnings };
  }

  writeJsonl(dir: string, precision: number | null = 6): { nodes: string; edges: string } {
    mkdirSync(dir, { recursive: true });
    const round = (v: number[]) => (precision === null ? v : v.map((x) => Number(x.toFixed(precision))));
    const nodes = join(dir, "nodes.jsonl");
    const edges = join(dir, "edges.jsonl");
    writeFileSync(nodes, this.nodes().map((n) => JSON.stringify({ label: n.label, key: n.key, properties: n.properties, vectors: Object.fromEntries(Object.entries(n.vectors).map(([k, v]) => [k, round(v)])) })).join("\n") + "\n");
    writeFileSync(edges, this.edges.map((x) => JSON.stringify(x)).join("\n") + "\n");
    return { nodes, edges };
  }

  static readJsonl(dir: string, schema: GraphSchema = SCHEMA): VectorGraph {
    const g = new VectorGraph(schema);
    const lines = (f: string) => readFileSync(join(dir, f), "utf8").split("\n").filter((l) => l.trim());
    for (const l of lines("nodes.jsonl")) {
      const r = JSON.parse(l) as GraphNode;
      g.addNode(r.label, r.key, r.properties, r.vectors);
    }
    for (const l of lines("edges.jsonl")) {
      const r = JSON.parse(l) as GraphEdge;
      g.addEdge(r.type, [r.source.label, r.source.key], [r.target.label, r.target.key], r.properties);
    }
    return g;
  }
}

const ISO_DT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/;
const ISO_D = /^\d{4}-\d{2}-\d{2}$/;

function typeOk(type: string, value: unknown): boolean {
  if (type.endsWith("[]")) return Array.isArray(value) && value.every((x) => typeOk(type.slice(0, -2), x));
  switch (type) {
    case "string":
      return typeof value === "string";
    case "integer":
      return typeof value === "number" && Number.isInteger(value);
    case "float":
      return typeof value === "number" && Number.isFinite(value);
    case "boolean":
      return typeof value === "boolean";
    case "datetime":
      return typeof value === "string" && ISO_DT.test(value);
    case "date":
      return typeof value === "string" && ISO_D.test(value);
    default:
      return false;
  }
}

function checkProps(where: string, props: Props, specs: readonly PropertySpec[], errors: string[]): void {
  const byName = new Map(specs.map((s) => [s.name, s]));
  for (const s of specs) if (s.required && (props[s.name] === undefined || props[s.name] === null)) errors.push(`${where}: missing required property ${s.name}`);
  for (const [name, value] of Object.entries(props)) {
    const s = byName.get(name);
    if (!s) errors.push(`${where}: property ${name} not in schema`);
    else if (!typeOk(s.type, value)) errors.push(`${where}: property ${name} should be ${s.type}`);
  }
}
