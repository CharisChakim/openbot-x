import { describe, expect, it } from "vitest";
import { decodeNourideResult } from "./nouride-decoding";

describe("Nouride IPC responses", () => {
  it("exposes only public server fields and chat data", () => {
    const server = { id: "one", name: "Demo", url: "https://demo.invalid" };
    const pair = { agentId: "remote", sessionId: "chat", localAgentId: "local" };
    const file = { index: 0, name: "note.txt", sessionId: "chat", turnId: "turn", available: true };
    const message = { id: "msg", role: "assistant", text: "Hello", files: [file] };
    const task = { id: "task", text: "Review", direction: "toX", status: "done", result: "OK", canReturn: true };
    expect(
      decodeNourideResult({
        servers: [{ ...server, token: "private", owner: "hidden" }],
        pair,
        messages: [message],
        tasks: [task],
      }),
    ).toEqual({ servers: [server], pair, messages: [message], tasks: [task] });
  });
  it.each([
    { servers: [{ id: "one", name: "Demo", url: null }] },
    { messages: [{ role: "system", text: "hello", id: "msg" }] },
    { messages: [{ role: "assistant", text: "", id: "m", files: [{ index: -1 }] }] },
    { tasks: [{ id: "task", text: "Review", direction: "toX", status: "unverified" }] },
    { tasks: [{ id: "task", text: "Review", direction: "both", status: "done" }] },
    { pair: { agentId: "remote", localAgentId: "local" } },
    { writable: "yes" },
  ])("rejects invalid data %#", (value) => {
    expect(() => decodeNourideResult(value)).toThrow();
  });
});
