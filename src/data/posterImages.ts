// Poster image lookup shared by the home page, the posters archive and the
// gig pages. Keys are the poster paths as they appear in events.ts
// (e.g. "2025-2026/2026-11-21_axeon-phoenixflight.jpg").
import type { ImageMetadata } from "astro";
import { getImage } from "astro:assets";

const posterGlob = import.meta.glob<{ default: ImageMetadata }>(
    "../assets/images/posters/**/*.{jpg,jpeg,png}",
    { eager: true }
);

export const postersByPath: Record<string, ImageMetadata> = {};
for (const [path, mod] of Object.entries(posterGlob)) {
    postersByPath[path.replace("../assets/images/posters/", "")] = mod.default;
}

// Fullscreen (lightbox) version of a poster: WebP, at most 1400px wide.
// Used instead of the original upload, which can be several MB.
const FULL_WIDTH = 1400;
const fullSrcCache = new Map<ImageMetadata, Promise<string>>();

export function fullSizeSrc(image: ImageMetadata): Promise<string> {
    let src = fullSrcCache.get(image);
    if (!src) {
        src = getImage({ src: image, width: Math.min(FULL_WIDTH, image.width), format: "webp" })
            .then(img => img.src);
        fullSrcCache.set(image, src);
    }
    return src;
}
