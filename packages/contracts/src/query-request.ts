import { z } from "zod";

import { QueryLayerError } from "../../query-layer/src/errors.js";

export const identifierSchema = z
  .string()
  .trim()
  .min(1)
  .max(128)
  .regex(/^[A-Za-z_][A-Za-z0-9_$]*$/, "invalid database identifier");

export const sourceSystemSchema = z.enum(["autocount", "sourceset"]);
export type SourceSystem = z.infer<typeof sourceSystemSchema>;

const objectRefSchema = z
  .object({
    schema: identifierSchema,
    name: identifierSchema,
    alias: identifierSchema,
  })
  .strict();

const columnRefSchema = z
  .object({
    object: identifierSchema,
    column: identifierSchema,
  })
  .strict();

const joinRefSchema = z
  .object({
    relationshipId: identifierSchema,
    type: z.enum(["inner", "left"]),
    alias: identifierSchema,
  })
  .strict();

export const aggregateFunctionSchema = z.enum([
  "count",
  "sum",
  "avg",
  "min",
  "max",
]);

const columnSelectionSchema = z
  .object({
    kind: z.literal("column"),
    column: columnRefSchema,
    alias: identifierSchema,
  })
  .strict();

const aggregateSelectionSchema = z
  .object({
    kind: z.literal("aggregate"),
    fn: aggregateFunctionSchema,
    column: columnRefSchema,
    alias: identifierSchema,
  })
  .strict();

const selectionSchema = z.discriminatedUnion("kind", [
  columnSelectionSchema,
  aggregateSelectionSchema,
]);

export const filterOperatorSchema = z.enum([
  "eq",
  "neq",
  "gt",
  "gte",
  "lt",
  "lte",
  "in",
  "between",
  "isNull",
  "isNotNull",
  "contains",
  "startsWith",
]);

const scalarInputSchema = z.union([
  z.string(),
  z.number().finite(),
  z.boolean(),
  z.null(),
]);

const scalarFilterSchema = z
  .object({
    column: columnRefSchema,
    operator: z.enum([
      "eq",
      "neq",
      "gt",
      "gte",
      "lt",
      "lte",
      "contains",
      "startsWith",
    ]),
    value: scalarInputSchema,
  })
  .strict();

const inFilterSchema = z
  .object({
    column: columnRefSchema,
    operator: z.literal("in"),
    value: z.array(scalarInputSchema).min(1).max(100),
  })
  .strict();

const betweenFilterSchema = z
  .object({
    column: columnRefSchema,
    operator: z.literal("between"),
    value: z.tuple([scalarInputSchema, scalarInputSchema]),
  })
  .strict();

const nullFilterSchema = z
  .object({
    column: columnRefSchema,
    operator: z.enum(["isNull", "isNotNull"]),
  })
  .strict();

const filterSchema = z.union([
  scalarFilterSchema,
  inFilterSchema,
  betweenFilterSchema,
  nullFilterSchema,
]);

const orderBySchema = z
  .object({
    column: columnRefSchema,
    direction: z.enum(["asc", "desc"]),
  })
  .strict();

const queryRequestSchema = z
  .object({
    source: sourceSystemSchema,
    from: objectRefSchema,
    joins: z.array(joinRefSchema).max(3).default([]),
    select: z.array(selectionSchema).min(1).max(64),
    where: z.array(filterSchema).max(32).default([]),
    groupBy: z.array(columnRefSchema).max(16).default([]),
    orderBy: z.array(orderBySchema).max(8).default([]),
    limit: z.number().int().min(1).max(200).default(50),
    offset: z.number().int().min(0).max(10_000).default(0),
    timeoutMs: z.number().int().min(1_000).max(30_000).default(10_000),
    accessReason: z.string().trim().min(12).max(500).optional(),
  })
  .strict()
  .superRefine((request, context) => {
    if (request.source === "sourceset" && !request.accessReason) {
      context.addIssue({
        code: "custom",
        path: ["accessReason"],
        message: "required",
      });
    }

    const aliases = new Set<string>();
    for (const [index, alias] of [
      request.from.alias,
      ...request.joins.map((join) => join.alias),
    ].entries()) {
      const key = alias.toLocaleLowerCase("en-US");
      if (aliases.has(key)) {
        context.addIssue({
          code: "custom",
          path: index === 0 ? ["from", "alias"] : ["joins", index - 1, "alias"],
          message: "duplicate alias",
        });
      }
      aliases.add(key);
    }

    const outputAliases = new Set<string>();
    request.select.forEach((selection, index) => {
      const key = selection.alias.toLocaleLowerCase("en-US");
      if (outputAliases.has(key)) {
        context.addIssue({
          code: "custom",
          path: ["select", index, "alias"],
          message: "duplicate output alias",
        });
      }
      outputAliases.add(key);
    });
  });

export type ObjectRef = z.infer<typeof objectRefSchema>;
export type ColumnRef = z.infer<typeof columnRefSchema>;
export type JoinRef = z.infer<typeof joinRefSchema>;
export type ScalarInput = string | number | boolean | null;
export type Selection = z.infer<typeof selectionSchema>;
export type Filter = z.infer<typeof filterSchema>;
export type OrderBy = z.infer<typeof orderBySchema>;
export type QueryRequest = z.infer<typeof queryRequestSchema>;

export function parseQueryRequest(input: unknown): QueryRequest {
  const result = queryRequestSchema.safeParse(input);
  if (!result.success) {
    const field = result.error.issues[0]?.path.join(".") || "query request";
    throw new QueryLayerError("invalid_request", field);
  }
  return structuredClone(result.data);
}
