import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { deflateSync } from "node:zlib";

const ROOT = process.cwd();
const PUBLIC_DIR = path.join(ROOT, "public");
mkdirSync(PUBLIC_DIR, { recursive: true });

// ---------------------------------------------------------------------------
// 1. Official Vector Assets (PRIOSIS PHARMA clinical shield + teal cross)
// ---------------------------------------------------------------------------
export const FAVICON_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" width="512" height="512" role="img" aria-label="PRIOSIS PHARMA">
  <defs>
    <linearGradient id="priosisNavy" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#0B1F3A"/>
      <stop offset="100%" stop-color="#143662"/>
    </linearGradient>
    <linearGradient id="priosisTeal" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#14B8A6"/>
      <stop offset="100%" stop-color="#0D9488"/>
    </linearGradient>
  </defs>
  <rect x="24" y="24" width="464" height="464" rx="108" fill="url(#priosisNavy)"/>
  <rect x="40" y="40" width="432" height="432" rx="94" fill="none" stroke="#14B8A6" stroke-opacity="0.35" stroke-width="10"/>
  <path d="M256 96 L388 144 V258 C388 340 328 398 256 420 C184 398 124 340 124 258 V144 Z" fill="#0F2D52" stroke="url(#priosisTeal)" stroke-width="14"/>
  <rect x="230" y="164" width="52" height="164" rx="14" fill="#FFFFFF"/>
  <rect x="174" y="220" width="164" height="52" rx="14" fill="#FFFFFF"/>
  <circle cx="348" cy="176" r="24" fill="url(#priosisTeal)"/>
</svg>
`;

export const LOGO_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 144" width="640" height="144" role="img" aria-label="PRIOSIS PHARMA Logo">
  <defs>
    <linearGradient id="priosisLogoNavy" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#0B1F3A"/>
      <stop offset="100%" stop-color="#143662"/>
    </linearGradient>
    <linearGradient id="priosisLogoTeal" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#14B8A6"/>
      <stop offset="100%" stop-color="#0D9488"/>
    </linearGradient>
  </defs>
  <rect x="12" y="12" width="120" height="120" rx="28" fill="url(#priosisLogoNavy)"/>
  <rect x="17" y="17" width="110" height="110" rx="24" fill="none" stroke="#14B8A6" stroke-opacity="0.38" stroke-width="3"/>
  <path d="M72 30 L106 43 V73 C106 94 91 109 72 115 C53 109 38 94 38 73 V43 Z" fill="#0F2D52" stroke="url(#priosisLogoTeal)" stroke-width="4"/>
  <rect x="65" y="48" width="14" height="44" rx="4" fill="#FFFFFF"/>
  <rect x="50" y="63" width="44" height="14" rx="4" fill="#FFFFFF"/>
  <circle cx="96" cy="52" r="6.5" fill="url(#priosisLogoTeal)"/>
  <text x="156" y="72" font-family="Inter, 'Plus Jakarta Sans', 'Segoe UI', Arial, sans-serif" font-size="42" font-weight="800" letter-spacing="1.5" fill="#0B1F3A">PRIOSIS <tspan fill="#0D9488">PHARMA</tspan></text>
  <text x="158" y="106" font-family="Inter, 'Segoe UI', Arial, sans-serif" font-size="18" font-weight="600" letter-spacing="0.4" fill="#475569">Multi-Tenant Pharmacy Website &amp; Compliance SaaS</text>
</svg>
`;

export const SITE_WEBMANIFEST = JSON.stringify(
  {
    name: "PRIOSIS PHARMA",
    short_name: "PRIOSIS",
    description:
      "Multi-tenant SaaS platform for Retail and Hospital pharmacy websites, verified custom domains, FSDA compliance records, and SEO management.",
    start_url: "/",
    scope: "/",
    display: "standalone",
    orientation: "any",
    theme_color: "#0B1F3A",
    background_color: "#FFFFFF",
    categories: ["medical", "business", "productivity"],
    icons: [
      {
        src: "/icon-192.png",
        sizes: "192x192",
        type: "image/png",
        purpose: "any",
      },
      {
        src: "/icon-512.png",
        sizes: "512x512",
        type: "image/png",
        purpose: "any",
      },
      {
        src: "/maskable-icon-512.png",
        sizes: "512x512",
        type: "image/png",
        purpose: "maskable",
      },
      {
        src: "/favicon.svg",
        sizes: "any",
        type: "image/svg+xml",
        purpose: "any",
      },
    ],
  },
  null,
  2
);

// ---------------------------------------------------------------------------
// 2. Deterministic RGBA PNG & Multi-Size ICO Encoder (Zero External Deps)
// ---------------------------------------------------------------------------
const CRC_TABLE = new Uint32Array(256);
for (let i = 0; i < 256; i++) {
  let c = i;
  for (let k = 0; k < 8; k++) {
    c = (c & 1) ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  CRC_TABLE[i] = c >>> 0;
}

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, "ascii");
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function encodePngRgba(width, height, rgba) {
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    const rowStart = y * (stride + 1);
    raw[rowStart] = 0; // filter None
    rgba.copy(raw, rowStart + 1, y * stride, (y + 1) * stride);
  }
  const compressed = deflateSync(raw, { level: 9 });
  return Buffer.concat([
    signature,
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", compressed),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
}

function encodeIcoFromPngs(entries) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0); // reserved
  header.writeUInt16LE(1, 2); // icon type
  header.writeUInt16LE(entries.length, 4);

  const dirEntries = [];
  let offset = 6 + entries.length * 16;
  for (const entry of entries) {
    const dir = Buffer.alloc(16);
    dir[0] = entry.size >= 256 ? 0 : entry.size;
    dir[1] = entry.size >= 256 ? 0 : entry.size;
    dir[2] = 0;
    dir[3] = 0;
    dir.writeUInt16LE(1, 4); // planes
    dir.writeUInt16LE(32, 6); // bpp
    dir.writeUInt32LE(entry.png.length, 8);
    dir.writeUInt32LE(offset, 12);
    dirEntries.push(dir);
    offset += entry.png.length;
  }

  return Buffer.concat([header, ...dirEntries, ...entries.map((e) => e.png)]);
}

// ---------------------------------------------------------------------------
// 3. Super-sampled SDF Geometric Vector Rasterizer for Exact Brand Icons
// ---------------------------------------------------------------------------
function sdRoundedBox(px, py, cx, cy, halfW, halfH, r) {
  const dx = Math.abs(px - cx) - halfW + r;
  const dy = Math.abs(py - cy) - halfH + r;
  const outDist = Math.hypot(Math.max(dx, 0), Math.max(dy, 0));
  const inDist = Math.min(Math.max(dx, dy), 0);
  return outDist + inDist - r;
}

function insideShield(u, v) {
  // Normalized to [0, 1] inside the icon frame; matches SVG shield silhouette
  if (v < 0.188 || v > 0.82) return false;
  if (v <= 0.504) {
    // Top roof sloping from center (0.5, 0.188) to (0.242/0.758, 0.281)
    const maxHalfW = 0.258;
    const roofSlope = Math.max(0, (0.281 - v) / (0.281 - 0.188));
    const minV = 0.188 + (Math.abs(u - 0.5) / maxHalfW) * (0.281 - 0.188);
    return Math.abs(u - 0.5) <= maxHalfW && v >= minV && roofSlope >= 0;
  }
  const t = (v - 0.504) / (0.82 - 0.504);
  const halfW = 0.258 * Math.sqrt(Math.max(0, 1 - t * t));
  return Math.abs(u - 0.5) <= halfW;
}

function mixColor(a, b, t) {
  return [
    Math.round(a[0] + (b[0] - a[0]) * t),
    Math.round(a[1] + (b[1] - a[1]) * t),
    Math.round(a[2] + (b[2] - a[2]) * t),
  ];
}

function blendOver(dst, src) {
  const sa = src[3] / 255;
  const da = dst[3] / 255;
  const outA = sa + da * (1 - sa);
  if (outA <= 0) return [0, 0, 0, 0];
  return [
    Math.round((src[0] * sa + dst[0] * da * (1 - sa)) / outA),
    Math.round((src[1] * sa + dst[1] * da * (1 - sa)) / outA),
    Math.round((src[2] * sa + dst[2] * da * (1 - sa)) / outA),
    Math.round(outA * 255),
  ];
}

function sampleIconPixel(u, v, { opaqueBg, maskable }) {
  // Maskable padding places entire emblem comfortably inside centered 68% safe zone
  const scale = maskable ? 1.38 : 1.0;
  const su = (u - 0.5) * scale + 0.5;
  const sv = (v - 0.5) * scale + 0.5;

  const baseNavy = mixColor([11, 31, 58], [20, 54, 98], (u + v) * 0.5);
  let color = opaqueBg ? [...baseNavy, 255] : [0, 0, 0, 0];

  if (!opaqueBg || maskable) {
    const outerDist = sdRoundedBox(su, sv, 0.5, 0.5, 0.453, 0.453, 0.21);
    if (outerDist <= 0.008) {
      const alpha = outerDist < 0 ? 255 : Math.max(0, Math.min(255, Math.round((1 - outerDist / 0.008) * 255)));
      const bg = mixColor([11, 31, 58], [20, 54, 98], Math.min(1, Math.max(0, (su + sv) * 0.5)));
      color = blendOver(color, [...bg, alpha]);

      const borderOuter = sdRoundedBox(su, sv, 0.5, 0.5, 0.422, 0.422, 0.183);
      if (Math.abs(borderOuter) <= 0.011) {
        color = blendOver(color, [20, 184, 166, 92]);
      }
    }
  } else {
    // Apple Touch 180x180 full-bleed background with subtle teal clinical ring
    const ringDist = sdRoundedBox(su, sv, 0.5, 0.5, 0.43, 0.43, 0.16);
    if (Math.abs(ringDist) <= 0.011) {
      color = blendOver(color, [20, 184, 166, 90]);
    }
  }

  // Inner shield border + fill
  const shieldIn = insideShield(su, sv);
  if (shieldIn) {
    const edgeCheck =
      !insideShield(su + 0.024, sv) ||
      !insideShield(su - 0.024, sv) ||
      !insideShield(su, sv + 0.024) ||
      !insideShield(su, sv - 0.024);
    const shieldColor = edgeCheck ? mixColor([20, 184, 166], [13, 148, 136], (su + sv) * 0.5) : [15, 45, 82];
    color = blendOver(color, [...shieldColor, 255]);
  }

  // Crisp white medical cross
  const crossV = sdRoundedBox(su, sv, 0.5, 0.48, 0.052, 0.16, 0.022);
  const crossH = sdRoundedBox(su, sv, 0.5, 0.48, 0.16, 0.052, 0.022);
  const crossDist = Math.min(crossV, crossH);
  if (crossDist <= 0.008) {
    const alpha = crossDist < 0 ? 255 : Math.max(0, Math.min(255, Math.round((1 - crossDist / 0.008) * 255)));
    color = blendOver(color, [255, 255, 255, alpha]);
  }

  // Teal clinical verification node accent
  const dotDist = Math.hypot(su - 0.68, sv - 0.344) - 0.048;
  if (dotDist <= 0.008) {
    const alpha = dotDist < 0 ? 255 : Math.max(0, Math.min(255, Math.round((1 - dotDist / 0.008) * 255)));
    color = blendOver(color, [20, 184, 166, alpha]);
  }

  return color;
}

function renderBrandIcon(size, options = { opaqueBg: false, maskable: false }) {
  const rgba = Buffer.alloc(size * size * 4);
  const ss = size <= 48 ? 6 : 4; // extra supersampling on tiny favicons
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let r = 0, g = 0, b = 0, a = 0;
      for (let sy = 0; sy < ss; sy++) {
        for (let sx = 0; sx < ss; sx++) {
          const u = (x + (sx + 0.5) / ss) / size;
          const v = (y + (sy + 0.5) / ss) / size;
          const [pr, pg, pb, pa] = sampleIconPixel(u, v, options);
          r += pr * pa;
          g += pg * pa;
          b += pb * pa;
          a += pa;
        }
      }
      const samples = ss * ss;
      const outA = Math.round(a / samples);
      const idx = (y * size + x) * 4;
      if (outA > 0) {
        rgba[idx] = Math.min(255, Math.round(r / a));
        rgba[idx + 1] = Math.min(255, Math.round(g / a));
        rgba[idx + 2] = Math.min(255, Math.round(b / a));
      }
      rgba[idx + 3] = outA;
    }
  }
  return encodePngRgba(size, size, rgba);
}

// ---------------------------------------------------------------------------
// 4. Open Graph 1200x630 Generator (Edge Headless SVG/HTML -> Crisp PNG)
// ---------------------------------------------------------------------------
function generateOgImage(outPath) {
  const edgePaths = [
    "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
    "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
  ];
  const edgeExe = edgePaths.find((p) => existsSync(p));

  if (edgeExe) {
    const tmpHtml = path.join(ROOT, ".tmp-og-card.html");
    const faviconInline = FAVICON_SVG.replace(/\r?\n/g, " ");
    const html = `<!doctype html>
<html>
<head>
<meta charset="utf-8"/>
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  html, body {
    width: 1200px; height: 630px; overflow: hidden;
    font-family: Inter, 'Segoe UI', system-ui, sans-serif;
    background: linear-gradient(135deg, #071528 0%, #0B1F3A 55%, #0D4A53 100%);
    color: #FFFFFF;
  }
  .frame {
    position: relative;
    width: 1200px; height: 630px;
    padding: 64px 72px;
    display: flex; flex-direction: column; justify-content: space-between;
  }
  .glow {
    position: absolute; right: -80px; top: -120px;
    width: 520px; height: 520px; border-radius: 999px;
    background: radial-gradient(circle, rgba(20,184,166,0.26) 0%, rgba(11,31,58,0) 70%);
  }
  .top { display: flex; align-items: center; justify-content: space-between; z-index: 2; }
  .brand { display: flex; align-items: center; gap: 22px; }
  .logo svg { width: 76px; height: 76px; display: block; }
  .brand-name { font-size: 30px; font-weight: 800; letter-spacing: 1.5px; color: #FFFFFF; }
  .brand-name span { color: #5EEAD4; }
  .brand-sub { font-size: 16px; font-weight: 600; color: #94A3B8; margin-top: 4px; }
  .pill {
    padding: 10px 20px; border-radius: 999px;
    background: rgba(13, 148, 136, 0.22);
    border: 1.5px solid rgba(94, 234, 212, 0.45);
    color: #99F6E4; font-size: 17px; font-weight: 700;
  }
  .hero { max-width: 980px; z-index: 2; }
  h1 { font-size: 52px; font-weight: 800; line-height: 1.14; letter-spacing: -0.8px; color: #FFFFFF; }
  .desc { margin-top: 20px; font-size: 24px; line-height: 1.45; color: #CBD5E1; max-width: 920px; }
  .footer {
    display: flex; align-items: center; justify-content: space-between;
    border-top: 1.5px solid rgba(148,163,184,0.24);
    padding-top: 24px; z-index: 2;
  }
  .chips { display: flex; gap: 14px; flex-wrap: wrap; }
  .chip {
    padding: 8px 16px; border-radius: 10px;
    background: rgba(255,255,255,0.08); border: 1px solid rgba(255,255,255,0.14);
    font-size: 16px; font-weight: 600; color: #E2E8F0;
  }
  .domain { font-size: 20px; font-weight: 700; color: #5EEAD4; letter-spacing: 0.3px; }
</style>
</head>
<body>
  <div class="frame">
    <div class="glow"></div>
    <div class="top">
      <div class="brand">
        <div class="logo">${faviconInline}</div>
        <div>
          <div class="brand-name">PRIOSIS <span>PHARMA</span></div>
          <div class="brand-sub">Enterprise Multi-Tenant Pharmacy SaaS</div>
        </div>
      </div>
      <div class="pill">Automatic 7-Day Free Trial</div>
    </div>
    <div class="hero">
      <h1>Websites, Verified Custom Domains &amp; FSDA Compliance for Pharmacies</h1>
      <p class="desc">Launch white-label Retail and Hospital pharmacy websites with SSL domain routing, structured drug licence &amp; pharmacist disclosures, and technical SEO.</p>
    </div>
    <div class="footer">
      <div class="chips">
        <span class="chip">Retail &amp; Hospital Pharmacies</span>
        <span class="chip">Monthly INR 499 · 6M INR 2,844.30 · 1Y INR 5,269.44</span>
        <span class="chip">WhatsApp Membership &amp; UPI Verification</span>
      </div>
      <div class="domain">priosispharma.priosis.online</div>
    </div>
  </div>
</body>
</html>`;

    writeFileSync(tmpHtml, html, "utf8");
    try {
      execFileSync(
        edgeExe,
        [
          "--headless=new",
          "--disable-gpu",
          "--hide-scrollbars",
          "--no-sandbox",
          "--window-size=1200,630",
          `--screenshot=${outPath}`,
          `file:///${tmpHtml.replace(/\\/g, "/")}`,
        ],
        { stdio: "pipe", timeout: 30000 }
      );
      if (existsSync(outPath)) {
        return;
      }
    } finally {
      rmSync(tmpHtml, { force: true });
    }
  }

  // Fallback pure-Node gradient card if headless browser is absent
  const width = 1200;
  const height = 630;
  const rgba = Buffer.alloc(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const t = (x / width) * 0.65 + (y / height) * 0.35;
      const [r, g, b] = mixColor([11, 31, 58], [13, 148, 136], t * 0.55);
      const idx = (y * width + x) * 4;
      rgba[idx] = r;
      rgba[idx + 1] = g;
      rgba[idx + 2] = b;
      rgba[idx + 3] = 255;
    }
  }
  writeFileSync(outPath, encodePngRgba(width, height, rgba));
}

// ---------------------------------------------------------------------------
// Execute asset generation
// ---------------------------------------------------------------------------
writeFileSync(path.join(PUBLIC_DIR, "favicon.svg"), FAVICON_SVG, "utf8");
writeFileSync(path.join(PUBLIC_DIR, "logo.svg"), LOGO_SVG, "utf8");
writeFileSync(path.join(PUBLIC_DIR, "site.webmanifest"), `${SITE_WEBMANIFEST}\n`, "utf8");

const png16 = renderBrandIcon(16, { opaqueBg: false, maskable: false });
const png32 = renderBrandIcon(32, { opaqueBg: false, maskable: false });
const png48 = renderBrandIcon(48, { opaqueBg: false, maskable: false });
const png96 = renderBrandIcon(96, { opaqueBg: false, maskable: false });
const png180 = renderBrandIcon(180, { opaqueBg: true, maskable: false });
const png192 = renderBrandIcon(192, { opaqueBg: false, maskable: false });
const png512 = renderBrandIcon(512, { opaqueBg: false, maskable: false });
const pngMaskable512 = renderBrandIcon(512, { opaqueBg: true, maskable: true });

writeFileSync(path.join(PUBLIC_DIR, "favicon-16x16.png"), png16);
writeFileSync(path.join(PUBLIC_DIR, "favicon-32x32.png"), png32);
writeFileSync(path.join(PUBLIC_DIR, "favicon-48x48.png"), png48);
writeFileSync(path.join(PUBLIC_DIR, "favicon-96x96.png"), png96);
writeFileSync(path.join(PUBLIC_DIR, "apple-touch-icon.png"), png180);
writeFileSync(path.join(PUBLIC_DIR, "icon-192.png"), png192);
writeFileSync(path.join(PUBLIC_DIR, "icon-512.png"), png512);
writeFileSync(path.join(PUBLIC_DIR, "maskable-icon-512.png"), pngMaskable512);
writeFileSync(
  path.join(PUBLIC_DIR, "favicon.ico"),
  encodeIcoFromPngs([
    { size: 16, png: png16 },
    { size: 32, png: png32 },
    { size: 48, png: png48 },
  ])
);

const ogOutPath = path.join(PUBLIC_DIR, "og-image.png");
generateOgImage(ogOutPath);

// Output non-secret dimension verification summary
const generated = [
  "favicon.svg",
  "logo.svg",
  "site.webmanifest",
  "favicon.ico",
  "favicon-16x16.png",
  "favicon-32x32.png",
  "favicon-48x48.png",
  "favicon-96x96.png",
  "apple-touch-icon.png",
  "icon-192.png",
  "icon-512.png",
  "maskable-icon-512.png",
  "og-image.png",
];
for (const file of generated) {
  const buf = readFileSync(path.join(PUBLIC_DIR, file));
  if (file.endsWith(".png")) {
    const w = buf.readUInt32BE(16);
    const h = buf.readUInt32BE(20);
    console.log(`${file}: PNG ${w}x${h} (${buf.length} bytes)`);
  } else if (file === "favicon.ico") {
    const count = buf.readUInt16LE(4);
    console.log(`${file}: ICO (${count} images, ${buf.length} bytes)`);
  } else {
    console.log(`${file}: ${buf.length} bytes`);
  }
}
