#!/usr/bin/env python3
"""Regenerate the committed VECTOR GRAPH reference files (schema/*, docs/vector_graph_schema.md)."""

from __future__ import annotations

import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from crm_agent.graph.render import reference_files  # noqa: E402

if __name__ == "__main__":
    for path, content in reference_files(ROOT).items():
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(content, encoding="utf-8")
        print(f"wrote {path.relative_to(ROOT)} ({len(content):,} chars)")
