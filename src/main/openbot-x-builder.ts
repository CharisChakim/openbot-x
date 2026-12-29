import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { lstat, readFile } from "node:fs/promises";
import { delimiter, dirname, isAbsolute, join } from "node:path";
import { createInterface } from "node:readline";
import { Effect, Schema } from "effect";

const absolute = Schema.String.check(Schema.makeFilter(isAbsolute));
const pin = Schema.Struct({
  root: absolute,
  nativeOverlays: Schema.optional(Schema.Boolean),
  relaySource: Schema.optional(absolute),
  node: absolute,
  git: absolute,
  bun: absolute,
  bunx: absolute,
  source: Schema.String.check(Schema.isPattern(/^[0-9a-f]{40}$/u)),
  sha256: Schema.String.check(Schema.isPattern(/^[0-9a-f]{64}$/u)),
});
const decode = Schema.decodeUnknownSync(Schema.fromJsonString(pin));

export type BuildStep = "merge" | "test" | "build" | "stage";
export type BuildResult = { digest: string } | "review" | "setup" | "failed";

export const buildWindowsUpdate = Effect.fn("WindowsUpdate.build")(function* (
  version: string,
  from: string,
  progress: (step: BuildStep) => void,
) {
  const source = yield* Effect.tryPromise(async () => {
    const config = decode(await readFile(join(process.resourcesPath, "openbot-x", "builder.json"), "utf8"));
    const runner = join(config.root, "scripts", "openbot-x-update.mjs");
    for (const path of [runner, config.node, config.git, config.bun, config.bunx]) {
      if (!(await lstat(path)).isFile()) return null;
    }
    if (
      createHash("sha256")
        .update(await readFile(runner))
        .digest("hex") !== config.sha256
    )
      return null;
    return { config, runner };
  }).pipe(Effect.catch(() => Effect.succeed(null)));
  if (!source) return "setup" as const;
  const { config, runner } = source;
  const env: NodeJS.ProcessEnv = {
    RAKITRON_NATIVE_OVERLAYS: config.nativeOverlays ? "1" : "0",
    RAKITRON_NOUGATE_SOURCE: config.relaySource ?? join(config.root, "../nouride/internals/nougate"),
    OPENBOT_X_NODE: config.node,
    OPENBOT_X_GIT: config.git,
    OPENBOT_X_BUN: config.bun,
    OPENBOT_X_BUNX: config.bunx,
    PATH: [dirname(config.node), dirname(config.git), dirname(config.bun), dirname(config.bunx), process.env.PATH].join(
      delimiter,
    ),
    GIT_TERMINAL_PROMPT: "0",
    GCM_INTERACTIVE: "never",
    GOMAXPROCS: "3",
    GOMEMLIMIT: "4900MiB",
    RAYON_NUM_THREADS: "2",
  };
  for (const key of [
    "SystemRoot",
    "WINDIR",
    "TEMP",
    "TMP",
    "COMSPEC",
    "PATHEXT",
    "USERPROFILE",
    "USERNAME",
    "LOCALAPPDATA",
    "APPDATA",
    "HOMEDRIVE",
    "HOMEPATH",
    "ProgramData",
    "ProgramFiles",
    "ProgramFiles(x86)",
    "ProgramW6432",
    "PROCESSOR_ARCHITECTURE",
    "NUMBER_OF_PROCESSORS",
    "OS",
    "SystemDrive",
  ]) {
    env[key] = process.env[key];
  }
  return yield* Effect.tryPromise(
    (signal) =>
      new Promise<BuildResult>((resolve, reject) => {
        const child = spawn(config.node, [runner, "--auto", "v" + version, "--from", from, "--source", config.source], {
          cwd: config.root,
          windowsHide: true,
          shell: false,
          env,
          stdio: ["ignore", "pipe", "ignore"],
          signal: AbortSignal.any([signal, AbortSignal.timeout(45 * 60_000)]),
        });
        let digest: string | undefined;
        const lines = createInterface({ input: child.stdout });
        lines.on("line", (line) => {
          if (!line.startsWith("OPENBOT_X:")) return;
          const step = line.slice("OPENBOT_X:".length);
          if (step === "merge" || step === "test" || step === "build" || step === "stage") progress(step);
          if (/^ready:[a-f0-9]{64}$/u.test(step)) digest = step.slice(6);
        });
        child.once("error", reject);
        child.once("close", (code) => {
          lines.close();
          if (code === 2) resolve("review");
          else if (code === 0 && digest) resolve({ digest });
          else resolve("failed");
        });
      }),
  ).pipe(Effect.catch(() => Effect.succeed("failed" as const)));
});
