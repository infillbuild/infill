import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, "../../..");

function defaultDataDir(): string {
  if (process.platform === "darwin") return path.join(os.homedir(), "Library", "Application Support", "Partsmith");
  return path.join(process.env.XDG_DATA_HOME ?? path.join(os.homedir(), ".local", "share"), "partsmith");
}

const port = Number(process.env.PARTSMITH_PORT ?? 7777);
const host = process.env.PARTSMITH_HOST ?? "127.0.0.1";
const dataDir = process.env.PARTSMITH_HOME ?? defaultDataDir();

export const config = {
  port,
  host,
  publicUrl: process.env.PARTSMITH_PUBLIC_URL ?? `http://localhost:${port}`,
  dataDir,
  dbPath: path.join(dataDir, "partsmith.db"),
  exportDir: path.join(dataDir, "exports"),
  repoRoot,
  workerDir: path.join(repoRoot, "worker"),
  /** The built web app. Override to test a build without touching the one a running server serves. */
  webDist: process.env.PARTSMITH_WEB_DIST ?? path.join(repoRoot, "apps", "web", "dist"),
  uv: process.env.PARTSMITH_UV ?? "uv",
  python: process.env.PARTSMITH_PYTHON ?? "3.12",
  slicerApp: process.env.PARTSMITH_SLICER ?? "BambuStudio",
  /** Optional Chrome/Chromium binary for agent renders (default: installed Google Chrome). */
  chromePath: process.env.PARTSMITH_CHROME ?? null,
  buildTimeoutMs: Number(process.env.PARTSMITH_BUILD_TIMEOUT_MS ?? 120_000),
};
