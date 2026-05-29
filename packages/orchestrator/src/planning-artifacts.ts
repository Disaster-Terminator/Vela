import type {
  ContextManifest,
  DeliveryPlan,
  RequirementArtifact,
  RequirementDsl,
  SkillMatchArtifact,
  TaskRuntimeBinding
} from "@vela/core";
import { buildSkillContextManifestFromWorktree, buildSkillDeliveryPlan } from "@vela/artifacts";
import { generateClarificationQuestions } from "@vela/dsl";
import { matchSkill, type SkillDefinition } from "@vela/skills";

export type VelaSkillMatchPacket = {
  skill: SkillDefinition;
  skillMatch: SkillMatchArtifact;
};

export type BuildVelaPlanningArtifactsInput = {
  requirement: Pick<RequirementArtifact, "summary">;
  dsl: RequirementDsl;
  binding: TaskRuntimeBinding;
  repo?: string;
  skills?: SkillDefinition[];
};

export type VelaPlanningArtifacts = VelaSkillMatchPacket & {
  contextManifest: ContextManifest;
  deliveryPlan: DeliveryPlan;
};

export function buildVelaSkillMatchPacket(dsl: RequirementDsl, skills?: SkillDefinition[]): VelaSkillMatchPacket {
  const matched = skills ? matchSkill(dsl, skills) : matchSkill(dsl);

  return {
    skill: matched.skill,
    skillMatch: {
      schemaVersion: "vela.skill_match.v1",
      skillId: matched.skill.id,
      skillName: matched.skill.name,
      confidence: Math.min(1, matched.score / 16),
      matchedIntents: matched.reasons.filter((reason) => reason.startsWith("intent:")),
      matchedEntities: matched.reasons.filter((reason) => reason.startsWith("entity:"))
    }
  };
}

export function buildVelaClarificationQuestions(
  dsl: RequirementDsl,
  skills?: SkillDefinition[]
): RequirementArtifact["clarificationQuestions"] {
  return generateClarificationQuestions(buildVelaSkillMatchPacket(dsl, skills).skill);
}

export function buildVelaPlanningArtifactsFromWorktree(input: BuildVelaPlanningArtifactsInput): VelaPlanningArtifacts {
  const skillPacket = buildVelaSkillMatchPacket(input.dsl, input.skills);
  const contextManifest = buildSkillContextManifestFromWorktree({
    repo: input.repo ?? "conduit",
    worktreePath: input.binding.worktree.path,
    dsl: input.dsl,
    skill: skillPacket.skill
  });
  const deliveryPlan = buildSkillDeliveryPlan({
    goal: input.requirement.summary,
    dsl: input.dsl,
    skill: skillPacket.skill,
    contextManifest
  });

  return {
    ...skillPacket,
    contextManifest,
    deliveryPlan
  };
}
