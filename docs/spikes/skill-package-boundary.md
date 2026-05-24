# Skill Package Boundary

## Status

Accepted for P0 planning.

This spike answers whether a Vela Skill is only a prompt, only a strong schema,
or a package that combines both.

Decision:

```txt
Vela Skill is a schema-backed Agent Skill package.
The machine-readable contract is the orchestrator source of truth.
The SKILL.md body is the runtime instruction surface for OpenCode.
P0 must avoid two independent facts for the same skill.
```

## Requirement Pressure

The competition requires a real frontend, Node backend, and AI orchestration
layer with Skill / Agent / Orchestrator separation. It also explicitly rewards:

```txt
new demand pattern = add one Skill file, no trunk changes
context engineering beyond brute-force RAG slicing
deep clarification of ambiguous PM requirements
process artifacts and AI/tool logs
```

Therefore Vela cannot treat Skill as only a prompt. A prompt-only Skill cannot
reliably drive local routing, clarification slots, DSL validation, context
manifest validation, change policy checks, verifier commands, or audit evidence.

Vela also should not invent a schema-only format detached from the agent
ecosystem. OpenCode and Claude-compatible tools already recognize Agent Skills
as `SKILL.md` packages. Mature skill systems use progressive disclosure:
metadata is visible first, the full instructions load only when needed, and
supporting files such as scripts, examples, templates, and references are loaded
on demand.

## External Research

Sources checked on 2026-05-22:

```txt
Claude Code skills:
https://code.claude.com/docs/en/skills

Claude.ai skills overview:
https://claude.com/docs/skills/overview

Agent Skills specification:
https://agentskills.io/specification

OpenCode Agent Skills:
https://opencode.ubitools.com/skills/
```

The common shape is:

```txt
skill-name/
  SKILL.md          # required metadata + instructions
  scripts/          # optional executable helpers
  references/       # optional detailed docs
  assets/           # optional templates/resources
```

Important external constraints:

```txt
Agent Skills require YAML frontmatter plus Markdown body.
Only name and description are universally recognized.
Agent Skills support progressive disclosure.
Agent Skills can bundle scripts, references, templates, and examples.
OpenCode recognizes name, description, license, compatibility, and metadata.
OpenCode ignores unknown frontmatter fields.
OpenCode can allow/deny/ask skill loading through permission rules.
Claude Code has extra frontmatter such as allowed-tools, but support varies.
```

Implication for Vela:

```txt
Vela-specific orchestration metadata should not be stored as unknown top-level
frontmatter fields that OpenCode may ignore or future tools may reject.
Use Agent Skills-compatible frontmatter for portability.
Store Vela-specific structured contract in a namespaced metadata payload or a
companion contract file that is deterministically referenced by SKILL.md.
```

## Final Shape

P0 Skill package:

```txt
skills/<skill-id>/
  SKILL.md              # Agent Skills-compatible entrypoint
  contract.json         # Vela schema contract, source for orchestrator gates
  templates/
    execution.md        # optional OpenCode execution packet template
  examples/
    good.md             # optional few-shot / expected artifact example
  scripts/
    validate.mjs        # optional skill-local validator
```

`SKILL.md` frontmatter remains portable:

```yaml
---
name: frontend-display-derived-field
description: Display derived metadata on an existing frontend surface without backend persistence. Use for requests such as article word count or reading time.
compatibility: Vela P0, OpenCode Agent Skills
metadata:
  vela.contract: contract.json
---
```

`contract.json` is the Vela source of truth:

```json
{
  "schemaVersion": "vela.skill.v1",
  "id": "frontend-display-derived-field",
  "version": "0.1.0",
  "match": {
    "intents": ["frontend.display_derived_field"],
    "entities": ["Article"],
    "layers": ["frontend"],
    "keywords": ["word count", "reading time", "Article.body"]
  },
  "clarificationSlots": [],
  "dslSchema": {},
  "contextStrategy": {},
  "planTemplate": [],
  "changePolicy": {},
  "verify": {}
}
```

This deliberately keeps two different kinds of content:

```txt
contract.json:
  read by Vela for deterministic orchestration, validation, gates, and logs

SKILL.md body:
  read by OpenCode/model as procedural instruction when executing or exploring
```

They are not two sources of truth for the same field. The contract owns fields
that Vela must decide programmatically. The Markdown body owns agent guidance
that does not need to be parsed by Vela.

## Why Not Prompt-Only

Prompt-only is too weak for the competition.

If Skill is just `SKILL.md`, Vela must either:

```txt
ask a model to infer clarification slots, context strategy, verify commands,
and change policy from Markdown every time
```

or:

```txt
hard-code those decisions in the orchestrator
```

The first path is unstable and hard to audit. The second path violates the
"new demand pattern by registration" requirement.

## Why Not Schema-Only

Schema-only is too detached from the runtime ecosystem.

OpenCode understands Agent Skills as `SKILL.md` packages. A schema-only Vela
skill would require Vela to render every runtime instruction into prompts,
which creates a translation layer with avoidable failure modes:

```txt
schema-to-prompt drift
loss of hand-authored operational nuance
less reuse of OpenCode/Claude-compatible skill conventions
more trunk code for generated prompt variants
```

## Retinue Cross-Check

Two Retinue attempts that were allowed to read files stalled because the
OpenCode/LiteLLM/Doubao path emitted malformed empty read tool calls. These
stalled jobs are recorded as tool diagnostics only and are not counted as
architecture evidence.

Two no-tool Retinue reviews completed:

```txt
Support review:
  schema-backed skills are necessary for Vela because routing, clarification,
  context, policy, and verification cannot be safely recovered from unstructured
  Markdown.

Red-team review:
  beware schema/SKILL.md dual source-of-truth, execution packet versus SKILL.md
  ambiguity, and overbuilding a platform before the Conduit P0 path is proven.
```

Resolution:

```txt
Accept schema-backed packages.
Reject prompt-only and schema-only extremes.
Reject duplicated schema fields in Markdown.
Keep P0 contract fields only where a Vela stage consumes them.
Use SKILL.md as runtime instructions, not as a second contract.
```

## P0 Boundary

P0 keeps the existing `SkillDefinitionSchema` shape because every field maps to
an already accepted Vela stage:

```txt
match                -> skill selection
clarificationSlots   -> OpenCode primary session clarification workflow
dslSchema            -> requirement DSL gate
contextStrategy      -> OpenCode primary session context workflow + Vela ContextManifest gate
planTemplate         -> primary session planning workflow + Vela DeliveryPlan gate
changePolicy         -> Vela audit / execution guard
verify               -> Vela independent verifier
```

P0 does not need:

```txt
dynamic package hot-loading across arbitrary repos
third-party skill marketplace
skill migrations
semantic skill embedding search
generated OpenCode skill installation
full progressive-disclosure optimizer
multi-skill composition planner
```

Those are P1/P2.

## Implemented P0 Package Shape

P0 skill packages live inside `@vela/skills`:

```txt
packages/skills/registry/<skill-id>/
  contract.json
  SKILL.md
```

`contract.json` is parsed by `SkillDefinitionSchema` and is the machine-readable
fact source. `SKILL.md` is loaded as optional runtime instructions for the
OpenCode primary session. Existing callers continue to use `getP0Skills()` and
`matchSkill()`; the loader preserves the frozen P0 skill order while allowing
future skills to be added by package directory rather than editing matcher
logic.

## OpenCode Projection

When Vela delegates coding to OpenCode, it sends an execution packet:

```txt
Requirement artifact
accepted DSL
Skill contract summary
SKILL.md runtime instructions
ContextManifest
DeliveryPlan
change policy
verify commands
worktree path
permission policy
```

OpenCode may also load the physical `SKILL.md` through its native skill tool
when the package is installed in the task worktree/session. However, P0 should
not depend on OpenCode auto-loading. The execution packet is the reliable path.

If the packet and `SKILL.md` conflict, the Vela contract wins for gates and
policy:

```txt
Vela contract decides what is accepted.
OpenCode instructions guide how to do the work.
Verifier decides whether the produced repo state is acceptable.
```

## Product Fit

The product remains Codex Web-like:

```txt
PM talks to Vela task input.
Vela clarifies and plans from the Skill contract.
Vela uses stronger-lite context assembly.
OpenCode executes in the task worktree.
OpenCode events and permissions are surfaced through Vela API.
Vela audits, verifies, and exposes PR creation.
```

This preserves the user-facing abstraction: one task conversation, not separate
chat and OpenCode modes.

## Follow-Up Implementation

Recommended next beads:

```txt
P0:
  Add package-shaped skill fixtures for the three P0 skills.
  Generalize context/delivery builders over SkillDefinition.
  Include SKILL.md instruction text in the execution packet.
  Add tests proving all three P0 skills produce context and plan artifacts.

P1:
  Add filesystem package loader for skills/<id>/SKILL.md + contract.json.
  Add skill package validation command.
  Add one new demo skill by adding only a package directory.
```
