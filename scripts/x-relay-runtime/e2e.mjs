import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { createServer, request } from "node:http";
import { dirname, join, resolve } from "node:path";
import { createInterface } from "node:readline";

const root = resolve(import.meta.dirname, "../..");
const output = join(root, ".openbot-build", "x6-standalone");
const executable = join(root, ".openbot-build", "x-relay-runtime", "x-relay.exe");
const report = { passed: [], failed: null };
let stage = "prepare";
let profile;
let child;
let closed;
let origin;
const nonce = randomBytes(32).toString("hex");
const upstreamKey = randomBytes(32).toString("hex");
const admin = { "X-Rakitron-Session": nonce };
const model = "localtest:fixture";
const fixture = "relay-test";
const reply = "fixture-response";
let served = 0;
let invalid = false;

function verify(condition) {
  if (!condition) throw new Error();
}

async function check(name, operation) {
  stage = name;
  await operation();
  report.passed.push(name);
}

const upstream = createServer(async (req, res) => {
  try {
    verify(req.headers.authorization === "Bearer " + upstreamKey && !req.headers["x-rakitron-session"]);
    res.setHeader("content-type", "application/json");
    if (req.method === "GET" && req.url === "/v1/models") {
      res.end(JSON.stringify({ data: [{ id: "fixture" }] }));
      return;
    }
    verify(req.method === "POST" && req.url === "/v1/chat/completions");
    let body = "";
    for await (const chunk of req) body += chunk;
    const data = JSON.parse(body);
    verify(data.model === "fixture" && JSON.stringify(data.messages).includes(fixture));
    served++;
    res.end(
      JSON.stringify({
        id: "chatcmpl-local",
        object: "chat.completion",
        created: 1700000000,
        model: "fixture",
        choices: [{ index: 0, message: { role: "assistant", content: reply }, finish_reason: "stop" }],
        usage: { prompt_tokens: 5, completion_tokens: 2, total_tokens: 7 },
      }),
    );
  } catch {
    invalid = true;
    res.writeHead(400).end();
  }
});
upstream.on("connect", (_req, socket) => {
  invalid = true;
  socket.destroy();
});

async function call(path, headers = admin, data, expected = 200, method = data ? "POST" : "GET") {
  const response = await fetch(origin + path, {
    method,
    redirect: "error",
    signal: AbortSignal.timeout(15000),
    headers: { ...headers, ...(data ? { "Content-Type": "application/json" } : {}) },
    body: data ? JSON.stringify(data) : undefined,
  });
  verify(response.status === expected && !response.headers.has("access-control-allow-origin"));
  if (!response.ok) {
    await response.body?.cancel();
    return;
  }
  return response.json();
}

async function run() {
  await mkdir(output, { recursive: true });
  verify((await realpath(output)) === output && (await realpath(executable)) === executable);
  profile = await mkdtemp(join(output, "profile-"));
  upstream.listen(0, "127.0.0.1");
  await once(upstream, "listening");
  const base = "http://127.0.0.1:" + upstream.address().port;
  await check("private-start", async () => {
    const env = { NOUGATE_HOME: profile, HTTP_PROXY: base, HTTPS_PROXY: base, NO_PROXY: "127.0.0.1,localhost" };
    for (const field of ["SystemRoot", "WINDIR", "TEMP", "TMP"])
      if (process.env[field]) env[field] = process.env[field];
    child = spawn(executable, [], { windowsHide: true, cwd: profile, env, stdio: ["pipe", "pipe", "ignore"] });
    closed = new Promise((resolveExit) => child.once("close", resolveExit));
    child.stdin.on("error", () => {
      invalid = true;
    });
    const lines = createInterface({ input: child.stdout, crlfDelay: Infinity });
    const controller = new AbortController();
    const ready = Promise.race([
      once(lines, "line", { signal: AbortSignal.any([controller.signal, AbortSignal.timeout(30000)]) }),
      once(child, "exit", { signal: controller.signal }).then(() => {
        throw new Error();
      }),
    ]);
    child.stdin.write(nonce + "\n");
    try {
      const [line] = await ready;
      const match = /^XRELAY_READY ([1-9][0-9]{0,4})$/.exec(line);
      verify(match && Number(match[1]) <= 65535);
      origin = "http://127.0.0.1:" + match[1];
    } finally {
      controller.abort();
      lines.close();
      child.stdout.resume();
    }
  });
  await check("access-guards", async () => {
    for (const path of [
      "/frontend/",
      "/api/providers",
      "/api/api-keys",
      "/oauth/start",
      "/callback",
      "/oauth-callback",
    ])
      await call(path, {}, undefined, 403);
    await call("/api/accounts/reset-all", {}, {}, 403);
    await call("/api/auth/login", {}, {}, 403);
    await call("/api/providers", { "X-Rakitron-Session": "wrong" }, undefined, 403);
    await call("/api/providers", { ...admin, Origin: "https://example.invalid" }, undefined, 403);
    await call("/openai/v1/models", {}, undefined, 401);
    await call("/anthropic/v1/models", { "x-nougate-api-key-id": "untrusted" }, undefined, 401);
    for (const headers of [{ Host: "example.invalid" }, { "Sec-Fetch-Site": "cross-site" }]) {
      await new Promise((done, fail) => {
        const req = request(
          origin + "/api/providers",
          { headers: { ...admin, ...headers }, signal: AbortSignal.timeout(5000) },
          (res) => {
            res.resume();
            if (res.statusCode === 403) done();
            else fail(new Error());
          },
        );
        req.once("error", fail);
        req.end();
      });
    }
  });
  await check("dashboard", async () => {
    const page = await fetch(origin + "/frontend/", {
      headers: admin,
      redirect: "error",
      signal: AbortSignal.timeout(10000),
    });
    verify(page.ok && page.headers.get("content-type")?.includes("text/html"));
    const text = await page.text();
    verify(text.includes("nougate-host") && !text.includes(nonce));
    verify((await call("/api/auth/me")).user.username === "Rakitron");
    verify((await call("/api/providers")).length >= 10);
  });
  let key;
  let keyId;
  await check("client-key", async () => {
    const created = await call("/api/api-keys", admin, { name: "test-client" }, 201);
    verify(typeof created.key === "string" && created.key.length > 16 && typeof created.id === "string" && created.id);
    key = created.key;
    keyId = encodeURIComponent(created.id);
    const list = await call("/api/api-keys");
    verify(list.keys.some((item) => item.id === created.id && !item.revoked) && !JSON.stringify(list).includes(key));
    await call("/api/providers", { Authorization: "Bearer " + key }, undefined, 403);
  });
  await check("custom-provider", async () => {
    const result = await call(
      "/api/custom-providers",
      admin,
      {
        id: "localtest",
        displayName: "Local fixture",
        apiStyle: "openai",
        baseUrl: base + "/v1",
        apiKey: upstreamKey,
        autoLoadModels: true,
      },
      201,
    );
    verify(result.provider.id === "localtest" && !JSON.stringify(result).includes(upstreamKey));
    const providers = await call("/api/providers");
    verify(providers.some((p) => p.id === "localtest" && p.accountCount === 1 && p.modelCount === 1 && p.isCustom));
    verify((await call("/api/providers/localtest/accounts")).length === 1);
  });
  const openai = { Authorization: "Bearer " + key };
  const anthropic = { "x-api-key": key, "anthropic-version": "2023-06-01" };
  const prompt = { model, stream: false, messages: [{ role: "user", content: fixture }], max_tokens: 32 };
  await check("models", async () => {
    for (const [path, headers] of [
      ["/openai/v1/models", openai],
      ["/anthropic/v1/models", anthropic],
    ]) {
      verify((await call(path, headers)).data.some((row) => row.id === model));
    }
  });
  await check("openai", async () => {
    const answer = await call("/openai/v1/chat/completions", openai, prompt);
    verify(answer.choices[0].message.content === reply && served === 1 && !invalid);
  });
  await check("anthropic", async () => {
    const answer = await call("/anthropic/v1/messages", anthropic, prompt);
    verify(answer.content.some((block) => block.type === "text" && block.text === reply) && served === 2 && !invalid);
  });
  await check("usage", async () => {
    const list = await call("/api/api-keys");
    verify(list.keys.some((item) => encodeURIComponent(item.id) === keyId && item.requestCount >= 4));
    const usage = await call("/api/metrics/token-usage?lookback=24h");
    verify(usage.summary.requests >= 2 && usage.summary.totalTokens > 0);
  });
  await check("csv-export", async () => {
    const path = "/api/metrics/export?lookback=24h";
    await call(path, openai, undefined, 403);
    const response = await fetch(origin + path, {
      headers: admin,
      redirect: "error",
      signal: AbortSignal.timeout(10000),
    });
    verify(response.ok && response.headers.get("content-type")?.startsWith("text/csv"));
    const csv = await response.text();
    verify(csv.startsWith("timestamp,client_id,api_key_id,provider,model,") && csv.includes("localtest"));
    for (const value of [nonce, upstreamKey, key, fixture, reply]) verify(!csv.includes(value));
  });
  await check("safe-logs", async () => {
    const events = await fetch(origin + "/api/sse", {
      headers: admin,
      redirect: "error",
      signal: AbortSignal.timeout(10000),
    });
    verify(events.ok);
    const reader = events.body.pipeThrough(new TextDecoderStream()).getReader();
    let text = "";
    try {
      while (!text.includes("\n\n")) {
        const chunk = await reader.read();
        verify(!chunk.done && text.length < 2000000);
        text += chunk.value;
      }
    } finally {
      await reader.cancel();
    }
    const logs = JSON.parse(
      text
        .split("\n")
        .find((line) => line.startsWith("data: "))
        .slice(6),
    ).logs;
    verify(logs.some((line) => line.endsWith("POST inference 200")));
    verify(
      logs.every((line) =>
        /^\[[^\]]+\] \[INFO\] (GET|POST|DELETE|PATCH|PUT) (dashboard|models|inference) [0-9]{3}$/.test(line),
      ),
    );
    for (const value of [nonce, upstreamKey, key, fixture, reply]) verify(!text.includes(value));
  });
  await check("revoke", async () => {
    verify((await call("/api/api-keys/" + keyId + "/revoke", admin, {})).ok);
    await call("/openai/v1/models", openai, undefined, 401);
    await call("/anthropic/v1/messages", anthropic, prompt, 401);
    verify(served === 2 && !invalid);
  });
  await check("delete-provider", async () => {
    verify((await call("/api/custom-providers/localtest", admin, undefined, 200, "DELETE")).ok);
    verify(!(await call("/api/providers")).some((provider) => provider.id === "localtest"));
    await call("/api/custom-providers/localtest", admin, undefined, 404);
  });
}

try {
  await run();
} catch {
  report.failed = stage;
} finally {
  try {
    if (child) {
      if (child.stdin.writable) child.stdin.end("stop\n");
      const timeout = setTimeout(() => child.kill(), 10000);
      const code = await closed;
      clearTimeout(timeout);
      verify(code === 0 && !invalid);
      report.passed.push("stop");
    }
  } catch {
    report.failed ??= "stop";
  }
  upstream.closeAllConnections();
  upstream.close();
  try {
    if (profile && dirname(profile) === output && (await realpath(profile)) === profile)
      await rm(profile, { recursive: true });
  } catch {
    report.failed ??= "cleanup";
  }
  if ((await realpath(output)) === output) {
    await writeFile(join(output, "api-report.json"), JSON.stringify(report, null, 2) + "\n");
  }
  if (report.failed) process.exitCode = 1;
}
