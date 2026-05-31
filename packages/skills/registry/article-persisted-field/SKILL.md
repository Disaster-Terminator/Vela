# Article Persisted Field

Use this skill when a task adds a persisted field to the Conduit `Article` entity and the value must flow through backend storage, API responses, frontend forms, previews, and detail pages.

## Contract

- Treat persisted Article fields as full-stack work, not frontend-only display work.
- Update backend model, migration, and controller code when persistence is required.
- Update frontend service payloads, editor form state, and display surfaces.
- Do not fake persisted values in the frontend.
- Keep package manifests untouched unless explicitly required.
