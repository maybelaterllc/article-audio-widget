import {readFile} from 'node:fs/promises';
import {chromium} from 'playwright';
export {chromium};
export const script=await readFile(new URL('../../dist-fixtures/player.js',import.meta.url),'utf8');
const logoData=(await readFile(new URL('../../src/providers/listen-later/assets/listen-later-mark.png',import.meta.url))).toString('base64');
const footer=await readFile(new URL('../../src/providers/listen-later/footer.html',import.meta.url),'utf8');
const playerMarkup=(await readFile(new URL('../../src/embed/player.html',import.meta.url),'utf8')).replace('PLAYER_FOOTER\n',footer).replace('LOGO_DATA','data:image/png;base64,'+logoData);
export const markup=(id=1)=>`<section class="ll-narration" data-ll-player data-status="https://fixture.test/posts/${id}/status" data-play="https://fixture.test/posts/${id}/play" data-save="https://fixture.test/posts/${id}/save-intent" data-service-origin="https://fixture.test">${playerMarkup}</section>`;
export const ready=(id='first')=>({state:'ready',save_available:true,audio_url:`https://fixture.test/media/${id}.mp3`,duration:120});
export async function setup(browser,{count=1,returning=false,confirmed=false,receipt=false,legacy=false}={}){
 const context=await browser.newContext();const page=await context.newPage();const navigations=[];
 await context.route('https://fixture.test/**',route=>route.fulfill({status:200,contentType:'text/html',body:'<!doctype html><title>Fixture navigation</title>'}));
 page.on('request',r=>{if(r.isNavigationRequest())navigations.push(r.url());});
 if(returning||confirmed||receipt){await page.goto('https://fixture.test/article');navigations.length=0;}
 await page.clock.install();await page.clock.pauseAt(new Date());
 await page.setContent('<!doctype html><title>Player DOM fixture</title>'+Array.from({length:count},(_,i)=>markup(i+1)).join(''));
 if(legacy)await page.evaluate(()=>document.querySelectorAll('.ll-custom-controls').forEach(controls=>{controls.before(controls.querySelector('label'));controls.remove();}));
 await page.evaluate(()=>{
  window.requests=[];window.playCalls=0;window.rejectPlay=false;window.holdPlay=false;window.playResolvers=[];
  window.fetch=(url,options={})=>new Promise((resolve,reject)=>requests.push({url,options,resolve,reject}));
  window.respond=async(index,data,code=200)=>{requests[index].resolve({ok:code>=200&&code<300,status:code,json:async()=>data});await Promise.resolve();};
  const proto=HTMLMediaElement.prototype;
  Object.defineProperty(proto,'paused',{get(){return this._paused!==false;}});Object.defineProperty(proto,'ended',{get(){return !!this._ended;}});
  proto.play=function(){playCalls++;if(rejectPlay)return Promise.reject(new DOMException('User gesture needed','NotAllowedError'));this._paused=false;this._ended=false;this.dispatchEvent(new Event('play'));return holdPlay?new Promise(r=>playResolvers.push(r)):Promise.resolve();};
  proto.pause=function(){if(this._paused===false){this._paused=true;this.dispatchEvent(new Event('pause'));}};
  proto.load=function(){};
 });
 if(returning||confirmed)await page.evaluate(({returning,confirmed})=>{if(returning)localStorage.setItem('ll.publisher-listener','1');if(confirmed)localStorage.setItem('ll.publisher-confirmed-return','1');},{returning,confirmed});
 if(receipt)await page.evaluate(valid=>{document.body.style.minHeight='3000px';const channel='a'.repeat(32);sessionStorage.setItem('ll.publisher-return',JSON.stringify({channel:valid==='invalid'?'b'.repeat(32):channel,url:location.href+'#reading',save:'https://fixture.test/posts/1/save-intent',expires:Date.now()+600000,scroll:120,settings:'https://fixture.test/publisher-save.html?connect=1'}));history.replaceState(null,'','#ll_saved='+channel);},receipt);
 await page.addScriptTag({content:script});
 return {page,navigations,close:()=>context.close(),respond:(n,data,code)=>page.evaluate(([n,d,c])=>respond(n,d,c),[n,data,code??200]),click:()=>page.locator('.ll-play').first().evaluate(e=>e.click()),tick:ms=>page.clock.runFor(ms),state:()=>page.evaluate(()=>({requests:requests.map(r=>({url:r.url,method:r.options.method||'GET',aborted:r.options.signal?.aborted})),plays:playCalls,src:document.querySelector('audio')?.getAttribute('src'),paused:document.querySelector('audio')?.paused,label:document.querySelector('.ll-play')?.getAttribute('aria-label'),disabled:document.querySelector('.ll-play')?.disabled,text:document.querySelector('[data-status-text]')?.textContent,saveHidden:document.querySelector('.ll-save')?.hidden,saveText:document.querySelector('.ll-save')?.textContent,transportHidden:document.querySelector('.ll-transport')?.hidden}))};
}
