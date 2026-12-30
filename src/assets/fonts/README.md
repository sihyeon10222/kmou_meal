# Bundled fonts

| File | Use |
| --- | --- |
| `NPSfontRegular.woff2` | Menu text and dates |
| `NPSfontBold.woff2` | Labels and emphasis |
| `NPSfontExtraBold.woff2` | Restaurant titles |
| `PretendardVariable.woff2` | Fallback for glyphs outside NationalPension, embedded only in pages that need it |

- **NationalPension (국민연금체)** is published by the National Pension Service. The files are unmodified copies from
  `https://cdn.jsdelivr.net/gh/projectnoonnu/noonfonts_2310@1.0/`. See `NPSfont-LICENSE.txt` and the
  [publisher's notice](https://www.npsonair.kr/notice/detail.html?strIdx=2936).
- **Pretendard** comes from [v1.3.9](https://github.com/orioncactus/pretendard/tree/v1.3.9) under the SIL Open Font
  License; see `Pretendard-LICENSE.txt`.

The renderer embeds these files into each generated page as base64 `@font-face` rules (`Meal` and `MealTitle`),
so output never depends on fonts installed on the runner. NationalPension draws ASCII and 2,780 Hangul
syllables in every weight and maps the other 8,392 syllables to an empty glyph. `src/templates/common/fallback-font.ts` lists
them and adds Pretendard only to a page that needs it: as `MealFallback` for characters outside the font, and as
`MealGap`, first in the font stack, for the blank syllables. Those are drawn a little larger and heavier, with their corners
rounded by a CSS filter, to match the letters around them; the font files themselves stay unmodified.
