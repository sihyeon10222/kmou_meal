# Illustrations

`haeyangi.png` is 해양이, the KMOU mascot. A Story shows it in a meal band left without a food picture. `haeyangi/` holds
15 expression and pose variants of it; each Story is dealt one of the 16 by date and restaurant
(`src/renderer/art/mascot.ts`).

- `haeyangi-wave/` holds 11 poses of 해양이 in the water (a rubber ring, a surfboard, a paper boat, a jump, a
  telescope, a snorkel, a bowl of ramen, a fishing rod, a duck ring, a shell, a dolphin). One swims on a wave of
  every Story that has no band mascot (`src/renderer/art/wave-mascot.ts`).
- The band mascot and its variants are never sent to a generative model; they are only trimmed, resized and
  composited locally. The wave poses are the one exception, at the owner's request: each was drawn in December 2026
  in the Gemini app (web, free tier, not the API) from the original as reference, one pose per chat, on a flat
  magenta background. `npx tsx scripts/illustrations/haeyangi-wave.ts --inbox=output/haeyangi-wave
  --sheet=output/haeyangi-wave/sheet.jpg` cuts `<pose>.png` originals into the WebP files and writes a sheet on
  light and navy bands. The originals are not kept in the repository. A new pose needs its file, an entry in
  `WAVE_POSES` (where the water crosses it, how much shows above it, how far it may sink) and a look at the sheet
  and a few rendered Stories.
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
