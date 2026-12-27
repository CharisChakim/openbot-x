import { adminRoute, boolean, empty, fields, identifier, list, type OptionalRouteCodec, string } from "./admin-wire";

export const BROWSER_SITE_LOGINS_CAPABILITY = "browser-site-logins-v1";
export const BROWSER_SITE_LOGINS_ROUTES = {
  list: "/v1/admin/browser-site-logins",
  set: "/v1/admin/browser-site-logins/set",
} as const;

const origin = string(512);
export const BROWSER_SITE_LOGINS_CODECS: ReadonlyMap<string, OptionalRouteCodec> = new Map([
  [
    BROWSER_SITE_LOGINS_ROUTES.list,
    adminRoute(empty, fields({ sites: list(fields({ origin, agentIds: list(identifier, 10000) }), 100) })),
  ],
  [BROWSER_SITE_LOGINS_ROUTES.set, adminRoute(fields({ origin, agentId: identifier, allowed: boolean }), empty)],
]);
