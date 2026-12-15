/**
 * Shared 1200×630 Open Graph / WhatsApp share card for *.javan.de.
 * Dark arcade + bronze grid; sites fill title, description, chip, accent.
 * Text is drawn as paths from the bundled fonts (./glyphs.mjs, ./fonts), so the
 * card renders identically on every machine without system fonts.
 */
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import defaults from "./defaults.json" with { type: "json" };
import { loadFont, measure, textPath, wrapByWidth } from "./glyphs.mjs";

export const OG_WIDTH = defaults.ogWidth;
export const OG_HEIGHT = defaults.ogHeight;

export function escapeXml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

export function wrapText(value, maximumCharacters, maximumLines) {
  const words = String(value || "")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  const lines = [];
  let line = "";

  for (const word of words) {
    const candidate = line ? `${line} ${word}` : word;
    if (candidate.length <= maximumCharacters || !line) {
      line = candidate;
      continue;
    }
    lines.push(line);
    line = word;
  }
  if (line) lines.push(line);

  if (lines.length > maximumLines) {
    lines.length = maximumLines;
    lines[maximumLines - 1] = `${lines[maximumLines - 1].replace(/[.,;:]?$/, "")}…`;
  }
  return lines;
}

/**
 * @param {object} options
 * @param {string} [options.hostKey] key in defaults.hosts
 * @param {string} [options.title]
 * @param {string} [options.description]
 * @param {string} [options.chip]
 * @param {string} [options.accent]
 * @param {string} [options.domain]
 * @param {string} [options.siteName]
 */
export function resolveCardOptions(options = {}) {
  const host = options.hostKey ? defaults.hosts[options.hostKey] : null;
  if (options.hostKey && !host) {
    throw new Error(`Unknown social hostKey: ${options.hostKey}`);
  }
  // cardTitle / cardDescription: shorter copy for the image when the page title is long.
  const title = options.title ?? host?.cardTitle ?? host?.title ?? "Javan Rasokat";
  const description = options.description ?? host?.cardDescription ?? host?.description ?? "";
  const chip = (options.chip ?? host?.chip ?? "home").toUpperCase();
  const accent = options.accent ?? host?.accent ?? "#d4a574";
  const domain = (options.domain ?? host?.domain ?? "javan.de").toUpperCase();
  const siteName = options.siteName ?? host?.siteName ?? domain.toLowerCase();
  return { title, description, chip, accent, domain, siteName, host };
}

/* Layout: 1200×630, frame inset 36px, content inset 100px (64px inside the frame). */
const FRAME = 36;
const PAD = 100;
const CONTENT_WIDTH = 860;
const TITLE_SIZES = [68, 62, 56, 50];
const COLORS = { bg: "#050505", text: "#f4f1e9", muted: "#aaa69e", body: "#c9c4ba", ink: "#111111" };

/** Title: the largest size that fits in two lines, else three lines at the smallest. */
function layoutTitle(font, title) {
  for (const size of TITLE_SIZES) {
    const { lines, truncated } = wrapByWidth(font, title, { size, width: CONTENT_WIDTH, maxLines: 2 });
    if (!truncated) return { lines, size };
  }
  const size = TITLE_SIZES[TITLE_SIZES.length - 1];
  return { ...wrapByWidth(font, title, { size, width: CONTENT_WIDTH, maxLines: 3 }), size };
}

export function renderShareCardSvg(options = {}) {
  const { title, description, chip, accent, domain } = resolveCardOptions(options);
  const display = loadFont("display");
  const sans = loadFont("sans");
  const mono = loadFont("mono");
  const a = escapeXml(accent);
  const bottom = OG_HEIGHT - FRAME - 64; // baseline row of the footer pill

  // Chip row
  const chipSize = 18;
  const chipBaseline = PAD + 14;
  const chipPath = textPath(mono, chip, { x: PAD + 28, y: chipBaseline, size: chipSize, letterSpacing: 3.5 });
  const ruleY = chipBaseline + 30;

  // Title
  const titleLayout = layoutTitle(display, title);
  const titleLineHeight = Math.round(titleLayout.size * 1.1);
  const titleTop = ruleY + 40;
  const titleFirstBaseline = titleTop + Math.round(titleLayout.size * 0.92);
  const titlePath = titleLayout.lines
    .map((line, i) =>
      textPath(display, line, { x: PAD - 3, y: titleFirstBaseline + i * titleLineHeight, size: titleLayout.size }),
    )
    .join("");
  const titleBottom = titleFirstBaseline + (titleLayout.lines.length - 1) * titleLineHeight;

  // Description: fill the space between title and footer, at most three lines.
  const descSize = 26;
  const descLineHeight = 38;
  const descFirstBaseline = titleBottom + 26 + descLineHeight;
  const room = Math.floor((bottom - 52 - descFirstBaseline) / descLineHeight) + 1;
  const descMax = Math.max(0, Math.min(3, room));
  const descLines = descMax
    ? wrapByWidth(sans, description, { size: descSize, width: 760, maxLines: descMax }).lines
    : [];
  const descPath = descLines
    .map((line, i) => textPath(sans, line, { x: PAD, y: descFirstBaseline + i * descLineHeight, size: descSize }))
    .join("");

  // Footer: domain pill left, JAVAN.DE right, on one baseline.
  const pillSize = 17;
  const pillSpacing = 1.5;
  const pillTextWidth = measure(mono, domain, pillSize, pillSpacing);
  const pillHeight = 46;
  const pillTop = bottom - 30;
  const pillPath = textPath(mono, domain, { x: PAD + 22, y: pillTop + 29, size: pillSize, letterSpacing: pillSpacing });
  const brand = "JAVAN.DE";
  const brandSize = 16;
  const brandSpacing = 2.5;
  const brandWidth = measure(mono, brand, brandSize, brandSpacing);
  const brandPath = textPath(mono, brand, {
    x: OG_WIDTH - PAD - brandWidth,
    y: pillTop + 29,
    size: brandSize,
    letterSpacing: brandSpacing,
  });

  const inner = OG_WIDTH - FRAME * 2;
  const innerHeight = OG_HEIGHT - FRAME * 2;

  return `<?xml version="1.0" encoding="UTF-8"?>
<svg width="${OG_WIDTH}" height="${OG_HEIGHT}" viewBox="0 0 ${OG_WIDTH} ${OG_HEIGHT}" xmlns="http://www.w3.org/2000/svg">
  <title>${escapeXml(title)}</title>
  <defs>
    <radialGradient id="glow" cx="84%" cy="16%" r="70%">
      <stop offset="0" stop-color="${a}" stop-opacity="0.2"/>
      <stop offset="1" stop-color="${COLORS.bg}" stop-opacity="0"/>
    </radialGradient>
    <radialGradient id="warm" cx="8%" cy="92%" r="50%">
      <stop offset="0" stop-color="#ffd400" stop-opacity="0.07"/>
      <stop offset="1" stop-color="${COLORS.bg}" stop-opacity="0"/>
    </radialGradient>
    <pattern id="grid" x="${FRAME}" y="${FRAME}" width="44" height="44" patternUnits="userSpaceOnUse">
      <path d="M44 0H0V44" fill="none" stroke="#ffffff" stroke-opacity="0.035" stroke-width="1"/>
    </pattern>
    <linearGradient id="gridFade" x1="0" x2="1" y1="0" y2="0">
      <stop offset="0" stop-color="#ffffff" stop-opacity="0"/>
      <stop offset="0.55" stop-color="#ffffff" stop-opacity="1"/>
    </linearGradient>
    <mask id="gridMask"><rect x="${FRAME}" y="${FRAME}" width="${inner}" height="${innerHeight}" fill="url(#gridFade)"/></mask>
  </defs>
  <rect width="${OG_WIDTH}" height="${OG_HEIGHT}" fill="${COLORS.bg}"/>
  <rect width="${OG_WIDTH}" height="${OG_HEIGHT}" fill="url(#glow)"/>
  <rect width="${OG_WIDTH}" height="${OG_HEIGHT}" fill="url(#warm)"/>
  <rect x="${FRAME}" y="${FRAME}" width="${inner}" height="${innerHeight}" fill="url(#grid)" mask="url(#gridMask)"/>
  <rect x="${FRAME + 0.5}" y="${FRAME + 0.5}" width="${inner - 1}" height="${innerHeight - 1}" fill="none" stroke="#ffffff" stroke-opacity="0.1"/>
  <rect x="${PAD}" y="${chipBaseline - 12}" width="11" height="11" fill="${a}"/>
  <path d="${chipPath}" fill="${COLORS.muted}"/>
  <path d="M${PAD} ${ruleY + 0.5}H${PAD + 620}" stroke="${a}" stroke-opacity="0.55"/>
  <path d="${titlePath}" fill="${COLORS.text}"/>
  <path d="${descPath}" fill="${COLORS.body}" fill-opacity="0.82"/>
  <rect x="${PAD}" y="${pillTop}" width="${Math.ceil(pillTextWidth + 44)}" height="${pillHeight}" rx="3" fill="${a}"/>
  <path d="${pillPath}" fill="${COLORS.ink}"/>
  <path d="${brandPath}" fill="${a}"/>
</svg>`;
}

/**
 * Write a PNG share card. Requires `sharp` (peer / site dependency).
 * @param {string|URL} outPath
 * @param {object} [options] same as renderShareCardSvg
 */
export async function writeShareCard(outPath, options = {}) {
  let sharp;
  try {
    ({ default: sharp } = await import("sharp"));
  } catch {
    throw new Error("writeShareCard requires the sharp package in the calling site");
  }
  const svg = renderShareCardSvg(options);
  const target = typeof outPath === "string" ? outPath : fileURLToPath(outPath);
  await sharp(Buffer.from(svg))
    .png({ compressionLevel: 9 })
    .toFile(target);
  return target;
}

export async function loadHostDefaults(hostKey) {
  const host = defaults.hosts[hostKey];
  if (!host) throw new Error(`Unknown social hostKey: ${hostKey}`);
  return host;
}

export function absoluteImageUrl(hostKey, imagePath) {
  const host = defaults.hosts[hostKey];
  if (!host) throw new Error(`Unknown social hostKey: ${hostKey}`);
  const path = imagePath ?? host.imagePath ?? "/og-image.png";
  if (/^https?:\/\//i.test(path)) return path;
  return `${host.origin.replace(/\/$/, "")}${path.startsWith("/") ? path : `/${path}`}`;
}

/** Convenience: read package-local defaults without JSON import assert issues in older tools */
export async function readDefaultsFile() {
  const url = new URL("./defaults.json", import.meta.url);
  return JSON.parse(await readFile(url, "utf8"));
}
