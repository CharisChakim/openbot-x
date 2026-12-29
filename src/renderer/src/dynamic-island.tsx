import { installPointerFocusGuard } from "@openbot/ui/pointer-focus";
import { render } from "@solidjs/web";
import { syncAppFonts } from "./appearance-choice";
import "./dev-worktree";
import { DynamicIslandSurface } from "./features/dynamic-island/DynamicIslandSurface";
import { I18nProvider } from "./i18n-context";
import { syncLogoColor } from "./logo-color";
import { markSoftwareRendering } from "./software-rendering";
import "./dynamic-island.css";

const root = document.getElementById("root");
if (!root) throw new Error("Renderer root element was not found.");

installPointerFocusGuard();
markSoftwareRendering();
document.documentElement.dataset.surface = "dynamic-island";
syncAppFonts();
syncLogoColor();
render(
  () => (
    <I18nProvider waitForLanguage>
      <DynamicIslandSurface />
    </I18nProvider>
  ),
  root,
);
