export interface NourideServer {
  id: string;
  name: string;
  url: string;
}
export interface NourideAgent {
  id: string;
  name: string;
}
export interface NourideSession {
  id: string;
  title: string;
}
export interface NourideFile {
  name: string;
  sessionId: string;
  turnId: string;
  index: number;
  available: boolean;
}
export interface NourideMessage {
  id: string;
  role: "user" | "assistant";
  text: string;
  files?: NourideFile[];
  incomplete?: boolean;
}
export interface NourideAttachment {
  name: string;
  data: Uint8Array;
}
export interface NouridePair {
  agentId: string;
  sessionId: string;
  localAgentId: string;
}
export interface NourideTask {
  id: string;
  direction: "toX" | "toNouride";
  text: string;
  status: "pending" | "running" | "done" | "failed" | "rejected" | "returned";
  canReturn?: boolean;
  result?: string;
}
export type NourideClientRequest =
  | { action: "list" }
  | { action: "connect"; name: string; url: string; token: string }
  | { action: "disconnect" | "agents"; serverId: string }
  | { action: "sessions"; serverId: string; agentId: string }
  | {
      action: "download";
      serverId: string;
      agentId: string;
      sessionId: string;
      turnId: string;
      index: number;
      name: string;
    }
  | { action: "history"; serverId: string; agentId: string; sessionId: string }
  | {
      action: "send";
      serverId: string;
      agentId: string;
      sessionId?: string;
      text: string;
      attachments?: NourideAttachment[];
    };
export type NourideBridgeRequest =
  | { action: "bridge" | "unpair"; serverId: string }
  | ({ action: "pair"; serverId: string } & NouridePair)
  | { action: "delegate"; serverId: string; direction: "toX" | "toNouride"; text: string }
  | { action: "approve" | "reject" | "returnResult"; serverId: string; taskId: string };
export type NourideRequest = NourideClientRequest | NourideBridgeRequest;
export interface NourideResult {
  servers?: NourideServer[];
  serverId?: string;
  agents?: NourideAgent[];
  sessions?: NourideSession[];
  sessionId?: string;
  messages?: NourideMessage[];
  busy?: boolean;
  writable?: boolean;
  live?: string;
  localAgents?: NourideAgent[];
  pair?: NouridePair;
  tasks?: NourideTask[];
  error?: string;
}
