#!/usr/bin/env node
// V6 production bundle builder. Keep legacy filenames as canonical compatibility sources.
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import {fileURLToPath} from 'node:url';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const manifest=JSON.parse(fs.readFileSync(path.join(root,'config/v6-bundles.json'),'utf8'));
const check=process.argv.includes('--check');
const read=p=>fs.readFileSync(path.join(root,p),'utf8');
let errors=0;
for(const g of manifest){
 let text=`/* Generated V6 workspace core. Do not edit directly. Sources: ${g.sources.join(", ")} */\n`;
 for(const src of g.sources){
  if(path.dirname(src)!==path.dirname(g.output))throw Error('Relative resource paths must be preserved: '+src);
  const s=read(src);
  if(g.type==='css'&&/@(?:import|charset)\b/i.test(s))throw Error('Unsupported CSS directive: '+src);
  if(g.type==='js'){
   if(/document\.currentScript|import\.meta|sourceMappingURL/.test(s)||!s.trim().match(/^(?:\/\*[\s\S]*?\*\/\s*)?\(function/))throw Error('Script boundary dependency: '+src);
   new vm.Script(s,{filename:src});
  }
  text+=`\n/* Source: ${src} */\n${s}\n${g.type==='js'?';\n':''}`;
 }
 if(g.type==='js')new vm.Script(text,{filename:g.output});
 if(check){if(!fs.existsSync(path.join(root,g.output))||read(g.output)!==text){console.error('STALE '+g.output);errors++;}else console.log('PASS '+g.output);}
 else{fs.writeFileSync(path.join(root,g.output),text);console.log('BUILD '+g.output);}
}
const html=read('index.html');
for(const g of manifest){
 const count=html.split('"'+g.output+'?').length-1;
 if(count!==1){console.error('Bundle must be loaded once: '+g.output);errors++;}
 for(const src of g.sources){if(html.includes('"'+src+'?')){console.error('Duplicate original script/style loaded: '+src);errors++;}}
}
if(errors)process.exitCode=1;
