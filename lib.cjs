const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');

const figtree = fs.readFileSync(path.join(__dirname, 'fonts', 'figtree-latin.woff2')).toString('base64');
const fonts = `<style>@font-face { font-family: Figtree; font-weight: 300 900;
  src: url(data:font/woff2;base64,${figtree}) format('woff2'); }</style>`;


const logo = hare => fs.readFileSync(path.join(hare, 'assets/logo.svg'), 'utf8')
  .replace(/<title>.*?<\/title>/, '').replace('width="256" height="256"', '');

function hareCheckout(arg) {
  const dir = path.resolve(arg ?? '');
  if (!arg || !fs.existsSync(path.join(dir, 'assets/logo.svg'))) throw new Error('Pass the path of a Hare checkout of main');
  return dir;
}

async function render(browser, html, file, { width, height, scale = 1, transparent = false }) {
  const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: scale });
  await page.setContent(html, { waitUntil: 'load' });
  await page.evaluate(() => Promise.all([...document.fonts].map(face => face.load())));
  await page.evaluate(() => Promise.all([...document.images].map(img => img.decode())));
  await page.screenshot({ path: file, omitBackground: transparent });
  await page.close();
}

// Multiple raster threads can change pixels at rotated edges between renders.
const launch = () => chromium.launch({ args: ['--num-raster-threads=1'] });

module.exports = { launch, fonts, logo, hareCheckout, render };
