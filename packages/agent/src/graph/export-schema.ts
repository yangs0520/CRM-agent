/** Regenerate the committed VECTOR GRAPH reference files: node dist/graph/export-schema.js <repo root> */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { referenceFiles } from "./render.js";

const root = process.argv[2] ?? ".";
for (const [rel, content] of Object.entries(referenceFiles())) {
  const path = join(root, rel);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content);
  console.log(`wrote ${rel} (${content.length.toLocaleString("en-US")} chars)`);
}
