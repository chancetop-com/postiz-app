import type { Integrations } from '@gitroom/frontend/components/launches/calendar.context';

// Existing posts keep their original channels, including those awaiting reconnect.
export const canSelectForNewPost = (channel: Integrations) =>
  !channel.inBetweenSteps && !channel.disabled && !channel.refreshNeeded;

type TemplatePost = { integration: { id: string } };

// Saving a Set replaces its entire contents. Carry hidden rows through unchanged,
// but respect deliberate removals of channels that were available to the editor.
export function mergeTemplatePosts(
  original: TemplatePost[],
  edited: TemplatePost[],
  selectable: Integrations[]
) {
  const visible = new Set(selectable.map((channel) => channel.id));
  const remaining = new Map(edited.map((post) => [post.integration.id, post]));
  const result: TemplatePost[] = [];
  for (const post of original) {
    const id = post.integration.id;
    const replacement = remaining.get(id);
    if (replacement) result.push(replacement);
    else if (!visible.has(id)) result.push(post);
    remaining.delete(id);
  }
  return [...result, ...remaining.values()];
}
