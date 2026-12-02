// Bundles the single-player game into one self-contained HTML file (no server
// needed). Usage: node scripts/build-standalone.mjs [out.html]
// Each ES module is wrapped in a function scope; imports become lookups on the
// exporting module's object. Only the simple import/export forms this project
// uses are supported.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.resolve(process.argv[2] || path.join(ROOT, 'dist', 'borderfall.html'));

// Dependency order: every module comes after the modules it imports.
const MODULES = [
  ['rng', 'shared/rng.js'],
  ['mapgen', 'shared/mapgen.js'],
  ['sim', 'shared/sim.js'],
  ['render', 'public/js/render.js'],
  ['net', 'public/js/net.js'],
  ['client', 'public/js/client.js'],
  ['main', 'public/js/main.js'],
];

function bundleModule(key, file) {
  let src = fs.readFileSync(path.join(ROOT, file), 'utf8');
  const exports = [];
  src = src.replace(/^import\s*\{([^}]*)\}\s*from\s*['"]([^'"]+)['"];?\s*$/gm, (_, names, from) => {
    const mod = path.basename(from, '.js');
    if (!MODULES.some(([k]) => k === mod)) throw new Error(`${file}: unknown import ${from}`);
    const binds = names.split(',').map((n) => n.trim()).filter(Boolean).map((n) => n.replace(/\s+as\s+/, ': '));
    return `const { ${binds.join(', ')} } = __mod_${mod};`;
  });
  if (/^import\s/m.test(src)) throw new Error(`${file}: unsupported import form`);
  src = src.replace(/^export\s+(async\s+function|function|class|const|let)\s+([A-Za-z_$][\w$]*)/gm, (_, kind, name) => {
    exports.push(name);
    return `${kind} ${name}`;
  });
  src = src.replace(/^export\s*\{([^}]*)\};?\s*$/gm, (_, names) => {
    exports.push(...names.split(',').map((n) => n.trim()).filter(Boolean));
    return '';
  });
  if (/^export\s/m.test(src)) throw new Error(`${file}: unsupported export form`);
  return `// ---- ${file}\nconst __mod_${key} = (() => {\n${src}\nreturn { ${exports.join(', ')} };\n})();\n`;
}

const js = MODULES.map(([k, f]) => bundleModule(k, f)).join('\n');
const css = fs.readFileSync(path.join(ROOT, 'public/style.css'), 'utf8');
const html = fs.readFileSync(path.join(ROOT, 'public/index.html'), 'utf8');
const body = html
  .slice(html.indexOf('<body>') + '<body>'.length, html.indexOf('</body>'))
  .replace(/<script type="module" src="[^"]*"><\/script>/, '');
const meta = html.match(/<meta name="description"[^>]*>/)[0];

const page = `<title>Borderfall</title>
${meta}
<style>
${css}
</style>
${body.trim()}
<script>window.BORDERFALL_OFFLINE = true;</script>
<script type="module">
${js.replace(/<\/script/gi, '<\\/script')}
</script>
`;
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, page);
console.log(`Wrote ${out} (${(page.length / 1024).toFixed(0)} KB)`);
