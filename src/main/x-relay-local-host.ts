import { createHash } from "node:crypto";
import { type FileHandle, open } from "node:fs/promises";
import { join } from "node:path";
import { registerSecretValue } from "@openbot/logging";
import { writeJsonFileAtomically } from "../backend/atomic-json-file";
import { runCauseEffect } from "../backend/effect-boundary";
import {
  createRelayHost,
  decodeRelayHostSnapshot,
  type RelayHostSnapshot,
} from "../backend/x-relay/relay-host-service.ts";
import { safeStorageCipher } from "./account-service-access";

const MAX_FILE_BYTES = 6 * 1024 * 1024;
async function load(path: string): Promise<RelayHostSnapshot | null> {
  let file: FileHandle;
  try {
    file = await open(path, "r");
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") return null;
    throw new Error("relay-state-unreadable");
  }
  try {
    const stat = await file.stat();
    if (stat.size > MAX_FILE_BYTES) throw new Error("relay-state-unreadable");
    const buffer = Buffer.alloc(stat.size);
    const { bytesRead } = await file.read(buffer, 0, stat.size, 0);
    if (bytesRead !== stat.size || (await file.stat()).size !== stat.size) throw new Error("relay-state-unreadable");
    return decodeRelayHostSnapshot(JSON.parse(buffer.toString("utf8")), 5000);
  } finally {
    await file.close();
  }
}
export function createXRelayLocalHost(root: string) {
  let cached: { owner: string; value: ReturnType<typeof createRelayHost> } | null = null;
  return (owner: string) => {
    if (cached?.owner === owner) return cached.value;
    const path = join(root, "x-relay-v1-" + createHash("sha256").update(owner).digest("hex") + ".json");
    const cipher = safeStorageCipher("error.app.secretStorageUnavailable", { requireSystemKeyring: true });
    const value = createRelayHost({
      cipher,
      repository: {
        load: () => load(path),
        save: async (state) => {
          if (typeof state !== "object" || !state || !("version" in state) || state.version !== 1)
            throw new Error("invalid-relay-state");
          await runCauseEffect(writeJsonFileAtomically(path, state, { createDirectory: true }));
        },
      },
      registerSecret: registerSecretValue,
    });
    cached = { owner, value };
    void value.catch(() => {
      if (cached?.value === value) cached = null;
    });
    return value;
  };
}
