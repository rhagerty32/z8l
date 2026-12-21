import { useEffect } from "react";
import { refreshGoHighLevelStatus, useGoHighLevel } from "./gohighlevelStore";
import { hubspotAddressConfigured, useHubSpot } from "./hubspotStore";
import { grokBotConfigured, museConfigured, useIntegrations } from "./integrations";
import { refreshLinearStatus, useLinear } from "./linearStore";
import type { PluginHeaderId } from "./pluginHeaderOrder";
import { refreshSlackStatus, useSlack } from "./slackStore";
import { refreshTickTickStatus, useTickTick } from "./ticktickStore";

/**
 * Which plugins are connected/active — the same test as the green dot in
 * Settings › Plugins. Inactive plugins still list in Settings (to connect),
 * but stay out of context menus, the thread header, composer menus, and the
 * command palette.
 */
export type ActivePlugins = Record<PluginHeaderId | "hubspot", boolean>;

export function useActivePlugins(): ActivePlugins {
  const { grokBot, muse } = useIntegrations();
  const hubspot = useHubSpot();
  const slack = useSlack();
  const linear = useLinear();
  const ticktick = useTickTick();
  const gohighlevel = useGoHighLevel();

  useEffect(() => {
    void refreshSlackStatus();
    void refreshLinearStatus();
    void refreshTickTickStatus();
    void refreshGoHighLevelStatus();
  }, []);

  return {
    grok: grokBot.enabled && grokBotConfigured(grokBot),
    muse: muse.enabled && museConfigured(muse),
    slack: slack.configured,
    linear: linear.configured,
    ticktick: ticktick.configured,
    gohighlevel: gohighlevel.configured,
    // HubSpot's green dot is API-configured (BCC-only reads "partial"), but
    // BCC logging works on its own, so either counts as active for menus.
    hubspot: hubspot.apiConfigured || hubspotAddressConfigured(hubspot.bccAddress),
  };
}
