import { BadRequestException } from '@nestjs/common';
import { z } from 'zod';

const archived = z.string().uuid();
const live = z
  .string()
  .max(8192)
  .regex(/^[\w-]+\.[\w-]+$/);
export const mentionId = z.union([archived, live]);

type MentionReference =
  | { kind: 'archived'; id: string }
  | { kind: 'live'; id: string };

// Shape selects the lookup path. A live ID must still pass the channel-bound
// signature check, while a UUID must belong to the current archive generation.
export function mentionReference(id: string): MentionReference {
  if (archived.safeParse(id).success) return { kind: 'archived', id };
  if (live.safeParse(id).success) return { kind: 'live', id };
  throw new BadRequestException();
}
