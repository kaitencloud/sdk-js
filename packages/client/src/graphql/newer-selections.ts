// Copyright 2026 KAITEN INC
// SPDX-License-Identifier: Apache-2.0

/**
 * A selection of the snapshot and catalogue documents that only a newer Kaiten
 * knows. GraphQL refuses a whole document for one field its schema lacks, and
 * falling back to REST against every older Kaiten would cost each read its
 * single round trip: so the client asks again without the selections the
 * server refused, and remembers it.
 */
export interface NewerSelection {
  /** The field an older Kaiten does not know. */
  readonly field: string;
  /** The type it is a field of, as the refusal names it. */
  readonly type: string;
  /** The selection in a document, what it selects included. */
  readonly pattern: RegExp;
}

/**
 * The selections Kaiten 26.12.0 added to what the documents read: the summary
 * of the resources of an entitlement that counts per resource, and what an
 * entitlement's limit applies to.
 */
export const NEWER_SELECTIONS: readonly NewerSelection[] = [
  {
    field: "resources",
    type: "EntitlementUsage",
    pattern: /\s*\bresources\s*\{\s*count\s*atLimit\s*\}/g,
  },
  { field: "limitScope", type: "Entitlement", pattern: /\s*\blimitScope\b/g },
];

/**
 * The selections an error says the server does not know: gqlgen refuses such a
 * document with a 422 whose messages, which the client's error keeps, read
 * `Cannot query field "<field>" on type "<type>"`, one per field.
 */
export function refusedSelections(
  error: unknown,
  selections: readonly NewerSelection[] = NEWER_SELECTIONS,
): NewerSelection[] {
  if (!(error instanceof Error)) return [];
  return selections.filter((selection) =>
    error.message.includes(`Cannot query field "${selection.field}" on type "${selection.type}"`),
  );
}

/** The document without the selections of the fields named. */
export function withoutSelections(
  document: string,
  fields: ReadonlySet<string>,
  selections: readonly NewerSelection[] = NEWER_SELECTIONS,
): string {
  let result = document;
  for (const selection of selections) {
    if (fields.has(selection.field)) result = result.replace(selection.pattern, "");
  }
  return result;
}
