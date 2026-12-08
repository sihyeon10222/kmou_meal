# Illustrations

`haeyangi.png` is 해양이, the KMOU mascot, used on Stories that carry an AI food illustration. `haeyangi/` holds
15 expression and pose variants of it; each Story is dealt one of the 16 by date and restaurant
(`src/renderer/art/mascot.ts`).

- The mascot is never sent to a generative model. It is only trimmed, resized with its aspect ratio kept, and
  composited locally.
- The variants are drawn from the original by `npx tsx scripts/illustrations/haeyangi-variants.ts`: new eyes and
  mouth over the flat face colour, for some a redrawn right arm, a slight lean or different accent marks. Do not
  edit the WebP files by hand; change the script and run it again. `--sheet=output/haeyangi` also writes contact
  sheets. Every variant keeps the original's 970×1149 frame and its empty top-left corner.
- Cloudflare Workers AI generates only the food image. Thought bubbles and connector circles are drawn locally
  (`src/renderer/art/bubble-compositor.ts`).
- `docs/design-references/food-bubble-reference.png` is the bubble design reference (downscaled to 448 px). It is
  not read at runtime or sent to any model.

See [Food illustrations](../../../docs/architecture/story-art.md) for the full pipeline.
