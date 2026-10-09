"""In-memory vector graph: nodes with optional embeddings, typed edges, validation, JSONL IO.

It is the reference implementation of the schema - the builder writes into it,
the validator checks it against ``GraphSchema`` and the Neo4j loader reads it.
"""

from __future__ import annotations

import json
import math
from collections import Counter, defaultdict
from datetime import date, datetime
from pathlib import Path
from typing import Any, Callable, Iterable

import numpy as np
from pydantic import BaseModel, Field

from ..clustering import cosine_similarity
from .schema import SCHEMA, GraphSchema, PropertySpec

NodeRef = tuple[str, str]  # (label, key)


class GraphNode(BaseModel):
    label: str
    key: str
    properties: dict[str, Any] = Field(default_factory=dict)
    embedding: list[float] | None = None

    @property
    def ref(self) -> NodeRef:
        return (self.label, self.key)


class GraphEdge(BaseModel):
    type: str
    source_label: str
    source_key: str
    target_label: str
    target_key: str
    properties: dict[str, Any] = Field(default_factory=dict)

    @property
    def source(self) -> NodeRef:
        return (self.source_label, self.source_key)

    @property
    def target(self) -> NodeRef:
        return (self.target_label, self.target_key)


class ValidationReport(BaseModel):
    errors: list[str] = Field(default_factory=list)
    warnings: list[str] = Field(default_factory=list)

    @property
    def ok(self) -> bool:
        return not self.errors


class VectorGraph:
    def __init__(self, schema: GraphSchema = SCHEMA) -> None:
        self.schema = schema
        self._nodes: dict[NodeRef, GraphNode] = {}
        self.edges: list[GraphEdge] = []
        self._out: dict[NodeRef, list[int]] = defaultdict(list)
        self._in: dict[NodeRef, list[int]] = defaultdict(list)
        self.notes: list[str] = []  # references the builder had to skip

    # ------------------------------------------------------------ mutation
    def add_node(self, label: str, key: str, properties: dict[str, Any] | None = None, embedding: Iterable[float] | None = None) -> GraphNode:
        ref = (label, str(key))
        if ref in self._nodes:
            raise ValueError(f"duplicate node {label}:{key}")
        node = GraphNode(
            label=label,
            key=str(key),
            properties={k: v for k, v in (properties or {}).items() if v is not None},
            embedding=[float(x) for x in embedding] if embedding is not None else None,
        )
        self._nodes[ref] = node
        return node

    def add_edge(self, type_: str, source: NodeRef, target: NodeRef, properties: dict[str, Any] | None = None) -> GraphEdge:
        edge = GraphEdge(
            type=type_,
            source_label=source[0],
            source_key=str(source[1]),
            target_label=target[0],
            target_key=str(target[1]),
            properties={k: v for k, v in (properties or {}).items() if v is not None},
        )
        idx = len(self.edges)
        self.edges.append(edge)
        self._out[edge.source].append(idx)
        self._in[edge.target].append(idx)
        return edge

    # ------------------------------------------------------------- lookup
    def has_node(self, label: str, key: str) -> bool:
        return (label, str(key)) in self._nodes

    def node(self, label: str, key: str) -> GraphNode | None:
        return self._nodes.get((label, str(key)))

    def nodes(self, label: str | None = None) -> list[GraphNode]:
        if label is None:
            return list(self._nodes.values())
        return [n for n in self._nodes.values() if n.label == label]

    def out_edges(self, label: str, key: str, type_: str | None = None) -> list[GraphEdge]:
        return [self.edges[i] for i in self._out.get((label, str(key)), []) if type_ is None or self.edges[i].type == type_]

    def in_edges(self, label: str, key: str, type_: str | None = None) -> list[GraphEdge]:
        return [self.edges[i] for i in self._in.get((label, str(key)), []) if type_ is None or self.edges[i].type == type_]

    def edges_of(self, type_: str, source_label: str | None = None, target_label: str | None = None) -> list[GraphEdge]:
        return [
            e
            for e in self.edges
            if e.type == type_ and (source_label is None or e.source_label == source_label) and (target_label is None or e.target_label == target_label)
        ]

    def neighbors(self, label: str, key: str, type_: str, direction: str = "out") -> list[GraphNode]:
        if direction == "out":
            refs = [e.target for e in self.out_edges(label, key, type_)]
        else:
            refs = [e.source for e in self.in_edges(label, key, type_)]
        return [self._nodes[r] for r in refs if r in self._nodes]

    @property
    def space(self) -> GraphNode | None:
        spaces = self.nodes("EmbeddingSpace")
        return spaces[0] if len(spaces) == 1 else None

    @property
    def dim(self) -> int | None:
        if self.space is not None and isinstance(self.space.properties.get("dim"), int):
            return int(self.space.properties["dim"])
        first = next((n.embedding for n in self._nodes.values() if n.embedding is not None), None)
        return len(first) if first is not None else None

    # ------------------------------------------------------- vector search
    def vector_search(
        self,
        label: str,
        query: Iterable[float],
        k: int = 5,
        *,
        where: Callable[[GraphNode], bool] | None = None,
    ) -> list[tuple[GraphNode, float]]:
        """Brute-force cosine search over ``label`` nodes (raw cosine in [-1, 1])."""
        cands = [n for n in self.nodes(label) if n.embedding is not None and (where is None or where(n))]
        if not cands:
            return []
        q = np.asarray(list(query), dtype=float)
        sims = cosine_similarity(q, np.asarray([n.embedding for n in cands], dtype=float))
        order = np.argsort(-sims, kind="stable")[: max(0, k)]
        return [(cands[i], float(sims[i])) for i in order]

    # --------------------------------------------------------------- stats
    def stats(self) -> dict[str, Any]:
        return {
            "nodes": dict(Counter(n.label for n in self._nodes.values())),
            "edges": dict(Counter(f"{e.source_label}-{e.type}->{e.target_label}" for e in self.edges)),
            "embeddings": dict(Counter(n.label for n in self._nodes.values() if n.embedding is not None)),
            "n_nodes": len(self._nodes),
            "n_edges": len(self.edges),
            "dim": self.dim,
            "space_id": self.space.key if self.space is not None else None,
            "notes": len(self.notes),
        }

    # ---------------------------------------------------------- validation
    def validate(self) -> ValidationReport:
        rep = ValidationReport()
        schema = self.schema
        spaces = self.nodes("EmbeddingSpace")
        dim: int | None = None
        current_space: str | None = None
        if len(spaces) == 1:
            dim = spaces[0].properties.get("dim")
            current_space = spaces[0].key
        elif len(spaces) > 1:
            rep.errors.append(f"{len(spaces)} EmbeddingSpace nodes (expected exactly one)")
        elif any(n.embedding is not None for n in self._nodes.values()):
            rep.errors.append("embeddings present but no EmbeddingSpace node")

        stale: Counter[str] = Counter()
        for node in self._nodes.values():
            spec = schema.node(node.label)
            where = f"{node.label}:{node.key}"
            if spec is None:
                rep.errors.append(f"{where}: label not in schema")
                continue
            if node.properties.get(spec.key) != node.key:
                rep.errors.append(f"{where}: key property {spec.key!r} must equal the node key")
            _check_props(where, node.properties, spec.properties, rep)
            if spec.vector is None:
                if node.embedding is not None:
                    rep.errors.append(f"{where}: label has no vector in the schema but an embedding was given")
                continue
            if node.embedding is None:
                if spec.vector.required:
                    rep.errors.append(f"{where}: missing required {spec.vector.property}")
                continue
            emb = node.embedding
            if dim is not None and len(emb) != dim:
                rep.errors.append(f"{where}: embedding has {len(emb)} dims, EmbeddingSpace.dim is {dim}")
            if not all(math.isfinite(x) for x in emb):
                rep.errors.append(f"{where}: embedding has non-finite values")
            elif not any(x != 0.0 for x in emb):
                rep.errors.append(f"{where}: zero embedding (cosine undefined)")
            sid = node.properties.get(schema.space_property)
            if sid is None:
                rep.warnings.append(f"{where}: embedding without {schema.space_property}")
            elif current_space is not None and sid != current_space:
                stale[node.label] += 1
        for label, n in sorted(stale.items()):
            rep.warnings.append(f"{label}: {n} stale embedding(s) computed in an older EmbeddingSpace")

        out_deg: Counter[tuple[str, str, str, str]] = Counter()
        in_deg: Counter[tuple[str, str, str, str]] = Counter()
        pairs: Counter[tuple] = Counter()
        for edge in self.edges:
            where = f"{edge.source_label}:{edge.source_key}-[{edge.type}]->{edge.target_label}:{edge.target_key}"
            spec = schema.edge(edge.type, edge.source_label, edge.target_label)
            if spec is None:
                rep.errors.append(f"{where}: relationship not in schema")
                continue
            if edge.source not in self._nodes:
                rep.errors.append(f"{where}: source node missing")
            if edge.target not in self._nodes:
                rep.errors.append(f"{where}: target node missing")
            _check_props(where, edge.properties, spec.properties, rep)
            sig = (edge.type, edge.source_label, edge.target_label)
            out_deg[(*sig, edge.source_key)] += 1
            in_deg[(*sig, edge.target_key)] += 1
            mk = edge.properties.get(spec.merge_key) if spec.merge_key else None
            pairs[(*sig, edge.source_key, edge.target_key, mk)] += 1
            if spec.type == "SIMILAR_TO" and edge.source == edge.target:
                rep.errors.append(f"{where}: self loop")
        for spec in schema.edges:
            sig = (spec.type, spec.source, spec.target)
            if spec.cardinality in ("1:1", "N:1"):
                for k, n in out_deg.items():
                    if k[:3] == sig and n > 1:
                        rep.errors.append(f"{spec.signature} is {spec.cardinality} but {spec.source}:{k[3]} has {n}")
            if spec.cardinality in ("1:1", "1:N"):
                for k, n in in_deg.items():
                    if k[:3] == sig and n > 1:
                        rep.errors.append(f"{spec.signature} is {spec.cardinality} but {spec.target}:{k[3]} has {n}")
        for k, n in pairs.items():
            if n > 1:
                rep.errors.append(f"{k[1]}:{k[3]}-[{k[0]}]->{k[2]}:{k[4]}: {n} parallel edges")
        return rep

    # ---------------------------------------------------------------- IO
    def write_jsonl(self, out_dir: Path | str, *, precision: int | None = 6) -> dict[str, Path]:
        out = Path(out_dir)
        out.mkdir(parents=True, exist_ok=True)
        nodes_path, edges_path = out / "nodes.jsonl", out / "edges.jsonl"
        with nodes_path.open("w", encoding="utf-8") as fh:
            for n in self._nodes.values():
                emb = None
                if n.embedding is not None:
                    emb = [round(x, precision) for x in n.embedding] if precision is not None else list(n.embedding)
                rec = {"label": n.label, "key": n.key, "properties": _encode(n.properties), "embedding": emb}
                fh.write(json.dumps(rec, ensure_ascii=False) + "\n")
        with edges_path.open("w", encoding="utf-8") as fh:
            for e in self.edges:
                rec = {
                    "type": e.type,
                    "source": {"label": e.source_label, "key": e.source_key},
                    "target": {"label": e.target_label, "key": e.target_key},
                    "properties": _encode(e.properties),
                }
                fh.write(json.dumps(rec, ensure_ascii=False) + "\n")
        return {"nodes": nodes_path, "edges": edges_path}

    @classmethod
    def read_jsonl(cls, in_dir: Path | str, schema: GraphSchema = SCHEMA) -> "VectorGraph":
        src = Path(in_dir)
        g = cls(schema)
        for line in (src / "nodes.jsonl").read_text(encoding="utf-8").splitlines():
            if not line.strip():
                continue
            rec = json.loads(line)
            spec = schema.node(rec["label"])
            props = _decode(rec.get("properties", {}), spec.properties if spec else [])
            g.add_node(rec["label"], rec["key"], props, rec.get("embedding"))
        for line in (src / "edges.jsonl").read_text(encoding="utf-8").splitlines():
            if not line.strip():
                continue
            rec = json.loads(line)
            s, t = rec["source"], rec["target"]
            spec_e = schema.edge(rec["type"], s["label"], t["label"])
            props = _decode(rec.get("properties", {}), spec_e.properties if spec_e else [])
            g.add_edge(rec["type"], (s["label"], s["key"]), (t["label"], t["key"]), props)
        return g


# --------------------------------------------------------------------------- #
# helpers
# --------------------------------------------------------------------------- #
def _type_ok(type_: str, value: Any) -> bool:
    if type_.endswith("[]"):
        return isinstance(value, list) and all(_type_ok(type_[:-2], v) for v in value)
    if type_ == "string":
        return isinstance(value, str)
    if type_ == "integer":
        return isinstance(value, int) and not isinstance(value, bool)
    if type_ == "float":
        return isinstance(value, (int, float)) and not isinstance(value, bool) and math.isfinite(float(value))
    if type_ == "boolean":
        return isinstance(value, bool)
    if type_ == "datetime":
        return isinstance(value, datetime)
    if type_ == "date":
        return isinstance(value, date) and not isinstance(value, datetime)
    return False


def _check_props(where: str, props: dict[str, Any], specs: list[PropertySpec], rep: ValidationReport) -> None:
    by_name = {p.name: p for p in specs}
    for p in specs:
        if p.required and props.get(p.name) is None:
            rep.errors.append(f"{where}: missing required property {p.name!r}")
    for name, value in props.items():
        p = by_name.get(name)
        if p is None:
            rep.errors.append(f"{where}: property {name!r} not in schema")
        elif not _type_ok(p.type, value):
            rep.errors.append(f"{where}: property {name!r} should be {p.type}, got {type(value).__name__}")


def _encode(props: dict[str, Any]) -> dict[str, Any]:
    out: dict[str, Any] = {}
    for k, v in props.items():
        if isinstance(v, (datetime, date)):
            out[k] = v.isoformat()
        else:
            out[k] = v
    return out


def _decode(props: dict[str, Any], specs: list[PropertySpec]) -> dict[str, Any]:
    types = {p.name: p.type for p in specs}
    out: dict[str, Any] = {}
    for k, v in props.items():
        t = types.get(k)
        if v is not None and t == "datetime" and isinstance(v, str):
            out[k] = datetime.fromisoformat(v)
        elif v is not None and t == "date" and isinstance(v, str):
            out[k] = date.fromisoformat(v)
        else:
            out[k] = v
    return out


__all__ = ["GraphEdge", "GraphNode", "NodeRef", "ValidationReport", "VectorGraph"]
