import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const SOURCE_URL =
  "https://expo.dev/artifacts/eas/IdVAA0yPA6sU3L1QPETDZm__eXDD-9RGluOZsn-UAHE.apk";
const OUTPUT_FILENAME = "Mati_FoodFinder.apk";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const outputPath = path.join(repoRoot, "dist", OUTPUT_FILENAME);

const response = await fetch(SOURCE_URL);
if (!response.ok) {
  throw new Error(`Could not download source APK: HTTP ${response.status}`);
}

const apkBytes = Buffer.from(await response.arrayBuffer());
await mkdir(path.dirname(outputPath), { recursive: true });
await writeFile(outputPath, apkBytes);

console.log(`Prepared ${OUTPUT_FILENAME} (${apkBytes.length} bytes) at ${outputPath}`);
