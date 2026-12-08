# Illustrations

`haeyangi.png` is 해양이, the KMOU mascot, used on Stories that carry an AI food illustration.

- The mascot is never sent to a generative model. It is only trimmed, resized with its aspect ratio kept, and
  composited locally.
- Cloudflare Workers AI generates only the food image. Thought bubbles and connector circles are drawn locally
  (`src/renderer/art/bubble-compositor.ts`).
- `docs/design-references/food-bubble-reference.png` is the bubble design reference (downscaled to 448 px). It is
  not read at runtime or sent to any model.

See [Food illustrations](../../../docs/architecture/story-art.md) for the full pipeline.
