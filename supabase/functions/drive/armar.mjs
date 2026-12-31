// Arma index.ts: node supabase/functions/drive/armar.mjs. Hágalo si cambian js/empresa.js, js/tiquete-termico.js o js/qr.js, y vuelva a poner la función en Supabase.
import fs from 'node:fs'; import { fileURLToPath } from 'node:url';
const aqui = new URL('./', import.meta.url), lee = (r) => fs.readFileSync(new URL(r, aqui), 'utf8').replace(/\r\n/g, '\n').trimEnd();
export const armar = () => lee('base.ts').replace('/*PIEZAS*/', () => `// ---------- Desde aquí hasta «FIN DE LAS PIEZAS» lo pone armar.mjs ----------
// deno-lint-ignore-file
// @ts-nocheck
const ventana: any = {};
((window: any, module: any) => {
${['empresa.js', 'qr.js', 'tiquete-termico.js'].map((f) => lee('../../../js/' + f)).join('\n')}
})(ventana, undefined);
const LETRAS = ${lee('letras.json')};
${lee('piezas.js').split('\n').filter((l) => !/^if \(typeof module/.test(l)).join('\n')}
const P = piezas(ventana.TiqueteTermico, ventana.ServisolQR, LETRAS);
// ---------- FIN DE LAS PIEZAS ----------`) + '\n';
if (process.argv[1] === fileURLToPath(import.meta.url)) { fs.writeFileSync(new URL('index.ts', aqui), armar()); console.log('index.ts listo'); }
