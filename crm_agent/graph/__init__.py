"""VECTOR GRAPH: the METHOD definitions as a property graph with vector properties."""

from .builder import GraphBuilder, build_vector_graph
from .neo4j import ddl_statements, load_graph, push_to_neo4j, render_ddl, upsert_statements
from .render import render_markdown, render_mermaid, render_schema_json
from .schema import METHODS, SCHEMA, SCHEMA_VERSION, EdgeSpec, GraphSchema, NodeSpec, PropertySpec, VectorSpec
from .store import GraphEdge, GraphNode, ValidationReport, VectorGraph

__all__ = [
    "EdgeSpec",
    "GraphBuilder",
    "GraphEdge",
    "GraphNode",
    "GraphSchema",
    "METHODS",
    "NodeSpec",
    "PropertySpec",
    "SCHEMA",
    "SCHEMA_VERSION",
    "ValidationReport",
    "VectorGraph",
    "VectorSpec",
    "build_vector_graph",
    "ddl_statements",
    "load_graph",
    "push_to_neo4j",
    "render_ddl",
    "render_markdown",
    "render_mermaid",
    "render_schema_json",
    "upsert_statements",
]
