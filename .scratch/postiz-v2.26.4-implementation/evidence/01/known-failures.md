# Ticket 01 Known Compile Failures & Temporary Stubs

## 1. Raw Pre-Stub Failures on `stage/postiz-v2.26.4` Merge

Immediately after merging `stage/postiz-v2.26.4` (`71d445748b71bd23e52c7fcd6c08c98f713f4294`) into `ticket/01-merge-candidate` and running `pnpm install --frozen-lockfile --offline` + `pnpm run prisma-generate`, `pnpm run typecheck` and `pnpm run build` failed across 5 cross-file interface mismatches caused by temporarily holding side-preserving choices alongside auto-merged / upstream-only callers:

1. **Frontend (`StoreState.stripLinks` / `setStripLinks` missing)** — logs: `typecheck.log`, `build-root.log`:
   - `apps/frontend/src/components/launches/information.component.tsx(82,25): error TS2339: Property 'stripLinks' does not exist on type 'StoreState'.`
   - `apps/frontend/src/components/new-launch/manage.modal.tsx(168,25): error TS2339: Property 'stripLinks' does not exist on type 'StoreState'.`
   - `apps/frontend/src/components/new-launch/providers/high.order.provider.tsx(115,30): error TS2339: Property 'setStripLinks' does not exist on type 'StoreState'.`
   - Root cause: `apps/frontend/src/components/new-launch/store.ts` temporarily kept `--ours` (`M`), while auto-merged `manage.modal.tsx` / `high.order.provider.tsx` and upstream-only `information.component.tsx` reference `stripLinks` / `setStripLinks`.

2. **Backend (`TelegramProvider` missing import in `integrations.controller.ts`)** — logs: `typecheck-backend.log`, `build-backend.log`:
   - `apps/backend/src/api/routes/integrations.controller.ts(559,16): error TS2304: Cannot find name 'TelegramProvider'.`
   - Root cause: `ort` auto-merged upstream's `@Get('/telegram/links')` method (`new TelegramProvider().getBotLinks()`) into `M`'s `integrations.controller.ts`, where `M` had previously removed the `TelegramProvider` import.

3. **Backend (`PostsService.createPublicComment` 5th arg mismatch)** — logs: `typecheck-backend.log`, `build-backend.log`:
   - `apps/backend/src/api/routes/posts.controller.ts(104,7): error TS2554: Expected 4 arguments, but got 5.`
   - Root cause: `ort` auto-merged `org.id` as the 5th argument in `posts.controller.ts`, while `posts.service.ts` temporarily kept `--ours` (`M`, 4 parameters).

4. **Backend & Orchestrator (`OrganizationRepository.getAllUsersOrgs` missing `sendInfoEmails` select)** — logs: `typecheck-backend.log`, `typecheck-orchestrator.log`, `build-backend.log`, `build-orchestrator.log`:
   - `libraries/nestjs-libraries/src/database/prisma/notifications/notification.service.ts(109,41): error TS2339: Property 'sendInfoEmails' does not exist on type '{ id: string; email: string; sendSuccessEmails: boolean; sendFailureEmails: boolean; }'.`
   - Root cause: `ort` auto-merged `user.user.sendInfoEmails` check in `notification.service.ts`, while `organization.repository.ts` temporarily kept `--ours` (`M`) without selecting `sendInfoEmails: true` in `getAllUsersOrgs`.

5. **Backend & Orchestrator (`AzureBlobStorage` missing `IUploadProvider.isStoredUrl`)** — logs: `typecheck-backend.log`, `typecheck-orchestrator.log`, `build-backend.log`, `build-orchestrator.log`:
   - `libraries/nestjs-libraries/src/upload/azure.storage.ts(44,14): error TS2420: Class 'AzureBlobStorage' incorrectly implements interface 'IUploadProvider'. Property 'isStoredUrl' is missing in type 'AzureBlobStorage' but required in type 'IUploadProvider'.`
   - `libraries/nestjs-libraries/src/upload/upload.factory.ts(23,9): error TS2741: Property 'isStoredUrl' is missing in type 'AzureBlobStorage' but required in type 'IUploadProvider'.`
   - Root cause: `ort` auto-merged `isStoredUrl(url: string): boolean` into `IUploadProvider` (`upload.interface.ts`), while fork-only `azure.storage.ts` does not yet implement it.

## 2. Minimal Temporary Compile Stubs Applied on `ticket/01-merge-candidate`

So downstream parallel/early tickets (`02`–`05`) can run `pnpm run typecheck` and `pnpm run build` cleanly (`stage/postiz-v2.26.4` itself remains pure side-preserving at `71d445748b71bd23e52c7fcd6c08c98f713f4294`), the following 5 minimal temporary stubs were applied on `ticket/01-merge-candidate`, each tagged `// TEMPORARY (Ticket 01): ...`:

| # | File | Stub | Owning Ticket |
| ---: | --- | --- | --- |
| 1 | `apps/frontend/src/components/new-launch/store.ts` | Added `stripLinks: Record<string, boolean>` and `setStripLinks(id, stripLinks)` state | Ticket 10 |
| 2 | `apps/backend/src/api/routes/integrations.controller.ts` | Restored `import { TelegramProvider } from '@gitroom/nestjs-libraries/integrations/social/telegram.provider';` | Ticket 08 |
| 3 | `libraries/nestjs-libraries/src/database/prisma/posts/posts.service.ts` | Added optional unused 5th parameter `_orgId?: string` to `createPublicComment` (no org filtering yet) | Ticket 06 |
| 4 | `libraries/nestjs-libraries/src/database/prisma/organizations/organization.repository.ts` | Added `sendInfoEmails: true` to `user.select` in `getAllUsersOrgs` | Ticket 06 / 11 |
| 5 | `libraries/nestjs-libraries/src/upload/azure.storage.ts` | Added fail-closed `isStoredUrl(_url: string): boolean { return false; }` | Ticket 09 |

## 3. Post-Stub Verification Result

- `pnpm run prisma-generate` -> **exit 0** (`prisma-generate.log`)
- `pnpm run typecheck` (`typecheck:frontend`, `typecheck:backend`, `typecheck:orchestrator`) -> **exit 0** (`typecheck-after-stubs.log`)
- `NODE_OPTIONS="--max-old-space-size=4096" pnpm run build` (`frontend`, `backend`, `orchestrator`) -> **exit 0** (`build-after-stubs.log`)
