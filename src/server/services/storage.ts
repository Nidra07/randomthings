import fs from "node:fs";
import path from "node:path";

export function attachmentsDir(): string {
  return process.env.ATTACHMENTS_DIR || path.join(process.cwd(), "data", "attachments");
}

function safeStoragePath(storageKey: string): string {
  const clean = storageKey.replace(/\\/g, "/").split("/").filter((p) => p && p !== "." && p !== "..").join("/");
  if (!clean) throw new Error("Invalid storage key");
  const root = path.resolve(attachmentsDir());
  const target = path.resolve(root, clean);
  if (!target.startsWith(root + path.sep)) throw new Error("Invalid storage key");
  return target;
}

export function writeAttachment(storageKey: string, data: Buffer): { path: string; sizeBytes: number } {
  const target = safeStoragePath(storageKey);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, data);
  return { path: target, sizeBytes: data.byteLength };
}

export function attachmentPath(storageKey: string): string {
  return safeStoragePath(storageKey);
}
