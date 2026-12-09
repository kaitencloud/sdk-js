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
// It exports the documents and the variables the client sends
// (graphql-admission/export-documents.mjs), has `go test -overlay` put
// graphql-admission/admission_test.go into Kaiten's package graphql as
// zz_sdk_admission_test.go, so nothing is written into Kaiten's tree, runs it
// from KAITEN_PATH/api, and exits with go test's status.
//
//   --older            holds the documents without the NEWER_SELECTIONS fields to
//                      the Kaiten at KAITEN_PATH (an older release) instead of
//                      the documents as shipped; the full forms of those
//                      documents may be refused, for a newer selection only
//   --documents <file> uses this export file (the JSON export-documents.mjs
//                      writes) rather than the shipped documents: for trying the
//                      check against a document that must fail
//
// It needs Go, at the version Kaiten's api/go.mod asks for.

import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const scriptsDir = dirname(fileURLToPath(import.meta.url));
const GRAPHQL_PACKAGE = "internal/infrastructure/http/graphql";
const TEST_NAME = "zz_sdk_admission_test.go";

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
  const testFile = join(apiDirectory, GRAPHQL_PACKAGE, TEST_NAME);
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

    // The test file exists only in the overlay: Go reads it from here as if it sat
    // at `testFile`, and Kaiten's tree is never touched, whatever stops the run.
    const overlay = join(workDirectory, "overlay.json");
    writeFileSync(
      overlay,
      JSON.stringify({
        Replace: { [testFile]: join(scriptsDir, "graphql-admission/admission_test.go") },
      }),
    );
    console.log(
      `Holding the ${older ? "documents without the newer selections" : "shipped documents"} to the Kaiten at ${apiDirectory}`,
    );
    const test = spawnSync(
      "go",
      [
        "test",
        `-overlay=${overlay}`,
        "-count=1",
        "-run",
        "TestSdkAdmission",
        "-v",
        `./${GRAPHQL_PACKAGE}/`,
      ],
      {
        cwd: apiDirectory,
        encoding: "utf8",
        maxBuffer: 64 * 1024 * 1024,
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
    process.stdout.write(test.stdout);
    process.stderr.write(test.stderr);
    if (test.status !== 0) {
      const output = `${test.stdout}\n${test.stderr}`;
      const ranSubtests = /^\s*--- (PASS|FAIL): TestSdkAdmission\//m.test(output);
      // The variables are checked before a document's subtests start, so their
      // failure can come with no subtest line: tell it apart from a build failure.
      if (output.includes("VARIABLES_SENT")) {
        console.error(
          `\n✘ A document declares a variable the client is not said to send, or the reverse.\n` +
            `  Update VARIABLES_SENT in scripts/graphql-admission/export-documents.mjs with what client.ts sends.`,
        );
      } else if (/\[build failed\]|\[setup failed\]/.test(output) || !ranSubtests) {
        console.error(
          `\n✘ The admission test no longer builds against this Kaiten: a helper it uses changed.\n` +
            `  Read the compiler's message above, and update scripts/graphql-admission/admission_test.go.`,
        );
      } else if (
        /expected the scope gate's own refusal/.test(output) &&
        !/COMPLEXITY_LIMIT_EXCEEDED|GRAPHQL_VALIDATION_FAILED|too dear|does not validate/.test(
          output,
        )
      ) {
        console.error(
          `\n✘ Kaiten answered the admission test before its scope gate, for another reason than the\n` +
            `  documents: its test fixture (newTestApp's principal) or the order of its handlers changed.\n` +
            `  Read the refusal above, and update scripts/graphql-admission/admission_test.go.`,
        );
      } else {
        console.error(
          `\n✘ Kaiten would refuse a GraphQL document the SDK ships: the client falls back to REST on it, silently.\n` +
            `  Too dear: see the cost note in packages/client/src/graphql/documents.ts.\n` +
            `  A field this Kaiten does not know: if only an older Kaiten lacks it, put it in NEWER_SELECTIONS.`,
        );
      }
    }
    return test.status ?? 1;
  } finally {
    rmSync(workDirectory, { recursive: true, force: true });
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exit(main());
}
