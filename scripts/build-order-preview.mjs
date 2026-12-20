import {build} from 'esbuild';
import {readFileSync,writeFileSync} from 'node:fs';
await build({entryPoints:['checks/order-ui-preview.ts'],outfile:'checks/order-ui-preview.js',bundle:true,format:'iife',target:['es2017','chrome61'],logLevel:'warning'});
let html=readFileSync('index.html','utf8');
html=html.replace('<head>','<head>\n<base href="../dist/">');
html=html.replace('<script defer src="./app.js"></script>','<script defer src="../checks/order-ui-preview.js"></script>');
writeFileSync('checks/order-ui-preview.html',html);
console.log('Built local-only order badge and HUD motion fixture');
