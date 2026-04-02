import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const storePath = path.resolve(__dirname, "../data/store.json");

export async function readStore() {
  const raw = await readFile(storePath, "utf-8");
  return JSON.parse(raw);
}

export async function writeStore(data) {
  await writeFile(storePath, JSON.stringify(data, null, 2), "utf-8");
}
