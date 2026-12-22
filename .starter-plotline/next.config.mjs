import path from "node:path";
import { fileURLToPath } from "node:url";

// Pin the project root to this folder, so a lockfile in a parent folder (for example in your home
// folder) doesn't make Next.js guess a different workspace root.
const root = path.dirname(fileURLToPath(import.meta.url));

/** @type {import("next").NextConfig} */
const nextConfig = {
  turbopack: { root },
  outputFileTracingRoot: root,
};

export default nextConfig;
