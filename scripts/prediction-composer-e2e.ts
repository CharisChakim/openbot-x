import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { chromium } from "playwright-core";
import { dockStoryOptions } from "./browser-fixture";

const { storybook, browserExecutable } = dockStoryOptions();
const browser = await chromium.launch({ executablePath: browserExecutable, headless: true });
const report: { passed: boolean; checks: string[] } = { passed: false, checks: [] };
const out = resolve(import.meta.dirname, "../.openbot-build/prediction-composer-e2e");
const prediction = "Apply the recommended next step.";
try {
  const page = await browser.newPage({ viewport: { width: 760, height: 640 } });
  const composer = page.locator(".composer [contenteditable='true']:visible").first();
  const ghost = page.locator(".composer-editor-suggestion-text:visible");
  const sendCount = () => page.evaluate(() => document.documentElement.dataset.predictionSends);
  async function open(story: string) {
    await page.goto(`${storybook}/iframe.html?id=conversation-conversation--prediction-${story}&viewMode=story`);
    await composer.waitFor({ timeout: 40_000 });
    await page.getByText("The review is complete.", { exact: false }).first().waitFor();
    assert.equal(await page.locator(".composer-follow-ups").count(), 0, "Hardcoded chips rendered");
    assert.equal(await sendCount(), "0");
  }
  await open("absent");
  assert.equal(await ghost.count(), 0);
  await composer.focus();
  await composer.press("Tab");
  assert.equal(await composer.innerText(), "");
  assert.equal(
    await composer.evaluate((el) => document.activeElement === el),
    false,
    "Tab must move focus without prediction",
  );
  assert.equal(await sendCount(), "0");
  report.checks.push("No fallback chips; no ghost; Tab moves focus without prediction");
  await open("delivered");
  await ghost.waitFor();
  assert.equal(await ghost.innerText(), prediction);
  await composer.focus();
  await composer.press("Shift+Tab");
  assert.equal(await composer.innerText(), "", "Shift+Tab must not accept");
  await composer.focus();
  await composer.press("Tab");
  assert.equal(await composer.innerText(), prediction);
  assert.equal(await sendCount(), "0", "Tab sent a message");
  await composer.fill("My own editable next step");
  assert.equal(await composer.innerText(), "My own editable next step");
  await composer.fill("");
  assert.equal(await ghost.count(), 0, "Accepted suggestion reappeared after clearing");
  report.checks.push(
    "Real synthetic provider event renders ghost; Tab fills editable draft, never sends; clearing does not restore it",
  );
  await open("delivered");
  await ghost.waitFor();
  await composer.focus();
  await composer.press("Escape");
  assert.equal(await ghost.count(), 0);
  assert.equal(await composer.innerText(), "");
  await open("delivered");
  await ghost.waitFor();
  await composer.fill("Keep my draft");
  await composer.press("Tab");
  assert.equal(await composer.innerText(), "Keep my draft", "Prediction overwrote user draft");
  assert.equal(await sendCount(), "0");
  await composer.fill("");
  assert.equal(await ghost.count(), 0);
  report.checks.push("Escape dismisses; draft is preserved; clearing typed draft does not revive prediction");
  await open("stale");
  assert.equal(await ghost.count(), 0, "Stale turn prediction displayed");
  report.checks.push("Prediction from older turn does not appear");
  await page.goto(
    `${storybook}/iframe.html?id=conversation-agent-thread-steps--completed-without-prediction&viewMode=story`,
  );
  await page.locator(".composer [contenteditable='true']:visible").first().waitFor({ timeout: 40_000 });
  assert.equal(await page.locator(".composer-follow-ups").count(), 0, "Side-thread fallback chips rendered");
  assert.equal(await ghost.count(), 0);
  report.checks.push("Completed side thread has no hardcoded chips or fabricated prediction");
  report.passed = true;
} finally {
  await browser.close();
  await mkdir(out, { recursive: true });
  await writeFile(resolve(out, "report.json"), JSON.stringify(report, null, 2));
  process.stdout.write(JSON.stringify(report) + "\n");
}
