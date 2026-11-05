# AGENTS.md

## Commands

- `pnpm run dev` - Start the Express server with Vite HMR
- `pnpm run build` - Build browser assets for production
- `pnpm start` - Start the production Express server after building

## Docs

- Vite: https://vite.dev/guide/
- Express: https://expressjs.com/
- EJS: https://ejs.co/

## Application

- Express renders EJS templates from the root `views/` directory.
- Vite provides JavaScript HMR and full-page reloads when EJS templates change.
- Neon PostgreSQL schema lives in `server/schema.sql`; the server applies it at startup.
- Keep database credentials and the officer bootstrap password in `.env`, never in browser code.
- Put browser JavaScript and CSS in `src/`.

## Tools

### Biome

- Run `pnpm run check` to lint your code
- Run `pnpm run format` to format your code
