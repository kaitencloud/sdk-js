// Copyright 2026 KAITEN INC
// SPDX-License-Identifier: Apache-2.0

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, test } from "vite-plus/test";

import { resolveApiDirectory } from "../check-graphql-admission.mjs";
import {
  ASKED_AGAIN_WITHOUT_NEWER_SELECTIONS,
  collectDocuments,
  collectVariables,
  newerSelectionPairs,
  OLDER_SUFFIX,
  operationName,
  VARIABLES_SENT,
} from "../graphql-admission/export-documents.mjs";

const directories = [];
afterEach(() => {
  for (const directory of directories.splice(0))
    rmSync(directory, { recursive: true, force: true });
});

describe("collectDocuments", () => {
  const documents = collectDocuments();

  test("exports every shipped operation under its name", () => {
    expect(
      Object.keys(documents)
        .filter((name) => !name.endsWith(OLDER_SUFFIX))
        .sort(),
    ).toEqual(["EntitlementDefinitions", "LicensingCatalog", "LicensingSnapshot"]);
  });

  test("exports an older form, without the newer selections, of the documents asked again", () => {
    for (const name of ASKED_AGAIN_WITHOUT_NEWER_SELECTIONS) {
      const older = documents[`${name}${OLDER_SUFFIX}`];
      expect(older).toBeDefined();
      expect(older).not.toContain("limitScope");
      expect(older).not.toContain("resources");
      expect(documents[name]).toContain("limitScope");
    }
  });

  test("gives every document, the older forms included, the variables the client sends", () => {
    const variables = collectVariables(documents);
    expect(Object.keys(variables).sort()).toEqual(Object.keys(documents).sort());
    expect(variables["LicensingSnapshot@older"]).toBe(VARIABLES_SENT.LicensingSnapshot);
    expect(() => collectVariables({ Other: "query Other { x }" })).toThrow(/VARIABLES_SENT/);
  });

  test("exports the field and type of each newer selection", () => {
    expect(newerSelectionPairs()).toEqual(
      expect.arrayContaining([{ field: "limitScope", type: "Entitlement" }]),
    );
  });

  test("refuses a document with no operation name", () => {
    expect(() => operationName("{ licenses { items { id } } }")).toThrow(/no operation name/);
    expect(() => collectDocuments([])).toThrow(/extraction broke/);
  });
});

describe("resolveApiDirectory", () => {
  function kaiten(layout) {
    const root = mkdtempSync(join(tmpdir(), "admission-"));
    directories.push(root);
    const api = layout === "checkout" ? join(root, "api") : root;
    mkdirSync(join(api, "internal/infrastructure/http/graphql"), { recursive: true });
    writeFileSync(join(api, "go.mod"), "module x\n");
    return { root, api };
  }

  test("takes a checkout's api/ and an unpacked api/", () => {
    const checkout = kaiten("checkout");
    expect(resolveApiDirectory(checkout.root)).toBe(checkout.api);
    const unpacked = kaiten("api");
    expect(resolveApiDirectory(unpacked.root)).toBe(unpacked.api);
  });

  test("finds nothing in a directory that is not Kaiten's", () => {
    const root = mkdtempSync(join(tmpdir(), "admission-"));
    directories.push(root);
    expect(resolveApiDirectory(root)).toBeNull();
  });
});
