import path from "node:path";
import fs from "node:fs";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = path.resolve(here, "../..");

export const PATHS = {
  root: ROOT,
  inputs: path.join(ROOT, "inputs"),
  outputs: path.join(ROOT, "outputs"),
  queue: path.join(ROOT, "queue"),
  todayMd: path.join(ROOT, "queue", "today.md"),
  historyJsonl: path.join(ROOT, "queue", "history.jsonl"),
};

export function ensureDirs() {
  for (const d of [PATHS.inputs, PATHS.outputs, PATHS.queue]) {
    fs.mkdirSync(d, { recursive: true });
  }
}

export function inputDir(id: string) {
  const d = path.join(PATHS.inputs, id);
  fs.mkdirSync(d, { recursive: true });
  return d;
}
