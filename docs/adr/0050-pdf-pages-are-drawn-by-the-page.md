# 0050. A PDF original's pages are drawn by the page, with pdf.js from the app's own files

- **Status:** Accepted
- **Date:** 2026-12
- **Components:** [receipts](../components/receipts.md)

## Context

The owner asked to see a PDF original in the review rather than tap "Open the
PDF". The first version (Dec 11) put the fetched PDF in a frame. A desktop
browser draws it there; an iPhone did not: the owner's screenshot showed an
empty frame. Mobile Safari and every iPhone browser (all WebKit) show at best
the first page of a PDF in a frame, and often nothing for one the page fetched
itself.

## Decision

1. **The Operations app draws the pages itself.** The page renders each page of
   the PDF it already fetched into a picture the width of the box, at most ten
   pages, with a line saying how many more there are. "Open the PDF" stays under
   them for the phone's own viewer.
2. **pdf.js, served from the app's own files.** The legacy build of
   `pdfjs-dist` (pinned in `ops/package.json`) is copied by the page build into
   `ops/public/vendor/pdfjs/` and loaded only the first time a PDF is shown. No
   other site is called. Scripts in a PDF never run (`isEvalSupported` off, no
   XFA forms); the version is past the 2024 font-handling fix.
3. **Anything that fails puts the browser's frame back**, as before.
4. **Apps Script keeps the frame.** The old app is frozen.

## Alternatives rejected

- **The frame only.** It's blank on the iPhone, which is where receipts are
  reviewed.
- **pdf.js from a public CDN.** A second site the page would depend on and
  trust; serving the same files ourselves costs nothing.
- **Pictures of each page made by the server.** It needs a PDF renderer in the
  Worker, and every review would cost CPU time and storage.

## Consequences

- About 1.8 MB of static files, fetched once per browser when the first PDF is
  opened, then from its cache. They are the Worker's static assets: no database
  call and no storage read.
- A PDF longer than ten pages shows its first ten; the rest are behind "Open the
  PDF".
