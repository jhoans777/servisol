'use strict';
// Lo que Google lee de la página de inicio
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const raiz = path.join(__dirname, '..');
const leer = (f) => fs.readFileSync(path.join(raiz, f), 'utf8');
const U = 'https://servisol.com.co/';

test('El inicio se deja encontrar y dice su dirección oficial', () => {
  const h = leer('index.html');
  assert.ok(!/noindex/.test(h));
  assert.ok(h.includes('<link rel="canonical" href="' + U + '">'));
  assert.match(h, /<title>Servisol Group[^<]*Cartagena[^<]*<\/title>/);
});

test('Los datos de la empresa se pueden leer y sus imágenes existen', () => {
  const h = leer('index.html');
  const g = JSON.parse(h.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)[1])['@graph'];
  const e = g.find((x) => x['@type'] === 'Organization');
  assert.equal(e.name, 'Servisol Group');
  assert.equal(g.find((x) => x['@type'] === 'WebSite').publisher['@id'], e['@id']);
  const og = h.match(/property="og:image" content="([^"]+)"/)[1];
  for (const u of [e.logo, e.image, og]) assert.ok(fs.existsSync(path.join(raiz, u.replace(U, ''))), u);
});

test('El mapa del sitio solo lleva páginas públicas, y las internas siguen ocultas', () => {
  const locs = [...leer('sitemap.xml').matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1].replace(U, '') || 'index.html');
  assert.ok(locs.includes('index.html'));
  for (const f of fs.readdirSync(raiz).filter((x) => x.endsWith('.html'))) {
    assert.equal(/noindex/.test(leer(f)), !locs.includes(f), f);
  }
  const r = leer('robots.txt');
  assert.ok(r.includes('Sitemap: ' + U + 'sitemap.xml'));
  assert.ok(!/^Disallow:\s*\S/m.test(r));
});
