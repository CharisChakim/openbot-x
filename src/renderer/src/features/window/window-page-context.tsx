import { OPENBOT_X_BUILD } from "@openbot/contracts/app-language";
import {
  type CreditsMenu,
  createCreditsSummary,
  creditServerPictures,
} from "@openbot/ui/features/credits/credits-store";
import type { SettingsPageBack, SettingsPagePlacement } from "@openbot/ui/features/settings/SettingsDialogShell";
import { createEffect, createMemo, createSignal, onCleanup, untrack } from "solid-js";
import { appPort } from "../../app-port";
import { useLayout } from "../../layout";
import { createSimpleContext } from "../../simple-context";
import { useAuth } from "../account/account-context";
import { useServerSettings } from "../servers/server-settings";
import { useServers } from "../servers/servers-context";
import { useSettings } from "../settings/settings-context";
import { useUsage } from "../usage/usage-context";

export type WindowPage =
  | "agents"
  | "tasks"
  | "schedule"
  | "workflows"
  | "usage"
  | "library"
  | "game-studio"
  | "crm"
  | "tables"
  | "email"
  | "dashboard"
  | "marketplace"
  | "settings"
  | "server-settings"
  | "credits"
  | "pricing";

export type DesktopWindowPage = WindowPage | "nouride" | "x-relay";

export type WindowPageKind = "agents" | "settings" | "titled";

export function windowPageKind(page: DesktopWindowPage): WindowPageKind {
  if (page === "settings" || page === "server-settings") return "settings";
  return page === "agents" || page === "tasks" ? "agents" : "titled";
}

export interface PricingPagePlacement {
  mount: () => HTMLElement | undefined;
  open: (leave: () => void) => void;
  close: () => void;
}

export type SettingsKind = "personal" | "server";

const context = createSimpleContext({
  name: "WindowPageProvider",
  init: () => {
    const layout = useLayout();
    const settings = useSettings();
    const serverSettings = useServerSettings();
    const usage = useUsage();
    const { activeServer, activeServerId, hostStatus, servers } = useServers();
    const creditsShown = () => !OPENBOT_X_BUILD || activeServer()?.hosted === true;
    const { signedInAccount } = useAuth();
    const credits = createCreditsSummary(
      () => appPort().credits,
      () => (creditsShown() ? (signedInAccount()?.id ?? null) : null),
    );
    const serverPictures = creditServerPictures(servers, () => hostStatus().serverId);
    const [creditsChanges, setCreditsChanges] = createSignal(0);
    onCleanup(
      appPort().agent.onScopedEvent(({ event }) => {
        if (event.type !== "openbot-credits-changed" || !creditsShown()) return;
        credits.refresh();
        setCreditsChanges((count) => count + 1);
      }),
    );
    const [settingsMounts, setSettingsMounts] = createSignal<SettingsPagePlacement | undefined>();
    const [serverSettingsQuery, setServerSettingsQuery] = createSignal("");
    const [openFirstServerSectionRequest, setOpenFirstServerSectionRequest] = createSignal(0);

    const [pricingLeave, setPricingLeave] = createSignal<(() => void) | null>(null);
    const [pricingMount, setPricingMount] = createSignal<HTMLElement | undefined>();
    function leavePricing() {
      const leave = untrack(pricingLeave);
      if (!leave) return;
      setPricingLeave(null);
      setPricingMount(undefined);
      leave();
    }

    function openOnActiveServer(open: (serverId: string) => void) {
      leavePricing();
      const serverId = activeServerId();
      if (serverId) open(serverId);
    }
    const [creditsOpen, setCreditsOpen] = createSignal<{ serverId: string | null } | null>(null);
    const [xRelayOpen, setXRelayOpen] = createSignal(false);
    const [nourideMode, setNourideMode] = createSignal<"chat" | "connect" | null>(null);
    function closeCredits() {
      if (untrack(creditsOpen)) setCreditsOpen(null);
    }
    const pricing: PricingPagePlacement = {
      mount: pricingMount,
      open: (leave) => {
        closeCredits();
        setPricingLeave(() => leave);
      },
      close: () => {
        setPricingLeave(null);
        setPricingMount(undefined);
      },
    };

    const basePage = createMemo<WindowPage>(() => {
      if (serverSettings.serverSettingsOpen()) return "server-settings";
      if (settings.appSettingsOpen()) return "settings";
      if (settings.skillsMarketplaceOpen()) return "marketplace";
      return usage.state.serverId ? usage.state.view : "agents";
    });
    const page = createMemo<DesktopWindowPage>(() => {
      if (pricingLeave()) return "pricing";
      if (creditsShown() && creditsOpen()) return "credits";
      const base = basePage();
      if (base === "agents" && xRelayOpen() && activeServer()?.kind === "local") return "x-relay";
      return base === "agents" && nourideMode() ? "nouride" : base;
    });

    createEffect(basePage, (next, previous) => {
      if (previous !== undefined) leavePricing();
      if (next !== "agents") {
        setNourideMode(null);
        setXRelayOpen(false);
      }
    });

    createEffect(settings.appSettingsOpenRequest, (request, previous) => {
      if (previous === undefined || request === previous) return;
      leavePricing();
      closeCredits();
      usage.dismissUsage();
      if (untrack(settings.skillsMarketplaceOpen)) settings.setSkillsMarketplaceOpen(false);
      if (untrack(serverSettings.serverSettingsOpen)) serverSettings.setServerSettingsOpen(false);
    });

    createEffect(serverSettings.serverSettingsOpenRequest, (request, previous) => {
      if (previous === undefined || request === previous) return;
      leavePricing();
      closeCredits();
      usage.dismissUsage();
      if (untrack(settings.skillsMarketplaceOpen)) settings.setSkillsMarketplaceOpen(false);
      if (untrack(settings.appSettingsOpen)) settings.setAppSettingsOpen(false);
    });

    createEffect(
      () => usage.state.serverId,
      (serverId) => {
        if (!serverId) return;
        closeCredits();
        if (untrack(settings.appSettingsOpen)) settings.setAppSettingsOpen(false);
        if (untrack(serverSettings.serverSettingsOpen)) serverSettings.setServerSettingsOpen(false);
        if (untrack(settings.skillsMarketplaceOpen)) settings.setSkillsMarketplaceOpen(false);
      },
    );

    createEffect(settings.skillsMarketplaceOpen, (open) => {
      if (!open) return;
      closeCredits();
      usage.dismissUsage();
      if (untrack(settings.appSettingsOpen)) settings.setAppSettingsOpen(false);
      if (untrack(serverSettings.serverSettingsOpen)) serverSettings.setServerSettingsOpen(false);
    });

    createEffect(activeServerId, (serverId, previous) => {
      if (previous === undefined || serverId === previous || !serverId) return;
      setNourideMode(null);
      setXRelayOpen(false);
      if (previous) closeCredits();
      if (untrack(serverSettings.serverSettingsOpen)) untrack(() => serverSettings.openServerSettings(serverId, null));
    });

    const [personalBack, setPersonalBack] = createSignal<SettingsPageBack | null>(null);
    const [serverBack, setServerBack] = createSignal<SettingsPageBack | null>(null);
    const [marketplaceBack, setMarketplaceBack] = createSignal<SettingsPageBack | null>(null);
    const placementFor = (kind: SettingsKind) =>
      createMemo<SettingsPagePlacement | undefined>(() => {
        const mounts = settingsMounts();
        if (!mounts || page() !== (kind === "personal" ? "settings" : "server-settings")) return undefined;
        return { ...mounts, onBack: (back) => (kind === "personal" ? setPersonalBack(back) : setServerBack(back)) };
      });
    const placements = { personal: placementFor("personal"), server: placementFor("server") };

    function settingsPlacement(kind: SettingsKind): SettingsPagePlacement | undefined {
      return placements[kind]();
    }

    function pageBack(): SettingsPageBack | null {
      if (page() === "settings") return personalBack();
      if (page() === "marketplace") return marketplaceBack();
      return page() === "server-settings" ? serverBack() : null;
    }

    function showAgents() {
      setNourideMode(null);
      setXRelayOpen(false);
      leavePricing();
      closeCredits();
      settings.setAppSettingsOpen(false);
      serverSettings.setServerSettingsOpen(false);
      settings.setSkillsMarketplaceOpen(false);
      usage.dismissUsage();
      layout.setNarrowPane("conversation");
    }

    function openCredits(serverId: string | null) {
      if (
        !creditsShown() ||
        (OPENBOT_X_BUILD && serverId && !servers().some((server) => server.id === serverId && server.hosted))
      )
        return;
      setNourideMode(null);
      leavePricing();
      usage.dismissUsage();
      if (untrack(settings.appSettingsOpen)) settings.setAppSettingsOpen(false);
      if (untrack(serverSettings.serverSettingsOpen)) serverSettings.setServerSettingsOpen(false);
      if (untrack(settings.skillsMarketplaceOpen)) settings.setSkillsMarketplaceOpen(false);
      setCreditsOpen({ serverId });
    }

    return {
      page,
      conversationCovered: () => page() !== "agents" || (layout.narrowWindow() && layout.narrowPane() === "workspace"),
      setSettingsMounts,
      settingsPlacement,
      serverSettingsQuery,
      setServerSettingsQuery: (query: string) => setServerSettingsQuery(query),
      openFirstServerSectionRequest,
      openFirstServerSection: () => setOpenFirstServerSectionRequest((request) => request + 1),
      pageBack,
      setMarketplaceBack: (back: SettingsPageBack | null) => setMarketplaceBack(back),
      pricing,
      setPricingMount: (element: HTMLElement | undefined) => setPricingMount(element),
      leavePricing,
      creditsServerId: () => creditsOpen()?.serverId ?? null,
      creditServerPictures: serverPictures,
      creditsShown,
      creditsAvailable: () => creditsShown() && credits.available(),
      adoptCredits: credits.adopt,
      creditsChanges,
      creditsMenu: (): CreditsMenu => ({
        state: creditsShown() ? credits.state() : null,
        localServerId: hostStatus().serverId,
        serverPictures,
        onOpen: openCredits,
        onRefresh: credits.refresh,
      }),
      openCredits,
      nourideMode,
      openXRelay() {
        if (!OPENBOT_X_BUILD || activeServer()?.kind !== "local") return;
        showAgents();
        setXRelayOpen(true);
      },
      openNouride(mode: "chat" | "connect" = "chat") {
        showAgents();
        setNourideMode(mode);
      },
      showAgents,
      toggleAgentList() {
        const listShown = page() === "agents" && layout.narrowPane() === "workspace";
        showAgents();
        if (!listShown) layout.setNarrowPane("workspace");
      },
      openTasks(source: HTMLElement | null) {
        openOnActiveServer((serverId) => usage.openTasks(serverId, source));
      },
      openSchedule(source: HTMLElement | null) {
        openOnActiveServer((serverId) => usage.openSchedule(serverId, source));
      },
      openWorkflows(source: HTMLElement | null, workflow?: { serverId: string; workflowId: string }) {
        leavePricing();
        const serverId = workflow?.serverId ?? activeServerId();
        if (serverId) usage.openWorkflows(serverId, source, workflow?.workflowId);
      },
      openUsage(source: HTMLElement | null) {
        openOnActiveServer((serverId) => usage.openUsage(serverId, source));
      },
      openLibrary(source: HTMLElement | null) {
        openOnActiveServer((serverId) => usage.openLibrary(serverId, source));
      },
      openCrm(source: HTMLElement | null, connectors = false) {
        openOnActiveServer((serverId) => usage.openCrm(serverId, source, connectors));
      },
      openGameStudio(source: HTMLElement | null) {
        openOnActiveServer((serverId) => usage.openGameStudio(serverId, source));
      },
      openTables(name: string) {
        openOnActiveServer((serverId) => usage.openTables(serverId, name));
      },
      openEmail(source: HTMLElement | null) {
        openOnActiveServer((serverId) => usage.openEmail(serverId, source));
      },
      openDashboard(source: HTMLElement | null) {
        openOnActiveServer((serverId) => usage.openDashboard(serverId, source));
      },
      openSettings(source: HTMLElement | null) {
        leavePricing();
        settings.openAppSettings(source);
      },
    };
  },
});

export const WindowPageProvider = context.provider;
export const useWindowPage = context.use;
