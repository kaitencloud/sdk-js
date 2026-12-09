#!/usr/bin/env node
// Copyright 2026 KAITEN INC
// SPDX-License-Identifier: Apache-2.0

// Writes every GraphQL operation document @kaitencloud/client ships to a JSON
// file, for the admission test (admission_test.go) to post through Kaiten's own
// GraphQL handler:
//
//   { "documents": { name: text }, "variables": { name: [ {variables}, ... ] },
//     "newerSelections": [ { field, type }, ... ] }
//
//   node scripts/graphql-admission/export-documents.mjs <out.json>
//
// Two sets go in `documents`. The documents as shipped, under their operation name
// (`LicensingSnapshot`): the client asks a current Kaiten for these. And, for
// the documents the client asks an older Kaiten again without the selections
// that one refused (`newerQuery`), the same document without every
// NEWER_SELECTIONS field, under `<name>@older`.
//
// `variables` holds, per operation, each set of variables the client sends
// beside it (VARIABLES_SENT): the test prices and posts a document with exactly
// those, never with a value of its own. `newerSelections` is the field/type pair
// of each NEWER_SELECTIONS entry, which the older Kaiten's refusals must name.
//
// The documents are read from documents.ts as check-graphql-drift.mjs reads
// them, so the package needs no build.

import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import {
  NEWER_SELECTIONS,
  withoutSelections,
} from "../../packages/client/src/graphql/newer-selections.ts";
import { readShippedDocuments } from "../graphql-schema-source.mjs";

/** Suffix of the name a document goes under once its newer selections are removed. */
export const OLDER_SUFFIX = "@older";

/**
 * The operations the client sends again without the selections an older Kaiten
 * refused (`KaitenClient.newerQuery`). The others fall back to REST on a refusal
 * and have no older form to hold to an older Kaiten.
 */
export const ASKED_AGAIN_WITHOUT_NEWER_SELECTIONS = new Set([
  "LicensingSnapshot",
  "LicensingCatalog",
]);

/**
 * The variables the client sends beside each operation, one entry per way it
 * calls it (packages/client/src/client/client.ts: `snapshotQuery`, the cursor
 * loops). A page size is not here: the documents hard-code theirs, and a
 * document that takes `$limit` must have its value added, or the test fails.
 * The values are shaped as the client's: a UUID, a slug, an opaque cursor.
 */
export const VARIABLES_SENT = {
  LicensingSnapshot: [
    { customerId: "00000000-0000-4000-8000-000000000001" },
    { customerSlug: "acme" },
  ],
  EntitlementDefinitions: [{}, { cursor: "next" }],
  LicensingCatalog: [{}, { cursor: "next" }],
};

/** The operation's name, the way check-graphql-drift.mjs reads it. */
export function operationName(document) {
  const name = /\b(?:query|mutation|subscription)\s+(\w+)/.exec(document)?.[1];
  if (!name) throw new Error(`A shipped GraphQL document has no operation name:\n${document}`);
  return name;
}

/** The field/type pairs the older Kaiten's refusals may name. */
export function newerSelectionPairs() {
  return NEWER_SELECTIONS.map(({ field, type }) => ({ field, type }));
}

/** The variables of each document, the older forms' included. */
export function collectVariables(documents) {
  const variables = {};
  for (const name of Object.keys(documents)) {
    const sent = VARIABLES_SENT[name.replace(OLDER_SUFFIX, "")];
    if (!sent) {
      throw new Error(
        `${name} has no entry in VARIABLES_SENT: say which variables the client sends.`,
      );
    }
    variables[name] = sent;
  }
  return variables;
}

/** `{ name: text }` for the shipped documents and their older forms. */
export function collectDocuments(operations = readShippedDocuments().operations) {
  if (operations.length === 0) {
    throw new Error("No GraphQL operations found in documents.ts: the extraction broke.");
  }
  const fields = new Set(NEWER_SELECTIONS.map((selection) => selection.field));
  const documents = {};
  for (const operation of operations) {
    const name = operationName(operation);
    if (name in documents) throw new Error(`Two shipped GraphQL operations are named ${name}.`);
    documents[name] = operation;
    if (ASKED_AGAIN_WITHOUT_NEWER_SELECTIONS.has(name)) {
      const older = withoutSelections(operation, fields);
      if (older === operation) {
        throw new Error(
          `${name} has none of the NEWER_SELECTIONS to remove: update ASKED_AGAIN_WITHOUT_NEWER_SELECTIONS.`,
        );
      }
      documents[`${name}${OLDER_SUFFIX}`] = older;
    }
  }
  return documents;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const out = process.argv[2];
  if (!out) {
    console.error("Usage: node scripts/graphql-admission/export-documents.mjs <out.json>");
    process.exit(2);
  }
  const documents = collectDocuments();
  const exported = {
    documents,
    variables: collectVariables(documents),
    newerSelections: newerSelectionPairs(),
  };
  mkdirSync(dirname(resolve(out)), { recursive: true });
  writeFileSync(out, `${JSON.stringify(exported, null, 2)}\n`);
  console.log(`Exported ${Object.keys(documents).length} GraphQL documents to ${out}`);
}
