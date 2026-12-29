import { translateFor } from "@openbot/i18n";
import { expect, test, vi } from "vitest";
import { createXRelayGateway } from "./x-relay-gateway";
import { gatewayCallback, gatewayIssuer } from "./x-relay-gateway-data";

const electron = vi.hoisted(() => ({
  confirm: vi.fn(async () => ({ response: 1 })),
  fetch: vi.fn<(url: string, init: RequestInit) => Promise<Response>>(),
  load: vi.fn(),
  destroy: vi.fn(),
  clear: vi.fn(async () => undefined),
  partition: vi.fn(),
  preferences: vi.fn(),
}));
vi.mock("electron", () => ({
  dialog: { showMessageBox: electron.confirm },
  session: {
    fromPartition: (id: string) => {
      electron.partition(id);
      return {
        fetch: electron.fetch,
        clearData: electron.clear,
        closeAllConnections: async () => undefined,
        setPermissionRequestHandler: vi.fn(),
        setPermissionCheckHandler: vi.fn(),
        on: vi.fn(),
        webRequest: { onBeforeRequest: vi.fn(), onBeforeSendHeaders: vi.fn() },
      };
    },
  },
  BrowserWindow: class {
    constructor(options: unknown) {
      electron.preferences(options);
    }
    webContents = { setWindowOpenHandler: vi.fn(), on: vi.fn() };
    loadURL = electron.load;
    destroy = electron.destroy;
    isDestroyed = () => false;
    show = vi.fn();
    focus = vi.fn();
    on = vi.fn();
  },
}));

test("gateway rejects other issuers and mismatched OAuth redirects and states", () => {
  const issuer = gatewayIssuer(
    "codex",
    "https://auth.openai.com/oauth/authorize?redirect_uri=http://localhost:1455/auth/callback&state=example",
  );
  expect(() =>
    gatewayIssuer("codex", "https://auth.openai.com/oauth/authorize?redirect_uri=https://example.org&state=example"),
  ).toThrow();
  for (const wrong of [
    "http://auth.openai.com",
    "https://auth.openai.com.example.org",
    "https://user@auth.openai.com",
    "javascript:alert(1)",
    "https://github.com/login/device",
  ]) {
    expect(() => gatewayIssuer("codex", wrong)).toThrow();
  }
  expect(() => gatewayCallback("http://localhost:1455/auth/callback?code=test&state=wrong", issuer)).toThrow();
  expect(() => gatewayCallback("https://example.org/?code=test&state=example", issuer)).toThrow();
  expect(gatewayCallback("http://localhost:1455/auth/callback?code=test&state=example", issuer)).toEqual({
    code: "test",
    state: "example",
  });
});

test("gateway isolates sign-in, keeps device credentials private and tears down on owner change", async () => {
  const owner = new AbortController();
  const openExternal = vi.fn(async () => undefined);
  const origin = "http://127.0.0.1:35466";
  const stop = vi.fn(async () => undefined);
  const run = createXRelayGateway({
    startRuntime: async () => ({ origin, secret: "private", stop, signal: new AbortController().signal }),
    translate: translateFor("en"),
    openExternal,
    getOwner: () => "owner",
    sessionSignal: () => owner.signal,
  });
  const provider = {
    id: "copilot",
    displayName: "Copilot",
    accountCount: 0,
    accountLimit: null,
    accountFlow: "device-code",
    isCustom: false,
    modelCount: 2,
    config: "private",
  };
  expect(await run({ op: "refresh" }, "different", owner.signal)).toHaveProperty("error");
  expect(electron.fetch).not.toHaveBeenCalled();
  electron.fetch.mockResolvedValueOnce(Response.json([provider]));
  expect(await run({ op: "refresh" }, "owner", owner.signal)).toMatchObject({ gateway: { status: "ready", origin } });
  await run({ op: "dashboard" }, "owner", owner.signal);
  expect(electron.partition).toHaveBeenCalledWith(expect.stringMatching(/^x-relay-/));
  expect(electron.preferences).toHaveBeenCalledWith(
    expect.objectContaining({
      webPreferences: expect.objectContaining({ sandbox: true, contextIsolation: true, nodeIntegration: false }),
    }),
  );
  expect(electron.preferences.mock.calls[0]?.[0].webPreferences).not.toHaveProperty("preload");
  expect(electron.load).toHaveBeenCalledWith(origin + "/frontend/");
  electron.fetch
    .mockResolvedValueOnce(
      Response.json({
        step: "device_flow",
        device_code: "private",
        user_code: "ABCD",
        verification_uri: "https://github.com/login/device",
      }),
    )
    .mockResolvedValueOnce(Response.json({ status: "pending" }));
  const started = await run({ op: "start", providerId: "copilot" }, "owner", owner.signal);
  expect(started).toMatchObject({ gateway: { status: "device", userCode: "ABCD" } });
  expect(JSON.stringify(started)).not.toContain("private");
  expect(electron.fetch).toHaveBeenCalledTimes(2);
  expect(openExternal).not.toHaveBeenCalled();
  await run({ op: "open" }, "owner", owner.signal);
  expect(openExternal).toHaveBeenCalledWith("https://github.com/login/device");
  expect(await run({ op: "verify" }, "owner", owner.signal)).toMatchObject({ gateway: { status: "pending" } });
  expect(electron.fetch).toHaveBeenLastCalledWith(
    origin + "/api/providers/copilot/device-status?device_code=private",
    expect.objectContaining({ redirect: "error", credentials: "include" }),
  );
  await run({ op: "cancel" }, "owner", owner.signal);
  await run({ op: "verify" }, "owner", owner.signal);
  expect(electron.fetch).toHaveBeenCalledTimes(3);
  owner.abort();
  expect(electron.destroy).toHaveBeenCalled();
  expect(electron.clear).toHaveBeenCalled();
  expect(stop).toHaveBeenCalled();
});
