import {withGLState} from './gl-state.js';

const BRIDGE=Symbol.for('gandi.fx.draw.v1');
const replaceable=(object,key)=>{for(let at=object;at;at=Object.getPrototypeOf(at)){const d=Object.getOwnPropertyDescriptor(at,key);if(d)return 'value'in d?d.writable!==false:Boolean(d.set);}return Object.isExtensible(object);};
const addNativeDraw=(bridge,renderer)=>{
    bridge.interceptSupported??=true;
    bridge.drawOriginal||=((ids,mode,projection,opts)=>{
        // Also upgrades an existing bridge in place after a hot replacement.
        // Remove only our proxies temporarily; preserve all external wrappers.
        const saved=[];for(const id of ids){const draw=bridge.entries.get(id);if(draw){saved.push([id,draw]);bridge.entries.delete(id);}}
        try{return renderer._drawThese(ids,mode,projection,opts);}finally{for(const [id,draw]of saved)if(!bridge.entries.has(id))bridge.entries.set(id,draw);}
    });return bridge;
};

export function getDrawBridge(renderer){
    if(renderer[BRIDGE])return addNativeDraw(renderer[BRIDGE],renderer);
    const entries=new Map(),beforeDraw=new Set(),afterDraw=new Map(),layouts=new Set();
    const original=renderer._drawThese,originalDraw=renderer.draw;
    if(typeof originalDraw!=='function'||!replaceable(renderer,'draw'))throw new Error('宿主未提供可用的绘制调度入口');
    const bridge={entries,depth:0,beforeDraw,layoutSupported:false,interceptSupported:typeof original==='function'&&replaceable(renderer,'_drawThese'),
        register(id,draw){entries.set(id,draw);return ()=>{if(entries.get(id)===draw)entries.delete(id);};},
        before(callback){beforeDraw.add(callback);return ()=>beforeDraw.delete(callback);},
        after(callback,priority=0){afterDraw.set(callback,priority);return ()=>afterDraw.delete(callback);},
        layout(callback){layouts.add(callback);return ()=>layouts.delete(callback);}
    };
    // 「画完以后」按优先级排好的那一列：登记 / 撤销时作废，不在每帧里复制、排序一遍
    let afterOrder=null;
    const after=bridge.after;
    bridge.after=(callback,priority=0)=>{afterOrder=null;const off=after(callback,priority);return ()=>{afterOrder=null;return off();};};
    const afterList=()=>afterOrder||(afterOrder=[...afterDraw].sort((a,b)=>a[1]-b[1]).map(([callback])=>callback));
    renderer.draw=function(...args){
        for(const callback of beforeDraw)callback();bridge.depth++;
        const redraw=this.dirty||this.peDirty||this.layerManager?.needResort;
        try{const result=originalDraw.apply(this,args);if(redraw&&afterDraw.size){const list=afterList();for(let i=0;i<list.length;i++)list[i]();}return result;}finally{bridge.depth--;}
    };
    const manager=renderer.layerManager;
    if(manager&&typeof manager.getSortedDrawListAndUpdateSeparators==='function'&&typeof manager.refreshShaderSeparators==='function'&&replaceable(manager,'getSortedDrawListAndUpdateSeparators')&&replaceable(manager,'refreshShaderSeparators')){
        bridge.layoutSupported=true;
        const sorted=manager.getSortedDrawListAndUpdateSeparators,refresh=manager.refreshShaderSeparators;
        manager.getSortedDrawListAndUpdateSeparators=function(...args){const list=sorted.apply(this,args);for(const callback of layouts)callback(list);return list;};
        manager.refreshShaderSeparators=function(list,...args){const result=refresh.call(this,list,...args);for(const callback of layouts)callback(list);return result;};
    }
    if(bridge.interceptSupported)renderer._drawThese=function(drawables,mode,projection,opts={}){
        if(!entries.size)return original.call(this,drawables,mode,projection,opts);
        const start=Math.max(0,opts.startIndex??0),end=Math.min(drawables.length,opts.endIndex??drawables.length);
        // 每段一份选项：同一次调用里所有原生段共用一个副本、只改起止下标（下面的调用都是同步的、不留引用）
        let runOpts=null,customOpts=null;
        for(let cursor=start;cursor<end;){
            const custom=entries.has(drawables[cursor]),begin=cursor++;
            while(cursor<end&&entries.has(drawables[cursor])===custom)cursor++;
            if(!custom){
                if(begin===start&&cursor===end){original.call(this,drawables,mode,projection,opts);break;}
                runOpts||=Object.assign({},opts);runOpts.startIndex=begin;runOpts.endIndex=cursor;
                original.call(this,drawables,mode,projection,runOpts);continue;
            }
            // Unknown offscreen passes intentionally omit proxies.
            const pass=opts.fxPass||(bridge.depth&&mode==='default'&&drawables===this._drawList&&!opts.extraUniforms&&!opts.filter?'color':null);
            if(!pass)continue;
            this._doExitDrawRegion?.();
            withGLState(this._gl,scope=>{
                const options=customOpts||=Object.assign({},opts);options.fxGLState=scope;
                for(let i=begin;i<cursor;i++){
                    const id=drawables[i];if(opts.filter&&!opts.filter(id))continue;
                    if(!this._allDrawables[id]?.getVisible()&&!opts.ignoreVisibility)continue;
                    try{entries.get(id)?.(projection,pass,options);}finally{scope.restore();this._regionId=null;}
                }
            },opts.fxGLState);
        }
    };
    // Empty wrappers remain inert, allowing later extensions' wrappers to keep
    // their chain when either FX module is replaced or uninstalled.
    Object.defineProperty(renderer,BRIDGE,{value:bridge});return addNativeDraw(bridge,renderer);
}
