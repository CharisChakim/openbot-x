import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { isNewerRelease } from "@openbot/contracts/release-version";
import type { AppTranslate } from "@openbot/i18n";
import { Effect, Schema } from "effect";
import { Notification, shell } from "electron";
import { showRetainedNotification } from "./desktop-notifications";

const latestRelease = Schema.decodeUnknownSync(
  Schema.Struct({
    tag_name: Schema.String.check(Schema.isPattern(/^v\d+\.\d+\.\d+$/u), Schema.isMaxLength(64)),
    draft: Schema.Literal(false),
    prerelease: Schema.Literal(false),
  }),
);

export const checkNourideRelease = Effect.fn("NourideRelease.check")(function* (
  directory: string,
  translate: AppTranslate,
) {
  if (!Notification.isSupported()) return;
  yield* Effect.tryPromise(async (signal) => {
    const response = await fetch("https://api.github.com/repos/nouverse/nouride/releases/latest", {
      redirect: "error",
      signal: AbortSignal.any([signal, AbortSignal.timeout(15000)]),
      headers: { "User-Agent": "OpenBot-X" },
    });
    if (!response.ok) return;
    const release = latestRelease(await response.json());
    const version = release.tag_name.slice(1);
    const seen = join(directory, "nouride-version.txt");
    const previous = await readFile(seen, "utf8").catch(() => "0.8.72");
    if (!isNewerRelease(version, previous)) return;
    const notice = new Notification({
      title: translate("update.custom.nouride", { version }),
      body: translate("update.custom.nourideBody"),
    });
    notice.on("click", () => {
      void shell
        .openExternal("https://github.com/nouverse/nouride/releases/tag/" + release.tag_name)
        .catch(() => undefined);
    });
    showRetainedNotification(notice);
    await writeFile(seen, version);
  }).pipe(Effect.ignore);
});
