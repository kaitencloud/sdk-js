// Copyright 2026 KAITEN INC
// SPDX-License-Identifier: Apache-2.0

// This file is kept in the sdk-js repository and copied into Kaiten's package
// graphql (api/internal/infrastructure/http/graphql) as zz_sdk_admission_test.go
// by scripts/check-graphql-admission.mjs, which removes it afterwards. It is not
// part of any Go module here.
//
// It posts each GraphQL document the SDK ships through the production handler,
// complexity limit included, and fails a document Kaiten would refuse. The
// handler validates a document and prices it before it asks for any scope, so
// the 403 "missing required scope" that an organization principal with no scopes
// gets back is the proof that both passed. A 422 is a document the schema cannot
// validate; a COMPLEXITY_LIMIT_EXCEEDED is one that costs too much: the client
// falls back to REST on either, silently.
//
// Environment:
//
//	SDK_ADMISSION_DOCUMENTS  path of the JSON file { name: document } (required)
//	SDK_ADMISSION_SET        "full" (default): the documents as shipped;
//	                         "older": their `@older` forms, without the
//	                         selections only a newer Kaiten knows

package graphql

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"net/http/httptest"
	"os"
	"sort"
	"strings"
	"testing"

	"github.com/99designs/gqlgen/complexity"
	"github.com/gofiber/fiber/v3"
	gqlparser "github.com/vektah/gqlparser/v2"
	"github.com/vektah/gqlparser/v2/ast"
)

const sdkAdmissionOlderSuffix = "@older"

// sdkAdmissionVariables gives each variable a document declares a plausible value.
func sdkAdmissionVariables(t *testing.T, operation *ast.OperationDefinition) map[string]any {
	t.Helper()

	values := map[string]any{}
	for _, definition := range operation.VariableDefinitions {
		switch definition.Type.Name() {
		case "UUID":
			values[definition.Variable] = "00000000-0000-4000-8000-000000000001"
		case "String":
			values[definition.Variable] = "acme"
		case "Int":
			values[definition.Variable] = 1
		case "Boolean":
			values[definition.Variable] = false
		default:
			if definition.Type.NonNull {
				t.Fatalf("variable $%s of type %s has no plausible value: teach sdkAdmissionVariables", definition.Variable, definition.Type.Name())
			}
		}
	}
	return values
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
	var documents map[string]string
	if err := json.Unmarshal(raw, &documents); err != nil {
		t.Fatalf("%s is not a JSON object of documents: %v", path, err)
	}

	set := os.Getenv("SDK_ADMISSION_SET")
	if set == "" {
		set = "full"
	}
	if set != "full" && set != "older" {
		t.Fatalf("SDK_ADMISSION_SET is %q: use full or older", set)
	}

	var names []string
	for name := range documents {
		if strings.HasSuffix(name, sdkAdmissionOlderSuffix) == (set == "older") {
			names = append(names, name)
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
		t.Run(name, func(t *testing.T) {
			parsed, errs := gqlparser.LoadQuery(schema.Schema(), document)
			variables := map[string]any{}
			if len(errs) == 0 {
				variables = sdkAdmissionVariables(t, parsed.Operations[0])
				cost := complexity.Calculate(context.Background(), schema, parsed.Operations[0], variables)
				t.Logf("%s costs %d of %d, a margin of %d", name, cost, complexityLimit, complexityLimit-cost)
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
			answer, _ := io.ReadAll(response.Body)

			switch {
			case strings.Contains(string(answer), "COMPLEXITY_LIMIT_EXCEEDED"):
				t.Fatalf("%s is refused as too dear (HTTP %d): %.300s\n"+
					"The client would fall back to REST. See the cost note in packages/client/src/graphql/documents.ts.",
					name, response.StatusCode, answer)
			case response.StatusCode == 422 || len(errs) > 0:
				t.Fatalf("%s does not validate against this Kaiten (HTTP %d): %.600s\n"+
					"The client would fall back to REST. A field this Kaiten lacks belongs in NEWER_SELECTIONS (packages/client/src/graphql/newer-selections.ts) if only an older Kaiten does.",
					name, response.StatusCode, answer)
			case response.StatusCode != 403:
				t.Fatalf("%s: expected the scope gate's 403 after validation and pricing passed, got HTTP %d: %.300s", name, response.StatusCode, answer)
			}
		})
	}
}
