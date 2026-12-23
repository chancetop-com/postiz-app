# Postiz

Use pnpm exclusively. Run lint from the repository root.

- `apps/frontend` contains the Next.js App Router. Read [the frontend instructions](apps/frontend/AGENTS.md) before frontend work.
- `apps/backend` contains NestJS API controllers. Follow Controller → Service → Repository, with a Manager between Controller and Service when needed.
- `apps/orchestrator` runs Temporal workflows and activities. Keep shared server logic in [libraries/nestjs-libraries](libraries/nestjs-libraries), including [Prisma services and repositories](libraries/nestjs-libraries/src/database/prisma).

## Frontend

Start with [the routes](apps/frontend/src/app) and [nearby components](apps/frontend/src/components). Match the existing UI and reuse project components. Build missing controls locally without installing UI components from npm.

Before styling a component, check [colors](apps/frontend/src/app/colors.scss), [global styles](apps/frontend/src/app/global.scss) and the [Tailwind 3 configuration](apps/frontend/tailwind.config.cjs). Avoid deprecated `--color-custom*` variables.

- Check [app UI components](apps/frontend/src/components/ui) and [shared React components](libraries/react-shared-libraries/src) first.
- For forms and feedback, see [Button](libraries/react-shared-libraries/src/form/button.tsx), [SelectControl and Select](libraries/react-shared-libraries/src/form/select.tsx) and [useToaster](libraries/react-shared-libraries/src/toaster/toaster.tsx).
- For dialogs, follow the surrounding feature's pattern. See [useModals](apps/frontend/src/components/layout/new-modal.tsx) for the app modal stack, [useModal and useDialog](apps/frontend/src/components/ui/use.modal.ts) for native dialogs and [InboxConfirmation](apps/frontend/src/components/social-comments/inbox.dialog.tsx) for comment actions.
- For data fetching, use SWR with [useFetch](libraries/helpers/src/utils/custom.fetch.tsx). Give each SWR request its own custom hook and call `useSWR` at the hook's top level. Never suppress `react-hooks/rules-of-hooks`.

## Local preview

For Collabs, Comments, DMs and Analytics, follow the [Mock Shop guide](.scratch/local-ui-mock/README.md) for initial setup, restarting an existing environment, refreshing fixtures and running offline checks. For comment and mention release checks, use the [acceptance guide](docs/social-comment-acceptance.md).

## Security advisories

- GAdvisory (gadvisory.org) is where Postiz receives and tracks vulnerability reports, drafts and publishes security advisories, and manages associated CVE and GCVE identifiers. Use the linked report and advisory to keep the affected versions, severity, remediation, and fix release consistent.
- Use the GAdvisory MCP (gadvisory.org) whenever available, and always use it when investigating or fixing a security vulnerability if it is connected and available. If authentication requires reconnection, instruct the operator to reconnect it. Before drafting or updating an advisory, review previously published advisories for the relevant project, organization, or group and follow their established structure, terminology, and level of detail. Never publish an advisory without an explicit instruction from the user to publish that specific advisory.

## Agent skills

### Issue tracker

Issues and specs live as markdown files under `.scratch/<feature-slug>/`. See `docs/agents/issue-tracker.md`.

### Triage labels

Default five roles, label strings equal to the role names. See `docs/agents/triage-labels.md`.

### Domain docs

Single-context: one `GLOSSARY.md` plus `docs/adr/` at the repo root. See `docs/agents/domain.md`.
