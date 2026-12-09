# Illustrations

`haeyangi.png` is 해양이, the KMOU mascot. A Story shows it in a meal band left without a food picture. `haeyangi/` holds
15 expression and pose variants of it; each Story is dealt one of the 16 by date and restaurant
(`src/renderer/art/mascot.ts`).

- The mascot is never sent to a generative model. It is only trimmed, resized with its aspect ratio kept, and
  composited locally.
- The variants are drawn from the original by `npx tsx scripts/illustrations/haeyangi-variants.ts`: new eyes and
  mouth over the flat face colour, for some a redrawn right arm, a slight lean or different accent marks. Do not
  edit the WebP files by hand; change the script and run it again. `--sheet=output/haeyangi` also writes contact
  sheets. Every variant keeps the original's 970×1149 frame and its empty top-left corner.
- `docs/design-references/food-bubble-reference.png` is the earlier thought-bubble design reference (downscaled to
  448 px). Stories no longer use bubbles; it is not read at runtime or sent to any model.

## Food library

`food/` holds pre-made pictures of dishes the cafeterias serve often. Stories use only these by default
(`src/renderer/art/food-library.ts`, [ADR 0006](../../../docs/adr/0006-food-illustration-library.md)).

- `food/library.json` lists every picture: `id` (the file name), `name`, `looks` (what the picture shows, used as
  the generation prompt), `names` (the menu names it stands for) and, for soups and side dishes, `role` (`soup` or
  `side`; a meal shows its main dish first). A menu name may belong to one picture only.
- Every picture was generated one dish at a time with Google Gemini (`"source": "gemini"`) on a flat magenta
  background, in December 2026. No image collected from the web is included.
- Do not edit the WebP files by hand. Put the original in `output/food-library/inbox/gemini-photo/<id>.png`, add the
  entry and run `npx tsx scripts/illustrations/food-library.ts --inbox=output/food-library/inbox/gemini-photo
  --sheet=output/food-library/sheet.jpg`; it removes the background and writes a transparent, trimmed WebP (longest
  side 640 px) and a contact sheet of the plates on light and navy bands.

See [Food illustrations](../../../docs/architecture/story-art.md) for the full pipeline.
