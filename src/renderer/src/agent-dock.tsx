import { installPointerFocusGuard } from "@openbot/ui/pointer-focus";
import { render } from "@solidjs/web";
import { syncAppearance } from "./appearance-choice";
import "./dev-worktree";
import { AgentDockSurface } from "./features/agent-dock/AgentDockSurface";
import { ChatChartProvider } from "./features/conversation/chat-chart";
import { I18nProvider } from "./i18n-context";
import { syncLogoColor } from "./logo-color";
import { markSoftwareRendering } from "./software-rendering";
import "./agent-dock.css";

const root = document.getElementById("root");
if (!root) throw new Error("Renderer root element was not found.");

installPointerFocusGuard();
markSoftwareRendering();
document.documentElement.dataset.surface = "agent-dock";
syncAppearance({ sweep: false });
syncLogoColor();
render(
  () => (
    <I18nProvider waitForLanguage>
      <ChatChartProvider>
        <AgentDockSurface />
      </ChatChartProvider>
    </I18nProvider>
  ),
  root,
);
