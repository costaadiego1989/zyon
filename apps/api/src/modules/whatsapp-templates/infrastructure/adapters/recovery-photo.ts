import sharp from "sharp";

/** One landscape header per reminder. Leave the complete product visible. */
export async function recoveryPhoto(photos: Buffer[]): Promise<Buffer> {
  if (photos.length < 1 || photos.length > 3) throw new Error("recovery_photo_count");
  const gap = 8;
  const width = 1080, height = 570;
  const tiles = photos.length === 3
    ? [[0, 0, 620, height], [628, 0, 452, 281], [628, 289, 452, 281]]
    : photos.map((_, i) => [i * 544, 0, photos.length === 1 ? width : (width - gap) / 2, height]);
  const layers: sharp.OverlayOptions[] = [];
  for (const [index, [left, top, w, h]] of tiles.entries()) {
    const image = sharp(photos[index], { limitInputPixels: 24000000, failOn: "error" });
    const info = await image.metadata();
    if (!["jpeg", "png", "webp", "avif", "heif"].includes(info.format ?? "")) throw new Error("recovery_photo_type");
    const input = await image.rotate().resize(w, h, { fit: "contain", background: "#fff" })
      .flatten({ background: "#fff" }).png().toBuffer();
    layers.push({ input, left, top });
  }
  return sharp({ create: { width, height, channels: 3, background: "#ebeeed" } })
    .composite(layers).jpeg({ quality: 87, mozjpeg: true }).toBuffer();
}
