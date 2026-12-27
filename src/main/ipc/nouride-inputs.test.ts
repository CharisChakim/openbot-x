import { describe, expect, it } from "vitest";
import { parseNourideRequest } from "./nouride-inputs";

const send = { action: "send", serverId: "server", agentId: "remote", text: "text" };
const file = { name: "note.txt", data: new Uint8Array([1, 2]) };
describe("Nouride IPC inputs", () => {
  it("discards credentials and paths supplied outside the connection form", () => {
    expect(
      parseNourideRequest({
        ...send,
        owner: "other",
        token: "private",
        attachments: [{ ...file, path: "C:\\file.txt" }],
      }),
    ).toEqual({ ...send, attachments: [file] });
  });
  it.each([
    { ...send, text: "", attachments: [] },
    { ...send, attachments: [{ ...file, name: "../file" }] },
    { ...send, attachments: [{ ...file, data: "path" }] },
    { ...send, attachments: [file, file, file, file, file] },
    { ...send, attachments: [{ ...file, data: new Uint8Array(8 * 1024 * 1024 + 1) }] },
    { ...send, action: "approve", taskId: " " },
    { ...send, action: "delegate", direction: "both" },
    { ...send, action: "download", index: -1 },
    { ...send, action: "pair", localAgentId: "agent" },
    { ...send, action: "unknown" },
  ])("refuses invalid requests %#", (value) => {
    expect(() => parseNourideRequest(value)).toThrow();
  });
});
