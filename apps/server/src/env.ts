// Settings from a `.env` file at the repository root (gitignored; `.env.example` lists the usual ones), so secrets such
// as OAuth client secrets needn't be typed into commands. Variables set in the environment win over the file. Only the
// server reads it (main.ts imports this before anything reads a setting); tests and scripts that import the app don't.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const file = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../.env");
if (fs.existsSync(file)) process.loadEnvFile(file);
