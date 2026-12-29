import { timingSafeEqual } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { isAbsolute, join } from "node:path";
import { createInterface } from "node:readline";

const silent = () => {};
let captureStatus;
for (const name of ["log", "warn", "error", "debug", "info", "trace", "dir", "table"]) {
  Object.defineProperty(console, name, {
    get: () => silent,
    set: (writer) => {
      if (name === "log" && typeof writer === "function") captureStatus = writer;
    },
  });
}

const publicRoutes = new Set([
  "GET /openai/v1/models",
  "POST /openai/v1/chat/completions",
  "GET /anthropic/v1/models",
  "POST /anthropic/v1/messages",
]);

function recordStatus(method, path, status) {
  if (!["GET", "POST", "PUT", "PATCH", "DELETE"].includes(method)) return;
  if (publicRoutes.has(method + " " + path)) {
    captureStatus?.(method + (method === "GET" ? " models " : " inference ") + status);
  } else if (path.startsWith("/api/") && path !== "/api/sse") {
    captureStatus?.(method + " dashboard " + status);
  }
}

function denied() {
  return new Response(null, { status: 403 });
}

function authenticated(value, nonce) {
  return value !== null && /^[0-9a-f]{64}$/.test(value) && timingSafeEqual(Buffer.from(value), nonce);
}

async function start(line) {
  const home = process.env.NOUGATE_HOME;
  if (!home || !isAbsolute(home) || home !== home.trim() || !/^[0-9a-f]{64}$/.test(line)) throw new Error();
  const nonce = Buffer.from(line);
  delete process.env.DB_URL;
  delete process.env.NOUGATE_DB_PATH;
  delete process.env.SESSION_SECRET_FILE;
  await mkdir(home, { recursive: true, mode: 0o700 });
  const portFile = join(home, "x-relay.port");
  const saved = await readFile(portFile, "utf8").catch(() => "");
  const preferred = /^[0-9]{4,5}$/.test(saved) && Number(saved) >= 1024 && Number(saved) <= 65535 ? Number(saved) : 0;
  const trusted = new WeakSet();
  let handle;
  let origin;
  let authority;
  async function route(request) {
    if (!handle || request.headers.get("host") !== authority) return denied();
    const url = new URL(request.url);
    const source = request.headers.get("origin");
    const site = request.headers.get("sec-fetch-site");
    if (
      url.origin !== origin ||
      (source !== null && source !== origin) ||
      (site !== null && site !== "none" && site !== "same-origin")
    )
      return denied();
    const header = request.headers.get("x-rakitron-session");
    const admin = authenticated(header, nonce);
    if (!admin && (header !== null || !publicRoutes.has(request.method + " " + url.pathname))) return denied();
    const headers = new Headers(request.headers);
    for (const field of ["x-rakitron-session", "cookie", "forwarded", "x-forwarded-host", "x-forwarded-proto"])
      headers.delete(field);
    if (!admin) headers.delete("x-nougate-api-key-id");
    const inner = new Request(request, { headers });
    if (admin) trusted.add(inner);
    const result = await handle(inner);
    recordStatus(request.method, url.pathname, result.status);
    const outgoing = new Headers(result.headers);
    for (const key of [...outgoing.keys()]) {
      if (key.startsWith("access-control-") || key === "set-cookie") outgoing.delete(key);
    }
    outgoing.set("Referrer-Policy", "no-referrer");
    outgoing.set("X-Content-Type-Options", "nosniff");
    outgoing.set("Cache-Control", "no-store");
    return new Response(result.body, { status: result.status, headers: outgoing });
  }
  function listen(port) {
    return Bun.serve({
      hostname: "127.0.0.1",
      port,
      idleTimeout: 0,
      development: false,
      fetch: route,
      error: () => new Response(null, { status: 500 }),
    });
  }
  let server;
  try {
    server = listen(preferred);
  } catch (error) {
    if (!preferred || error.code !== "EADDRINUSE") throw error;
    server = listen(0);
  }
  authority = "127.0.0.1:" + server.port;
  origin = "http://" + authority;
  process.env.BASE_URL = origin;
  process.env.PORT = String(server.port);
  const { boot, shutdown } = await import("./boot.ts");
  handle = await boot({
    host: (request) => (trusted.has(request) ? { username: "Rakitron", basePath: "", apiOrigin: origin } : null),
  });
  if (preferred !== server.port) {
    const temp = portFile + "." + process.pid;
    await writeFile(temp, String(server.port), { mode: 0o600 });
    await rename(temp, portFile);
  }
  if (!stopping) process.stdout.write("XRELAY_READY " + server.port + "\n");
  return async () => {
    handle = undefined;
    await server.stop(true);
    await shutdown();
  };
}

let startup;
let stopping = false;
async function stop() {
  if (stopping) return;
  stopping = true;
  try {
    const shutdown = await startup;
    if (shutdown) await shutdown();
    process.exit(0);
  } catch {
    process.exit(1);
  }
}

const input = createInterface({ input: process.stdin, crlfDelay: Infinity });
input.on("line", (line) => {
  if (stopping) return;
  if (!startup) {
    startup = start(line);
    startup.catch(() => process.exit(1));
  } else if (line === "stop") {
    void stop();
  }
});
input.once("close", stop);
process.once("SIGTERM", stop);
process.once("SIGINT", stop);
