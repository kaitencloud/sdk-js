---
"@kaitencloud/react-ui": patch
---

The `Paywall` title keeps the line height of its `text-base` size (1.5) whatever `tailwind-merge` release the host installs. With `tailwind-merge` 3.7.1 the card title's own `leading-none` survived and the title collapsed to a line height of 1; 3.7.0 and 3.7.3 drop it.
