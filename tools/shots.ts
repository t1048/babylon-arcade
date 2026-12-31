/** 画面の確認。開発サーバーを動かしてから: node tools/shots.ts [台の id ...]
 *  3 つの画面サイズを同時に開き、店内と各台を撮る（docs/screenshots/<サイズ>-<台>-<場面>.png）。
 *  コンソールのエラーか、ボタンの重なり・はみ出しが 1 件でもあれば終了 1 */
import { chromium, type BrowserContextOptions } from 'playwright-core';
const URL = process.env.SHOTS_URL ?? 'http://localhost:5185/', OUT = 'docs/screenshots/', ALL = ['slot', 'pusher', 'ufo', 'crane', 'roulette', 'sweets'], only = process.argv.slice(2), ids = only.length ? only : ALL;
const unknown = ids.filter((i) => !ALL.includes(i)); if (unknown.length) { console.error(`知らない台: ${unknown.join(', ')}（${ALL.join(' / ')}）`); process.exit(1); }
const phone = (width: number, height: number): BrowserContextOptions => ({ viewport: { width, height }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });
const SIZES: [string, BrowserContextOptions][] = [['pc', { viewport: { width: 1280, height: 720 } }], ['tate', phone(390, 844)], ['yoko', phone(844, 390)]];
const t0 = Date.now(), problems: string[] = [];
const browser = await chromium.launch({ channel: 'msedge', headless: true, args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required'] });

/** 見えているボタンと文字が、重なったり画面からはみ出したりしていないか */
const overlaps = () => {
  const ids = ['medals', 'gear', 'guideBtn', 'quit', 'help', 'status', 'dpad', 'ok', 'prompt', 'gauge'], out: string[] = [];
  const list = ids.map((id) => ({ id, el: document.getElementById(id)! })).filter(({ el }) => el.textContent !== '' || el.id === 'gauge').map(({ id, el }) => ({ id, r: el.getBoundingClientRect() })).filter(({ r }) => r.width > 0 && r.height > 0);
  for (const { id, r } of list) if (r.left < 0 || r.top < 0 || r.right > innerWidth || r.bottom > innerHeight) out.push(`${id} がはみ出し`);
  list.forEach((a, i) => { for (const b of list.slice(i + 1)) if (a.r.left < b.r.right && b.r.left < a.r.right && a.r.top < b.r.bottom && b.r.top < a.r.bottom) out.push(`${a.id} と ${b.id} が重なり`); });
  return out;
};

async function run([size, opts]: [string, BrowserContextOptions]): Promise<void> {
  let where = '開始'; const note = (s: string) => problems.push(`[${size} ${where}] ${s}`);
  const ctx = await browser.newContext(opts), p = await ctx.newPage(), touch = !!opts.hasTouch;
  p.on('pageerror', (e) => note(e.message)); p.on('console', (m) => { if (m.type() === 'error') note(m.text().slice(0, 500)); });
  try {
    await p.goto(URL); await p.waitForFunction(() => !!(window as any).game, null, { timeout: 40000 }); await p.waitForTimeout(500);
    const shot = async (n: string) => { for (const o of await p.evaluate(overlaps)) note(o); await p.screenshot({ path: `${OUT}${size}-${n}.png` }); };
    const press = (sel: string) => (touch ? p.tap(sel) : p.click(sel)), ok = () => (touch ? p.tap('#ok') : p.keyboard.press('Enter'));
    await p.screenshot({ path: `${OUT}${size}-0-title.png` }); await press('#go'); await p.waitForTimeout(400); where = '店内'; await shot('0-hall');
    for (const id of ids) {
      where = id; await p.evaluate((i) => (window as any).game.goto(i), id); await p.waitForSelector('#prompt:not([hidden])', { timeout: 5000 }); await shot(`${id}-1-front`);
      if (touch) await p.tap('#prompt'); else await p.keyboard.press('KeyE');
      await p.waitForFunction(() => (window as any).game.state === 'play', null, { timeout: 20000 }); await p.waitForTimeout(900);
      // 攻略がある台は、画面に収まるかを見てから閉じる（初めての台では自動で開いている）
      if (await p.isVisible('#guideBtn')) {
        if (!(await p.isVisible('#guide'))) { await press('#guideBtn'); await p.waitForTimeout(200); }
        if (await p.evaluate(() => { const r = document.querySelector('#guide .card')!.getBoundingClientRect(); return r.left < 0 || r.top < 0 || r.right > innerWidth || r.bottom > innerHeight; })) note('攻略がはみ出し');
        await p.screenshot({ path: `${OUT}${size}-${id}-0-guide.png` }); await press('#guideClose'); await p.waitForTimeout(800);
      }
      await shot(`${id}-2-play`);
      await ok(); await p.waitForTimeout(700); await shot(`${id}-3-ok`);
      // もう 3 回押して、結果まで進める
      for (let i = 0; i < 3; i++) { await ok(); await p.waitForTimeout(350); } await p.waitForTimeout(300); await shot(`${id}-4-after`);
      if (touch) await p.tap('#quit'); else await p.keyboard.press('Escape');
      await p.waitForFunction(() => (window as any).game.state === 'walk', null, { timeout: 5000 }); await p.waitForTimeout(500);
    }
    console.log(size, await p.evaluate(() => { const g = (window as any).game; return `メダル ${g.wallet.medals} 枚、描画 ${g.scene.getActiveMeshes().length} 個、${g.engine.getFps().toFixed(0)} fps`; }));
  } catch (e) { note(String(e).slice(0, 400)); await p.screenshot({ path: `${OUT}${size}-error.png` }).catch(() => {}); }
  await ctx.close();
}
await Promise.all(SIZES.map(run)); await browser.close();
console.log(`問題 ${problems.length} 件（${((Date.now() - t0) / 1000).toFixed(0)} 秒）`); for (const s of problems) console.log(' -', s);
process.exit(problems.length ? 1 : 0);
