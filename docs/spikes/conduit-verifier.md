# Conduit Verifier Spike

## Decision

P0 verifier must use the real Conduit scripts. Do not show a lint pass because the repo does not define a lint script.

Default P0 verification commands:

```bash
npm run test
npm run build -w frontend
```

## Local Repo

Current testbed is configured through `VELA_SANDBOX_REPO_PATH`; do not hardcode a machine path in committed config.

Example local setup:

```txt
VELA_SANDBOX_REPO_PATH=../conduit-realworld-example-app
origin:   https://github.com/Disaster-Terminator/conduit-realworld-example-app.git
upstream: https://github.com/TonyMckes/conduit-realworld-example-app.git
```

## Scripts

Root `package.json`:

```txt
npm run dev    -> concurrently backend/frontend dev servers
npm run sqlz   -> npx -w backend sequelize-cli
npm run start  -> npm run build -w frontend && npm run start -w backend
npm run test   -> vitest
```

Frontend `package.json`:

```txt
npm run build
npm run dev
npm run preview
```

Backend `package.json`:

```txt
npm run dev
npm run start
npm run sqlz
```

No `lint` or `typecheck` script is present in root, frontend, or backend package scripts.

## Demo Context Files

Main demo path for article-detail changes:

```txt
frontend/src/routes/Article/Article.jsx
frontend/src/components/ArticleTags/ArticleTags.jsx
frontend/src/components/ArticleMeta/ArticleMeta.jsx
frontend/src/components/ArticleAuthorButtons/ArticleAuthorButtons.jsx
frontend/src/components/ArticlesPreview/ArticlesPreview.jsx
frontend/src/routes/HomeArticles.jsx
```

Backup demo path for popular-tags changes:

```txt
frontend/src/components/PopularTags/PopularTags.jsx
frontend/src/components/PopularTags/TagButton.jsx
frontend/src/services/getTags.js
```

Profile tab context in the current sandbox is route-local, not a standalone
`ProfileTabs` component:

```txt
frontend/src/routes/Profile/Profile.jsx
frontend/src/routes/Profile/ProfileArticles.jsx
frontend/src/routes/Profile/ProfileFavArticles.jsx
```

## Preconditions

`node_modules/` is not installed in the current testbed checkout. Running the verifier requires dependency installation first.

The backend has `backend/.env.example`; full app startup may require environment variables and PostgreSQL. The P0 verifier should prefer root unit tests and frontend build, because those are useful delivery signals without requiring a running database.

## P0 Boundary

Vela owns the final verification report. OpenCode may run tests during execution, but Vela must rerun the configured verifier commands and persist `verify-report.json`.
