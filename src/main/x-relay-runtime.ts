import { type ChildProcessWithoutNullStreams, spawn } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { registerSecretValue } from "@openbot/logging";
import { Deferred, Effect } from "effect";
import { app } from "electron";
import { runCauseEffect } from "../backend/effect-boundary";

export type XRelayRuntime = {
  origin: string;
  secret: string;
  stop: () => Promise<void>;
  signal: AbortSignal;
};

const failed = () => ({ cause: new Error("x-relay-runtime-unavailable") });

function runtimeEnvironment(home: string): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { NOUGATE_HOME: home };
  for (const name of ["SystemRoot", "WINDIR", "TEMP", "TMP"]) {
    const value = process.env[name];
    if (value) env[name] = value;
  }
  return env;
}

const stopChild = Effect.fn("XRelayRuntime.stop")(function* (
  child: ChildProcessWithoutNullStreams,
  exited: Deferred.Deferred<void>,
) {
  if (Deferred.isDoneUnsafe(exited)) return;
  if (child.stdin.writable) yield* Effect.try(() => child.stdin.end("stop\n")).pipe(Effect.ignore);
  yield* Deferred.await(exited).pipe(
    Effect.timeoutOrElse({
      duration: 2500,
      orElse: () =>
        Effect.gen(function* () {
          if (Deferred.isDoneUnsafe(exited) || !child.pid) return;
          yield* Effect.try(() => child.kill("SIGKILL")).pipe(Effect.ignore);
          yield* Deferred.await(exited).pipe(Effect.timeoutOption(1500));
        }),
    }),
  );
});

export async function startXRelayRuntime(owner: string, signal: AbortSignal): Promise<XRelayRuntime> {
  if (!owner || signal.aborted) throw failed().cause;
  const home = join(app.getPath("userData"), "x-relay", createHash("sha256").update(owner).digest("hex"), "gateway");
  const executable = app.isPackaged
    ? join(process.resourcesPath, "openbot-x", "relay", "x-relay.exe")
    : join(app.getAppPath(), ".openbot-build", "x-relay-runtime", "x-relay.exe");
  const secret = randomBytes(32).toString("hex");
  registerSecretValue(secret);
  const lifetime = new AbortController();
  const ready = Deferred.makeUnsafe<number, ReturnType<typeof failed>>();
  const exited = Deferred.makeUnsafe<void>();
  let child: ChildProcessWithoutNullStreams | undefined;
  let stopping: Promise<void> | undefined;
  function stop(): Promise<void> {
    if (stopping) return stopping;
    signal.removeEventListener("abort", requestStop);
    app.removeListener("before-quit", requestStop);
    stopping = child ? Effect.runPromise(stopChild(child, exited)) : Promise.resolve();
    lifetime.abort();
    Deferred.doneUnsafe(ready, Effect.fail(failed()));
    return stopping;
  }
  function requestStop() {
    void stop();
  }
  function finish() {
    Deferred.doneUnsafe(exited, Effect.void);
    requestStop();
  }
  signal.addEventListener("abort", requestStop, { once: true });
  app.once("before-quit", requestStop);
  const start = Effect.gen(function* () {
    yield* Effect.tryPromise({ try: () => mkdir(home, { recursive: true, mode: 0o700 }), catch: failed });
    const processHandle = yield* Effect.try({
      try: () => {
        lifetime.signal.throwIfAborted();
        child = spawn(executable, [], { cwd: home, env: runtimeEnvironment(home), windowsHide: true, stdio: "pipe" });
        child.once("exit", finish);
        child.once("close", finish);
        child.on("error", requestStop);
        child.stdin.on("error", requestStop);
        child.stdout.on("error", requestStop);
        child.stderr.on("error", requestStop);
        child.stderr.resume();
        return child;
      },
      catch: failed,
    });
    if (lifetime.signal.aborted) return yield* Effect.fail(failed());
    const lines = createInterface({ input: processHandle.stdout, crlfDelay: Infinity });
    lines.on("error", requestStop);
    lines.on("line", (line) => {
      const match = /^XRELAY_READY ([1-9][0-9]{0,4})$/.exec(line);
      if (!match) return;
      const port = Number(match[1]);
      if (port > 65535) return requestStop();
      Deferred.doneUnsafe(ready, Effect.succeed(port));
    });
    const port = yield* Effect.gen(function* () {
      yield* Effect.try({ try: () => processHandle.stdin.write(secret + "\n"), catch: failed });
      return yield* Deferred.await(ready).pipe(
        Effect.timeoutOrElse({ duration: 30000, orElse: () => Effect.fail(failed()) }),
      );
    }).pipe(
      Effect.ensuring(
        Effect.sync(() => {
          lines.close();
          processHandle.stdout.resume();
        }),
      ),
    );
    if (lifetime.signal.aborted) return yield* Effect.fail(failed());
    return { origin: "http://127.0.0.1:" + port, secret, stop, signal: lifetime.signal };
  });
  return runCauseEffect(start.pipe(Effect.onError(() => Effect.promise(stop))));
}
