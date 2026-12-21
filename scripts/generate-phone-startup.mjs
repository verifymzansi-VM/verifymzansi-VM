// Run from the repo root after changing the shield or phone-screens.json.
// iOS requires an exact physical pixel match, including orientation.
import { readFile, mkdir } from "node:fs/promises";
import sharp from "sharp";

const screens = JSON.parse(await readFile("src/lib/phone-screens.json", "utf8"));
await mkdir("public/icons/startup", { recursive: true });
for (const [w, h, scale] of screens) {
  for (const [width, height] of [
    [w * scale, h * scale],
    [h * scale, w * scale],
  ]) {
    // Match the first frame in app-launch.css, before the wordmark rises.
    const size = Math.round(Math.min(126 * scale, Math.max(86 * scale, width * 0.24)) * 0.91);
    const input = await sharp("public/icons/icon-512.png").resize(size, size).png().toBuffer();
    const left = Math.round((width - size) / 2);
    const top = Math.round((height - size) / 2 - 14 * scale);
    await sharp({ create: { width, height, channels: 3, background: "#fff" } })
      .composite([{ input, left, top }])
      .removeAlpha()
      .png({ compressionLevel: 9, palette: true })
      .toFile(`public/icons/startup/${width}x${height}.png`);
  }
}
