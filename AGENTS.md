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

- GAdvisory (gadvisory.org) is where Postiz tracks vulnerability reports, security advisories and their CVE and GCVE identifiers. Keep affected versions, severity, remediation and fix release consistent between a report and its advisory. Use the GAdvisory MCP whenever it is connected, and always when investigating or fixing a vulnerability. If it needs reconnecting, ask the operator to do that.
- Automated scanner results are scanner findings in GAdvisory, a private triage list that is never public. Do not file them as reports or advisories. Call `preview_scanner_round`, then `import_scanner_round` once the user agrees with the preview. A finding goes from PENDING to TRIAGED, then to PATCHED, DISCARDED (give a reason) or DUPLICATE (name the original). Use `promote_scanner_findings` only for a confirmed finding the user decides to disclose. Reproducers and patches are sealed and can only be downloaded. Never run a reproducer.
- Before drafting or updating an advisory, read published advisories of the same project, organization or group. Follow their structure, terminology and level of detail. Never publish an advisory unless the user explicitly tells you to publish that specific one.
- Never discuss an embargoed report or finding in a public issue, pull request or commit message. The commit and pull request of a fix reveal no vulnerability details beyond what the advisory will publish, even where the pull request rules above ask for detail.

## Agent skills

### Issue tracker

Issues and specs live as markdown files under `.scratch/<feature-slug>/`. See `docs/agents/issue-tracker.md`.

### Triage labels

Default five roles, label strings equal to the role names. See `docs/agents/triage-labels.md`.

### Domain docs

Single-context: one `GLOSSARY.md` plus `docs/adr/` at the repo root. See `docs/agents/domain.md`.
