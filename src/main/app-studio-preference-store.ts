import { type AppStudioSetting, DEFAULT_APP_STUDIO } from "@openbot/contracts/ipc";
import { sourceText } from "@openbot/i18n/source";
import { Effect } from "effect";
import { createEnabledPreferenceStore, PreferenceFileFailure, type PreferenceStore } from "./preference-file";

type AppStudioPreferenceStore = PreferenceStore<AppStudioSetting>;

export function createAppStudioPreferenceStore(path: string): AppStudioPreferenceStore {
  return createEnabledPreferenceStore(path, DEFAULT_APP_STUDIO);
}

export type AppStudioControl = ReturnType<typeof appStudioControl>;

export function appStudioControl(store: AppStudioPreferenceStore, hasActiveMission = () => false) {
  return {
    get: () => store.get(),
    set: Effect.fn("AppStudio.set")(function* (enabled: boolean) {
      if (!enabled && hasActiveMission())
        return yield* new PreferenceFileFailure({ cause: new Error(sourceText("error.agent.missionBusy")) });
      return yield* store.set({ enabled });
    }),
  };
}
