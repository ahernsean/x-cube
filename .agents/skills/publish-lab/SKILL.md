---
name: publish-lab
description: How to update the X-Cube Lab artifact on claude.ai for the owner to try. Use when the owner asks to see a Lab change, or when work includes publishing the Lab.
---

Publish early: as soon as the change builds and its focused check passes, not after the
commit, pull request or CI. The owner tries changes in the Lab before anyone else sees them.
If CI then fails, fix it and publish again. If the owner has said to hold off (another agent
may be publishing), wait until they say go.

1. `node scripts/build-web.ts` writes `dist/x-cube-lab.html`, the page body for the
   artifact (the host supplies the document skeleton), and `dist/index.html`, a complete
   page.
2. Update the owner's existing Lab artifact with `dist/x-cube-lab.html`, keeping its link,
   rather than creating a new one. Find it by listing the owner's artifacts if its link
   isn't in hand. The Lab declares the shared database (saved states, algorithms, debug
   info), so keep its capabilities as they are.
3. Tell the owner it is updated and what to try.

`dist/index.html` reaches GitHub Pages (https://ahernsean.github.io/x-cube/) only through
`main`, and each pull request's test site through `cloudflare-preview.yml`; neither needs
publishing by hand.
