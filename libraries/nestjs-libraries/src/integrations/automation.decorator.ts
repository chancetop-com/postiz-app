import 'reflect-metadata';
import {
  commentAutomationsEnabled,
  directMessagesAutomationsEnabled,
} from '@gitroom/helpers/utils/automations.enabled';

export type AutomationActionType = 'reply' | 'dm';

export interface AutomationActionParams {
  // reply: a public reply to the comment, dm: a private message to the commenter
  type: AutomationActionType;
  title: string;
  description: string;
  // the permissions the channel must have granted for this action to run
  scopes: string[];
  maxLength: number;
  // false when the platform shows links in this message as plain text
  linksClickable: boolean;
}

// For the three Meta logins the inbox grants are exactly those required for
// private comment replies. Both use the same optional set, never a base grant.
export const requestedScopes = (provider: {
  scopes: string[];
  optionalScopes?: string[];
  commentScopes?: string[];
}) => {
  const optional =
    commentAutomationsEnabled() || directMessagesAutomationsEnabled();
  return [
    ...new Set([
      ...provider.scopes,
      ...(provider.commentScopes ?? []),
      ...(optional ? provider.optionalScopes || [] : []),
    ]),
  ];
};

// Marks a provider method as an automation action. The automation engine
// calls it as (integration, comment, message) and expects { id } back.
export function AutomationAction(params: AutomationActionParams) {
  return function (target: any, propertyKey: string | symbol) {
    // Retrieve existing metadata or initialize an empty array
    const existingMetadata =
      Reflect.getMetadata('custom:automation', target) || [];

    // Add the metadata information for this method
    existingMetadata.push({ methodName: propertyKey, ...params });

    // Define metadata on the class prototype (so it can be retrieved from the class)
    Reflect.defineMetadata('custom:automation', existingMetadata, target);
  };
}
