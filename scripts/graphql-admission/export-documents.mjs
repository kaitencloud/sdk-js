#!/usr/bin/env node
// Copyright 2026 KAITEN INC
// SPDX-License-Identifier: Apache-2.0

// Writes every GraphQL operation document @kaitencloud/client ships to a JSON
// file, `{ name: text }`, for the admission test (admission_test.go) to post
// through Kaiten's own GraphQL handler.
//
//   node scripts/graphql-admission/export-documents.mjs <out.json>
//
// Two sets go in the file. The documents as shipped, under their operation name
// (`LicensingSnapshot`): the client asks a current Kaiten for these. And, for
// the documents the client asks an older Kaiten again without the selections
// that one refused (`newerQuery`), the same document without every
// NEWER_SELECTIONS field, under `<name>@older`.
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

/** The operation's name, the way check-graphql-drift.mjs reads it. */
export function operationName(document) {
  const name = /\b(?:query|mutation|subscription)\s+(\w+)/.exec(document)?.[1];
  if (!name) throw new Error(`A shipped GraphQL document has no operation name:\n${document}`);
  return name;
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
  mkdirSync(dirname(resolve(out)), { recursive: true });
  writeFileSync(out, `${JSON.stringify(documents, null, 2)}\n`);
  console.log(`Exported ${Object.keys(documents).length} GraphQL documents to ${out}`);
}
