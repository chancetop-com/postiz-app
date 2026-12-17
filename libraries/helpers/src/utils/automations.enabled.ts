// Both features share the Meta verification token. It is never sent to the client.
export const automationWebhooksEnabled = () =>
  !!process.env.AUTOMATIONS_VERIFY_TOKEN;

const switchedOn = (setting?: string) => {
  const value = setting?.trim().toLowerCase();
  return !!value && value !== 'false' && value !== '0';
};

export const commentAutomationsEnabled = () =>
  automationWebhooksEnabled() &&
  !switchedOn(process.env.COMMENT_AUTOMATIONS_WEBHOOKS_ONLY);

export const directMessagesEnabled = () =>
  switchedOn(process.env.DIRECT_MESSAGES_ENABLED);

// GET verification still requires the shared token. Existing signed POST
// deliveries can carry an opt-out for either feature.
export const metaWebhookIntakeEnabled = () =>
  automationWebhooksEnabled() || directMessagesEnabled();

// Compatibility name for full manual access, never a trigger for DM rules.
export const directMessagesAutomationsEnabled = () =>
  directMessagesEnabled() &&
  !switchedOn(process.env.DIRECT_MESSAGES_WEBHOOKS_ONLY);

export const directMessagesTemplatesEnabled = () =>
  directMessagesAutomationsEnabled() &&
  switchedOn(process.env.DIRECT_MESSAGES_TEMPLATES_ENABLED);
