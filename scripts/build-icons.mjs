import { chromium } from 'playwright';
import { mkdir, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { ids, svg } from '../store/logos.mjs';

const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  const cells = [];
  for (const id of ids) {
    const dir = id === 'tempo-deck' ? process.argv[2] : 'src/modules/' + id;
    if (!dir || !existsSync(dir + (id === 'tempo-deck' ? '/manifest.json' : '/module.js'))) continue;
    await mkdir(dir + '/icons', { recursive: true });
    for (const size of [16,32,48,128]) {
      const art = svg(id,size);
      const data = await page.evaluate(async ({art,size}) => {
        const img = new Image();
        img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(art);
        await img.decode();
        const canvas = document.createElement('canvas');
        canvas.width = canvas.height = size;
        const c = canvas.getContext('2d');
        c.drawImage(img,0,0);
        return canvas.toDataURL().split(',')[1];
      }, {art,size});
      await writeFile(dir + '/icons/' + size + '.png',Buffer.from(data,'base64'));
    }
    if (id === 'tempo-deck') await writeFile(dir + '/icons/tempo.svg',svg(id));
    cells.push('<div>'+svg(id)+ '<br>'+svg(id,16)+' '+id+'</div>');
  }
  await page.setViewportSize({width:1120,height:760});
  await page.setContent('<style>body{margin:0;background:#f6f7fa;display:grid;grid-template-columns:repeat(6,1fr);font:15px system-ui;color:#21324a;text-align:center}div{height:185px}svg{vertical-align:middle}</style>'+cells.join(''));
  await page.screenshot({path:'logos.png',fullPage:true});
} finally { await browser.close(); }
