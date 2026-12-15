/**
 * Minimal, dependency-free TrueType reader for the share card.
 *
 * Turns text into SVG path data from the fonts bundled in ./fonts, so cards look
 * the same on macOS, Linux CI and Cloudflare builds: no system fonts, no
 * fontconfig. Supports what the bundled static fonts need: cmap formats 4 and 12,
 * simple and composite glyf outlines, hmtx advances and GPOS pair kerning
 * (lookup type 2, formats 1 and 2, also behind extension lookups).
 */
import { readFileSync } from "node:fs";

const FONT_FILES = {
  display: "ArchivoBlack-Regular.ttf",
  sans: "Inter-Regular.ttf",
  mono: "JetBrainsMono-Medium.ttf",
};

const cache = new Map();

/** @param {"display"|"sans"|"mono"} name */
export function loadFont(name) {
  if (!cache.has(name)) {
    const file = FONT_FILES[name];
    if (!file) throw new Error(`Unknown card font: ${name}`);
    cache.set(name, parseFont(readFileSync(new URL(`./fonts/${file}`, import.meta.url))));
  }
  return cache.get(name);
}

function parseFont(buffer) {
  const view = new DataView(buffer.buffer, buffer.byteOffset, buffer.byteLength);
  const u16 = (o) => view.getUint16(o);
  const i16 = (o) => view.getInt16(o);
  const u32 = (o) => view.getUint32(o);

  const tables = {};
  const numTables = u16(4);
  for (let i = 0; i < numTables; i++) {
    const rec = 12 + i * 16;
    const tag = String.fromCharCode(...buffer.subarray(rec, rec + 4));
    tables[tag] = u32(rec + 8);
  }
  for (const tag of ["head", "hhea", "hmtx", "maxp", "cmap", "loca", "glyf"]) {
    if (tables[tag] === undefined) throw new Error(`Card font is missing the ${tag} table`);
  }

  const unitsPerEm = u16(tables.head + 18);
  const longLoca = i16(tables.head + 50) === 1;
  const numGlyphs = u16(tables.maxp + 4);
  const ascender = i16(tables.hhea + 4);
  const descender = i16(tables.hhea + 6);
  const numberOfHMetrics = u16(tables.hhea + 34);

  const advance = (glyph) =>
    u16(tables.hmtx + 4 * Math.min(glyph, numberOfHMetrics - 1));

  const locaAt = (glyph) =>
    longLoca ? u32(tables.loca + glyph * 4) : u16(tables.loca + glyph * 2) * 2;

  // cmap: prefer a Unicode full-repertoire (format 12) table, else BMP format 4.
  const cmap = new Map();
  const cmapCount = u16(tables.cmap + 2);
  const subtables = [];
  for (let i = 0; i < cmapCount; i++) {
    const rec = tables.cmap + 4 + i * 8;
    const offset = tables.cmap + u32(rec + 4);
    subtables.push({ platform: u16(rec), encoding: u16(rec + 2), format: u16(offset), offset });
  }
  const pick =
    subtables.find((s) => s.format === 12) ??
    subtables.find((s) => s.format === 4 && (s.platform === 3 || s.platform === 0));
  if (!pick) throw new Error("Card font has no usable cmap");
  if (pick.format === 12) {
    const groups = u32(pick.offset + 12);
    for (let i = 0; i < groups; i++) {
      const g = pick.offset + 16 + i * 12;
      const start = u32(g);
      const end = u32(g + 4);
      const glyph = u32(g + 8);
      for (let c = start; c <= end; c++) cmap.set(c, glyph + (c - start));
    }
  } else {
    const segX2 = u16(pick.offset + 6);
    const ends = pick.offset + 14;
    const starts = ends + segX2 + 2;
    const deltas = starts + segX2;
    const ranges = deltas + segX2;
    for (let s = 0; s < segX2; s += 2) {
      const end = u16(ends + s);
      const start = u16(starts + s);
      const delta = i16(deltas + s);
      const rangeOffset = u16(ranges + s);
      for (let c = start; c <= end && c !== 0xffff; c++) {
        let glyph;
        if (rangeOffset === 0) glyph = (c + delta) & 0xffff;
        else {
          const at = ranges + s + rangeOffset + (c - start) * 2;
          glyph = u16(at);
          if (glyph) glyph = (glyph + delta) & 0xffff;
        }
        if (glyph) cmap.set(c, glyph);
      }
    }
  }

  // Outlines: contours of { x, y, on } in font units.
  const outlineCache = new Map();
  function outline(glyph, depth = 0) {
    if (outlineCache.has(glyph)) return outlineCache.get(glyph);
    const contours = [];
    const start = locaAt(glyph);
    const end = locaAt(glyph + 1);
    if (end > start && depth < 8) {
      const g = tables.glyf + start;
      const numberOfContours = i16(g);
      if (numberOfContours >= 0) {
        const endPts = [];
        for (let i = 0; i < numberOfContours; i++) endPts.push(u16(g + 10 + i * 2));
        const pointCount = numberOfContours ? endPts[numberOfContours - 1] + 1 : 0;
        let p = g + 10 + numberOfContours * 2;
        p += 2 + u16(p); // skip instructions
        const flags = [];
        while (flags.length < pointCount) {
          const flag = buffer[p++];
          flags.push(flag);
          if (flag & 8) {
            let repeat = buffer[p++];
            while (repeat-- > 0) flags.push(flag);
          }
        }
        const xs = [];
        let x = 0;
        for (const flag of flags) {
          if (flag & 2) {
            const d = buffer[p++];
            x += flag & 16 ? d : -d;
          } else if (!(flag & 16)) {
            x += i16(p);
            p += 2;
          }
          xs.push(x);
        }
        const ys = [];
        let y = 0;
        for (const flag of flags) {
          if (flag & 4) {
            const d = buffer[p++];
            y += flag & 32 ? d : -d;
          } else if (!(flag & 32)) {
            y += i16(p);
            p += 2;
          }
          ys.push(y);
        }
        let first = 0;
        for (const last of endPts) {
          const contour = [];
          for (let i = first; i <= last; i++) contour.push({ x: xs[i], y: ys[i], on: (flags[i] & 1) === 1 });
          contours.push(contour);
          first = last + 1;
        }
      } else {
        let p = g + 10;
        let more = true;
        while (more) {
          const flags = u16(p);
          const component = u16(p + 2);
          p += 4;
          let dx;
          let dy;
          if (flags & 1) {
            dx = i16(p);
            dy = i16(p + 2);
            p += 4;
          } else {
            dx = view.getInt8(p);
            dy = view.getInt8(p + 1);
            p += 2;
          }
          if (!(flags & 2)) {
            dx = 0; // point-matched anchors: not used by the bundled fonts
            dy = 0;
          }
          let a = 1;
          let b = 0;
          let c = 0;
          let d = 1;
          const f2dot14 = (o) => i16(o) / 16384;
          if (flags & 8) {
            a = d = f2dot14(p);
            p += 2;
          } else if (flags & 0x40) {
            a = f2dot14(p);
            d = f2dot14(p + 2);
            p += 4;
          } else if (flags & 0x80) {
            a = f2dot14(p);
            b = f2dot14(p + 2);
            c = f2dot14(p + 4);
            d = f2dot14(p + 6);
            p += 8;
          }
          for (const contour of outline(component, depth + 1)) {
            contours.push(
              contour.map((pt) => ({ x: pt.x * a + pt.y * c + dx, y: pt.x * b + pt.y * d + dy, on: pt.on })),
            );
          }
          more = (flags & 0x20) !== 0;
        }
      }
    }
    outlineCache.set(glyph, contours);
    return contours;
  }

  // GPOS pair kerning (XAdvance of the first glyph only).
  const kernLookups = [];
  if (tables.GPOS !== undefined) {
    const gpos = tables.GPOS;
    const lookupList = gpos + u16(gpos + 8);
    const featureList = gpos + u16(gpos + 6);
    const kernLookupIndexes = new Set();
    const featureCount = u16(featureList);
    for (let i = 0; i < featureCount; i++) {
      const rec = featureList + 2 + i * 6;
      const tag = String.fromCharCode(...buffer.subarray(rec, rec + 4));
      if (tag !== "kern") continue;
      const feature = featureList + u16(rec + 4);
      const count = u16(feature + 2);
      for (let j = 0; j < count; j++) kernLookupIndexes.add(u16(feature + 4 + j * 2));
    }
    for (const index of kernLookupIndexes) {
      const lookup = lookupList + u16(lookupList + 2 + index * 2);
      let type = u16(lookup);
      const subCount = u16(lookup + 4);
      for (let s = 0; s < subCount; s++) {
        let sub = lookup + u16(lookup + 6 + s * 2);
        if (type === 9) {
          const extType = u16(sub + 2);
          sub = sub + u32(sub + 4);
          if (extType !== 2) continue;
          kernLookups.push(sub);
        } else if (type === 2) {
          kernLookups.push(sub);
        }
      }
      type = 0;
    }
  }

  function coverageIndex(coverage, glyph) {
    const format = u16(coverage);
    if (format === 1) {
      const count = u16(coverage + 2);
      let lo = 0;
      let hi = count - 1;
      while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        const value = u16(coverage + 4 + mid * 2);
        if (value === glyph) return mid;
        if (value < glyph) lo = mid + 1;
        else hi = mid - 1;
      }
      return -1;
    }
    if (format === 2) {
      const count = u16(coverage + 2);
      for (let i = 0; i < count; i++) {
        const r = coverage + 4 + i * 6;
        const start = u16(r);
        if (glyph >= start && glyph <= u16(r + 2)) return u16(r + 4) + glyph - start;
      }
    }
    return -1;
  }

  function classOf(classDef, glyph) {
    const format = u16(classDef);
    if (format === 1) {
      const start = u16(classDef + 2);
      const count = u16(classDef + 4);
      if (glyph >= start && glyph < start + count) return u16(classDef + 6 + (glyph - start) * 2);
      return 0;
    }
    if (format === 2) {
      const count = u16(classDef + 2);
      for (let i = 0; i < count; i++) {
        const r = classDef + 4 + i * 6;
        if (glyph >= u16(r) && glyph <= u16(r + 2)) return u16(r + 4);
      }
    }
    return 0;
  }

  const valueSize = (format) => {
    let size = 0;
    for (let bit = 0; bit < 8; bit++) if (format & (1 << bit)) size += 2;
    return size;
  };
  // XAdvance sits after XPlacement / YPlacement when those bits are set.
  const xAdvanceOffset = (format) => (format & 1 ? 2 : 0) + (format & 2 ? 2 : 0);

  const kernCache = new Map();
  function kerning(left, right) {
    const key = left * 65536 + right;
    if (kernCache.has(key)) return kernCache.get(key);
    let value = 0;
    for (const sub of kernLookups) {
      const format = u16(sub);
      const index = coverageIndex(sub + u16(sub + 2), left);
      if (index < 0) continue;
      const vf1 = u16(sub + 4);
      const vf2 = u16(sub + 6);
      if (!(vf1 & 4)) continue;
      if (format === 1) {
        const pairSet = sub + u16(sub + 10 + index * 2);
        const count = u16(pairSet);
        const recordSize = 2 + valueSize(vf1) + valueSize(vf2);
        let found = false;
        for (let i = 0; i < count; i++) {
          const rec = pairSet + 2 + i * recordSize;
          if (u16(rec) === right) {
            value = i16(rec + 2 + xAdvanceOffset(vf1));
            found = true;
            break;
          }
        }
        if (found) break;
      } else if (format === 2) {
        const class1 = classOf(sub + u16(sub + 8), left);
        const class2 = classOf(sub + u16(sub + 10), right);
        const class2Count = u16(sub + 14);
        const recordSize = valueSize(vf1) + valueSize(vf2);
        const rec = sub + 16 + (class1 * class2Count + class2) * recordSize;
        value = i16(rec + xAdvanceOffset(vf1));
        if (value) break;
      }
    }
    kernCache.set(key, value);
    return value;
  }

  const glyphFor = (char) => cmap.get(char.codePointAt(0)) ?? cmap.get(0x3f) ?? 0;

  return { unitsPerEm, ascender, descender, numGlyphs, advance, outline, kerning, glyphFor };
}

/**
 * Width of `text` in px.
 * @param {ReturnType<typeof loadFont>} font
 */
export function measure(font, text, size, letterSpacing = 0) {
  const scale = size / font.unitsPerEm;
  const chars = [...String(text)];
  let width = 0;
  let previous = null;
  chars.forEach((char, index) => {
    const glyph = font.glyphFor(char);
    if (previous !== null) width += font.kerning(previous, glyph) * scale;
    width += font.advance(glyph) * scale;
    if (index < chars.length - 1) width += letterSpacing;
    previous = glyph;
  });
  return width;
}

const round = (n) => Math.round(n * 10) / 10;

function contourPath(contour, tx, ty) {
  if (!contour.length) return "";
  const pts = contour;
  // Start on an on-curve point; if none, start at the midpoint of the first two.
  let startIndex = pts.findIndex((p) => p.on);
  let start;
  let control = null;
  if (startIndex === -1) {
    // All off-curve: start at the implied point between the last and first control.
    const last = pts[pts.length - 1];
    start = { x: (last.x + pts[0].x) / 2, y: (last.y + pts[0].y) / 2 };
    startIndex = pts.length - 1;
  } else start = pts[startIndex];
  let d = `M${round(tx(start.x))} ${round(ty(start.y))}`;
  const n = pts.length;
  for (let k = 1; k <= n; k++) {
    const p = pts[(startIndex + k) % n];
    const isStart = k === n;
    if (p.on) {
      d += control
        ? `Q${round(tx(control.x))} ${round(ty(control.y))} ${round(tx(p.x))} ${round(ty(p.y))}`
        : `L${round(tx(p.x))} ${round(ty(p.y))}`;
      control = null;
    } else if (control) {
      const mid = { x: (control.x + p.x) / 2, y: (control.y + p.y) / 2 };
      d += `Q${round(tx(control.x))} ${round(ty(control.y))} ${round(tx(mid.x))} ${round(ty(mid.y))}`;
      control = p;
    } else {
      control = p;
    }
    if (isStart && !p.on && control) {
      d += `Q${round(tx(control.x))} ${round(ty(control.y))} ${round(tx(start.x))} ${round(ty(start.y))}`;
    }
  }
  return `${d}Z`;
}

/**
 * SVG path data for `text` with its baseline at (x, y).
 * @param {ReturnType<typeof loadFont>} font
 */
export function textPath(font, text, { x, y, size, letterSpacing = 0 }) {
  const scale = size / font.unitsPerEm;
  let cursor = x;
  let previous = null;
  let d = "";
  for (const char of String(text)) {
    const glyph = font.glyphFor(char);
    if (previous !== null) cursor += font.kerning(previous, glyph) * scale + letterSpacing;
    const ox = cursor;
    const tx = (fx) => ox + fx * scale;
    const ty = (fy) => y - fy * scale;
    for (const contour of font.outline(glyph)) d += contourPath(contour, tx, ty);
    cursor += font.advance(glyph) * scale;
    previous = glyph;
  }
  return d;
}

/**
 * Greedy word wrap by measured width. Lines beyond `maxLines` are cut and the last
 * kept line ends with an ellipsis that still fits.
 */
export function wrapByWidth(font, text, { size, width, maxLines, letterSpacing = 0 }) {
  const words = String(text || "").trim().split(/\s+/).filter(Boolean);
  const lines = [];
  let line = "";
  for (const word of words) {
    const candidate = line ? `${line} ${word}` : word;
    if (!line || measure(font, candidate, size, letterSpacing) <= width) line = candidate;
    else {
      lines.push(line);
      line = word;
    }
  }
  if (line) lines.push(line);
  if (lines.length <= maxLines) return { lines, truncated: false };
  const kept = lines.slice(0, maxLines);
  let last = `${kept[maxLines - 1]}…`;
  while (measure(font, last, size, letterSpacing) > width && last.includes(" ")) {
    last = `${last.slice(0, last.lastIndexOf(" ")).replace(/[.,;:—–-]$/, "")}…`;
  }
  kept[maxLines - 1] = last;
  return { lines: kept, truncated: true };
}
