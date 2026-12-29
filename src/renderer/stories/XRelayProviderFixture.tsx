import {
  type AgentModelId,
  type AgentProviderId,
  agentProviderName,
  DEFAULT_PROVIDER_ACCOUNT_ID,
  type ProviderAccountStatus,
} from "@openbot/contracts/ipc";
import type { ProviderPickerOption } from "@openbot/ui/components/ProviderPicker";
import type { ProviderAccountActions } from "@openbot/ui/components/provider-accounts";
import type { AccountUsageProviderRow } from "@openbot/ui/features/account/account-usage-view";
import { createSignal } from "solid-js";
import { XRelayProviderAccountsView } from "../src/features/settings/XRelayProviderAccounts";

function primaryAccount(): ProviderAccountStatus {
  return { id: DEFAULT_PROVIDER_ACCOUNT_ID, label: null, email: "ada@example.com", state: "connected", message: null };
}

function initialProvider(id: AgentProviderId): ProviderPickerOption {
  return {
    id,
    name: agentProviderName(id),
    state: id === "codex" ? "available" : "sign-in-required",
    accounts: id === "codex" ? [primaryAccount()] : [],
    email: id === "codex" ? primaryAccount().email : null,
    runtimeStatus: { phase: "ready", progress: null, message: null, version: "1.0.0" },
  };
}

const usage: AccountUsageProviderRow = {
  provider: "codex",
  accountId: DEFAULT_PROVIDER_ACCOUNT_ID,
  name: agentProviderName("codex"),
  accountName: primaryAccount().email ?? undefined,
  remainingPercent: 74,
  tone: "neutral",
  windows: [
    { label: "5 hours", remainingPercent: 74, tone: "neutral", durationMins: 300, resetsAt: null, resetsAtLabel: null },
  ],
  ringWindows: [],
  money: [],
  reportsUsage: true,
  sharedQuotaWith: null,
  sameAccountAs: null,
  readFailed: false,
  readFailedCause: null,
  verifyAccount: false,
};

export function XRelayProviderFixture() {
  const [options, setOptions] = createSignal<ProviderPickerOption[]>(
    (["codex", "claude", "copilot"] as const).map(initialProvider),
  );
  const [visibility, setVisibility] = createSignal<Partial<Record<AgentProviderId, AgentModelId[]>>>({});
  let serial = 1;
  function change(id: AgentProviderId, edit: (row: ProviderPickerOption) => Partial<ProviderPickerOption>) {
    setOptions((rows) => rows.map((row) => (row.id === id ? { ...row, ...edit(row) } : row)));
  }
  function signIn(provider: AgentProviderId) {
    change(provider, (row) => ({
      state: "available",
      email: primaryAccount().email,
      accounts: [primaryAccount(), ...(row.accounts ?? []).filter((item) => item.id !== DEFAULT_PROVIDER_ACCOUNT_ID)],
    }));
  }
  const actions: ProviderAccountActions = {
    local: true,
    signOutKeepsAccounts: true,
    poolStrategy: true,
    connect: async (provider, accountId) => {
      if (accountId !== null) {
        change(provider, (row) => ({
          accounts: row.accounts?.map((account) =>
            account.id === accountId ? { ...account, state: "connected" } : account,
          ),
        }));
        return;
      }
      serial++;
      const extra: ProviderAccountStatus = {
        id: "a" + serial.toString(16).padStart(16, "0"),
        label: null,
        email: "ada+" + serial + "@example.com",
        state: "connected",
        message: null,
      };
      change(provider, (row) => ({ accounts: [...(row.accounts ?? []), extra] }));
    },
    cancel: async () => undefined,
    rename: async (provider, id, label) => {
      change(provider, (row) => ({
        accounts: row.accounts?.map((item) => (item.id === id ? { ...item, label } : item)),
      }));
    },
    remove: async (provider, id) => {
      change(provider, (row) => {
        const accounts = row.accounts?.filter((item) => item.id !== id) ?? [];
        const pool = row.accountPool;
        const leftOut = pool?.leftOut.filter((item) => item !== id) ?? [];
        const inUse = accounts.find((item) => !leftOut.includes(item.id))?.id ?? null;
        return { accounts, accountPool: pool && accounts.length > 1 ? { ...pool, leftOut, inUse } : undefined };
      });
    },
    signOut: async (provider) => {
      change(provider, (row) => {
        const accounts = row.accounts?.map((item) =>
          item.id === DEFAULT_PROVIDER_ACCOUNT_ID ? { ...item, state: "signed-out" as const } : item,
        );
        return {
          accounts,
          state: accounts?.some((item) => item.state === "connected") ? "available" : "sign-in-required",
          email: null,
          accountPool: undefined,
        };
      });
    },
    setPool: async (provider, enabled, leftOut, strategy) => {
      change(provider, (row) => ({
        accountPool: enabled
          ? {
              leftOut: [...leftOut],
              inUse: row.accounts?.find((item) => !leftOut.includes(item.id) && item.state === "connected")?.id ?? null,
              strategy: strategy ?? row.accountPool?.strategy ?? "fillFirst",
            }
          : undefined,
      }));
    },
  };
  const quota = () =>
    options().some(
      (item) =>
        item.id === "codex" &&
        item.accounts?.some((account) => account.id === DEFAULT_PROVIDER_ACCOUNT_ID && account.state === "connected"),
    )
      ? [usage]
      : [];
  return (
    <XRelayProviderAccountsView
      options={options()}
      accountActions={actions}
      usage={quota()}
      connection={{ connectKind: () => "browser", alternativeKind: () => null, connect: signIn, alternative: signIn }}
      onSetProviderOn={(id, on) => change(id, () => ({ off: !on }))}
      modelVisibility={(provider) => {
        const names = provider === "claude" ? ["Sonnet", "Opus"] : ["GPT-5", "GPT-5 mini"];
        const models = names.map((name) => ({ id: name.toLowerCase().replaceAll(" ", "-"), name }));
        return {
          get list() {
            const shown = visibility()[provider];
            return { provider, models, shown: shown ?? models.map((model) => model.id), changed: Boolean(shown) };
          },
          error: null,
          onChange: (shown) => setVisibility((current) => ({ ...current, [provider]: shown })),
          onReset: () => setVisibility((current) => ({ ...current, [provider]: undefined })),
        };
      }}
    />
  );
}
