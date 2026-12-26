import fs from 'node:fs';
import path from 'node:path';

const inputPath = process.argv[2] || path.resolve('assets/github-contribution-grid-snake-dark.svg');
const outputPath = process.argv[3] || inputPath;

if (!fs.existsSync(inputPath)) {
  console.error('Snake SVG not found at:', inputPath);
  process.exit(1);
}

let raw = fs.readFileSync(inputPath, 'utf8').trim();

// Extract inner snake SVG cleanly regardless of prior wrapping
const innerMatch = raw.match(/<!-- SNAKE_INNER_START -->([\s\S]*?)<!-- SNAKE_INNER_END -->/);
if (innerMatch) {
  raw = innerMatch[1].trim();
}

// Re-theme Platane/snk CSS variables into unified palette (#111827, #22C55E, #22D3EE)
raw = raw.replace(
  /:root\{[^}]*\}/,
  ':root{--cb:#1E293B;--cs:#22D3EE;--ce:#111827;--c0:#111827;--c1:#0E4429;--c2:#15803D;--c3:#16A34A;--c4:#22C55E}',
);

// Single clean framed container without redundant secondary header strip
const attrClean = raw.replace(/<svg\b([^>]*)>/, (_, attrs) => {
  const vb = (attrs.match(/viewBox="([^"]+)"/) || [])[1] || '-16 -32 880 192';
  return `<svg x="16" y="10" width="848" height="176" viewBox="${vb}" xmlns="http://www.w3.org/2000/svg">`;
});

const wrapped = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 880 196" fill="none">
  <rect x="0.5" y="0.5" width="879" height="195" rx="12" fill="#080B12" stroke="#1E293B" stroke-width="1.2"/>
  <!-- SNAKE_INNER_START -->
  ${attrClean}
  <!-- SNAKE_INNER_END -->
</svg>
`;

fs.mkdirSync(path.dirname(outputPath), { recursive: true });
fs.writeFileSync(outputPath, wrapped, 'utf8');
console.log('Framed snake container cleanly ->', outputPath);
