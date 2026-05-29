# Backend Comment Reactions

Add persisted comment-level reaction state across the Conduit backend, database
model, API response, and comment UI.

Use this skill when the accepted DSL asks for comment likes, comment reactions,
or comment-level engagement. Keep the implementation inside the existing article
comments route family unless the execution contract explicitly approves a wider
API redesign.

Implementation expectations:

- Preserve existing comment create/list/delete semantics.
- Keep reaction state persisted in backend data structures, not computed as fake
  frontend-only state.
- Expose reaction count/status through the comments response.
- Update the frontend comment list only after backend evidence is understood.
- Do not change package manifests unless the user explicitly approves it.
