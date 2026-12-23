import { z } from "zod";

import {
  identifierSchema,
  sourceSystemSchema,
  type SourceSystem,
} from "../../contracts/src/query-request.js";
import { QueryLayerError } from "./errors.js";

const operationSchema = z.enum([
  "select",
  "filter",
  "sort",
  "group",
  "aggregate",
  "join",
]);

const columnGrantSchema = z
  .object({
    name: identifierSchema,
    operations: z.array(operationSchema).min(1).max(6),
  })
  .strict();

const objectGrantSchema = z
  .object({
    source: sourceSystemSchema,
    schema: identifierSchema,
    object: identifierSchema,
    columns: z.array(columnGrantSchema).min(1).max(256),
  })
  .strict();

const accessScopeSchema = z
  .object({
    scopeId: z
      .string()
      .min(8)
      .max(128)
      .regex(/^[A-Za-z0-9_-]+$/),
    expiresAt: z.iso.datetime({ offset: true }),
    sources: z.array(sourceSystemSchema).min(1).max(2),
    maxRows: z.number().int().min(1).max(200),
    grants: z.array(objectGrantSchema).min(1).max(512),
    relationshipIds: z.array(identifierSchema).max(512),
  })
  .strict();

export type ScopeOperation = z.infer<typeof operationSchema>;
export type ObjectGrant = z.infer<typeof objectGrantSchema>;
export type AccessScope = z.infer<typeof accessScopeSchema>;

function folded(value: string): string {
  return value.toLocaleLowerCase("en-US");
}

function assertUnique(
  values: readonly string[],
  field: string,
): void {
  const seen = new Set<string>();
  for (const value of values) {
    const key = folded(value);
    if (seen.has(key)) {
      throw new QueryLayerError("invalid_scope", field);
    }
    seen.add(key);
  }
}

export function parseAccessScope(input: unknown, nowMs: number): AccessScope {
  const parsed = accessScopeSchema.safeParse(input);
  if (!parsed.success) {
    const field = parsed.error.issues[0]?.path.join(".") || "scope";
    throw new QueryLayerError("invalid_scope", field);
  }
  if (Date.parse(parsed.data.expiresAt) <= nowMs) {
    throw new QueryLayerError("scope_expired", "expiresAt");
  }

  assertUnique(parsed.data.sources, "sources");
  assertUnique(parsed.data.relationshipIds, "relationshipIds");
  const allowedSources = new Set<SourceSystem>(parsed.data.sources);
  const grantKeys: string[] = [];

  parsed.data.grants.forEach((grant, grantIndex) => {
    if (!allowedSources.has(grant.source)) {
      throw new QueryLayerError("invalid_scope", `grants.${grantIndex}.source`);
    }
    grantKeys.push(
      [grant.source, grant.schema, grant.object].map(folded).join("."),
    );
    assertUnique(
      grant.columns.map((column) => column.name),
      `grants.${grantIndex}.columns`,
    );
    grant.columns.forEach((column, columnIndex) => {
      assertUnique(
        column.operations,
        `grants.${grantIndex}.columns.${columnIndex}.operations`,
      );
    });
  });
  assertUnique(grantKeys, "grants");

  return structuredClone(parsed.data);
}
