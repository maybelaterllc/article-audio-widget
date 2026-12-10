import {test,before,after} from 'node:test';
import assert from 'node:assert/strict';
import {chromium,setup,ready} from './player-fixture.mjs';
let browser;before(async()=>browser=await chromium.launch({headless:true}));after(async()=>browser?.close());
const consumer='https://consumer.fixture.test',intent='I'.repeat(43),url=consumer+'/publisher-save.html#'+intent;
async function fixture(t){const f=await setup(browser,{returning:true});t.after(f.close);await f.page.context().route(consumer+'/**',r=>r.fulfill({contentType:'text/html',body:'<!doctype html><title>Personal Save fixture</title>'}));await f.respond(0,ready());return f;}
async function navigate(f){await f.page.locator('.ll-save').click();await f.respond(1,{save_url:url});await f.page.waitForURL(consumer+'/publisher-save.html#**');return new URLSearchParams(new URL(f.page.url()).hash.slice(1));}
async function restore(f,{receipt={},hash='a'.repeat(32)}={}){
 await f.page.evaluate(({receipt,hash})=>{
  dispatchEvent(new Event('pagehide'));
  document.body.style.minHeight='3000px';
  sessionStorage.setItem('ll.publisher-return',JSON.stringify({channel:'a'.repeat(32),url:'https://fixture.test/article#reading',save:'https://fixture.test/posts/1/save-intent',scroll:120,expires:Date.now()+600000,...receipt}));
  history.replaceState(null,'','#ll_saved='+hash);dispatchEvent(new Event('pageshow'));
 },{receipt,hash});await f.respond(1,ready());await f.tick(50);
}
test('one click uses the same tab and a nonce-bound return route without opening a window',async t=>{
 const f=await fixture(t),initial=f.page.url();let popups=0;f.page.context().on('page',()=>popups++);
 const params=await navigate(f);
 assert.deepEqual([...params.keys()].sort(),['channel','intent','return_url','widget']);assert.equal(params.get('intent'),intent);assert.equal(params.get('widget'),'1');assert.equal(params.get('return_url'),initial);assert.match(params.get('channel'),/^[a-f0-9]{32}$/);assert.equal(popups,0);assert.equal(f.page.context().pages().length,1);
 await f.page.goto(initial);const receipt=await f.page.evaluate(()=>JSON.parse(sessionStorage.getItem('ll.publisher-return')));
 assert.deepEqual(Object.keys(receipt).sort(),['channel','expires','save','scroll','url']);assert.equal(receipt.channel,params.get('channel'));assert.equal(receipt.url,initial);assert.equal(receipt.save,'https://fixture.test/posts/1/save-intent');assert.ok(receipt.expires>Date.now());
});
test('intent latency leaves understandable progress on the article and no blank window',async t=>{
 const f=await fixture(t);let popups=0;f.page.context().on('page',()=>popups++);
 await f.page.locator('.ll-save').click();assert.equal((await f.state()).text,'Adding to your podcast…');assert.equal(await f.page.locator('.ll-save').isDisabled(),true);await f.tick(3000);
 assert.equal(popups,0);assert.equal(f.page.url(),'https://fixture.test/article');assert.equal(await f.page.locator('.ll-save-result').isVisible(),false);
});
for(const denial of ['throw','silent'])test('denied return storage uses a plain same-tab Save: '+denial,async t=>{
 const f=await fixture(t);await f.page.evaluate(denial=>{Storage.prototype.setItem=function(){if(denial==='throw')throw new DOMException('Denied','SecurityError');};},denial);
 const params=await navigate(f);assert.equal(f.page.url(),url);assert.equal(params.has('widget'),false);assert.equal(f.page.context().pages().length,1);
});
test('duplicate clicks and a delayed response after page exit cannot cause a second handoff',async t=>{
 const f=await fixture(t);await f.page.locator('.ll-save').evaluate(e=>{e.click();e.click();});assert.equal((await f.state()).requests.filter(r=>r.method==='POST').length,1);
 await f.page.evaluate(()=>dispatchEvent(new Event('pagehide')));await f.respond(1,{save_url:url});assert.equal(f.page.url(),'https://fixture.test/article');assert.equal(await f.page.locator('.ll-save-result').isVisible(),false);
});
test('Save refusal, outage and timeout leave the blog usable without opening a window',async t=>{
 for(const code of [403,503,'timeout']){const f=await fixture(t);await f.page.locator('.ll-save').click();if(code==='timeout')await f.tick(15001);else await f.respond(1,{},code);
 assert.equal(f.page.url(),'https://fixture.test/article');assert.equal(f.page.context().pages().length,1);assert.equal(await f.page.locator('.ll-save-result').isVisible(),false);assert.equal(await f.page.locator('.ll-play').isDisabled(),false);
 if(code==='timeout'){await f.respond(1,{save_url:url});assert.equal(f.page.url(),'https://fixture.test/article');}
 }
});
test('unmount fences a pending handoff response',async t=>{
 const f=await fixture(t);await f.page.locator('.ll-save').click();await f.page.locator('[data-ll-player]').evaluate(e=>e.remove());await f.respond(1,{save_url:url});assert.equal(f.page.url(),'https://fixture.test/article');assert.equal(f.page.context().pages().length,1);
});
for(const receipt of [{channel:'b'.repeat(32)},{save:'https://fixture.test/posts/2/save-intent'},{url:'https://fixture.test/other'},{url:'https://elsewhere.test/article'},{url:'https://fixture.test/article?different=1'},{expires:0},{expires:'9999999999999'}])test('invalid return receipt never claims success: '+JSON.stringify(receipt),async t=>{
 const f=await fixture(t);await restore(f,{receipt});assert.equal(await f.page.locator('.ll-save-result').isVisible(),false);assert.equal(await f.page.locator('.ll-save').isDisabled(),false);
});
for(const hash of ['bad','a'.repeat(32)+'&extra=1','a'.repeat(32)+'&ll_saved='+'a'.repeat(32)])test('malformed return marker never claims success: '+hash,async t=>{
 const f=await fixture(t);await restore(f,{hash});assert.equal(await f.page.locator('.ll-save-result').isVisible(),false);
});
test('return restoration works on a persisted page and preserves success through playback errors',async t=>{
 const f=await fixture(t);await restore(f);assert.equal(f.page.url(),'https://fixture.test/article#reading');assert.equal(await f.page.evaluate(()=>scrollY),120);assert.equal(await f.page.evaluate(()=>sessionStorage.getItem('ll.publisher-return')),null);
 assert.equal(await f.page.locator('.ll-save').isVisible(),false);assert.equal(await f.page.locator('.ll-save-result').isVisible(),true);assert.equal(await f.page.getByRole('link',{name:'Podcast options',exact:true}).count(),0);
 await f.click();await f.page.locator('audio').evaluate(e=>e.dispatchEvent(new Event('error')));assert.equal(await f.page.locator('.ll-save-result').isVisible(),true);assert.match((await f.state()).text,/could not be loaded/);
});
for(const width of [1440,390,320])test(`restored Save feedback fits and receives focus without another action at ${width}px`,async t=>{
 const f=await fixture(t);await f.page.setViewportSize({width,height:900});await f.page.addStyleTag({path:'publisher/shared/player.css'});await restore(f);
 const result=await f.page.evaluate(()=>{const root=document.querySelector('.ll-narration'),feedback=root.querySelector('.ll-save-result');return {fits:root.scrollWidth<=root.clientWidth&&document.body.scrollWidth<=innerWidth,helper:getComputedStyle(root.querySelector('.ll-save-help')).display,active:document.activeElement===feedback,tabIndex:feedback.tabIndex};});
 assert.equal(result.fits,true);assert.notEqual(result.helper,'none');assert.equal(result.active,true);assert.equal(result.tabIndex,-1);
});
