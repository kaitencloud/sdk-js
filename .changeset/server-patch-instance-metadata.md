---
"@kaitencloud/server": patch
---

The server README has an "Instance metadata" section on `Instances.patchInstance`'s `metadata`: how the keys sent are merged, a `null` value removing its key, and a declared metadata field's refusal thrown as a `KaitenError` with the code `MetadataValidation.Failed`, nothing of the patch being written. Its "Kaiten version" section names Kaiten 26.11.4 as the first release that merges `metadata`; an earlier one refuses the key with a 422.
