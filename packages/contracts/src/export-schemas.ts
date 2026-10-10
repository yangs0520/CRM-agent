/** Write every contract as JSON Schema so non-TypeScript consumers can validate too: node dist/export-schemas.js <dir> */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import * as contracts from "./index.js";

const outDir = process.argv[2] ?? "schemas";
mkdirSync(outDir, { recursive: true });
let n = 0;
for (const [name, value] of Object.entries(contracts)) {
  if (value instanceof z.ZodType) {
    writeFileSync(join(outDir, `${name}.schema.json`), JSON.stringify(z.toJSONSchema(value, { io: "input", unrepresentable: "any" }), null, 2) + "\n");
    n += 1;
  }
}
console.log(`${n} schemas written to ${outDir}`);
