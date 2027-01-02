
// SPDX-License-Identifier: MIT
/*
 * GANDI-957：拖动代码框时用滚轮 / Shift + 滚轮滚动工作区，代码框及其内部积木应像拖动
 * 积木时一样继续留在鼠标上，松手后落在滚动后的工作区位置。
 *
 * 需要正在运行的编辑器开发服务器（GANDI_URL，默认 http://127.0.0.1:5173/）：
 *   node tests/e2e/frame-drag-wheel.mjs
 */
import {boot, launch, sleep} from './lib.mjs';
const {page, browser} = await launch({width:1600,height:1000});
let failures=0;
const near=(a,b,t=1.5)=>Math.abs(a-b)<=t;
function check(name, ok, detail){ if(!ok) failures++; console.log((ok?'ok   ':'FAIL ')+name+(detail!==undefined?'  '+JSON.stringify(detail):'')); }
try {
 await page.evaluateOnNewDocument(() => {
   localStorage.setItem('gandi3.tourSeen','1');
   localStorage.setItem('gandi3.settings',JSON.stringify({version:2,locale:'zh-cn',minimap:false}));
 });
 await boot(page); await sleep(1000);

 async function setup(){
   await page.evaluate(()=>{
     const ws=window.Blockly.getMainWorkspace(); window.testWs=ws;
     window.Blockly.pickBlocks([],ws);
     ws.clear(); ws.undoStack_=[]; ws.redoStack_=[];
     const mk=(id,type,x,y)=>{const b=ws.newBlock(type,id); b.initSvg(); b.render(); b.moveBy(x,y); return b;};
     mk('top','event_whenflagclicked',220,220);
     const w=mk('w','control_wait',0,0); ws.getBlockById('top').nextConnection.connect(w.previousConnection);
     mk('loose','motion_movesteps',650,560);
     ws.createFrame({id:'A',title:'A',color:'255, 140, 0',x:150,y:150,width:420,height:330,blocks:['top']});
   });
   await page.mouse.move(1550,980); await sleep(300);
   await page.keyboard.press('Escape'); await sleep(200);
   // A frame is only dragged once it is selected: double-click its blank area.
   const blank=await page.evaluate(()=>{const f=window.testWs.getTopFrames()[0];const r=f.svgRect_.getBoundingClientRect();return {x:r.right-40,y:r.bottom-40};});
   await page.mouse.click(blank.x,blank.y,{count:2}); await sleep(300);
   await page.mouse.move(1550,980); await sleep(200);
 }
 const snap=()=>page.evaluate(()=>{
   const ws=window.testWs, f=ws.getFrameById?ws.getFrameById('A'):ws.getTopFrames().find(x=>x.id==='A');
   const r=el=>{const q=el.getBoundingClientRect();return [q.left,q.top];};
   const g=ws.currentGesture_;
   return {frame:f?f.getFrameGroupRelativeXY():null, frameScreen:f?r(f.frameGroup_):null,
     top:ws.getBlockById('top')?.getRelativeToSurfaceXY(), topScreen:ws.getBlockById('top')?r(ws.getBlockById('top').getSvgRoot()):null,
     loose:ws.getBlockById('loose')?.getRelativeToSurfaceXY(), looseScreen:ws.getBlockById('loose')?r(ws.getBlockById('loose').getSvgRoot()):null,
     scroll:[ws.scrollX,ws.scrollY], scale:ws.scale,
     gesture:g?{frame:!!g.isDraggingFrame_,block:!!g.isDraggingBlock_}:null,
     member:ws.getBlockById('top')?.frame_?.id||null};
 });
 const frameGrab=()=>page.evaluate(()=>{
   const ws=window.testWs; const f=ws.getTopFrames().find(x=>x.id==='A');
   const t=f.frameGroup_.querySelector('.blocklyFrameTitleWrapper').getBoundingClientRect();
   const fo=f.frameGroup_.querySelector('.blocklyFrameForeignObject').getBoundingClientRect(); return {x:fo.right-30, y:fo.top+fo.height/2};
 });
 const blockGrab=id=>page.evaluate(id=>{
   const b=window.testWs.getBlockById(id); const q=(b.svgPath_||b.getSvgRoot()).getBoundingClientRect();
   return {x:q.left+Math.min(20,q.width/3), y:q.top+q.height/2};
 },id);

 async function wheel(dx,dy,shift=false){
   if(shift) await page.keyboard.down('Shift');
   await page.mouse.wheel({deltaX:dx,deltaY:dy});
   if(shift) await page.keyboard.up('Shift');
   await sleep(250);
 }

 async function scenario(name, kind, wheels){
   await setup();
   const s0=await snap();
   const p = kind==='frame' ? await frameGrab() : await blockGrab(kind);
   await page.mouse.move(p.x,p.y); await page.mouse.down(); await sleep(60);
   await page.mouse.move(p.x+60,p.y+40,{steps:6}); await sleep(150);
   const s1=await snap();
   const key = kind==='frame'?'frameScreen':'looseScreen';
   const keyW = kind==='frame'?'frame':'loose';
   // pointer offset from the dragged item's screen position
   const off1=[p.x+60-s1[key][0], p.y+40-s1[key][1]];
   const log=[{step:'drag', s:s1, off:off1}];
   let px=p.x+60, py=p.y+40;
   for(const [dx,dy,shift] of wheels){
     await wheel(dx,dy,shift);
     const s=await snap();
     log.push({step:'wheel '+dx+','+dy+(shift?' shift':''), s, off:[px-s[key][0], py-s[key][1]]});
   }
   px+=30; py+=20;
   await page.mouse.move(px,py,{steps:4}); await sleep(150);
   const s2=await snap();
   log.push({step:'move', s:s2, off:[px-s2[key][0], py-s2[key][1]]});
   await page.mouse.up(); await sleep(400);
   const s3=await snap();
   log.push({step:'drop', s:s3});
   if(process.env.VERBOSE) for(const l of log) console.log('  ',name,l.step,JSON.stringify({k:l.s[keyW],screen:l.s[key],top:l.s.top,scroll:l.s.scroll,gesture:l.s.gesture,off:l.off}));
   // During drag the gesture must stay alive through wheels
   for(const l of log.slice(1,-1)) check(name+': gesture alive after '+l.step, !!l.s.gesture && (kind==='frame'?l.s.gesture.frame:l.s.gesture.block), l.s.gesture);
   // The item stays under the pointer (same offset) after each wheel and after moving
   for(const l of log.slice(1,-1)) check(name+': stays under cursor after '+l.step, near(l.off[0],off1[0],2)&&near(l.off[1],off1[1],2), {off:l.off,off1});
   check(name+': workspace actually scrolled', !near(s2.scroll[0],s0.scroll[0],1)||!near(s2.scroll[1],s0.scroll[1],1), {before:s0.scroll,after:s2.scroll});
   // Drop keeps the position shown during drag (screen position; the frame's
   // workspace coordinates are only written back when the drag ends).
   check(name+': drop keeps dragged position', near(s3[key][0],s2[key][0])&&near(s3[key][1],s2[key][1]), {drag:s2[key],drop:s3[key]});
   if(kind==='frame'){
     // member block keeps its offset inside the frame
     const d0=[s0.top.x-s0.frame.x, s0.top.y-s0.frame.y], d3=[s3.top.x-s3.frame.x, s3.top.y-s3.frame.y];
     check(name+': member block moved with frame', near(d0[0],d3[0])&&near(d0[1],d3[1]) && !near(s3.top.x,s0.top.x,1), {d0,d3,top0:s0.top,top3:s3.top});
     check(name+': member still belongs to frame', s3.member==='A', s3.member);
     // member block screen offset from the frame stays constant through the drag
     const m0=[s1.topScreen[0]-s1.frameScreen[0], s1.topScreen[1]-s1.frameScreen[1]];
     for(const l of log.slice(1,-1)){const m=[l.s.topScreen[0]-l.s.frameScreen[0], l.s.topScreen[1]-l.s.frameScreen[1]];
       check(name+': member block rides with frame after '+l.step, near(m[0],m0[0],2)&&near(m[1],m0[1],2), {m,m0});}
     // expected: frame moved by pointer travel + scroll travel (in workspace units)
     const scrollDx=(s3.scroll[0]-s0.scroll[0])/s0.scale, scrollDy=(s3.scroll[1]-s0.scroll[1])/s0.scale;
     const exp={x:s0.frame.x+(px-p.x)/s0.scale - scrollDx, y:s0.frame.y+(py-p.y)/s0.scale - scrollDy};
     check(name+': frame lands at scrolled workspace position', near(s3.frame.x,exp.x,2)&&near(s3.frame.y,exp.y,2), {got:s3.frame,exp,start:s0.frame});
   } else {
     const scrollDx=(s3.scroll[0]-s0.scroll[0])/s0.scale, scrollDy=(s3.scroll[1]-s0.scroll[1])/s0.scale;
     const exp={x:s0.loose.x+(px-p.x)/s0.scale - scrollDx, y:s0.loose.y+(py-p.y)/s0.scale - scrollDy};
     check(name+': block lands at scrolled workspace position', near(s3.loose.x,exp.x,2)&&near(s3.loose.y,exp.y,2), {got:s3.loose,exp,start:s0.loose});
   }
   // undo restores start
   await page.evaluate(()=>{const ws=window.testWs; ws.undo(false);}); await sleep(300);
   const s4=await snap();
   const u = kind==='frame' ? (near(s4.frame.x,s0.frame.x)&&near(s4.frame.y,s0.frame.y)&&near(s4.top.x,s0.top.x)&&near(s4.top.y,s0.top.y)) : (near(s4.loose.x,s0.loose.x)&&near(s4.loose.y,s0.loose.y));
   check(name+': undo restores original position', u, {start:kind==='frame'?[s0.frame,s0.top]:s0.loose, undone:kind==='frame'?[s4.frame,s4.top]:s4.loose});
    }

 await scenario('block-wheel','loose',[[0,-200]]);
 await scenario('block-shift-wheel','loose',[[0,-200,true]]);
 await scenario('frame-wheel','frame',[[0,-200]]);
 await scenario('frame-shift-wheel','frame',[[0,-200,true]]);
 await scenario('frame-wheel-twice','frame',[[0,-150],[-120,0]]);
 await scenario('frame-wheel-opposite','frame',[[0,-200],[0,120]]);
 console.log('browser errors', page.errs); if(page.errs.length) failures++;
} catch(e){ failures++; console.log('ERROR', e.stack); }
finally { await browser.close(); }
console.log('failures', failures);
process.exitCode = failures?1:0;
