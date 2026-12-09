// Copyright 2026 KAITEN INC
// SPDX-License-Identifier: Apache-2.0

import { graphql } from "./generated/gql.ts";

/**
 * The licensing catalog in ONE query: every license with its entitlement grants
 * and, per grant, the full entitlement definition (presentation metadata:
 * icon, units, userFacing, displayOrder, groups). Replaces the REST fan-out
 * (GET /licenses + one GET /licenses/{slug}/entitlements per license) that also
 * dropped every presentation field.
 */
/**
 * The composed licensing snapshot in ONE query: the customer, its instances
 * with their live entitlement usage, plus the full plan catalog — replacing the
 * REST fan-out (customer + instances + N×license entitlements + usage). The
 * license selection is kept textually identical to LicensingCatalog's so both
 * map through the same catalog code path. Flag decisions use OpenFeature
 * separately; this management query never evaluates flags.
 *
 * `entitlementUsage` selects the window bounds (`currentPeriodStart` /
 * `currentPeriodEnd`) and the `limit` the usage is measured against. The bounds
 * are what let this path answer a cadence at all: the API populates both
 * exactly when a reset period is configured, so an absent pair on a successful
 * read means "lifetime counter" and never "nobody asked". Dropping them is what
 * forced the snapshot to mark every window unknown.
 *
 * It also selects the effective members the REST usage read carries: `source`,
 * the layer that grants the entitlement (the licence, an add-on, or only the
 * instance's exception), `provenance`, how the layers add up, and
 * `limitCapExceededOveragePercent`, the allowance of the instance's limit
 * rather than of the licence's grant. One row per entitlement the instance has,
 * so an entitlement an add-on grants on its own reaches the snapshot too. Every
 * Kaiten release with billing serves them, from 26.10.7. An older one does not,
 * and a query that names a field the server does not know fails whole: against
 * it the snapshot is composed over REST, as against a server with no GraphQL.
 *
 * `resources`, the summary of an entitlement that counts per resource, and an
 * entitlement's `limitScope` are the exceptions: every Kaiten released before
 * per-resource entitlements (26.12.0) lacks them, and falling back to REST on
 * all of them would cost every snapshot its single round trip. A server that
 * answers `Cannot query field "resources"` or `"limitScope"` is asked again
 * without what it refused, here and in `LICENSING_CATALOG_QUERY`, and the
 * client remembers it (`NEWER_SELECTIONS`, `KaitenClient`'s `newerQuery`).
 *
 * `licenses` is cursor-paginated (`LicensePage`), and both `hasMore` and
 * `nextCursor` are selected. The page is 25 licenses, not the server's maximum
 * of 200: Kaiten's GraphQL endpoint refuses, whole, a document whose complexity
 * is above 400,000. A license is a dear row: its entitlements (50 at most) and
 * their entitlement groups (50 at most) multiply under it, so one scalar added
 * under `entitlementGroups` costs 62,500 at this page, and one under
 * `entitlements` 1,250. This document costs 252,613 at 25 (243,863 without
 * `resources` and `limitScope`), and 1,768,813 at 200, which every Kaiten release refuses. This document only ever reads page
 * one: the customer and its instances ride along with it, and re-asking for
 * them on every extra page would multiply the round trip this query exists to
 * collapse. `LICENSING_CATALOG_QUERY` below reads the rest.
 */
export const LICENSING_SNAPSHOT_QUERY = graphql(`
  query LicensingSnapshot($customerId: UUID, $customerSlug: String) {
    licenses(limit: 25) {
      items {
        id
        name
        slug
        description
        type
        version
        versionName
        isDefault
        lifecycleState
        family {
          id
        }
        entitlements {
          entitlementSlug
          entitlementName
          entitlementType
          licenseId
          licenseSlug
          value
          unlimited
          limitCapExceededOveragePercent
          entitlement {
            id
            name
            slug
            description
            type
            icon
            unitSingular
            unitPlural
            saleUnitSingular
            saleUnitPlural
            saleUnitFactor
            userFacing
            displayOrder
            limitScope
            entitlementGroups {
              id
              name
              slug
            }
          }
        }
      }
      hasMore
      nextCursor
    }
    customer(id: $customerId, slug: $customerSlug) {
      id
      slug
      name
      externalCustomerId
      createdBy {
        id
        name
      }
      createdAt
      updatedBy {
        id
        name
      }
      updatedAt
      instances {
        id
        slug
        name
        description
        customerId
        customerSlug
        licenseId
        licenseSlug
        deploymentZoneId
        startLicenseDate
        endLicenseDate
        metadata
        createdBy {
          id
          name
        }
        createdAt
        updatedBy {
          id
          name
        }
        updatedAt
        entitlementUsage {
          entitlementId
          entitlementSlug
          licenseId
          licenseSlug
          value
          limit
          limitCapExceededOveragePercent
          source
          provenance
          currentPeriodStart
          currentPeriodEnd
          resources {
            count
            atLimit
          }
        }
      }
    }
  }
`);

/**
 * Entitlement definitions, read for the entitlements an instance has that no
 * licence grants: a combined entitlement, which nobody is granted, and one only
 * an add-on or the instance's exception grants. The licences' grants carry the
 * definition of everything else.
 *
 * The presentation fields are the licences' selection, plus `usageSource`,
 * `limitScope` and a combined entitlement's `sources` with their weights, which
 * only a Kaiten with combined and per-resource entitlements knows: an older one
 * refuses the document, and the client reads the definitions it needs one by
 * one over REST instead.
 *
 * The sources are read here, and not on the snapshot's usage rows, which carry
 * them too: under `customer.instances.entitlementUsage` they would cost about
 * 500,000 of complexity and push the snapshot past the API's limit of 400,000.
 * Their usage and limit are each source's own, which the snapshot resolves
 * beside the combined entitlement. This document costs 53,600.
 */
export const ENTITLEMENT_DEFINITIONS_QUERY = graphql(`
  query EntitlementDefinitions($cursor: String) {
    entitlements(limit: 200, cursor: $cursor) {
      items {
        id
        name
        slug
        description
        type
        icon
        unitSingular
        unitPlural
        saleUnitSingular
        saleUnitPlural
        saleUnitFactor
        userFacing
        displayOrder
        usageSource
        limitScope
        sources {
          entitlementSlug
          weight
        }
        entitlementGroups {
          id
          name
          slug
        }
      }
      hasMore
      nextCursor
    }
  }
`);

/**
 * The catalog on its own, and — with `$cursor` — every page of it after the
 * first.
 *
 * One document serves both because the two callers want the same license shape:
 * `getCatalog` asks for page one with no cursor, and both read paths follow
 * `nextCursor` through this same query. The license selection is textually
 * identical to `LicensingSnapshot`'s, which is what lets a snapshot's extra
 * pages come back through here and still map through one catalog code path.
 */
export const LICENSING_CATALOG_QUERY = graphql(`
  query LicensingCatalog($cursor: String) {
    licenses(limit: 25, cursor: $cursor) {
      items {
        id
        name
        slug
        description
        type
        version
        versionName
        isDefault
        lifecycleState
        family {
          id
        }
        entitlements {
          entitlementSlug
          entitlementName
          entitlementType
          licenseId
          licenseSlug
          value
          unlimited
          limitCapExceededOveragePercent
          entitlement {
            id
            name
            slug
            description
            type
            icon
            unitSingular
            unitPlural
            saleUnitSingular
            saleUnitPlural
            saleUnitFactor
            userFacing
            displayOrder
            limitScope
            entitlementGroups {
              id
              name
              slug
            }
          }
        }
      }
      hasMore
      nextCursor
    }
  }
`);
