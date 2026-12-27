import type { TranslatedLocale } from "@openbot/i18n";
import { summarizeWhatsNew, type WhatsNewNotes, type WhatsNewRelease } from "@openbot/ui/features/updates/whats-new";
import { createEffect, createStore, onSettled } from "solid-js";
import { useI18n } from "../../i18n-context";
import { usePlatform } from "../../platform";
import { createSimpleContext } from "../../simple-context";
import { updatesPort } from "./updates-port";
import {
  claimWhatsNewVersion,
  compareReleaseVersions,
  readWhatsNewVersion,
  releaseVersion,
  selectWhatsNewReleases,
} from "./whats-new-history";
import { loadWhatsNewReleases } from "./whats-new-releases";

const WhatsNew = createSimpleContext({
  name: "WhatsNew",
  init: (props: {
    loadReleases?: (signal: AbortSignal, locale: TranslatedLocale) => Promise<readonly WhatsNewRelease[]>;
  }) => {
    const platform = usePlatform();
    const i18n = useI18n();
    const storage = {
      getItem: (key: string) => window.localStorage.getItem(key),
      setItem: (key: string, value: string) => window.localStorage.setItem(key, value),
    };
    const previous = readWhatsNewVersion(storage);
    const [state, setState] = createStore<{
      open: boolean;
      version: string;
      officialVersion: string | null;
      previousVersion: string | null;
      notes: WhatsNewNotes;
    }>({ open: false, version: "", officialVersion: null, previousVersion: null, notes: { status: "loading" } });
    let initialized = false;
    let request = 0;
    let pending: AbortController | undefined;
    let shown: { locale: TranslatedLocale; automatic: boolean } | undefined;
    onSettled(() => () => {
      request++;
      pending?.abort();
    });

    async function load(automatic: boolean, version: string, from: string | null): Promise<void> {
      const id = ++request;
      pending?.abort();
      const controller = new AbortController();
      pending = controller;
      const locale = i18n.locale();
      shown = { locale, automatic };
      setState((draft) => {
        draft.version = version;
        draft.officialVersion = null;
        draft.previousVersion = from;
        draft.notes = { status: "loading" };
        if (!automatic) draft.open = true;
      });
      let notes: WhatsNewNotes;
      try {
        const whatsNewReleases = await (props.loadReleases ?? loadWhatsNewReleases)(
          AbortSignal.any([controller.signal, AbortSignal.timeout(10_000)]),
          locale,
        );
        notes = { status: "ready", releases: selectWhatsNewReleases(whatsNewReleases, version, from) };
      } catch {
        notes = { status: "failed" };
      }
      if (id !== request) return;
      if (automatic && !claimWhatsNewVersion(storage, version)) {
        shown = undefined;
        return;
      }
      const summary = notes.status === "ready" ? summarizeWhatsNew(notes.releases) : null;
      setState((draft) => {
        draft.notes = notes;
        if (automatic) draft.open = summary === null || summary.notices.length > 0 || summary.groups.length > 0;
      });
      if (!state.open) shown = undefined;
    }

    const supportsOfficial = () =>
      platform.appInfo()?.name === "OpenBot X" && !platform.secondaryWindow && !platform.landingPreview;

    async function showOfficial(version = "") {
      if (!supportsOfficial()) return;
      const id = ++request;
      pending?.abort();
      const locale = i18n.locale();
      shown = { locale, automatic: false };
      setState((draft) => {
        draft.officialVersion = version;
        draft.notes = { status: "loading" };
        draft.open = true;
      });
      try {
        const api = updatesPort().update;
        const latest = version || (await api.checkOfficialRelease());
        if (id !== request) return;
        if (!latest) {
          reopen();
          return;
        }
        setState((draft) => {
          draft.officialVersion = latest;
        });
        const notes = await api.getOfficialReleaseNotes(locale === "id" ? "id" : "en");
        if (id !== request) return;
        setState((draft) => {
          draft.notes = notes?.version === latest ? { status: "ready", releases: [notes] } : { status: "failed" };
        });
      } catch {
        if (id !== request) return;
        setState((draft) => {
          draft.notes = { status: "failed" };
        });
      }
    }

    function reload(automatic: boolean) {
      if (state.officialVersion !== null) void showOfficial(state.officialVersion);
      else void load(automatic, state.version, state.previousVersion);
    }

    createEffect(i18n.locale, (locale) => {
      if (!shown || shown.locale === locale) return;
      reload(shown.automatic && !state.open);
    });

    createEffect(platform.appInfo, (info) => {
      if (initialized || platform.landingPreview || !platform.appInfoLoadedFromHost()) return;
      const current = releaseVersion(
        info?.name === "OpenBot X" ? info.version.replace(/-x\.\d+$/u, "") : (info?.version ?? null),
      );
      if (current === null) return;
      initialized = true;
      if (previous !== null) claimWhatsNewVersion(storage, previous);
      setState((draft) => {
        draft.version = current;
      });
      if (previous === null) {
        claimWhatsNewVersion(storage, current);
      } else if (compareReleaseVersions(current, previous) > 0) {
        setState((draft) => {
          draft.previousVersion = previous;
        });
      }
    });

    let started = false;
    function start(): void {
      if (started || !state.version) return;
      started = true;
      if (state.previousVersion !== null) void load(true, state.version, state.previousVersion);
    }

    function reopen(): void {
      const version = state.version;
      if (!version) return;
      claimWhatsNewVersion(storage, version);
      started = true;
      void load(false, version, null);
    }

    return {
      state,
      start,
      reopen,
      supportsOfficial,
      showOfficial,
      retry: () => reload(false),
      close: () => {
        request++;
        pending?.abort();
        shown = undefined;
        setState((draft) => {
          draft.open = false;
        });
      },
    };
  },
});

export const WhatsNewProvider = WhatsNew.provider;
export const useWhatsNew = WhatsNew.use;
