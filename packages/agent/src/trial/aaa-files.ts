/**
 * AUTO AUCTION ANALYSIS encoder outputs on disk: find the days in a folder (and its norm/) and
 * read them. Only names matching AAA_FILE_PATTERNS are opened; links are never followed.
 * Parsing and mapping live in ./aaa-parse.ts (shared with the browser trial page).
 */
import { createReadStream } from "node:fs";
import { lstat, readdir, readFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { createInterface } from "node:readline";
import { createGunzip } from "node:zlib";
import { AAA_FILE_PATTERNS, buildAaaDay, COLLECTOR_FILE, type AaaDay, type VectorFileSource } from "./aaa-parse.js";

export * from "./aaa-parse.js";

/** A lot_norm or nodes file and the codebook version in its name. */
export interface VersionedFile {
  version: string;
  path: string;
}

export interface AaaDayFiles {
  date: string;
  dir: string;
  dashboard: string;
  /** Every lot_norm / nodes file of the day; a re-encoded day has one per codebook version. */
  lotNorms: VersionedFile[];
  nodesFiles: VersionedFile[];
}

// ------------------------------------------------------------------ discovery

/** Days found in `dir` and `dir/norm`; `ignored` lists other files (collector files are never opened). */
export async function discoverAaaDays(dir: string): Promise<{ days: AaaDayFiles[]; ignored: string[] }> {
  const ignored: string[] = [];
  const found = new Map<string, { dir: string; dashboard?: string; lotNorms: VersionedFile[]; nodesFiles: VersionedFile[] }>();
  for (const folder of [dir, join(dir, "norm")]) {
    // only a real norm/ folder: a linked one is listed above as "링크 — 읽지 않음" and never followed
    if (folder !== dir && !(await lstat(folder).catch(() => null))?.isDirectory()) continue;
    let names: string[];
    try {
      names = (await readdir(folder)).sort();
    } catch {
      continue;
    }
    for (const name of names) {
      const st = await lstat(join(folder, name));
      if (st.isDirectory()) continue;
      const dash = AAA_FILE_PATTERNS.dashboard.exec(name);
      const ln = AAA_FILE_PATTERNS.lotNorm.exec(name);
      const nd = AAA_FILE_PATTERNS.nodes.exec(name);
      if (!st.isFile() || !(dash || ln || nd)) {
        ignored.push(st.isSymbolicLink() ? `${name} (링크 — 읽지 않음)` : COLLECTOR_FILE.test(name) ? `${name} (차량번호·VIN 포함 수집기 파일 — 읽지 않음)` : name);
        continue;
      }
      const date = (dash ?? ln ?? nd)![1]!;
      const day = found.get(date) ?? { dir: folder, lotNorms: [], nodesFiles: [] };
      if (day.dir !== folder) {
        ignored.push(`${name} (같은 날짜의 다른 폴더 파일 — 읽지 않음)`);
        continue;
      }
      if (dash) day.dashboard = join(folder, name);
      if (ln) day.lotNorms.push({ version: ln[2]!, path: join(folder, name) });
      if (nd) day.nodesFiles.push({ version: nd[2]!, path: join(folder, name) });
      found.set(date, day);
    }
  }
  const days: AaaDayFiles[] = [];
  for (const [date, d] of [...found.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    if (!d.dashboard) {
      ignored.push(`${date}: dashboard_${date}.json 없음 — 이 날짜는 열 수 없음`);
      continue;
    }
    days.push({ date, dir: d.dir, dashboard: d.dashboard, lotNorms: d.lotNorms, nodesFiles: d.nodesFiles });
  }
  return { days, ignored };
}

/** JSON objects of a gzipped JSONL file; unreadable lines come back as null. */
async function* gzRows(path: string): AsyncGenerator<unknown> {
  const rl = createInterface({ input: createReadStream(path).pipe(createGunzip()), crlfDelay: Infinity });
  for await (const line of rl) {
    if (!line.trim()) continue;
    try {
      yield JSON.parse(line) as unknown;
    } catch {
      yield null;
    }
  }
}


/** Load one auction day from disk. */
export async function loadAaaDay(day: AaaDayFiles): Promise<AaaDay> {
  const source = async (f: VersionedFile): Promise<VectorFileSource> => ({ version: f.version, name: basename(f.path), bytes: (await lstat(f.path)).size, rows: () => gzRows(f.path) });
  return buildAaaDay({
    date: day.date,
    dashboard: { name: basename(day.dashboard), text: await readFile(day.dashboard, "utf8") },
    lotNorms: await Promise.all(day.lotNorms.map(source)),
    nodesFiles: await Promise.all(day.nodesFiles.map(source)),
  });
}
