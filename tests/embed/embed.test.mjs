import {before, after, test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {execFileSync} from 'node:child_process';
import {chromium} from '../wordpress/player-fixture.mjs';
const site='12345678-1234-1234-1234-123456789abc';
const asset='https://api.fixture.test/publisher/embed/v1.js';
let browser, script;
before(async()=>{script=await readFile(new URL('../../dist/v1.js',import.meta.url),'utf8');browser=await chromium.launch({headless:true});});
after(async()=>browser?.close());

test('HTTP-only publisher page uses HTTPS service and sends exact HTTP article identity without credentials',async t=>{
 const {page,calls}=await setup(t,{origin:'http://publisher.fixture.test'});
 assert.equal(await page.locator('.ll-narration').count(),1);
 await page.locator('.ll-play').click();
 assert.deepEqual(calls.map(c=>c.action),['config','status','play']);
 for(const c of calls.slice(1)){
  assert.deepEqual(c.body,{site_id:site,article_url:'http://publisher.fixture.test/article'});
  assert.equal(c.headers.origin,'http://publisher.fixture.test');assert.equal(c.headers.cookie,undefined);assert.equal(c.headers.authorization,undefined);
 }
 assert.equal(new URL(await page.locator('script[data-listenlater-site]').getAttribute('src')).protocol,'https:');
 assert.equal(new URL(await page.locator('link[rel=stylesheet]').getAttribute('href')).protocol,'https:');
});

test('new generic markup requests matching revision of its stylesheet',async t=>{
 const {page}=await setup(t);
 const href=await page.locator('link[rel="stylesheet"]').getAttribute('href');
 assert.equal(new URL(href).searchParams.get('v'),'0.8.10');
});

for(const [theme,expected] of [[undefined,'dark'],['auto','dark'],['light','light'],['dark','dark'],['invalid','dark'],['','dark']])test('generic theme option '+JSON.stringify(theme)+' renders the requested appearance',async t=>{
 const {page,calls}=await setup(t,{theme,htmlAttrs:' data-theme="dark"'});
 assert.equal(await page.locator('.ll-narration').count(),1);
 assert.equal(await page.locator('.ll-narration').getAttribute('data-ll-theme'),expected);
 assert.deepEqual(calls.map(c=>c.action),['config','status']);
});

test('generic player accepts the trusted API Worker media origin',async t=>{
 const {page,calls}=await setup(t);
 await page.evaluate(()=>{HTMLMediaElement.prototype.load=function(){};});
 const url='https://media.fixture.test/media/12345678-1234-1234-1234-123456789abc/12345678-1234-1234-1234-123456789abc';
 await page.route('**/publisher-generic/status',route=>route.fulfill({contentType:'application/json',headers:{'Access-Control-Allow-Origin':'https://publisher.fixture.test'},body:JSON.stringify({state:'ready',audio_url:url,duration:25,save_available:true})}));
 await page.evaluate(()=>{dispatchEvent(new Event('pagehide'));dispatchEvent(new Event('pageshow'));});
 await page.waitForFunction(url=>document.querySelector('audio').getAttribute('src')===url,url,{timeout:2000});
 assert.equal(await page.locator('.ll-play').getAttribute('aria-label'),'Play article');
 assert.equal(calls[0].headers.cookie,undefined);
});

for(const url of ['http://media.fixture.test/media/a','https://user:secret@media.fixture.test/media/a','https://media.fixture.test/foreign/a','https://media.fixture.test/media/a#fragment'])test('generic rejects invalid API media URL '+url,async t=>{
 const {page}=await setup(t);
 await page.route('**/publisher-generic/status',route=>route.fulfill({contentType:'application/json',headers:{'Access-Control-Allow-Origin':'https://publisher.fixture.test'},body:JSON.stringify({state:'ready',audio_url:url,duration:25})}));
 await page.evaluate(()=>{dispatchEvent(new Event('pagehide'));dispatchEvent(new Event('pageshow'));});
 await page.waitForFunction(()=>document.querySelector('[data-status-text]').textContent.includes('Connection interrupted'),null,{timeout:2000});
 assert.equal(await page.locator('audio').getAttribute('src'),null);
});
async function setup(t,{mode='selected',coverage,theme,mount=true,selector='article',prefix='/',extra='',content='<article><p>Public story</p></article>',htmlAttrs='',title='Article',head='',origin='https://publisher.fixture.test',src=asset,id=site,returning=false,receipt=false,path='/article',podcast,onConfig,onApi}={}){
 const page=await browser.newPage();t.after(()=>page.close());const calls=[];
 await page.context().addCookies([{name:'private',value:'secret-cookie',domain:'api.fixture.test',path:'/',secure:true,sameSite:'None'}]);
 await page.addInitScript(({returning,receipt,site})=>{
  if(returning)localStorage.setItem('ll.publisher-listener','1');
  if(receipt)sessionStorage.setItem('ll.publisher-return',JSON.stringify({channel:'a'.repeat(32),url:'https://publisher.fixture.test/article#reading',save:'https://api.fixture.test/publisher-generic/save-intent?site_id='+site,expires:Date.now()+600000,settings:'https://www.listenlater.net/publisher-save.html?connect=1'}));
 },{returning,receipt,site});
 await page.route('**/*',async route=>{
  const r=route.request(),u=new URL(r.url());
  if(u.pathname==='/publisher/embed/v1.js')return route.fulfill({contentType:'application/javascript',body:script});
  if(u.pathname==='/publisher/embed/v1.css')return route.fulfill({contentType:'text/css',body:''});
  if(u.pathname.startsWith('/publisher-generic/')){
   const body=r.postDataJSON();
   calls.push({action:u.pathname.split('/').pop(),body,headers:r.headers()});
   if(u.pathname.endsWith('/config'))await onConfig?.(page);
   const reply=await onApi?.(u.pathname.split('/').pop(),calls);
   if(reply)return route.fulfill({status:reply.status,contentType:'application/json',headers:{'Access-Control-Allow-Origin':origin,...reply.headers},body:JSON.stringify(reply.body)});
   // Mirror backend normalizeUrl: article action URLs cannot contain fragments.
   if(body?.article_url?.includes('#'))return route.fulfill({status:422,contentType:'application/json',headers:{'Access-Control-Allow-Origin':origin},body:JSON.stringify({error:'article_unavailable'})});
   return route.fulfill({contentType:'application/json',headers:{'Access-Control-Allow-Origin':origin},body:JSON.stringify(u.pathname.endsWith('/config')?{placement_mode:mode,article_selector:selector,path_prefix:prefix,podcast}:u.pathname.endsWith('/save-intent')?{save_url:'https://www.listenlater.net/publisher-save.html#'+'x'.repeat(43)}:{state:'idle',save_available:true,guest_listening_available:true})});}
  if(u.origin!==origin)return route.fulfill({contentType:'text/html',body:'<!doctype html><title>Handoff</title>'});
  return route.fulfill({contentType:'text/html',body:`<!doctype html><html${htmlAttrs}><head><title>${title}</title><link rel="canonical" href="https://publisher.fixture.test/article">${head}</head><body>${content}${mount?'<div data-listenlater-player></div>':''}${extra}<script defer src="${src}" data-listenlater-site="${id}"${coverage===undefined?'':` data-listenlater-coverage="${coverage}"`}${theme===undefined?'':` data-listenlater-theme="${theme}"`}></script></body></html>`});
 });
 await page.goto(origin+path+(receipt?'#ll_saved='+'a'.repeat(32):''));await page.waitForTimeout(100);
 return {page,calls};
}
async function saveInTab(page){await page.locator('.ll-save').click();await page.waitForURL('https://www.listenlater.net/publisher-save.html*');assert.equal(page.context().pages().length,1);return page;}
test('selected without mount performs config only',async t=>{const f=await setup(t,{mount:false});assert.equal(await f.page.locator('.ll-narration').count(),0);assert.deepEqual(f.calls.map(x=>x.action),['config']);});
const selectedMountWithRelatedCards='<main><article class="post-single"><h1>Original story</h1><div class="post-body"><p>The main story contains the complete article that the publisher has chosen for narration.</p><div data-listenlater-player></div><h2>Notes</h2><p>The remaining prose stays in place around the explicit player.</p></div></article><section><h2>Suggested to read next</h2><div class="post-grid">'+[1,2,3].map(i=>'<article class="post-card"><h3><a href="/related-'+i+'">Related story '+i+'</a></h3><p>A separate related story teaser contains enough text to look like an article.</p></article>').join('')+'</div></section></main>';
test('selected placement renders in a zero-height explicit mount beside suggested articles',async t=>{
 const content=selectedMountWithRelatedCards;
 let emptyHeight;
 const {page,calls}=await setup(t,{coverage:'selected',selector:'auto',mount:false,content,onConfig:async page=>{emptyHeight=await page.locator('[data-listenlater-player]').evaluate(node=>node.getBoundingClientRect().height);}});
 assert.equal(emptyHeight,0,'an ordinary empty placement container needs no height before insertion');
 assert.equal(await page.locator('[data-listenlater-player] > .ll-narration').count(),1);
 assert.equal(await page.getByRole('button',{name:'Play article',exact:true}).isVisible(),true);
 assert.equal(await page.locator('.post-card .ll-narration').count(),0);
 assert.equal(await page.locator('.post-card').count(),3);
 assert.equal(await page.locator('.post-body > p').count(),2,'the original article prose is retained');
 assert.deepEqual(calls.map(x=>x.action),['config','status']);
 assert.deepEqual(calls[1].body,{site_id:site,article_url:'https://publisher.fixture.test/article'});
});
test('automatic placement still rejects suggested-article ambiguity despite an explicit mount',async t=>{
 const {page,calls}=await setup(t,{mode:'all_public',coverage:'all_public',selector:'auto',mount:false,content:selectedMountWithRelatedCards});
 assert.equal(await page.locator('.ll-narration').count(),0);
 assert.deepEqual(calls.map(x=>x.action),['config']);
});
for(const tag of ['aside','nav','form'])test('selected placement keeps a visible explicit mount inside '+tag,async t=>{
 const {page,calls}=await setup(t,{mount:false,extra:`<${tag}><div data-listenlater-player></div></${tag}>`});
 assert.equal(await page.locator(tag+' > [data-listenlater-player] > .ll-narration').count(),1);
 assert.equal(await page.getByRole('button',{name:'Play article',exact:true}).isVisible(),true);
 assert.deepEqual(calls.map(x=>x.action),['config','status']);
});
for(const [name,markup,head=''] of [
 ['duplicate','<div data-listenlater-player></div><div data-listenlater-player></div>'],
 ['hidden attribute','<div data-listenlater-player hidden></div>'],
 ['aria-hidden','<div data-listenlater-player aria-hidden="true"></div>'],
 ['inline display none','<div data-listenlater-player style="display:none"></div>'],
 ['hidden sidebar','<aside hidden><div data-listenlater-player></div></aside>'],
 ['CSS-hidden ancestor','<section class="hidden-player"><div data-listenlater-player></div></section>','<style>.hidden-player {visibility:hidden}</style>'],
])test('selected placement rejects a '+name+' mount',async t=>{
 const {page,calls}=await setup(t,{mount:false,extra:markup,head});
 assert.equal(await page.locator('.ll-narration').count(),0);
 assert.deepEqual(calls.map(x=>x.action),['config']);
});
test('selected mount removed while configuration is pending never renders or requests article actions',async t=>{
 const {page,calls}=await setup(t,{onConfig:page=>page.locator('[data-listenlater-player]').evaluate(node=>node.remove())});
 assert.equal(await page.locator('.ll-narration').count(),0);
 assert.deepEqual(calls.map(x=>x.action),['config']);
});
test('selected mounts once, shares Play and Save behavior with credential-free exact requests',async t=>{
 const {page,calls}=await setup(t);assert.equal(await page.locator('.ll-narration').count(),1);
 assert.equal(await page.locator('.ll-save').textContent(),'Listen later in your podcast app');
 assert.equal(await page.locator('.ll-save-help').textContent(),'Save this article for later. No account needed.');
 await page.locator('.ll-play').click();assert.deepEqual(calls.map(x=>x.action),['config','status','play']);
 for(const c of calls.slice(1)){assert.deepEqual(c.body,{site_id:site,article_url:'https://publisher.fixture.test/article'});assert.equal(c.headers['x-ll-intent'],undefined);assert.equal(c.headers.cookie,undefined);}
 const popup=await saveInTab(page);assert.equal(calls.at(-1).action,'save-intent');assert.equal(new URL(page.url()).origin,'https://www.listenlater.net');
});
test('all-public places player before article prose inside its configured region',async t=>{const {page}=await setup(t,{mode:'all_public',mount:false});assert.equal(await page.locator('article > .ll-narration:first-child').count(),1);assert.equal(await page.locator('article > .ll-narration + p').textContent(),'Public story');});
test('explicit selected coverage overrides a legacy all-public setting and uses the selected mount',async t=>{
 const {page,calls}=await setup(t,{mode:'all_public',coverage:'selected'});
 assert.equal(await page.locator('[data-listenlater-player] > .ll-narration').count(),1);
 assert.equal(await page.locator('article > .ll-narration').count(),0);
 await page.locator('.ll-play').click();
 assert.deepEqual(calls.at(-1).body,{site_id:site,article_url:'https://publisher.fixture.test/article'});
});
test('explicit all-public coverage overrides a legacy selected setting without requiring a mount',async t=>{
 const {page}=await setup(t,{mode:'selected',coverage:'all_public',mount:false});
 assert.equal(await page.locator('article > .ll-narration:first-child').count(),1);
});
test('explicit selected coverage without a mount stops at configuration even with legacy all-public coverage',async t=>{
 const {page,calls}=await setup(t,{mode:'all_public',coverage:'selected',mount:false});
 assert.equal(await page.locator('.ll-narration').count(),0);
 assert.deepEqual(calls.map(x=>x.action),['config']);
});
for(const coverage of ['', 'unknown', 'Selected'])test('invalid explicit coverage fails closed before configuration: '+JSON.stringify(coverage),async t=>{
 const {page,calls}=await setup(t,{mode:'all_public',coverage});
 assert.equal(await page.locator('.ll-narration').count(),0);
 assert.deepEqual(calls,[]);
});
test('duplicate script markers fail closed with explicit all-public coverage',async t=>{
 const {page,calls}=await setup(t,{coverage:'all_public',mount:false,extra:`<script data-listenlater-site="${site}" data-listenlater-coverage="all_public"></script>`});
 assert.equal(await page.locator('.ll-narration').count(),0);
 assert.deepEqual(calls,[]);
});
for(const [attribute,value] of [['data-listenlater-coverage','all_public'],['data-listenlater-site','11111111-1111-1111-1111-111111111111'],['src','https://other.fixture.test/publisher/embed/v1.js']])test('changed installation marker while configuration is pending fails closed: '+attribute,async t=>{
 const {page,calls}=await setup(t,{coverage:'selected',onConfig:page=>page.locator('script[data-listenlater-site]').evaluate((node,[attribute,value])=>node.setAttribute(attribute,value),[attribute,value])});
 assert.equal(await page.locator('.ll-narration').count(),0);
 assert.deepEqual(calls.map(x=>x.action),['config']);
});
test('automatic detection places the player in a clear article body',async t=>{
 const content='<main><aside>Related stories</aside><div class="entry-content"><p>The opening paragraph contains enough useful prose for somebody listening to this article to understand its main subject.</p><p>A second paragraph adds context to the article without including the unrelated navigation on the page.</p></div></main>';
 const {page}=await setup(t,{mode:'all_public',selector:'auto',mount:false,content});
 assert.equal(await page.locator('.entry-content > .ll-narration:first-child').count(),1);
});
for(const [platform,htmlAttrs,content,bodySelector] of [
 ['Ghost','',`<main><article class="gh-article"><header><h1>Article headline</h1></header><section class="gh-content"><p>The article begins with a complete paragraph about an event, while all the unrelated page furniture stays outside the narration.</p><p>The second paragraph adds further useful context for someone listening to this story.</p></section></article></main>`,'.gh-content'],
 ['Squarespace','',`<main><section data-sqsp-section="blog-item"><article class="blog-item-wrapper"><header><h1>Article headline</h1></header><div class="blog-item-content-wrapper"><div class="blog-item-content"><p>The article begins with a complete paragraph about an event, while all the unrelated page furniture stays outside the narration.</p><p>The second paragraph adds further useful context for someone listening to this story.</p></div></div></article></section></main>`,'.blog-item-content'],
 ['Webflow',' data-wf-page="article-page"',`<main><h1>Article headline</h1><div class="w-richtext"><p>The article begins with a complete paragraph about an event, while all the unrelated page furniture stays outside the narration.</p><p>The second paragraph adds further useful context for someone listening to this story.</p></div></main>`,'.w-richtext'],
 ['Shopify Dawn','',`<main><article class="article-template"><header><h1>Article headline</h1></header><div class="article-template__content rte"><p>The article begins with a complete paragraph about an event, while all the unrelated page furniture stays outside the narration.</p><p>The second paragraph adds further useful context for someone listening to this story.</p></div><a href="/blog">Related articles</a></article></main>`,'.article-template__content'],
 ['Wix Blog','',`<main><article data-hook="post"><header><h1>Article headline</h1></header><section data-hook="post-description"><div><p>The article begins with a complete paragraph about an event, while all the unrelated page furniture stays outside the narration.</p><p>The second paragraph adds further useful context for someone listening to this story.</p></div></section></article><article data-hook="recent-post-list-item"><p>Related article teaser.</p></article></main>`, '[data-hook="post-description"]'],
])test('automatic detection isolates '+platform+' article text',async t=>{
 const {page}=await setup(t,{mode:'all_public',selector:'auto',mount:false,htmlAttrs,content});
 assert.equal(await page.locator(bodySelector+' > .ll-narration:first-child').count(),1);
});
test('automatic detection stops on multiple plausible stories',async t=>{
 const content='<main><article><p>The first story has enough words to be plausible article text on this page.</p></article><article><p>The second story is equally plausible and the player must not guess between them.</p></article></main>';
 const {page,calls}=await setup(t,{mode:'all_public',mount:false,selector:'auto',content});
 assert.equal(await page.locator('.ll-narration').count(),0);
 assert.deepEqual(calls.map(x=>x.action),['config']);
});
test('automatic detection refuses a link-heavy index',async t=>{
 const content='<main><h1>News index</h1><p>Browse recent articles from this publication and choose one of the stories below to read or listen to its complete text.</p><ul><li><a href="/one">First lengthy headline about a news event</a></li><li><a href="/two">Second lengthy headline about another event</a></li><li><a href="/three">Third lengthy headline about a different event</a></li></ul><p>Each link opens a separate full article page.</p></main>';
 const {page,calls}=await setup(t,{mode:'all_public',mount:false,selector:'auto',content});
 assert.equal(await page.locator('.ll-narration').count(),0);
 assert.deepEqual(calls.map(x=>x.action),['config']);
});
test('duplicate execution never mounts or requests twice',async t=>{const {page,calls}=await setup(t);await page.evaluate(source=>{const existing=document.querySelector('script[data-listenlater-site]');Object.defineProperty(document,'currentScript',{configurable:true,value:existing});(0,eval)(source);},script);assert.equal(await page.locator('.ll-narration').count(),1);assert.deepEqual(calls.map(x=>x.action),['config','status']);});
for(const options of [{id:'not-a-uuid'},{src:asset+'?other=1'},{extra:`<script data-listenlater-site="${site}"></script>`},{extra:'<div data-listenlater-player></div>'}])test('invalid marker or selected mount fails closed '+JSON.stringify(options),async t=>{const {page,calls}=await setup(t,options);assert.equal(await page.locator('.ll-narration').count(),0);assert.equal(calls.filter(x=>x.action!=='config').length,0);});
for(const options of [{selector:'.missing'},{extra:'<article>ambiguous</article>'}])test('invalid automatic placement region fails closed '+JSON.stringify(options),async t=>{const {page,calls}=await setup(t,{mode:'all_public',mount:false,...options});assert.equal(await page.locator('.ll-narration').count(),0);assert.deepEqual(calls.map(x=>x.action),['config']);});
test('page URL stays request data and never enters markup',async t=>{const {page,calls}=await setup(t);await page.evaluate(()=>history.replaceState(null,'','?q=%3Cimg%20src=x%20onerror=alert(1)%3E'));await page.locator('.ll-play').click();assert.match(calls.at(-1).body.article_url,/%3Cimg/);assert.equal(await page.locator('img[src=x]').count(),0);});
test('generated assets are deterministic and verified against shared sources',()=>{execFileSync('python3',['publisher/deploy/build.py','--assets-only','--check']);});

test('generic returning hint uses same-tab navigation and leaves identity to the destination',async t=>{
 const {page}=await setup(t,{returning:true});
 const popup=await saveInTab(page),hash=new URLSearchParams(new URL(popup.url()).hash.slice(1));
 assert.equal(hash.get('intent'),'x'.repeat(43));assert.equal(hash.get('return_url'),'https://publisher.fixture.test/article');assert.equal(hash.get('widget'),'1');assert.match(hash.get('channel'),/^[a-f0-9]{32}$/);assert.equal(new URL(page.url()).origin,'https://www.listenlater.net');
});
test('generic matching return restores fragment and Added receipt',async t=>{
 const {page,calls}=await setup(t,{receipt:true});assert.equal(await page.locator('.ll-save').textContent(),'Listen later in your podcast app');assert.equal(await page.locator('.ll-save').isDisabled(),true);assert.match(await page.locator('.ll-save-result').textContent(),/Added to your Listen Later podcast/);assert.equal(new URL(page.url()).hash,'#reading');assert.equal(await page.getByRole('link',{name:'Podcast options'}).count(),0);
 assert.equal(await page.locator('.ll-play').isDisabled(),false);
 await page.locator('.ll-play').click();
 assert.deepEqual(calls.map(x=>x.action),['config','status','play']);
 for(const call of calls.slice(1))assert.equal(call.body.article_url,'https://publisher.fixture.test/article');
 assert.equal(new URL(page.url()).hash,'#reading');
});

for(const prefix of ['/news','/article-other'])test('outside configured path '+prefix+' performs config only',async t=>{
 const {page,calls}=await setup(t,{prefix});assert.equal(await page.locator('.ll-narration').count(),0);assert.deepEqual(calls.map(x=>x.action),['config']);
});
test('exact configured path is eligible',async t=>{const {page}=await setup(t,{prefix:'/article'});assert.equal(await page.locator('.ll-narration').count(),1);});

for(const [prefix,path,mount] of [['/stories','/stories/post',true],['/stories/','/stories/post',true],['/stories','/stories-other',false],['/stories','/stories%2Fpost',false],['/st%6Fries','/st%6Fries/post',true],['/stories','/st%6Fries/post',false]])test('raw path eligibility '+prefix+' '+path,async t=>{
 const f=await setup(t,{prefix,path});assert.equal(await f.page.locator('.ll-narration').count(),mount?1:0);assert.deepEqual(f.calls.map(x=>x.action),mount?['config','status']:['config']);
});

test('section hash is removed from API payloads and retained in the same-tab return route',async t=>{
 const original='https://publisher.fixture.test/article?edition=2#section';
 const {page,calls}=await setup(t,{path:'/article?edition=2#section',returning:true});
 assert.equal(await page.locator('.ll-play').isDisabled(),false);
 await page.locator('.ll-play').click();
 const popup=await saveInTab(page);
 assert.deepEqual(calls.map(x=>x.action),['config','status','play','save-intent']);
 for(const call of calls.slice(1))assert.equal(call.body.article_url,'https://publisher.fixture.test/article?edition=2');
 const handoff=new URLSearchParams(new URL(popup.url()).hash.slice(1));
 assert.equal(handoff.get('return_url'),original);assert.equal(handoff.has('origin'),false);assert.equal(new URL(page.url()).origin,'https://www.listenlater.net');
});

test('authoritative new generic recording replaces revoked media and resets position on retry',async t=>{
 const {page}=await setup(t);
 await page.evaluate(()=>{const p=HTMLMediaElement.prototype;Object.defineProperty(p,'paused',{get(){return this._paused!==false;}});p.load=function(){};p.pause=function(){this._paused=true;};p.play=function(){this._paused=false;this.dispatchEvent(new Event('play'));return Promise.resolve();};});
 let current='old';
 await page.route('**/publisher-generic/status',route=>route.fulfill({contentType:'application/json',headers:{'Access-Control-Allow-Origin':'https://publisher.fixture.test'},body:JSON.stringify({state:'ready',audio_url:'https://api.fixture.test/media/'+current+'.mp3',duration:120})}));
 await page.evaluate(()=>{dispatchEvent(new Event('pagehide'));dispatchEvent(new Event('pageshow'));});
 await page.waitForFunction(()=>document.querySelector('audio').getAttribute('src')?.endsWith('/old.mp3'));
 await page.locator('.ll-play').click();
 await page.locator('audio').evaluate(a=>{a.currentTime=37;a.dispatchEvent(new Event('error'));});
 current='new';await page.locator('.ll-play').click();
 await page.waitForFunction(()=>document.querySelector('audio').getAttribute('src')?.endsWith('/new.mp3'),null,{timeout:2000});
 await page.locator('audio').evaluate(a=>a.dispatchEvent(new Event('loadedmetadata')));
 assert.equal(await page.locator('audio').evaluate(a=>a.currentTime),0);
 assert.equal(await page.locator('audio').evaluate(a=>a.paused),false);
});

test('website subscription survives media origin changes and navigates without Save or synthesis',async t=>{
 const subscription='https://www.listenlater.net/publisher-podcasts/11111111-1111-1111-1111-111111111111';
 const {page,calls}=await setup(t,{podcast:{enabled:true,player_subscription_enabled:true,show_in_player:true,subscription_url:subscription}});
 const link=page.locator('.ll-podcast-subscribe');assert.equal(await link.isVisible(),true);
 await page.route('**/publisher-generic/status',route=>route.fulfill({contentType:'application/json',headers:{'Access-Control-Allow-Origin':'https://publisher.fixture.test'},body:JSON.stringify({state:'ready',audio_url:'https://media.fixture.test/media/a',save_available:true})}));
 await page.evaluate(()=>{HTMLMediaElement.prototype.load=function(){};dispatchEvent(new Event('pagehide'));dispatchEvent(new Event('pageshow'));});
 await page.waitForFunction(()=>document.querySelector('audio').getAttribute('src')==='https://media.fixture.test/media/a');
 assert.equal(await link.getAttribute('href'),subscription);assert.equal(await page.locator('.ll-save').isVisible(),true);
 const before=calls.length;await link.click();await page.waitForURL(subscription);assert.equal(calls.length,before);assert.equal(calls.some(c=>['play','save-intent'].includes(c.action)),false);
});
test('generic widget strips a legacy website subscription descriptor without changing personal saving',async t=>{
 const {page,calls}=await setup(t,{podcast:{enabled:true,show_in_player:true,subscription_url:'https://www.listenlater.net/publisher-podcasts/11111111-1111-1111-1111-111111111111'}});
 assert.equal(await page.locator('.ll-podcast-subscribe').count(),0);assert.equal(await page.locator('.ll-save').isVisible(),true);
 assert.equal(calls.some(c=>['play','save-intent'].includes(c.action)),false);
});

// Synthetic counterparts of the server extraction-quality corpus. Automatic
// placement chooses a region; selected placement uses its explicit mount. Check
// the actual bundled loader and live insertion point, not a substitute detector.
const storyTitle='An original synthetic article';
const storyParagraphs=[
 'The field team measured the river each morning and recorded the changing water level in a notebook for the next group of observers.',
 'After comparing the measurements, the researchers found that the upstream rain explained the small changes they had noticed throughout the week.',
 'Their final report describes the complete method so that another team can repeat these observations and compare the results in a different season.'
];
const prose=storyParagraphs.map(p=>`<p>${p}</p>`).join('');
const oldProse=storyParagraphs.join('<br><br>');
const legacy=body=>`<div id="story"><h1>${storyTitle}</h1>${body}</div>`;
const hiddenStory=`<article>${prose}</article>`;
const autoCases=[
 ['microformat body',`<div class="h-entry"><div id="story" class="e-content">${prose}</div></div>`],
 ['entryBody body',`<div class="entry"><div id="story" class="entryBody">${prose}</div></div>`],
 ['Substack body',`<article><div id="story" class="body markup">${prose}</div></article>`],
 ['marketing body',`<div id="story" class="marketing-blog-post-body">${prose}</div>`],
 ['article main before outer article',`<article><header>Outside body</header><main id="story">${prose}</main></article>`],
 ['matching permalink body',`<div class="entry"><div id="story" data-permalink-context="/article">${prose}</div></div>`],
 ['permalink uses raw path despite base',`<div class="entry"><div id="story" data-permalink-context="/a%2Fb">${prose}</div></div>`,{path:'/a%2Fb',head:'<base href="https://elsewhere.invalid/changed">'}],
 ['nested article classes retain outer prose',`<div id="story" class="entry-content"><p>${storyParagraphs[0]}</p><div class="post-content">${prose}</div><p>${storyParagraphs[2]}</p></div>`],
 ['nested article tags retain outer prose',`<article id="story"><p>${storyParagraphs[0]}</p><article>${prose}</article></article>`],
 ['heading anchored div',legacy(prose)],
 ['legacy line breaks',legacy(`<font>${oldProse}</font>`)],
 ['legacy table title image',`<table><tr><td><a href="/">Navigation</a></td><td id="story"><img alt="${storyTitle}"><font>${oldProse}</font></td></tr></table>`],
 ['body heading with image banner',`<img alt="Banner"><h1>${storyTitle}</h1>${prose}`,{bodySelector:'body'}],
 ['title suffix',legacy(prose),{title:'Independent Journal: '+storyTitle}],
 ['hidden heading junk ignored',`<div id="story"><h1>${storyTitle}<span hidden> hidden junk</span></h1>${prose}</div>`],
 ['adjacent navigation and footer ignored',legacy(prose)+`<nav>${storyParagraphs[0]}</nav><footer>${storyParagraphs[1]}</footer>`],
 ['metadata header links do not defeat main scoring',`<main id="story"><header><h1>Story heading</h1><time>Today</time><a rel="author" href="/author/test">${storyParagraphs[0]}</a><span>5 minute read</span></header>${prose}</main>`],
 ['hidden sibling does not create ambiguity',`<div aria-hidden=" TrUe ">${hiddenStory}</div><article id="story">${prose}</article>`],
 ['CSS hidden sibling does not create ambiguity',`<div class="invisible">${hiddenStory}</div><article id="story">${prose}</article>`,{head:'<style>.invisible {display:none}</style>'}],
];
const deniedCases=[
 ['permalink for another URL',`<div class="entry"><div data-permalink-context="/other">${prose}</div></div>`],
 ['permalink cannot follow a base URL',`<div class="entry"><div data-permalink-context="/changed">${prose}</div></div>`,{head:'<base href="https://elsewhere.invalid/changed">'}],
 ['sibling bodies inside a matching envelope',`<div class="entry-content"><div class="post-content">${prose}</div><div class="post-content">${prose}</div></div>`],
 ['semantic ambiguity cannot fall through to legacy',`<article>${prose}</article><article>${prose}</article>`+legacy(prose)],
 ['multiple legacy bodies',legacy(prose)+legacy(prose)],
 ['different page title',legacy(prose),{title:'An unrelated archive page'}],
 ['midarticle matching heading',`<div>${prose}<h1>${storyTitle}</h1>${prose}</div>`],
 ['hidden title cannot establish legacy body',`<div><h1><span hidden>${storyTitle}</span></h1>${prose}</div>`],
 ['hidden legacy body',`<div hidden>${legacy(prose)}</div>`],
 ['adjacent prose continuation',legacy(prose)+`<div>${storyParagraphs[2]}</div>`],
 ['adjacent raw prose introduction',storyParagraphs[0]+legacy(prose)],
 ['code does not establish prose',legacy(`<pre>${oldProse}</pre>`)],
 ['lists do not establish prose',legacy(`<ul>${storyParagraphs.map(p=>`<li>${p}</li>`).join('')}</ul>`)],
 ['tables do not establish prose',legacy(`<table><tr><td>${oldProse}</td></tr></table>`)],
 ['linked story headings identify an index',legacy(`<h2><a href="/first">First story</a></h2>${prose}<h2><a href="/second">Second story</a></h2>${prose}`)],
 ['interface buttons cannot qualify a body',`<article><button>${prose}</button></article>`],
 ['inline hidden prose cannot qualify a body',`<article><div style="display: /* hidden */ none !important">${prose}</div></article>`],
 ['heading-only subscription panel cannot qualify a body',`<article><section><h2>${storyParagraphs[0]}</h2><form data-members-form="subscribe"><input></form></section></article>`],
 ['missing manual selector cannot fall back',legacy(prose),{selector:'.missing'}],
];
for(const mode of ['selected','all_public']){
 for(const [name,content,options={}] of autoCases)test(`${mode==='selected'?'selected explicit placement':'automatic article detection'}: ${name}`,async t=>{
  const {bodySelector='#story',...overrides}=options;
  const {page,calls}=await setup(t,{mode,selector:'auto',mount:mode==='selected',title:storyTitle,content,...overrides});
  assert.equal(await page.locator('.ll-narration').count(),1);
  assert.equal(await page.locator((mode==='selected'?'[data-listenlater-player]':bodySelector)+' > .ll-narration:first-child').count(),1);
  for(const text of storyParagraphs)assert.ok((await page.locator('body').textContent()).includes(text),'original prose remains on the page');
  assert.deepEqual(calls.map(c=>c.action),['config','status']);
  assert.deepEqual(calls[1].body,{site_id:site,article_url:'https://publisher.fixture.test'+(overrides.path||'/article')});
 });
 for(const [name,content,options={}] of deniedCases)test(`${mode==='selected'?'selected placement defers article eligibility to the server':'automatic placement rejection'}: ${name}`,async t=>{
  const {page,calls}=await setup(t,{mode,selector:'auto',mount:mode==='selected',title:storyTitle,content,...options});
  assert.equal(await page.locator('.ll-narration').count(),mode==='selected'?1:0);
  assert.deepEqual(calls.map(c=>c.action),mode==='selected'?['config','status']:['config']);
 });
}

// A near-threshold body makes the site-specific cleanup observable: the exact
// signup panel can push it over 300 characters elsewhere, but not on Graham.
// Both origins are intercepted synthetic pages; no real site is contacted.
const shortProse='The team gathered at the river to study the water and record their observations each day.';
const signupBanner='<table><tr><td><b>Want to start a startup?</b> Get funded by <a href="http://ycombinator.com/apply.html">Y Combinator</a>.</td></tr></table>';
for(const mode of ['selected','all_public'])for(const [origin,head,accepted] of [
 ['https://paulgraham.com','',false],
 ['https://www.paulgraham.com','<base href="https://elsewhere.invalid/">',false],
 ['https://publisher.fixture.test','<base href="https://paulgraham.com/">',true],
 ['https://paulgraham.com.example.test','',true],
])test(`Graham cleanup uses actual host ${origin} (${mode})`,async t=>{
 const content=`<table><tr><td id="story"><img alt="${storyTitle}">${signupBanner}${Array(3).fill(shortProse).join('<br><br>')}</td></tr></table>`;
 const {page,calls}=await setup(t,{mode,selector:'auto',mount:mode==='selected',title:storyTitle,content,origin,head});
 assert.equal(await page.locator('.ll-narration').count(),mode==='selected'||accepted?1:0);
 assert.deepEqual(calls.map(c=>c.action),mode==='selected'||accepted?['config','status']:['config']);
 assert.ok((await page.locator('#story').textContent()).includes('Want to start a startup?'),'cleanup never edits visible author content');
});

test('accepted generic Play honors Retry-After and polls only status',async t=>{
 const {page,calls}=await setup(t,{onApi:(action,requests)=>{
  if(action==='play')return {status:202,headers:{'Retry-After':'2','Access-Control-Expose-Headers':'Retry-After'},body:{state:'preparing',save_available:true}};
  if(action==='status'&&requests.some(request=>request.action==='play'))return {status:200,body:{state:'idle',save_available:true}};
 }});
 await page.locator('.ll-play').click();
 await page.waitForTimeout(1350);
 assert.deepEqual(calls.map(call=>call.action),['config','status','play']);
 await page.waitForFunction(()=>document.querySelector('.ll-play').getAttribute('aria-label')==='Play article');
 assert.deepEqual(calls.map(call=>call.action),['config','status','play','status']);
});

test('installation diagnostic identifies a missing mount only on an explicitly opened diagnostic page',async t=>{
 const ordinary=await setup(t,{mount:false});
 assert.equal(await ordinary.page.locator('[data-listenlater-installation-report]').count(),0);
 const report=await setup(t,{mount:false,path:'/article#listenlater-diagnostics'});
 assert.match(await report.page.locator('[data-listenlater-installation-report]').innerText(),/requires a player marker/);
 assert.deepEqual(report.calls.map(call=>call.action),['config']);
 assert.equal(await report.page.locator('.ll-narration').count(),0);
});
