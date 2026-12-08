/** Quality 94 without chroma subsampling keeps small Korean glyphs and colored dots crisp. */
export const JPEG_QUALITY = 94;
export const JPEG_OPTIONS = { quality: JPEG_QUALITY, chromaSubsampling: '4:4:4' } as const;
