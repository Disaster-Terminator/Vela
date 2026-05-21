import { RequirementDslSchema, type RequirementDsl } from "@vela/core";
import { z } from "zod";

export const dslPackageName = "@vela/dsl";

export type DslValidationResult =
  | { valid: true; value: RequirementDsl; errors: [] }
  | { valid: false; value?: undefined; errors: string[] };

export function validateRequirementDsl(input: unknown): DslValidationResult {
  const parsed = RequirementDslSchema.safeParse(input);
  if (parsed.success) {
    return { valid: true, value: parsed.data, errors: [] };
  }

  return {
    valid: false,
    errors: parsed.error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`)
  };
}

export const ClarificationSlotSchema = z.object({
  name: z.string().min(1),
  question: z.string().min(1),
  required: z.boolean(),
  defaultValue: z.unknown().optional()
});

export type ClarificationSlot = z.infer<typeof ClarificationSlotSchema>;

export type ClarifiableSkill = {
  clarificationSlots: ClarificationSlot[];
};

export type ClarificationQuestion = {
  slot: string;
  question: string;
  defaultValue?: unknown;
};

export function generateClarificationQuestions(
  skill: ClarifiableSkill,
  answers: Record<string, unknown> = {}
): ClarificationQuestion[] {
  return skill.clarificationSlots
    .filter((slot) => slot.required)
    .filter((slot) => !hasAnswer(answers, slot.name))
    .map((slot) => ({
      slot: slot.name,
      question: slot.question,
      ...(slot.defaultValue === undefined ? {} : { defaultValue: slot.defaultValue })
    }));
}

export function buildClarificationAnswers(
  skill: ClarifiableSkill,
  answers: Record<string, unknown> = {}
): Record<string, unknown> {
  const normalized: Record<string, unknown> = {};

  for (const slot of skill.clarificationSlots) {
    if (hasAnswer(answers, slot.name)) {
      normalized[slot.name] = answers[slot.name];
      continue;
    }

    if (!slot.required && slot.defaultValue !== undefined) {
      normalized[slot.name] = slot.defaultValue;
    }
  }

  return normalized;
}

function hasAnswer(answers: Record<string, unknown>, slotName: string): boolean {
  if (!(slotName in answers)) {
    return false;
  }

  const value = answers[slotName];
  return value !== undefined && value !== null && value !== "";
}
