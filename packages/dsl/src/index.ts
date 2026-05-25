import { RequirementDslSchema, type ClarificationQuestion, type RequirementDsl } from "@vela/core";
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
  header: z.string().min(1).optional(),
  question: z.string().min(1),
  required: z.boolean(),
  defaultValue: z.unknown().optional(),
  options: z
    .array(
      z.object({
        label: z.string().min(1),
        description: z.string().optional(),
        recommended: z.boolean().optional()
      })
    )
    .optional(),
  multiple: z.boolean().optional(),
  custom: z.boolean().optional()
});

export type ClarificationSlot = z.infer<typeof ClarificationSlotSchema>;

export type ClarifiableSkill = {
  clarificationSlots: ClarificationSlot[];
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
      header: slot.header ?? "",
      question: slot.question,
      options: slot.options ? normalizeOptions(slot.options) : defaultValueOptions(slot.defaultValue),
      ...(slot.multiple === undefined ? {} : { multiple: slot.multiple }),
      custom: slot.custom ?? true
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

function defaultValueOptions(defaultValue: unknown): ClarificationQuestion["options"] {
  if (defaultValue === undefined || defaultValue === null || defaultValue === "") {
    return [];
  }
  return [{ label: String(defaultValue), description: "推荐默认值", recommended: true }];
}

function normalizeOptions(options: Array<{ label: string; description?: string; recommended?: boolean }>): ClarificationQuestion["options"] {
  return options.map((option) => ({ label: option.label, description: option.description ?? "", recommended: option.recommended ?? false }));
}
