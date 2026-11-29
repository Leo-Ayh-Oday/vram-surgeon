import { chromium } from 'playwright';
import { writeFileSync } from 'node:fs';
const browser=await chromium.launch({headless:true,args:['--enable-webgl','--ignore-gpu-blocklist']});
const page=await browser.newPage({viewport:{width:1280,height:800},reducedMotion:'reduce'});
await page.goto('https://vram-surgeon-mwp9ka0l9bk.qoder.zone/#/',{waitUntil:'networkidle'});
await page.getByRole('button',{name:'3D 解剖',exact:true}).click();
const samples=[];
for(const delay of [0,50,120,300,800,1500]){if(delay)await page.waitForTimeout(delay);samples.push(await page.evaluate(()=>({pressed3d:[...document.querySelectorAll('button')].find(b=>b.textContent?.trim()==='3D 解剖')?.getAttribute('aria-pressed'),pressed2d:[...document.querySelectorAll('button')].find(b=>b.textContent?.trim()==='2D 标尺')?.getAttribute('aria-pressed'),canvases:document.querySelectorAll('canvas[data-chamber-canvas="true"]').length,memoryBars:document.querySelectorAll('[data-transform-only]').length,chamber:document.querySelectorAll('[data-testid="vram-chamber-3d"]').length})));}
const result={samples,conclusion:samples.at(-1).canvases===1?'LAZY_FALLBACK_RESOLVES_TO_3D':'DID_NOT_RESOLVE'};
writeFileSync('docs/07_v2_evidence/public-backend-audit/frontend/reduced-motion-lazy-probe.json',JSON.stringify(result,null,2));console.log(JSON.stringify(result,null,2));await browser.close();
