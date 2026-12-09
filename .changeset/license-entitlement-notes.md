---
"@kaitencloud/client": minor
"@kaitencloud/server": minor
---

The generated clients follow the API contract's entitlement notes of a license version: the working note kept on a cell, and whether that cell is still to decide. `getLicenseEntitlementNotes` reads the notes of a version and `updateLicenseEntitlementNotes` replaces those of the entitlements it lists (`KaitenApi` in the client, the `Licenses` class in the server); the types `LicenseEntitlementNote`, `LicenseEntitlementNoteChanges` and `LicenseEntitlementNoteEntry` describe them. A note grants nothing and no instance reads it, and a version with a cell to decide is not published: publishing one is refused with the new `PublishLicense.CellsToDecide`.

- It needs Kaiten 26.12.0 or later, the first release that serves `/licenses/{licenseSlug}/entitlement-notes`.
