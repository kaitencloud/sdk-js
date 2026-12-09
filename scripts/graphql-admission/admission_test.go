// Copyright 2026 KAITEN INC
// SPDX-License-Identifier: Apache-2.0

// This file is kept in the sdk-js repository. scripts/check-graphql-admission.mjs
// has `go test -overlay` put it in Kaiten's package graphql
// (api/internal/infrastructure/http/graphql) as zz_sdk_admission_test.go, so
// nothing is written into Kaiten's tree. It is not part of any Go module here.
//
// It posts each GraphQL document the SDK ships, with the variables the client
// sends beside it, through the production handler, complexity limit included, and
// fails a document Kaiten would refuse. The handler validates a document and
// prices it before it asks for any scope, so the scope gate's own refusal (HTTP
// 403, problem code Auth.MissingScope) that an organization principal with no
// scopes gets back is the proof that both passed. Nothing else passes: a 403 of
// another code (a principal the handler no longer accepts), a GraphQL `errors`
// array, or a cost above the limit fails, whatever the status. A 422 is a
// document the schema cannot validate; COMPLEXITY_LIMIT_EXCEEDED one that costs
// too much: the client falls back to REST on either, silently.
//
// Environment:
//
//	SDK_ADMISSION_DOCUMENTS  path of the JSON file written by export-documents.mjs
//	                         (documents, variables, newerSelections; required)
//	SDK_ADMISSION_SET        "full" (default): the documents as shipped;
//	                         "older": their `@older` forms, without the selections
//	                         only a newer Kaiten knows, which must pass, and the
//	                         full forms of those documents, which the older Kaiten
//	                         may refuse, but only for a NEWER_SELECTIONS field

package graphql

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http/httptest"
	"os"
	"regexp"
	"sort"
	"strings"
	"testing"

	"github.com/99designs/gqlgen/complexity"
	"github.com/gofiber/fiber/v3"
	gqlparser "github.com/vektah/gqlparser/v2"
	"github.com/vektah/gqlparser/v2/ast"
	"github.com/vektah/gqlparser/v2/parser"
)

const (
	sdkAdmissionOlderSuffix = "@older"
	sdkAdmissionScopeCode   = "Auth.MissingScope"
)

var sdkAdmissionUnknownField = regexp.MustCompile(`^Cannot query field "([^"]+)" on type "([^"]+)"`)

type sdkAdmissionExport struct {
	Documents       map[string]string           `json:"documents"`
	Variables       map[string][]map[string]any `json:"variables"`
	NewerSelections []struct {
		Field string `json:"field"`
		Type  string `json:"type"`
	} `json:"newerSelections"`
}

type sdkAdmissionAnswer struct {
	Code   string `json:"code"`
	Errors []struct {
		Message string `json:"message"`
	} `json:"errors"`
}

// sdkAdmissionCheckVariables fails a document whose variables the client does not
// say: every variable it declares must be sent in at least one set, and a set
// sends no variable the document does not declare. A value is never made up here:
// a page taken from $limit would be priced at whatever the test chose.
func sdkAdmissionCheckVariables(t *testing.T, name, document string, sets []map[string]any) {
	t.Helper()

	parsed, err := parser.ParseQuery(&ast.Source{Name: name, Input: document})
	if err != nil {
		t.Fatalf("%s does not parse: %v", name, err)
	}
	declared := map[string]bool{}
	for _, definition := range parsed.Operations[0].VariableDefinitions {
		declared[definition.Variable] = true
	}
	sent := map[string]bool{}
	for _, set := range sets {
		for variable := range set {
			if !declared[variable] {
				t.Fatalf("%s: the client sends $%s, which the document does not declare (VARIABLES_SENT in scripts/graphql-admission/export-documents.mjs)", name, variable)
			}
			sent[variable] = true
		}
	}
	for variable := range declared {
		if !sent[variable] {
			t.Fatalf("%s declares $%s, and no variables set of VARIABLES_SENT (scripts/graphql-admission/export-documents.mjs) gives it the value the client sends: add it, rather than pricing the document with a made-up one", name, variable)
		}
	}
}

func TestSdkAdmission(t *testing.T) {
	path := os.Getenv("SDK_ADMISSION_DOCUMENTS")
	if path == "" {
		t.Fatal("SDK_ADMISSION_DOCUMENTS names no file: run node scripts/check-graphql-admission.mjs from the sdk-js repository")
	}
	raw, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	var exported sdkAdmissionExport
	if err := json.Unmarshal(raw, &exported); err != nil {
		t.Fatalf("%s is not the export of export-documents.mjs: %v", path, err)
	}
	documents := exported.Documents

	set := os.Getenv("SDK_ADMISSION_SET")
	if set == "" {
		set = "full"
	}
	if set != "full" && set != "older" {
		t.Fatalf("SDK_ADMISSION_SET is %q: use full or older", set)
	}

	// mayLackNewer marks the full form of a document that has an older one, in the
	// older set: the Kaiten there may refuse it, for a newer selection only.
	var names []string
	mayLackNewer := map[string]bool{}
	for name := range documents {
		switch {
		case strings.HasSuffix(name, sdkAdmissionOlderSuffix):
			if set == "older" {
				names = append(names, name)
			}
		case set == "full":
			names = append(names, name)
		default:
			if _, hasOlder := documents[name+sdkAdmissionOlderSuffix]; hasOlder {
				names = append(names, name)
				mayLackNewer[name] = true
			}
		}
	}
	sort.Strings(names)
	if len(names) == 0 {
		t.Fatalf("%s holds no %s document: the export broke", path, set)
	}

	app := newTestApp(t, Config{})
	schema := newExecutableSchema(nil, Config{})

	for _, name := range names {
		document := documents[name]
		sets := exported.Variables[name]
		if len(sets) == 0 {
			t.Fatalf("%s has no variables set in the export: the export broke", name)
		}
		sdkAdmissionCheckVariables(t, name, document, sets)

		for index, variables := range sets {
			t.Run(fmt.Sprintf("%s#%d", name, index), func(t *testing.T) {
				parsed, errs := gqlparser.LoadQuery(schema.Schema(), document)
				if len(errs) == 0 {
					cost := complexity.Calculate(context.Background(), schema, parsed.Operations[0], variables)
					t.Logf("%s costs %d of %d, a margin of %d", name, cost, complexityLimit, complexityLimit-cost)
					if cost > complexityLimit {
						t.Fatalf("%s is too dear: it costs %d, above the limit of %d.\n"+
							"The client would fall back to REST. See the cost note in packages/client/src/graphql/documents.ts.",
							name, cost, complexityLimit)
					}
				}

				body, err := json.Marshal(map[string]any{"query": document, "variables": variables})
				if err != nil {
					t.Fatal(err)
				}
				request := httptest.NewRequest("POST", "/graphql", bytes.NewReader(body))
				request.Header.Set(fiber.HeaderContentType, fiber.MIMEApplicationJSON)
				response, err := app.Test(request, fiber.TestConfig{Timeout: 0})
				if err != nil {
					t.Fatal(err)
				}
				defer response.Body.Close()
				raw, _ := io.ReadAll(response.Body)
				var answer sdkAdmissionAnswer
				_ = json.Unmarshal(raw, &answer)

				if strings.Contains(string(raw), "COMPLEXITY_LIMIT_EXCEEDED") {
					t.Fatalf("%s is refused as too dear (HTTP %d): %.300s\n"+
						"The client would fall back to REST. See the cost note in packages/client/src/graphql/documents.ts.",
						name, response.StatusCode, raw)
				}

				if response.StatusCode == 422 {
					if mayLackNewer[name] && sdkAdmissionOnlyNewerFields(t, exported, answer) {
						t.Logf("%s: this Kaiten refuses only NEWER_SELECTIONS fields, as the client expects; its older form is held above", name)
						return
					}
					t.Fatalf("%s does not validate against this Kaiten (HTTP %d): %.600s\n"+
						"The client would fall back to REST. A field this Kaiten lacks belongs in NEWER_SELECTIONS (packages/client/src/graphql/newer-selections.ts) if only an older Kaiten does.",
						name, response.StatusCode, raw)
				}

				if len(errs) > 0 {
					t.Fatalf("%s does not validate against this Kaiten, yet it answered HTTP %d: %.300s\nvalidation: %v", name, response.StatusCode, raw, errs)
				}
				if len(answer.Errors) > 0 {
					t.Fatalf("%s: the answer carries GraphQL errors (HTTP %d): %.600s", name, response.StatusCode, raw)
				}
				if response.StatusCode != 403 || answer.Code != sdkAdmissionScopeCode {
					t.Fatalf("%s: expected the scope gate's own refusal (HTTP 403, %s) after validation and pricing passed, got HTTP %d, code %q: %.300s",
						name, sdkAdmissionScopeCode, response.StatusCode, answer.Code, raw)
				}
			})
		}
	}
}

// sdkAdmissionOnlyNewerFields is true when the refusal is only `Cannot query
// field` errors, each naming a field/type pair of NEWER_SELECTIONS: the ones the
// client reads (refusedSelections) to ask again without them.
func sdkAdmissionOnlyNewerFields(t *testing.T, exported sdkAdmissionExport, answer sdkAdmissionAnswer) bool {
	t.Helper()

	if len(answer.Errors) == 0 {
		return false
	}
	for _, refusal := range answer.Errors {
		match := sdkAdmissionUnknownField.FindStringSubmatch(refusal.Message)
		if match == nil {
			return false
		}
		known := false
		for _, selection := range exported.NewerSelections {
			if selection.Field == match[1] && selection.Type == match[2] {
				known = true
			}
		}
		if !known {
			return false
		}
	}
	return true
}
