# Front end

The site's front end, owned by ChatGPT. The rules are in [AGENTS.md](../AGENTS.md).

This is a standalone project with its own packages. It is not one of the root workspaces, and reaches the
backend only over HTTP.

Run `npm run build` then `npm run start` and open http://localhost:3100.
Set `ORIGIN` to the deployment's full public origin (scheme, host and optional port)
and `BACKEND_URL` to its API origin (default http://localhost:3032).

Run `npm run check` with port 3100 free. It builds once and runs Playwright on the
default backend and then on the signed-in fixture at http://localhost:3043.
The sign-in journey blocks the outgoing GitHub navigation. Publishing responses
in the owner journey come from `mocks/publishing.ts`.
