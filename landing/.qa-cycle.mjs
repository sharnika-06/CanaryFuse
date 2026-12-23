import { chromium } from 'file:///D:/codes/UI%20design/node_modules/playwright-core/index.mjs';
const browser=await chromium.launch({executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe',args:['--use-angle=d3d11','--enable-gpu','--disable-software-rasterizer']});
try {
 const page=await browser.newPage({viewport:{width:960,height:600}});
 page.on('pageerror',err=>console.log('PAGE ERROR',err.message));
 await page.goto('http://127.0.0.1:4301/', {waitUntil:'domcontentloaded'});
 await page.locator('canvas.ready').waitFor({timeout:90000});
 for(const [name,delay,progress] of [['arrival',400,0],['landed',4100,0],['idle',1200,0],['launch',1150,.82],['exit',3700,.82],['replay',1800,0]]) {
   await page.evaluate(p=>scrollTo(0,p*(document.querySelector('.story').offsetHeight-innerHeight)),progress);
   await page.waitForTimeout(delay);
   await page.screenshot({path:'../.qa/cycle-'+name+'.jpg'});
 }
} finally {await browser.close()}
