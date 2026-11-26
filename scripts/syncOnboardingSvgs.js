/**
 * Script: scripts/syncOnboardingSvgs.js
 * Lee los 4 archivos SVG en `assets/onboarding/step1.svg`..`step4.svg` y genera
 * `src/assets/onboardingSvgs.js` para que Expo Go / Metro los cargue al instante
 * sin depender de plugins ni transformers de `.svg` en Metro.
 */
const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
const svgDir = path.join(root, 'assets', 'onboarding');
const outFile = path.join(root, 'src', 'assets', 'onboardingSvgs.js');

function normalizeSvg(raw) {
  let svg = String(raw || '').trim();
  // Quitar declaración XML o DOCTYPE si existen
  svg = svg.replace(/<\?xml[\s\S]*?\?>/gi, '').replace(/<!DOCTYPE[\s\S]*?>/gi, '').trim();
  // Asegurar que el tag <svg> tenga viewBox o preserveAspectRatio para escalar limpiamente con contain
  svg = svg.replace(/<svg\b([^>]*)>/i, (match, attrs) => {
    let nextAttrs = attrs;
    const widthMatch = attrs.match(/\bwidth\s*=\s*["']([\d.]+)(?:px)?["']/i);
    const heightMatch = attrs.match(/\bheight\s*=\s*["']([\d.]+)(?:px)?["']/i);
    const hasViewBox = /\bviewBox\s*=/i.test(attrs);
    if (!hasViewBox && widthMatch && heightMatch) {
      nextAttrs += ` viewBox="0 0 ${widthMatch[1]} ${heightMatch[1]}"`;
    }
    if (!/\bpreserveAspectRatio\s*=/i.test(nextAttrs)) {
      nextAttrs += ' preserveAspectRatio="xMidYMid meet"';
    }
    // Quitar width/height fijos del root <svg> para que el CSS (width:100%; height:100%) lo escale sin recortar
    nextAttrs = nextAttrs
      .replace(/\swidth\s*=\s*["'][^"']*["']/gi, '')
      .replace(/\sheight\s*=\s*["'][^"']*["']/gi, '');
    return `<svg${nextAttrs}>`;
  });
  return svg;
}

const steps = ['step1', 'step2', 'step3', 'step4'];
const entries = {};

for (const step of steps) {
  const filePath = path.join(svgDir, `${step}.svg`);
  if (!fs.existsSync(filePath)) {
    throw new Error(`No se encontró ${filePath}`);
  }
  entries[step] = normalizeSvg(fs.readFileSync(filePath, 'utf8'));
}

const output = `/**
 * Archivo autogenerado desde assets/onboarding/step1.svg .. step4.svg
 * Si reemplazas algún archivo .svg en assets/onboarding/, ejecuta:
 *   npm run sync:svg
 */
export const ONBOARDING_SVGS = {
  step1: ${JSON.stringify(entries.step1)},
  step2: ${JSON.stringify(entries.step2)},
  step3: ${JSON.stringify(entries.step3)},
  step4: ${JSON.stringify(entries.step4)},
};
`;

fs.mkdirSync(path.dirname(outFile), { recursive: true });
fs.writeFileSync(outFile, output, 'utf8');
console.log('Generated src/assets/onboardingSvgs.js successfully:', Object.fromEntries(steps.map((s) => [s, entries[s].length])));
