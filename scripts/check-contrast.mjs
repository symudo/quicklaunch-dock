import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');

function parseColor(raw, baseRgb = [255, 255, 255]) {
  const value = String(raw || '').trim();
  const hexMatch = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(value);
  if (hexMatch) {
    let hex = hexMatch[1];
    if (hex.length === 3) {
      hex = hex.split('').map((c) => c + c).join('');
    }
    return {
      rgb: [
        parseInt(hex.slice(0, 2), 16),
        parseInt(hex.slice(2, 4), 16),
        parseInt(hex.slice(4, 6), 16)
      ],
      alpha: 1
    };
  }
  const rgbaMatch = /^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?\s*\)$/i.exec(value);
  if (rgbaMatch) {
    const rgb = [Number(rgbaMatch[1]), Number(rgbaMatch[2]), Number(rgbaMatch[3])];
    const alpha = rgbaMatch[4] !== undefined ? Number(rgbaMatch[4]) : 1;
    return { rgb, alpha };
  }
  throw new Error(`Unsupported color format: ${raw}`);
}

function composite(fg, bgRgb) {
  if (fg.alpha >= 1) return fg.rgb;
  return fg.rgb.map((c, i) => Math.round(c * fg.alpha + bgRgb[i] * (1 - fg.alpha)));
}

function relativeLuminance([r, g, b]) {
  const toLinear = (v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b);
}

function contrastRatio(rgbA, rgbB) {
  const l1 = relativeLuminance(rgbA);
  const l2 = relativeLuminance(rgbB);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

function extractVars(cssBlock) {
  const vars = {};
  const re = /(--[a-z0-9-]+)\s*:\s*([^;]+);/gi;
  let m;
  while ((m = re.exec(cssBlock)) !== null) {
    vars[m[1]] = m[2].trim();
  }
  return vars;
}

function extractUndefinedVarRefs(cssText, definedSet) {
  const missing = new Set();
  const re = /var\(\s*(--[a-z0-9-]+)\s*(?:,[^)]+)?\)/gi;
  let m;
  while ((m = re.exec(cssText)) !== null) {
    if (!definedSet.has(m[1])) {
      missing.add(m[1]);
    }
  }
  return Array.from(missing);
}

export function runContrastCheck(rootDir = ROOT) {
  const stylesSource = fs.readFileSync(path.join(rootDir, 'shared/styles.js'), 'utf8');
  const launchSource = fs.readFileSync(path.join(rootDir, 'launcher/launch.html'), 'utf8');

  const panelCssMatch = /const PANEL_CSS = `([\s\S]*?)`;/.exec(stylesSource);
  if (!panelCssMatch) throw new Error('Could not locate PANEL_CSS in shared/styles.js');
  const panelCss = panelCssMatch[1];

  const launchCssMatch = /<style>([\s\S]*?)<\/style>/i.exec(launchSource);
  if (!launchCssMatch) throw new Error('Could not locate <style> in launcher/launch.html');
  const launchCss = launchCssMatch[1];

  const panelLightMatch = /:host,\s*\.ql-root\s*\{([\s\S]*?)\}/.exec(panelCss);
  const panelDarkMatch = /:host\(\[data-theme="dark"\]\),\s*\.ql-root\[data-theme="dark"\]\s*\{([\s\S]*?)\}/.exec(panelCss);
  const launchLightMatch = /:root\s*\{([\s\S]*?)\}/.exec(launchCss);
  const launchDarkMatch = /@media\s*\(prefers-color-scheme:\s*dark\)\s*\{\s*:root\s*\{([\s\S]*?)\}/.exec(launchCss);

  if (!panelLightMatch || !panelDarkMatch || !launchLightMatch || !launchDarkMatch) {
    throw new Error('Failed to parse theme token blocks from stylesheets');
  }

  const panelLight = extractVars(panelLightMatch[1]);
  const panelDark = Object.assign({}, panelLight, extractVars(panelDarkMatch[1]));
  const launchLight = extractVars(launchLightMatch[1]);
  const launchDark = Object.assign({}, launchLight, extractVars(launchDarkMatch[1]));

  const undefinedPanelVars = extractUndefinedVarRefs(panelCss, new Set(Object.keys(panelLight)));
  const undefinedLaunchVars = extractUndefinedVarRefs(launchCss, new Set(Object.keys(launchLight)));

  const results = [];
  const failures = [];

  for (const name of undefinedPanelVars) {
    failures.push(`shared/styles.js references undefined CSS custom property: ${name}`);
  }
  for (const name of undefinedLaunchVars) {
    failures.push(`launcher/launch.html references undefined CSS custom property: ${name}`);
  }

  function checkPair(label, fgRaw, bgRaw, minRatio, baseRgb) {
    const bg = composite(parseColor(bgRaw), baseRgb);
    const fg = composite(parseColor(fgRaw), bg);
    const ratio = contrastRatio(fg, bg);
    const pass = ratio >= minRatio;
    results.push({ label, ratio: Number(ratio.toFixed(2)), minRatio, pass });
    if (!pass) {
      failures.push(`${label}: ${ratio.toFixed(2)}:1 < ${minRatio}:1 (fg=${fgRaw}, bg=${bgRaw})`);
    }
  }

  function checkPanelTheme(themeName, tokens, baseRgb) {
    const bgRgb = composite(parseColor(tokens['--ql-bg']), baseRgb);
    const surfaceRgb = composite(parseColor(tokens['--ql-surface']), bgRgb);
    const accentSoftBg = composite(parseColor(tokens['--ql-accent-soft']), bgRgb);
    const dangerSoftBg = composite(parseColor(tokens['--ql-danger-soft']), bgRgb);
    const tagMutedBg = composite(parseColor('rgba(100, 116, 139, 0.16)'), surfaceRgb);

    const toRgbCss = (rgb) => `rgb(${rgb[0]}, ${rgb[1]}, ${rgb[2]})`;

    checkPair(`styles.js [${themeName}] --ql-text on --ql-bg`, tokens['--ql-text'], tokens['--ql-bg'], 4.5, baseRgb);
    checkPair(`styles.js [${themeName}] --ql-text on --ql-surface`, tokens['--ql-text'], tokens['--ql-surface'], 4.5, baseRgb);
    checkPair(`styles.js [${themeName}] --ql-text-muted on --ql-bg`, tokens['--ql-text-muted'], tokens['--ql-bg'], 4.5, baseRgb);
    checkPair(`styles.js [${themeName}] --ql-text-muted on --ql-surface`, tokens['--ql-text-muted'], tokens['--ql-surface'], 4.5, baseRgb);
    checkPair(`styles.js [${themeName}] --ql-text-muted on --ql-surface-hover`, tokens['--ql-text-muted'], tokens['--ql-surface-hover'], 4.5, baseRgb);
    checkPair(`styles.js [${themeName}] --ql-text-muted on .ql-tag-muted`, tokens['--ql-text-muted'], toRgbCss(tagMutedBg), 4.5, baseRgb);
    checkPair(`styles.js [${themeName}] --ql-accent-on-fill on --ql-accent-fill`, tokens['--ql-accent-on-fill'], tokens['--ql-accent-fill'], 4.5, baseRgb);
    checkPair(`styles.js [${themeName}] --ql-accent-on-fill on --ql-accent-hover`, tokens['--ql-accent-on-fill'], tokens['--ql-accent-hover'], 4.5, baseRgb);
    checkPair(`styles.js [${themeName}] --ql-accent-fg on --ql-bg`, tokens['--ql-accent-fg'], tokens['--ql-bg'], 4.5, baseRgb);
    checkPair(`styles.js [${themeName}] --ql-accent-fg on --ql-surface`, tokens['--ql-accent-fg'], tokens['--ql-surface'], 4.5, baseRgb);
    checkPair(`styles.js [${themeName}] --ql-accent-fg on --ql-accent-soft`, tokens['--ql-accent-fg'], toRgbCss(accentSoftBg), 4.5, baseRgb);
    checkPair(`styles.js [${themeName}] --ql-danger on --ql-bg`, tokens['--ql-danger'], tokens['--ql-bg'], 4.5, baseRgb);
    checkPair(`styles.js [${themeName}] --ql-danger on --ql-danger-soft`, tokens['--ql-danger'], toRgbCss(dangerSoftBg), 4.5, baseRgb);
    checkPair(`styles.js [${themeName}] --ql-danger-on-fill on --ql-danger-fill`, tokens['--ql-danger-on-fill'], tokens['--ql-danger-fill'], 4.5, baseRgb);
    checkPair(`styles.js [${themeName}] toast (--ql-bg on --ql-text)`, toRgbCss(bgRgb), tokens['--ql-text'], 4.5, baseRgb);

    // Non-text UI boundaries & focus rings (SC 1.4.11 >= 3.0:1)
    checkPair(`styles.js [${themeName}] --ql-border-strong on --ql-bg`, tokens['--ql-border-strong'], tokens['--ql-bg'], 3.0, baseRgb);
    checkPair(`styles.js [${themeName}] --ql-border-strong on --ql-surface`, tokens['--ql-border-strong'], tokens['--ql-surface'], 3.0, baseRgb);
    checkPair(`styles.js [${themeName}] --ql-focus-ring on --ql-bg`, tokens['--ql-focus-ring'], tokens['--ql-bg'], 3.0, baseRgb);
    checkPair(`styles.js [${themeName}] --ql-focus-ring on --ql-surface`, tokens['--ql-focus-ring'], tokens['--ql-surface'], 3.0, baseRgb);
  }

  function checkLaunchTheme(themeName, tokens, baseRgb) {
    const cardRgb = composite(parseColor(tokens['--card']), baseRgb);
    const urlBoxBg = composite(parseColor('rgba(100, 116, 139, 0.12)'), cardRgb);
    const toRgbCss = (rgb) => `rgb(${rgb[0]}, ${rgb[1]}, ${rgb[2]})`;

    checkPair(`launch.html [${themeName}] --text on --card`, tokens['--text'], tokens['--card'], 4.5, baseRgb);
    checkPair(`launch.html [${themeName}] --muted on --card`, tokens['--muted'], tokens['--card'], 4.5, baseRgb);
    checkPair(`launch.html [${themeName}] --muted on #urlBox`, tokens['--muted'], toRgbCss(urlBoxBg), 4.5, baseRgb);
    checkPair(`launch.html [${themeName}] --accent-on-fill on --accent-fill`, tokens['--accent-on-fill'], tokens['--accent-fill'], 4.5, baseRgb);
    checkPair(`launch.html [${themeName}] --accent-on-fill on --accent-hover`, tokens['--accent-on-fill'], tokens['--accent-hover'], 4.5, baseRgb);
    checkPair(`launch.html [${themeName}] --accent-fg on --card`, tokens['--accent-fg'], tokens['--card'], 4.5, baseRgb);
    checkPair(`launch.html [${themeName}] --danger on --card`, tokens['--danger'], tokens['--card'], 4.5, baseRgb);
    checkPair(`launch.html [${themeName}] --border-strong on --card`, tokens['--border-strong'], tokens['--card'], 3.0, baseRgb);
    checkPair(`launch.html [${themeName}] --focus-ring on --card`, tokens['--focus-ring'], tokens['--card'], 3.0, baseRgb);
  }

  checkPanelTheme('light', panelLight, [255, 255, 255]);
  checkPanelTheme('dark', panelDark, [15, 17, 26]);
  checkLaunchTheme('light', launchLight, [248, 250, 252]);
  checkLaunchTheme('dark', launchDark, [15, 17, 26]);

  return { results, failures };
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  const { results, failures } = runContrastCheck();
  for (const r of results) {
    const mark = r.pass ? 'PASS' : 'FAIL';
    console.log(`[${mark}] ${String(r.ratio).padStart(5)}:1 (>= ${r.minRatio}:1) ${r.label}`);
  }
  if (failures.length > 0) {
    console.error(`\nContrast check failed with ${failures.length} error(s):`);
    for (const f of failures) console.error(' - ' + f);
    process.exit(1);
  }
  console.log(`\nAll ${results.length} contrast checks passed.`);
}
