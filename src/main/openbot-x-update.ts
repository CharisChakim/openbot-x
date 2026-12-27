import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { lstatSync } from "node:fs";
import { lstat, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { UpdateStatus } from "@openbot/contracts/ipc";
import { isNewerRelease, parseOfficialReleaseNotes } from "@openbot/contracts/release-version";
import type { AppTranslate } from "@openbot/i18n";
import { Effect, Schema } from "effect";
import { app, dialog } from "electron";
import { type BuildStep, buildWindowsUpdate } from "./openbot-x-builder";

const hash = Schema.String.check(Schema.isPattern(/^[a-f0-9]{64}$/u));
const manifest = Schema.Struct({
  format: Schema.Literal(1),
  product: Schema.Literal("OpenBot X"),
  source: Schema.String.check(Schema.isPattern(/^[a-f0-9]{40}$/u)),
  from: Schema.String,
  notes: Schema.Struct({ en: Schema.Unknown, id: Schema.Unknown }),
  version: Schema.String.check(Schema.isPattern(/^\d+\.\d+\.\d+-x\.[1-9]\d*$/u)),
  files: Schema.Array(Schema.Struct({ path: Schema.String, sha256: hash })),
});
const decode = Schema.decodeUnknownSync(Schema.fromJsonString(manifest));

function regularPackageFile(path: string): boolean {
  const previous = process.noAsar;
  process.noAsar = true;
  try {
    return lstatSync(path).isFile();
  } finally {
    process.noAsar = previous;
  }
}

export function windowsUpdateDirectory(): string | undefined {
  const { LOCALAPPDATA, APPDATA } = process.env;
  if (!LOCALAPPDATA || !APPDATA) return;
  const programs = join(LOCALAPPDATA, "Programs");
  if (process.execPath.toLowerCase() !== join(programs, "OpenBot X", "OpenBot X.exe").toLowerCase()) return;
  if (app.getPath("userData").toLowerCase() !== join(APPDATA, "OpenBot X").toLowerCase()) return;
  return join(programs, "OpenBot X Updates");
}

export const confirmWindowsStartup = Effect.fn("WindowsUpdate.confirmStartup")(function* (
  directory: string,
  digest: string,
) {
  if (!Schema.is(hash)(digest)) return;
  yield* Effect.tryPromise(async () => {
    if (!(await lstat(directory)).isDirectory()) return;
    const temporary = join(directory, "started-" + process.pid + ".tmp");
    await writeFile(temporary, JSON.stringify({ version: app.getVersion(), digest }), { flag: "wx" });
    await rename(temporary, join(directory, "started.json"));
  }).pipe(Effect.ignore);
});

export function windowsUpdates(
  directory: string,
  translate: AppTranslate,
  idle: () => boolean,
  notify: (update: UpdateStatus) => void,
) {
  const currentVersion = app.getVersion();
  let offered: string | undefined;
  let installing = false;
  let official: string | null = null;
  let active: UpdateStatus | undefined;
  const publish = (next: UpdateStatus) => {
    active = next;
    notify(next);
    return next;
  };
  const status = (phase: UpdateStatus["phase"], version?: string): UpdateStatus => ({
    phase,
    currentVersion,
    availableVersion: version ?? null,
    stagedVersion: phase === "ready" || phase === "installing" ? version : undefined,
    progress: null,
    message: null,
    errorCode: null,
    checkedAt: new Date().toISOString(),
  });
  const read = Effect.fn("WindowsUpdate.read")(function* () {
    return yield* Effect.tryPromise(async (signal) => {
      const path = join(directory, "ready.json");
      const stat = await lstat(path);
      if (!stat.isFile() || stat.size > 16 * 1024 * 1024 || !(await lstat(directory)).isDirectory()) return null;
      const bytes = await readFile(path, { signal });
      const plan = decode(bytes.toString("utf8"));
      if (plan.from !== currentVersion || !isNewerRelease(plan.version, currentVersion)) return null;
      const folder = join(directory, "package");
      if (!(await lstat(folder)).isDirectory()) return null;
      for (const file of ["OpenBot X.exe", "resources/app.asar", "resources/openbot-x/install-update.ps1"]) {
        if (!plan.files.some((entry) => entry.path === file) || !regularPackageFile(join(folder, file))) return null;
      }
      const notes = { en: parseOfficialReleaseNotes(plan.notes.en), id: parseOfficialReleaseNotes(plan.notes.id) };
      if (notes.en.version !== plan.version.split("-x.")[0] || notes.id.version !== notes.en.version) return null;
      return { version: plan.version, notes, digest: createHash("sha256").update(bytes).digest("hex") };
    }).pipe(Effect.catch(() => Effect.succeed(null)));
  });
  const check = Effect.fn("WindowsUpdate.check")(function* () {
    if (active && (installing || active.phase === "error" || active.phase === "installing")) return active;
    const plan = yield* read();
    if (active && (installing || active.phase === "error" || active.phase === "installing")) return active;
    offered = plan?.digest;
    if (plan) return status("ready", plan.version);
    return official ? status("available", official) : status("idle");
  });
  const offer = Effect.fn("WindowsUpdate.offer")(function* (version: string | null, retry: boolean) {
    if (installing || active?.phase === "installing") return active ?? status("idle");
    if (retry || version !== official) active = undefined;
    official = version;
    const next = yield* check();
    notify(next);
    return next;
  });
  const failure = (reason: "review" | "setup" | "failed" = "failed") =>
    publish({ ...status("error", official ?? undefined), message: translate(`update.custom.${reason}`) });
  const install = Effect.fn("WindowsUpdate.install")(function* () {
    if (installing || active?.phase === "installing") return active ?? status("idle");
    let digest = offered;
    const target = official;
    if (!digest && !target) return failure();
    installing = true;
    try {
      let plan = yield* read();
      if (plan?.digest !== digest) return failure();
      const version = plan?.version ?? target;
      if (!version) return failure();
      if (plan && !idle()) return publish({ ...status("ready", version), message: translate("update.custom.busy") });
      const answer = yield* Effect.tryPromise(() =>
        dialog.showMessageBox({
          type: "question",
          title: app.getName(),
          message: plan
            ? translate("update.custom.confirm", { version })
            : translate("update.custom.prepareConfirm", { version }),
          buttons: [translate("common.cancel"), translate("update.custom.install")],
          defaultId: 0,
          cancelId: 0,
        }),
      ).pipe(Effect.catch(() => Effect.succeed({ response: 0 })));
      if (answer.response !== 1) return plan ? status("ready", version) : status("available", version);
      if (!plan) {
        if (!/^\d+\.\d+\.\d+$/u.test(version) || !isNewerRelease(version, currentVersion.split("-x.")[0] ?? ""))
          return failure();
        const progress = (step: BuildStep) =>
          publish({
            ...status("downloading", version),
            message: translate(`update.custom.${step}`),
          });
        progress("merge");
        const result = yield* buildWindowsUpdate(version, currentVersion, progress);
        if (typeof result === "string") return failure(result);
        plan = yield* read();
        if (!plan || plan.version !== `${version}-x.1` || plan.digest !== result.digest) return failure();
        digest = plan.digest;
        offered = digest;
      }
      const system = process.env.SystemRoot;
      if (!system || !digest || (yield* read())?.digest !== digest) return failure();
      if (!idle()) return publish({ ...status("ready", plan.version), message: translate("update.custom.busy") });
      const expectedDigest = digest;
      const started = yield* Effect.tryPromise(
        () =>
          new Promise<boolean>((resolve, reject) => {
            const processHandle = spawn(
              join(system, "System32", "WindowsPowerShell", "v1.0", "powershell.exe"),
              [
                "-NoProfile",
                "-NonInteractive",
                "-ExecutionPolicy",
                "RemoteSigned",
                "-File",
                join(process.resourcesPath, "openbot-x", "install-update.ps1"),
                "-WaitPid",
                String(process.pid),
                "-ExpectedDigest",
                expectedDigest,
              ],
              { cwd: directory, detached: true, windowsHide: true, stdio: "ignore" },
            );
            processHandle.once("error", reject);
            processHandle.once("spawn", () => {
              processHandle.unref();
              resolve(true);
            });
          }),
      ).pipe(Effect.catch(() => Effect.succeed(false)));
      if (!started) return failure();
      offered = undefined;
      const final = publish(status("installing", plan.version));
      app.quit();
      return final;
    } finally {
      installing = false;
    }
  });
  const notes = Effect.fn("WindowsUpdate.notes")(function* (locale: "en" | "id") {
    const plan = yield* read();
    return plan && plan.digest === offered ? plan.notes[locale] : null;
  });
  return { check, offer, install, notes };
}
