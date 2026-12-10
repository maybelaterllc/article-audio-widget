import {execFileSync} from 'node:child_process';
import {test,before,after} from 'node:test';import assert from 'node:assert/strict';
import {chromium,setup,ready,markup,script} from './player-fixture.mjs';
let browser;before(async()=>browser=await chromium.launch({headless:true}));after(async()=>browser?.close());
async function fixture(t,options){const f=await setup(browser,options);t.after(f.close);return f;}
const posts=s=>s.requests.filter(r=>r.method==='POST');
test('initial loading cannot start generation; readiness discovered by status never autoplays',async t=>{const f=await fixture(t);assert.equal((await f.state()).disabled,true);await f.click();assert.equal(posts(await f.state()).length,0);await f.respond(0,ready());assert.equal((await f.state()).plays,0);});
test('ready audio leaves status empty while playback controls remain visible',async t=>{const f=await fixture(t);await f.respond(0,ready());assert.equal((await f.state()).text,'');assert.equal((await f.state()).transportHidden,false);await f.click();assert.equal((await f.state()).text,'');await f.page.locator('audio').evaluate(a=>a.dispatchEvent(new Event('ended')));assert.equal((await f.state()).text,'');});
test('guest capability shows only the podcast handoff button',async t=>{
 const f=await fixture(t);await f.respond(0,{...ready(),guest_listening_available:true});const s=await f.state();
 assert.equal(s.saveText,'Listen later in your podcast app');assert.equal(await f.page.locator('.ll-guest-copy').count(),0);
});
test('a previous click without a completed podcast choice keeps the newcomer label',async t=>{
 const f=await fixture(t,{returning:true});await f.respond(0,{...ready(),guest_listening_available:true});
 assert.equal((await f.state()).saveText,'Listen later in your podcast app');
});
test('a verified handoff return keeps the same podcast button label',async t=>{
 const f=await fixture(t,{returning:true,confirmed:true});await f.respond(0,{...ready(),guest_listening_available:true});
 assert.equal((await f.state()).saveText,'Listen later in your podcast app');
});
test('podcast button keeps its label without the server guest capability',async t=>{
 const f=await fixture(t);await f.respond(0,{...ready(),guest_listening_available:false});const s=await f.state();
 assert.equal(s.saveText,'Listen later in your podcast app');assert.equal(await f.page.locator('.ll-guest-copy').count(),0);
});
test('second preparing click clears only autoplay intent, leaving shared generation and Save intact',async t=>{const f=await fixture(t);await f.respond(0,{state:'idle',save_available:true});await f.click();await f.respond(1,{state:'preparing',save_available:true});assert.equal((await f.state()).disabled,false);await f.click();await f.tick(1000);await f.respond(2,ready());const s=await f.state();assert.equal(s.plays,0);assert.equal(posts(s).length,1);assert.equal(s.saveHidden,false);});
test('preparation found on load stays silent; opting in while preparing uses status only',async t=>{const f=await fixture(t);await f.respond(0,{state:'preparing',save_available:true});await f.click();await f.tick(1000);await f.respond(1,ready());assert.equal((await f.state()).plays,1);assert.equal(posts(await f.state()).length,0);});
test('pending article cleanup resumes Play until narration is admitted, then uses status',async t=>{
 const f=await fixture(t);
 await f.respond(0,{state:'idle',save_available:true});
 await f.click();
 await f.respond(1,{code:'article_cleanup_pending'},409);
 await f.tick(1000);
 assert.deepEqual((await f.state()).requests.map(r=>r.method),['GET','POST','POST']);
 await f.respond(2,{state:'preparing',save_available:true});
 await f.tick(1500);
 assert.equal((await f.state()).requests[3].method,'GET');
 await f.respond(3,ready());
 assert.equal((await f.state()).plays,1);
});
test('canceling automatic playback stops pending cleanup retries',async t=>{
 const f=await fixture(t);
 await f.respond(0,{state:'idle'});
 await f.click();
 await f.respond(1,{code:'article_cleanup_pending'},409);
 await f.click();
 await f.tick(120000);
 assert.equal((await f.state()).requests.length,2);
 await f.click();
 assert.equal((await f.state()).requests[2].method,'POST');
});
test('older response cannot undo page restoration or restart autoplay',async t=>{const f=await fixture(t);await f.page.evaluate(()=>{dispatchEvent(new Event('pagehide'));dispatchEvent(new Event('pageshow'));});assert.equal((await f.state()).requests.length,2);await f.respond(1,ready('new'));await f.respond(0,{state:'preparing',save_available:true});const s=await f.state();assert.equal(s.src,ready('new').audio_url);assert.equal(s.plays,0);assert.equal(s.requests[0].aborted,true);});
test('page exit invalidates an in-flight Play; restore performs only a fresh status read',async t=>{const f=await fixture(t);await f.respond(0,{state:'idle'});await f.click();await f.page.evaluate(()=>dispatchEvent(new Event('pagehide')));await f.respond(1,ready());assert.equal((await f.state()).plays,0);assert.equal((await f.state()).src,null);await f.tick(60000);assert.equal((await f.state()).requests.length,2);await f.page.evaluate(()=>dispatchEvent(new Event('pageshow')));await f.respond(2,ready());assert.equal(posts(await f.state()).length,1);assert.equal((await f.state()).plays,0);});
test('unmount disposes polling and ignores late responses; reinsertion initializes without autoplay',async t=>{const f=await fixture(t);await f.page.evaluate(()=>{window.widget=document.querySelector('[data-ll-player]');widget.remove();});await f.respond(0,ready());await f.tick(60000);assert.equal((await f.state()).plays,0);assert.equal((await f.state()).requests.length,1);await f.page.evaluate(()=>document.body.append(widget));assert.equal((await f.state()).requests.length,2);await f.respond(1,ready());assert.equal((await f.state()).plays,0);});
test('hidden widget pauses/unloads; revealing it rechecks without resuming playback',async t=>{const f=await fixture(t);await f.respond(0,ready());await f.click();await f.page.evaluate(()=>document.querySelector('[data-ll-player]').hidden=true);let s=await f.state();assert.equal(s.paused,true);assert.equal(s.src,null);await f.page.evaluate(()=>document.querySelector('[data-ll-player]').hidden=false);await f.respond(1,ready());assert.equal((await f.state()).plays,1);});
test('initial denied status cannot start native audio or generate on click',async t=>{const f=await fixture(t);await f.respond(0,{message:'PROTECTED BODY'},403);let s=await f.state();assert.equal(s.src,null);assert.equal(s.paused,true);assert.equal(s.saveHidden,true);assert.equal(s.disabled,true);assert.doesNotMatch(s.text,/PROTECTED/);await f.click();assert.equal(posts(await f.state()).length,0);});
test('failed generation is an editorial retry, never a reader POST loop',async t=>{const f=await fixture(t);await f.respond(0,{state:'failed',save_available:true});assert.equal((await f.state()).disabled,true);assert.match((await f.state()).text,/publisher/i);await f.click();assert.equal(posts(await f.state()).length,0);});
test('media retry fetches status, preserves recording/speed/position and never requests generation',async t=>{const f=await fixture(t);await f.respond(0,ready());await f.page.locator('select').selectOption('1.5');await f.page.evaluate(()=>{const a=document.querySelector('audio');a.currentTime=37;a.dispatchEvent(new Event('error'));});assert.match((await f.state()).label,/retry|check/i);await f.click();assert.equal((await f.state()).requests[1].method,'GET');await f.respond(1,ready());await f.page.evaluate(()=>document.querySelector('audio').dispatchEvent(new Event('loadedmetadata')));assert.equal((await f.state()).src,ready().audio_url);assert.equal(await f.page.locator('audio').evaluate(a=>a.playbackRate),1.5);assert.equal(await f.page.locator('audio').evaluate(a=>a.currentTime),37);assert.equal(posts(await f.state()).length,0);});
test('autoplay rejection is handled once and leaves a normal manual Play control',async t=>{const f=await fixture(t);await f.respond(0,{state:'idle'});await f.page.evaluate(()=>rejectPlay=true);await f.click();await f.respond(1,ready());assert.equal((await f.state()).plays,1);assert.equal((await f.state()).label,'Play article');await f.tick(300000);assert.equal((await f.state()).requests.length,2);assert.equal((await f.state()).plays,1);await f.page.evaluate(()=>rejectPlay=false);await f.click();assert.equal((await f.state()).plays,2);});
test('ready playback has no background status requests that could interrupt an authorized transfer',async t=>{const f=await fixture(t);await f.respond(0,ready());await f.click();await f.page.locator('select').selectOption('2');await f.page.evaluate(()=>{document.querySelector('audio').currentTime=42;window.announcements=0;new MutationObserver(()=>announcements++).observe(document.querySelector('[data-status-text]'),{childList:true,characterData:true,subtree:true});});await f.tick(300000);const s=await f.state();assert.equal(s.requests.length,1);assert.equal(s.src,ready().audio_url);assert.equal(s.paused,false);assert.equal(await f.page.locator('audio').evaluate(a=>a.currentTime),42);assert.equal(await f.page.locator('audio').evaluate(a=>a.playbackRate),2);assert.equal(await f.page.evaluate(()=>announcements),0);});
test('network failure recovery and timed-out responses use bounded status retries, never POST',async t=>{const f=await fixture(t);await f.page.evaluate(()=>requests[0].reject(new Error('offline')));await f.click();assert.equal(posts(await f.state()).length,0);await f.tick(16000);await f.respond(1,ready('late'));assert.equal((await f.state()).src,null);await f.tick(600000);const s=await f.state();assert.ok(s.requests.length<=8);assert.equal(posts(s).length,0);assert.equal(s.plays,0);});
test('malformed readiness cannot create a playable source or cause generation retry',async t=>{const f=await fixture(t);await f.respond(0,{state:'ready',audio_url:'javascript:alert(1)'});assert.equal((await f.state()).src,null);await f.click();assert.equal(posts(await f.state()).length,0);});
test('multiple widgets keep independent intent and playback; ended replay retains speed',async t=>{const f=await fixture(t,{count:2});await f.respond(0,ready('one'));await f.respond(1,ready('two'));await f.click();assert.equal(await f.page.locator('audio').nth(1).evaluate(a=>a.paused),true);await f.page.locator('select').first().selectOption('1.5');await f.page.locator('audio').first().evaluate(a=>{a._paused=true;a._ended=true;a.currentTime=120;a.dispatchEvent(new Event('ended'));});await f.click();assert.equal((await f.state()).plays,2);assert.equal(await f.page.locator('audio').first().evaluate(a=>a.currentTime),0);assert.equal(await f.page.locator('audio').first().evaluate(a=>a.playbackRate),1.5);});
test('Save response after page exit cannot navigate and duplicate clicks issue one handoff',async t=>{const f=await fixture(t);await f.respond(0,ready());await f.page.locator('.ll-save').evaluate(b=>{b.click();b.click();});assert.equal(posts(await f.state()).length,1);await f.page.evaluate(()=>dispatchEvent(new Event('pagehide')));await f.respond(1,{save_url:'https://fixture.test/publisher-save.html#saved'});await new Promise(r=>setTimeout(r,50));assert.equal(f.page.url(),'about:blank');assert.deepEqual(f.navigations,[]);});

test('response-body timeout fences a later successful body and a pending play promise cannot resume after exit',async t=>{const f=await fixture(t);await f.page.evaluate(()=>{requests[0].resolve({ok:true,status:200,json:()=>new Promise(r=>window.releaseBody=r)});});await f.tick(16000);await f.page.evaluate(data=>releaseBody(data),ready());assert.equal((await f.state()).src,null);await f.click();await f.respond((await f.state()).requests.length-1,ready());await f.page.evaluate(()=>holdPlay=true);await f.click();await f.page.evaluate(()=>dispatchEvent(new Event('pagehide')));await f.page.evaluate(()=>playResolvers.forEach(r=>r()));assert.equal((await f.state()).paused,true);assert.equal((await f.state()).src,null);});
test('bounded preparation polling clears long-lived autoplay intent; explicit check never regenerates',async t=>{const f=await fixture(t);await f.respond(0,{state:'idle'});await f.click();let index=1;for(let n=0;n<130;n++){const s=await f.state();if(index>=s.requests.length)break;await f.respond(index++,{state:'preparing',save_available:true});await f.tick(10000);}const s=await f.state();assert.ok(s.requests.length<=122);assert.match(s.text,/check again/i);assert.equal(s.label,'Play when ready');assert.equal(s.plays,0);await f.click();assert.equal(posts(await f.state()).length,1);});
test('Save denial leaves the authorized recording playing while denying the new save',async t=>{const f=await fixture(t);await f.respond(0,ready());await f.click();await f.page.locator('.ll-save').evaluate(b=>b.click());await f.respond(1,{message:'Protected title'},403);const s=await f.state();assert.equal(s.paused,false);assert.equal(s.src,ready().audio_url);assert.equal(s.saveHidden,true);assert.doesNotMatch(s.text,/Protected title/);await f.tick(300000);assert.equal((await f.state()).requests.length,2);});
test('Save service outage leaves an already authorized recording playing',async t=>{const f=await fixture(t);await f.respond(0,ready());await f.click();await f.page.locator('.ll-save').evaluate(b=>b.click());await f.respond(1,{message:'outage'},503);await f.tick(300000);const s=await f.state();assert.equal(s.paused,false);assert.equal(s.src,ready().audio_url);assert.equal(s.requests.length,2);assert.match(s.text,/Could not save/);});
test('invalid optional duration stays unknown instead of announcing a non-finite time',async t=>{const f=await fixture(t);await f.respond(0,{...ready(),duration:'Infinity'});const s=await f.state();assert.doesNotMatch(s.text,/Infinity|NaN/);assert.equal(s.src,ready().audio_url);assert.equal(s.plays,0);});


test('opaque document retains normal page navigation without opening a popup',async t=>{const f=await fixture(t);await f.respond(0,{...ready(),guest_listening_available:true});await f.page.evaluate(()=>window.open=()=>{throw new Error('Opaque page must not open a popup');});await f.page.locator('.ll-save').click();await f.respond(1,{save_url:'https://fixture.test/publisher-save.html#'+'A'.repeat(43)});await f.page.waitForURL('https://fixture.test/publisher-save.html#**');assert.equal(new URL(f.page.url()).pathname,'/publisher-save.html');});
test('denied tab storage uses a plain same-tab handoff without treating a returning hint as authorization',async t=>{const f=await fixture(t,{returning:true});await f.respond(0,{...ready(),guest_listening_available:true});await f.page.evaluate(()=>Storage.prototype.setItem=()=>{throw new DOMException('denied','SecurityError');});await f.page.locator('.ll-save').click();await f.respond(1,{save_url:'https://fixture.test/publisher-save.html#'+'A'.repeat(43)});await f.page.waitForURL('https://fixture.test/publisher-save.html#**');assert.equal(new URL(f.page.url()).hash,'#'+'A'.repeat(43));});
test('article return accepts only its matching receipt and restores the original fragment',async t=>{for(const receipt of [true,'invalid']){const f=await fixture(t,{receipt});await f.respond(0,{...ready(),guest_listening_available:true});if(receipt===true){assert.equal((await f.state()).saveText,'Listen later in your podcast app');assert.equal(await f.page.locator('.ll-save').isDisabled(),true);assert.match(await f.page.locator('.ll-save-result').textContent(),/Added to your Listen Later podcast/);assert.equal(new URL(f.page.url()).hash,'#reading');assert.equal(await f.page.evaluate(()=>localStorage.getItem('ll.publisher-confirmed-return')),'1');await f.tick(50);assert.equal(await f.page.evaluate(()=>scrollY),120);assert.equal(await f.page.getByRole('link',{name:'Podcast options'}).count(),0);}else{assert.equal((await f.state()).saveText,'Listen later in your podcast app');assert.equal(await f.page.locator('.ll-save').isDisabled(),false);assert.doesNotMatch((await f.state()).text,/Added to your podcast/);assert.equal(await f.page.evaluate(()=>localStorage.getItem('ll.publisher-confirmed-return')),null);}}});

test('WordPress distributable contains the canonical shared player and its proxy adapter',async()=>{
 const {readFile}=await import('node:fs/promises');
 const base=new URL('../../',import.meta.url);
 const shared=await readFile(new URL('dist/shared-player.js',base),'utf8');
 const adapter=await readFile(new URL('src/wordpress/bundled.js',base),'utf8');
 const bundled=await readFile(new URL('dist-fixtures/player.js',base),'utf8');
 assert.ok(bundled.includes(shared.replace(/[^\x00-\x7f]/g, char=>'\\u'+char.charCodeAt(0).toString(16).padStart(4,'0'))));assert.ok(bundled.includes(adapter));
});

test('podcast label stays stable through idle, preparing, ready, and handoff failure',async t=>{
 const f=await fixture(t);const label='Listen later in your podcast app';
 await f.respond(0,{state:'idle',save_available:true,guest_listening_available:false});
 assert.equal((await f.state()).saveText,label);
 assert.equal((await f.state()).text,'');
 assert.equal(await f.page.locator('[data-status-text]').isVisible(),false);
 await f.click();assert.equal((await f.state()).saveText,label);
 assert.equal(await f.page.locator('[data-status-text]').isVisible(),true);
 await f.respond(1,{state:'preparing',save_available:true,guest_listening_available:false});
 assert.equal((await f.state()).saveText,label);
 await f.tick(1000);await f.respond(2,{...ready(),guest_listening_available:true});
 assert.equal((await f.state()).saveText,label);
 await f.page.locator('.ll-save').click();
 assert.equal((await f.state()).saveText,label);
 assert.equal(await f.page.locator('.ll-save').getAttribute('aria-busy'),'true');
 assert.equal(await f.page.locator('.ll-save').isDisabled(),true);
 assert.match((await f.state()).text,/Adding to your podcast/);
 await f.respond(3,{},503);
 assert.equal((await f.state()).saveText,label);
 assert.equal(await f.page.locator('.ll-save').getAttribute('aria-busy'),'false');
 assert.equal(await f.page.locator('.ll-save').isDisabled(),false);
 assert.match((await f.state()).text,/Could not save/);
});

const sitePodcast={enabled:true,player_subscription_enabled:true,show_in_player:true,subscription_url:'https://www.listenlater.net/publisher-podcasts/11111111-1111-1111-1111-111111111111'};
test('legacy saved website subscription is absent while article playback and personal saving remain available',async t=>{
 const f=await fixture(t);await f.respond(0,{...ready(),podcast:{...sitePodcast,player_subscription_enabled:undefined}});
 assert.equal(await f.page.locator('.ll-podcast-subscribe').count(),0);
 assert.equal((await f.state()).saveHidden,false);await f.click();assert.equal((await f.state()).plays,1);
});
for(const state of ['idle','preparing','failed','ready','unavailable'])test('website subscription is independent of article '+state,async t=>{
 const f=await fixture(t);await f.respond(0,{...ready(),state,podcast:sitePodcast});
 const link=f.page.locator('.ll-podcast-subscribe');assert.equal(await link.isVisible(),true);
 assert.equal(await link.textContent(),"Subscribe to this website's podcast");assert.equal(await link.getAttribute('href'),sitePodcast.subscription_url);
 if(state!=='unavailable')assert.equal((await f.state()).saveHidden,false);
 assert.equal(posts(await f.state()).length,0);
 await link.focus();assert.equal(await link.evaluate(e=>e===document.activeElement),true);
});
test('website subscription and Save remain isolated across widgets and explicit disable',async t=>{
 const f=await fixture(t,{count:2});await f.respond(0,{state:'preparing',save_available:true,podcast:sitePodcast});await f.respond(1,{state:'idle',save_available:true,podcast:{enabled:false}});
 assert.equal(await f.page.locator('[data-ll-player]').nth(0).locator('.ll-podcast-subscribe').isVisible(),true);assert.equal(await f.page.locator('[data-ll-player]').nth(1).locator('.ll-podcast-subscribe').count(),0);
 await f.page.locator('.ll-save').nth(1).evaluate(e=>e.click());assert.match((await f.state()).requests.at(-1).url,/posts\/2\/save-intent/);
 await f.tick(1000);await f.respond(3,{state:'idle',podcast:{enabled:false}});assert.equal(await f.page.locator('.ll-podcast-subscribe').count(),0);
});
for(const podcast of [undefined,{enabled:false},{...sitePodcast,player_subscription_enabled:false},{...sitePodcast,player_subscription_enabled:'true'},{...sitePodcast,show_in_player:false},{...sitePodcast,enabled:'true'},...['http://www.listenlater.net','https://evil.example','https://fixture-reader@example.invalid'].map(origin=>({...sitePodcast,subscription_url:origin+'/publisher-podcasts/11111111-1111-1111-1111-111111111111'})),...['?x=1','#x','/feed.xml','/../private'].map(tail=>({...sitePodcast,subscription_url:sitePodcast.subscription_url+tail}))])test('unpublished, hidden or unsafe subscription is not offered '+JSON.stringify(podcast),async t=>{
 const f=await fixture(t);await f.respond(0,{...ready(),podcast});assert.equal(await f.page.locator('.ll-podcast-subscribe').count(),0);assert.equal((await f.state()).saveHidden,false);
});

for (const [code, text, status] of [
 ['email_verification_required', /verify their email/, 403],
 ['website_verification_required', /verify this website/, 403],
 ['narration_active', /Another article is being narrated/, 429],
 ['narration_cooldown', /Try again after/, 429],
]) test('publisher block keeps Save available without polling or a narration replay: '+code, async t => {
 const f=await fixture(t);
 await f.respond(0,{state:'idle',save_available:true});
 await f.click();
 await f.respond(1,{code,retry_at:'2026-10-29T15:00:00Z'},status);
 assert.match((await f.state()).text,text);
 assert.equal((await f.state()).saveHidden,false);
 assert.equal((await f.state()).plays,0);
 assert.equal((await f.state()).src,null);
 await f.tick(300000);
 assert.equal((await f.state()).requests.length,2);
 await f.click();
 assert.equal((await f.state()).requests.at(-1).method,'GET');
 assert.equal(posts(await f.state()).length,1);
});

test('publisher cooldown without a valid retry time stays truthful and keeps personal Save',async t=>{
 const f=await fixture(t);
 await f.respond(0,{state:'idle',save_available:true});await f.click();
 await f.respond(1,{code:'narration_cooldown',retry_at:'not-a-date'},429);
 assert.equal((await f.state()).text,'New narration is temporarily paused for this publisher.');
 assert.equal((await f.state()).saveHidden,false);
});

test('stale publisher block cannot replace readiness after a new page lifecycle',async t=>{
 const f=await fixture(t);
 await f.respond(0,{state:'idle',save_available:true});await f.click();
 await f.page.evaluate(()=>{dispatchEvent(new Event('pagehide'));dispatchEvent(new Event('pageshow'));});
 await f.respond(2,ready('current'));
 await f.respond(1,{code:'email_verification_required'},403);
 const state=await f.state();
 assert.equal(state.text,'');assert.equal(state.saveHidden,false);
 assert.equal(state.src,ready('current').audio_url);assert.equal(state.plays,0);
});


test('native audio makes no media request before Play and retains seek, speed and lifecycle behavior',async t=>{
 const recording=execFileSync('python3',['-c','import sys; from examples.provider.server import audio_fixture; sys.stdout.buffer.write(audio_fixture())']);
 const context=await browser.newContext();t.after(()=>context.close());
 const page=await context.newPage();const media=[];let statuses=0;
 await page.addInitScript(()=>{window.nativePlays=0;document.addEventListener('play',()=>nativePlays++,true);});
 await page.route('**/*',route=>{
  const url=new URL(route.request().url());
  assert.equal(url.origin,'https://fixture.test','native fixture must not contact external origins');
  if(url.pathname==='/article')return route.fulfill({contentType:'text/html',body:'<!doctype html><title>Native media fixture</title>'+markup()+'<script src="/player.js"></script>'});
  if(url.pathname==='/player.js')return route.fulfill({contentType:'application/javascript',body:script});
  if(url.pathname==='/posts/1/status'){statuses++;return route.fulfill({json:ready()});}
  if(url.pathname==='/media/first.mp3'){
   media.push(route.request().headers().range||'full');
   const match=/^bytes=(\d+)-(\d*)$/.exec(route.request().headers().range||'');
   const start=match?Number(match[1]):0,end=match?Math.min(Number(match[2]||recording.length-1),recording.length-1):recording.length-1;
   return route.fulfill({status:match?206:200,contentType:'audio/wav',headers:{'Accept-Ranges':'bytes',...(match?{'Content-Range':`bytes ${start}-${end}/${recording.length}`}:{})},body:recording.subarray(start,end+1)});
  }
  return route.fulfill({status:404,body:''});
 });
 await page.goto('https://fixture.test/article');
 await page.waitForFunction(()=>document.querySelector('audio').getAttribute('src')?.endsWith('/first.mp3'));
 // Observe the asynchronous resource-selection task, using the real media element.
 await page.waitForTimeout(250);
 assert.equal(media.length,0,'page load must not download even recording metadata');
 assert.equal(await page.locator('audio').evaluate(audio=>audio.paused&&audio.readyState===0&&audio.preload==='none'&&audio.controls),true);
 assert.equal(await page.locator('audio').isVisible(),false,'custom rail is the single visible transport');
 assert.equal(await page.locator('.ll-seek').isDisabled(),true,'seeking cannot fetch media before Play');
 await page.locator('.ll-play').click();
 await page.waitForFunction(()=>nativePlays===1&&document.querySelector('audio').readyState>=1);
 assert.ok(media.length>0);
 assert.equal(await page.locator('.ll-seek').isEnabled(),true);
 await page.locator('select').selectOption('1.5');
 await page.locator('audio').evaluate(audio=>{audio.pause();audio.currentTime=.25;});
 await page.waitForFunction(()=>Math.abs(document.querySelector('audio').currentTime-.25)<.1);
 assert.equal(await page.locator('audio').evaluate(audio=>audio.playbackRate),1.5);
 await page.locator('.ll-seek').press('Home');
 assert.equal(await page.locator('audio').evaluate(audio=>audio.currentTime),0);
 await page.locator('.ll-seek').press('ArrowRight');
 assert.equal(await page.locator('audio').evaluate(audio=>audio.currentTime),1);
 assert.equal(await page.evaluate(()=>nativePlays),1,'keyboard seeking does not start playback');
 await page.evaluate(()=>dispatchEvent(new Event('pagehide')));
 assert.equal(await page.locator('audio').getAttribute('src'),null);
 const requestsBeforeRestore=media.length;
 await page.evaluate(()=>dispatchEvent(new Event('pageshow')));
 await page.waitForFunction(()=>document.querySelector('audio').getAttribute('src')?.endsWith('/first.mp3'));
 await page.waitForTimeout(250);
 assert.equal(statuses,2);assert.equal(media.length,requestsBeforeRestore);
 assert.equal(await page.evaluate(()=>nativePlays),1);
 assert.equal(await page.locator('audio').evaluate(audio=>audio.paused),true);
});
