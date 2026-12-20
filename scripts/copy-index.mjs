import { copyFileSync, mkdirSync, existsSync, unlinkSync } from 'node:fs';
mkdirSync(new URL('../dist/', import.meta.url), { recursive: true });
copyFileSync(new URL('../index.html', import.meta.url), new URL('../dist/index.html', import.meta.url));
// Retain original artwork in public/ for provenance, omit retired and unreferenced files from ZIP.
for(const name of ['restaurant-courtyard-background.jpg','customer-green.png','customer-glasses.png','customer-yellow.png','customer-chef.png','chicken-congee.png','restaurant-interior-soft.jpg','mapo-tofu.png','cabbage.png','tomato.png','menu-crest.svg','menu-basket.svg','home-cover-live.png']) {
  const path=new URL('../dist/assets/'+name,import.meta.url);
  if(existsSync(path))unlinkSync(path);
}
