#!/usr/bin/env node
// Copyright 2026 KAITEN INC
// SPDX-License-Identifier: Apache-2.0

// Holds the GraphQL documents the SDK ships to what Kaiten's GraphQL handler
// admits. Kaiten refuses, whole, a document it cannot validate (422) or one whose
// complexity is above its limit, and the client then falls back to REST without a
// word. check-graphql-drift.mjs validates the documents against the committed
// schema snapshot, which says nothing of their cost and nothing of a Kaiten older
// than the snapshot; this check posts them through the real handler instead.
//
//   KAITEN_PATH=<a kaiten checkout, or its unpacked api/> node scripts/check-graphql-admission.mjs [--older] [--documents <file>]
//
// It exports the documents (graphql-admission/export-documents.mjs), copies
// graphql-admission/admission_test.go into Kaiten's package graphql as
// zz_sdk_admission_test.go, runs it with `go test` from KAITEN_PATH/api, removes
// the copy, even when the run fails, and exits with go test's status.
//
//   --older            holds the documents without the NEWER_SELECTIONS fields to
//                      the Kaiten at KAITEN_PATH (an older release) instead of
//                      the documents as shipped
//   --documents <file> uses this JSON { name: document } file rather than the
//                      shipped documents: for trying the check against a document
//                      that must fail
//
// It needs Go, at the version Kaiten's api/go.mod asks for.

import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const scriptsDir = dirname(fileURLToPath(import.meta.url));
const GRAPHQL_PACKAGE = "internal/infrastructure/http/graphql";
const COPY_NAME = "zz_sdk_admission_test.go";

/** The api/ directory of the Kaiten at `path`: a checkout, or an unpacked api/. */
export function resolveApiDirectory(path) {
  for (const candidate of [join(path, "api"), path]) {
    if (existsSync(join(candidate, "go.mod")) && existsSync(join(candidate, GRAPHQL_PACKAGE))) {
      return candidate;
    }
  }
  return null;
}

function usage(message) {
  console.error(
    `✘ ${message}\n` +
      `  Set KAITEN_PATH to a checkout of kaiten (or to its unpacked api/ directory):\n` +
      `    KAITEN_PATH=../kaiten node scripts/check-graphql-admission.mjs\n` +
      `  A release is enough: git -C <kaiten> archive 26.12.0 api | tar -x -C <dir>, then KAITEN_PATH=<dir>.\n` +
      `  Go must be installed, at the version api/go.mod asks for.`,
  );
  process.exit(2);
}

function main() {
  const args = process.argv.slice(2);
  const older = args.includes("--older");
  const documentsFlag = args.indexOf("--documents");
  const documentsFile = documentsFlag === -1 ? null : args[documentsFlag + 1];
  if (documentsFlag !== -1 && !documentsFile) usage("--documents needs a file.");

  if (!process.env.KAITEN_PATH) usage("KAITEN_PATH is not set.");
  const kaitenPath = resolve(process.env.KAITEN_PATH);
  const apiDirectory = existsSync(kaitenPath) ? resolveApiDirectory(kaitenPath) : null;
  if (!apiDirectory) {
    usage(`${kaitenPath} holds no Kaiten api/ with its ${GRAPHQL_PACKAGE} package.`);
  }

  const workDirectory = mkdtempSync(join(tmpdir(), "sdk-graphql-admission-"));
  const copy = join(apiDirectory, GRAPHQL_PACKAGE, COPY_NAME);
  try {
    let documents;
    if (documentsFile) {
      documents = resolve(documentsFile);
    } else {
      documents = join(workDirectory, "documents.json");
      const exported = spawnSync(
        process.execPath,
        [join(scriptsDir, "graphql-admission/export-documents.mjs"), documents],
        { stdio: "inherit" },
      );
      if (exported.status !== 0) {
        console.error("✘ The shipped GraphQL documents could not be exported.");
        return 1;
      }
    }

    copyFileSync(join(scriptsDir, "graphql-admission/admission_test.go"), copy);
    console.log(
      `Holding the ${older ? "documents without the newer selections" : "shipped documents"} to the Kaiten at ${apiDirectory}`,
    );
    const test = spawnSync(
      "go",
      ["test", "-count=1", "-run", "TestSdkAdmission", "-v", `./${GRAPHQL_PACKAGE}/`],
      {
        cwd: apiDirectory,
        stdio: "inherit",
        env: {
          ...process.env,
          SDK_ADMISSION_DOCUMENTS: documents,
          SDK_ADMISSION_SET: older ? "older" : "full",
        },
      },
    );
    if (test.error) {
      console.error(`✘ go could not be run: ${test.error.message}`);
      return 1;
    }
    if (test.status !== 0) {
      console.error(
        `\n✘ Kaiten would refuse a GraphQL document the SDK ships: the client falls back to REST on it, silently.\n` +
          `  Too dear: see the cost note in packages/client/src/graphql/documents.ts.\n` +
          `  A field this Kaiten does not know: if only an older Kaiten lacks it, put it in NEWER_SELECTIONS.`,
      );
    }
    return test.status ?? 1;
  } finally {
    rmSync(copy, { force: true });
    rmSync(workDirectory, { recursive: true, force: true });
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exit(main());
}
