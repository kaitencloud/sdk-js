// Copyright 2026 KAITEN INC
// SPDX-License-Identifier: Apache-2.0

/**
 * What Kaiten's GraphQL endpoint answers a document it refuses, as its handler
 * (gqlgen) writes it, recorded through the handler of Kaiten 26.11.4 and
 * 26.12.0. A fake server answers these, never a shape of its own: a refusal the
 * client never meets is one its tests prove nothing about. The client's
 * fallback for an older Kaiten was written and tested against a 200 with an
 * `errors` array, which gqlgen does not send for a field it does not know, so it
 * never matched; and no fake refused a document for its cost, which is how
 * every Kaiten refused the snapshot and catalogue documents of the first
 * releases.
 */

export interface GqlgenError {
  message: string;
  /** Where the refused selection sits in the document, when gqlgen knows it. */
  line?: number;
  column?: number;
}

/**
 * A document gqlgen cannot validate (a field its schema does not have, an
 * unknown argument): refused before anything runs, with a 422 and one error
 * per problem.
 */
export function gqlgenValidationRefusal(...errors: Array<string | GqlgenError>): Response {
  return graphqlEnvelope(
    422,
    errors.map((error) => {
      const { message, line, column } = typeof error === "string" ? { message: error } : error;
      return {
        message,
        ...(line !== undefined && column !== undefined ? { locations: [{ line, column }] } : {}),
        extensions: { code: "GRAPHQL_VALIDATION_FAILED" },
      };
    }),
  );
}

/**
 * A document dearer than the API's complexity limit: refused whole, after it
 * was validated, with a 200.
 */
export function gqlgenComplexityRefusal(complexity: number, limit = 400_000): Response {
  return graphqlEnvelope(200, [
    {
      message: `operation has complexity ${complexity}, which exceeds the limit of ${limit}`,
      extensions: { code: "COMPLEXITY_LIMIT_EXCEEDED" },
    },
  ]);
}

function graphqlEnvelope(status: number, errors: unknown[]): Response {
  return new Response(JSON.stringify({ errors, data: null }), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}
