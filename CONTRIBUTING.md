# Contributing

## Branches

- `main` is always deployable and is protected
- Work on a branch named `type/short-description`, for example `check/ofsted-link` or `fix/sitemap-index`
- One person owns a branch at a time. Say in the pull request if you need to build on someone else's branch

## Pull requests

- Keep each pull request to one change
- Run `npm test` and `npm run typecheck` before opening it
- Describe what changed and how you tested it
- Squash merge after one approval
- Do not commit `.dev.vars`, secrets or real database ids

## Splitting the work

Checks live in separate files and register in one index per module. Two people adding different checks will only touch the index file, so rebase before you open the pull request.

Changes to `src/types.ts`, `migrations/` or `config/scoring.json` affect everyone. Agree them first and keep them in their own pull request.

## Migrations

Never edit a migration that has been merged. Add a new numbered file such as `0002_add_column.sql`.

## Style

- British English in code comments, documents and on-screen text
- No em dashes and no Oxford comma
- Keep on-screen wording short, with no explanatory subtitles
- Comments explain why, not what
- Every check has tests built on fixture HTML

## Licence of contributions

School Audit is licensed under the GNU AGPL-3.0. By opening a pull request you agree that your contribution is licensed under the same terms. Keep the footer credit and NOTICE intact.
