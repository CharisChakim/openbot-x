import { readFileSync } from "node:fs";
import {
  type BrowserSiteLogins,
  decodeBrowserSiteLogins,
  type SetBrowserSiteLoginInput,
  withBrowserSiteLogin,
} from "@openbot/contracts/ipc";
import { isDynamicRecord } from "@openbot/contracts/runtime-values";
import { sourceText } from "@openbot/i18n/source";
import { Effect, Semaphore } from "effect";
import { getDomain } from "tldts";
import { writeJsonFileAtomically } from "./atomic-json-file";
import { browserFailure, browserSync } from "./browser-effects";
import type { BrowserTabSession } from "./browser-state";
import { isMissingFileError } from "./file-errors";

function siteFamily(url: URL): string {
  const host = url.hostname.replace(/\.+$/u, "");
  return getDomain(host, { allowPrivateDomains: true }) ?? host;
}

function requestOrigin(address: string): string | null {
  const url = URL.parse(address);
  if (!url) return null;
  if (url.protocol === "wss:") url.protocol = "https:";
  if (url.protocol === "ws:") url.protocol = "http:";
  return url.origin === "null" ? null : url.origin;
}

export function siteLoginDenied(): Error {
  return new Error(sourceText("error.backend.browserSiteLoginDenied"));
}

function unavailable(): Error {
  return new Error(sourceText("error.backend.browserSiteLoginUnavailable"));
}

export class BrowserSiteLoginPolicy {
  readonly #changes = Semaphore.makeUnsafe(1);
  readonly #path: string;
  #rules: BrowserSiteLogins | null;
  #families = new Set<string>();

  constructor(path: string) {
    this.#path = path;
    try {
      const data = JSON.parse(readFileSync(path, "utf8"));
      if (!isDynamicRecord(data) || data.version !== 1) throw unavailable();
      this.#rules = decodeBrowserSiteLogins(data);
      this.#index(this.#rules);
    } catch (error) {
      this.#rules = isMissingFileError(error) ? { sites: [] } : null;
    }
  }

  #index(rules: BrowserSiteLogins): void {
    this.#families = new Set(rules.sites.map((site) => siteFamily(new URL(site.origin))));
  }

  get available(): boolean {
    return this.#rules !== null;
  }

  list(): BrowserSiteLogins {
    if (!this.#rules) throw unavailable();
    return this.#rules;
  }

  set(input: SetBrowserSiteLoginInput) {
    return this.#changes.withPermit(this.#change((rules) => withBrowserSiteLogin(rules, input)));
  }

  forgetAgent(agentId: string) {
    return this.#changes.withPermit(
      this.#change((rules) => {
        if (!rules.sites.some((site) => site.agentIds.includes(agentId))) return rules;
        return {
          sites: rules.sites.map((site) => ({
            origin: site.origin,
            agentIds: site.agentIds.filter((id) => id !== agentId),
          })),
        };
      }),
    );
  }

  readonly #change = Effect.fn("BrowserSiteLoginPolicy.change")(function* (
    this: BrowserSiteLoginPolicy,
    update: (rules: BrowserSiteLogins) => BrowserSiteLogins,
  ) {
    const next = yield* browserSync(() => update(this.list()));
    if (next === this.#rules) return;
    yield* writeJsonFileAtomically(this.#path, { version: 1, ...next }).pipe(
      Effect.mapError(() => browserFailure(unavailable())),
    );
    this.#rules = next;
    this.#index(next);
  }).bind(this);

  sessionFor(agentId: string | null, address: string): Extract<BrowserTabSession, { kind: "site" }> | undefined {
    const origin = requestOrigin(address);
    const rules = this.list();
    if (!origin || !this.#families.has(siteFamily(new URL(origin)))) return undefined;
    if (!agentId || !rules.sites.some((site) => site.origin === origin && site.agentIds.includes(agentId)))
      throw siteLoginDenied();
    return { kind: "site", origin };
  }

  allows(session: BrowserTabSession | undefined, agentId: string | null, address: string, frame = true): boolean {
    if (!this.#rules) return false;
    if (session?.kind !== "site" && this.#families.size === 0) return true;
    const origin = requestOrigin(address);
    if (session?.kind === "site") {
      if (
        !agentId ||
        !this.#rules.sites.some((site) => site.origin === session.origin && site.agentIds.includes(agentId))
      )
        return false;
      if (!origin) return !frame || address === "about:blank" || address === "about:srcdoc";
      if (session.origin === origin) return true;
      return !frame && !this.#families.has(siteFamily(new URL(origin)));
    }
    return !origin || !this.#families.has(siteFamily(new URL(origin)));
  }
}
