import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { chromium } from "playwright-core";
import { dockStoryOptions } from "./browser-fixture";

const { storybook, browserExecutable } = dockStoryOptions();
const out = resolve(import.meta.dirname, "../.openbot-build/x6-account-and-diagrams/accounts");
await mkdir(out, { recursive: true });
const browser = await chromium.launch(
  browserExecutable ? { executablePath: resolve(browserExecutable) } : { channel: "chrome" },
);
const page = await browser.newPage({ viewport: { width: 1376, height: 810 }, reducedMotion: "reduce" });
const errors: string[] = [];
const checks: string[] = [];
const blocked: string[] = [];
page.on("pageerror", (error) => errors.push(error.message));
await page.route("**/*", (route) => {
  const url = new URL(route.request().url());
  if (url.origin === new URL(storybook).origin || url.protocol === "blob:" || url.protocol === "data:")
    return route.continue();
  blocked.push(url.origin);
  return route.abort();
});
const click = (name: string | RegExp) => page.getByRole("button", { name, exact: typeof name === "string" }).click();
const visible = (text: string) => page.getByText(text, { exact: true }).first().waitFor();
const capture = (file: string) => page.screenshot({ path: resolve(out, file + ".png"), animations: "disabled" });
let passed = false;
try {
  page.setDefaultTimeout(12000);
  page.setDefaultNavigationTimeout(60000);
  await page.goto(storybook + "/iframe.html?id=rakitron-x-relay--gateway&viewMode=story", {
    waitUntil: "domcontentloaded",
  });
  await click("X Relay");
  await visible("ada@example.com");
  await click(/Add another ChatGPT account/i);
  await visible("ada+2@example.com");
  await capture("local-pool");
  await click("More actions for ada+2@example.com");
  await page.getByRole("menuitem", { name: /Remove account/ }).click();
  await click("Remove account");
  await page.getByText("ada+2@example.com", { exact: true }).waitFor({ state: "hidden" });
  checks.push("Add and remove a second local ChatGPT account.");
  await click(/^Claude\b/);
  await click("Connect Claude");
  await visible("ada@example.com");
  await click(/^GitHub Copilot\b/);
  await click("Connect GitHub Copilot");
  await visible("ada@example.com");
  checks.push("Connect Claude and Copilot through the local sign-in actions.");
  await click("Nougate");
  await page.getByLabel("Nouride dashboard URL").fill("https://gateway.example.test/dashboard/llm-gateway");
  await click("Sign in to Nouride");
  await click("Check connection");
  await visible("ada+1@example.com");
  await click("Add account");
  await click("Open sign-in page");
  const callback = page.getByLabel("Callback URL or authorization code");
  await callback.waitFor();
  await capture("oauth");
  await callback.fill("demo-callback");
  await click("Connect");
  await visible("ada+2@example.com");
  await capture("nougate-pool");
  checks.push("OAuth sign-in adds a second gateway account.");
  await click(/^GitHub Copilot\b/);
  await click("Add account");
  await visible("DEMO-1234");
  await click("Cancel");
  await visible("No account added");
  await click("Add account");
  await click("Open sign-in page");
  await click("Verify activation");
  await page.getByText(/Approval is still pending/).waitFor();
  await capture("device");
  await click("Verify activation");
  await visible("ada+1@example.com");
  assert.equal(await page.getByRole("button", { name: "Account limit reached" }).isEnabled(), false);
  await page.setViewportSize({ width: 380, height: 720 });
  const provider = page.getByRole("combobox", { name: "Providers", exact: true });
  assert.equal(await provider.inputValue(), "copilot");
  await capture("gateway-380");
  await provider.selectOption("codex");
  await visible("ada+2@example.com");
  assert.equal(await provider.inputValue(), "codex");
  checks.push("The narrow selector follows the current provider and can switch account pools.");
  await page.setViewportSize({ width: 1376, height: 810 });
  checks.push("Cancel and restart device activation, verify pending and successful approval, enforce account limit.");
  await click("End session");
  await visible("Connect to Nougate");
  await click("Custom APIs");
  await visible("Usage by provider");
  checks.push("End the isolated session and access the existing custom API settings.");
  assert.deepEqual(errors, []);
  assert.deepEqual(blocked, []);
  passed = true;
} finally {
  if (!passed) await capture("failure").catch(() => undefined);
  await browser.close();
  await writeFile(resolve(out, "report.json"), JSON.stringify({ passed, checks, errors, blocked }, null, 2));
  process.stdout.write(`${out} ${JSON.stringify(checks)}\n`);
}
