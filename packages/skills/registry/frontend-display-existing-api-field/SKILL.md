# Frontend Display Existing API Field

Use this skill when a task displays an already available `Article` API response field on an existing frontend surface.

## Contract

- Treat fields such as `updatedAt` as existing API data unless repository evidence proves otherwise.
- Do not add backend migrations, persistence, fake frontend data, or package dependencies.
- Update the relevant React route/component and any small formatting helper needed for display.
- Add or update behavior coverage when the repository has a viable test surface; otherwise record a concrete test-infrastructure exemption.
- Stop and ask a clarification if display thresholds, placement, or wording would materially change the implementation.
