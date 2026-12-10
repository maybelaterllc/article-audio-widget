import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
class Element {
 constructor(){this.children=[];this.dataset={};this.classList={add(){}};this.attributes={};}
 append(el){this.children.push(el);} replaceChildren(){this.children=[];}
 setAttribute(k,v){this.attributes[k]=v;} addEventListener(){}
}
const root=new Element();root.dataset={postId:'1087',endpoint:'/api/',user:'1',nonce:'fixture'};
const calls=[];
vm.runInNewContext(readFileSync('publisher/wordpress/listen-later-publisher/publisher-editorial.js','utf8'),{
 URL,WeakSet,location:{href:'https://fixture.test/',origin:'https://fixture.test'},
 document:{readyState:'complete',documentElement:{},addEventListener(){},querySelectorAll:()=>[root],createElement:()=>new Element()},
 MutationObserver:class{observe(){}},sessionStorage:{getItem:()=>null},
 fetch:async(url,options)=>{calls.push({url:String(url),body:JSON.parse(options.body)});return {ok:false,json:async()=>({code:'article_too_long'})};}
});
await new Promise(resolve=>setImmediate(resolve));
const all=el=>[el,...el.children.flatMap(all)];
assert.match(all(root).find(x=>x.attributes.role==='status').textContent,/exceeds the configured narration character limit/);
assert.equal(all(root).find(x=>x.textContent==='Review regeneration').disabled,true);
assert.deepEqual(calls,[{url:'https://fixture.test/api/status',body:{post_id:1087}}]);
console.log('PASS length error explains the cap, disables generation and sends status only');
