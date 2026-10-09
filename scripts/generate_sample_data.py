#!/usr/bin/env python3
"""Regenerate the committed sample dataset under data/sample."""

from __future__ import annotations

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from crm_agent.sample_data import write_sample  # noqa: E402

if __name__ == "__main__":
    target = Path(sys.argv[1]) if len(sys.argv) > 1 else Path(__file__).resolve().parents[1] / "data" / "sample"
    counts = write_sample(target)
    print(f"wrote sample data to {target}: {counts}")
