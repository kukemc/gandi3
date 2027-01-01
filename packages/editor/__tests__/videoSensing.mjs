// Browser camera boundaries are mocked; the VM, video sensing extension and motion detector are real.
// node --test packages/editor/__tests__/videoSensing.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import {build} from 'esbuild';

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const vmRoot=path.resolve(root,'../vm');
const require=createRequire(import.meta.url);
const makeVM=require(path.join(vmRoot,'test/fixtures/make-test-vm.js'));
const {PNG}=createRequire(path.join(vmRoot,'package.json'))('pngjs');
const built=await build({entryPoints:[path.join(root,'src/vm/videoProvider.ts')],bundle:true,platform:'node',format:'esm',write:false,logLevel:'silent'});
const {BrowserVideoProvider,installVideoProvider}=await import('data:text/javascript;base64,'+Buffer.from(built.outputFiles[0].text).toString('base64'));
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const settle=()=>sleep(0);
const images=['center','left-5','left-10','down-10'].map(name=>PNG.sync.read(fs.readFileSync(path.join(vmRoot,'test/unit/extension_video_sensing_'+name+'.png'))));

class TestImageData {
    constructor(data,width,height) {
        if(typeof data==='number') {
            this.width=data;this.height=width;
            this.data=new Uint8ClampedArray(data*width*4);
        } else {
            this.data=data;this.width=width;this.height=height;
        }
    }
}

function environment() {
    const names=['navigator','document','window','ImageData'];
    const saved=new Map(names.map(n=>[n,Object.getOwnPropertyDescriptor(globalThis,n)]));
    const env={calls:[],streams:[],mode:'grant',pending:[],frame:null};
    const createStream=()=>{
        const t={readyState:'live',listeners:{},addEventListener(name,fn){this.listeners[name]=fn;},stop(){this.readyState='ended';}};
        const stream={getTracks:()=>[t],getVideoTracks:()=>[t],track:t};
        env.streams.push(stream);
        return stream;
    };
    const navigator={mediaDevices:{getUserMedia(constraints){
        env.calls.push(constraints);
        if(env.mode==='deny') return Promise.reject(Object.assign(new Error('denied'),{name:'NotAllowedError'}));
        if(env.mode==='defer') return new Promise(resolve=>env.pending.push(()=>resolve(createStream())));
        return Promise.resolve(createStream());
    }}};
    const document={createElement(type){
        if(type==='video') return {
            muted:false,playsInline:false,autoplay:false,srcObject:null,
            readyState:4,videoWidth:480,videoHeight:360,
            play(){this.paused=false;return Promise.resolve();},
            pause(){this.paused=true;}
        };
        assert.equal(type,'canvas');
        const canvas={width:0,height:0};
        let mirrored=false;
        let drawnMirrored=false;
        const context={
            setTransform(a){mirrored=a<0;},
            clearRect(){},
            drawImage(){drawnMirrored=mirrored;},
            getImageData(x,y,width,height){
                const data=new Uint8ClampedArray(width*height*4);
                for(let row=0;row<height;row++) for(let col=0;col<width;col++) {
                    const source=drawnMirrored?width-1-col:col;
                    const i=(row*width+col)*4;
                    if(env.frame) {
                        const p=env.frame.data;
                        const j=(Math.floor(row*env.frame.height/height)*env.frame.width+Math.floor(source*env.frame.width/width))*4;
                        data[i]=p[j];data[i+1]=p[j+1];data[i+2]=p[j+2];
                    } else {
                        data[i]=source<width/2?255:0;
                        data[i+2]=source<width/2?0:255;
                    }
                    data[i+3]=255;
                }
                return new TestImageData(data,width,height);
            }
        };
        canvas.getContext=()=>context;
        return canvas;
    }};
    for(const [name,value] of Object.entries({navigator,document,window:new EventTarget(),ImageData:TestImageData})) {
        Object.defineProperty(globalThis,name,{value,configurable:true,writable:true});
    }
    env.restore=()=>{
        for(const [name,descriptor] of saved) {
            if(descriptor) Object.defineProperty(globalThis,name,descriptor);
            else delete globalThis[name];
        }
    };
    return env;
}

function fakeRenderer() {
    let next=0;
    const renderer={
        skins:new Map(),drawables:new Map(),_allDrawables:{},
        edges:{left:-320,right:320,top:180,bottom:-180},
        getNativeSize(){return [this.edges.right-this.edges.left,this.edges.top-this.edges.bottom];},
        setLayerGroupOrdering(){},
        createBitmapSkin(image){const id=next++;this.skins.set(id,image);return id;},
        updateBitmapSkin(id,image){if(this.skins.has(id))this.skins.set(id,image);},
        destroySkin(id){this.skins.delete(id);},
        createDrawable(layer){const id=next++;this.drawables.set(id,{layer,visible:true});return id;},
        destroyDrawable(id){this.drawables.delete(id);},
        updateDrawableSkinId(id,skin){if(this.drawables.has(id))this.drawables.get(id).skin=skin;},
        updateDrawableEffect(id,name,value){if(this.drawables.has(id))this.drawables.get(id)[name]=value;},
        updateDrawableVisible(id,value){if(this.drawables.has(id))this.drawables.get(id).visible=value;},
        updateDrawableScale(id,value){if(this.drawables.has(id))this.drawables.get(id).scale=value;},
        updateDrawablePosition(id,value){if(this.drawables.has(id))this.drawables.get(id).position=value;}
    };
    // Costumes and sprites use the same renderer; only video resources need to be recorded.
    return new Proxy(renderer,{
        get(target,prop,receiver) {
            if(prop in target || typeof prop==='symbol' || prop==='then') return Reflect.get(target,prop,receiver);
            return ()=>-1;
        }
    });
}

function trackDestruction(renderer) {
    const destroyed={skins:[],drawables:[]};
    const skin=renderer.destroySkin,drawable=renderer.destroyDrawable;
    renderer.destroySkin=function(id){destroyed.skins.push(id);return skin.call(this,id);};
    renderer.destroyDrawable=function(id){destroyed.drawables.push(id);return drawable.call(this,id);};
    return destroyed;
}

async function fixture(t) {
    const env=environment();
    const vm=makeVM();
    vm.runtime.setMaxListeners(100);
    const renderer=fakeRenderer();
    vm.runtime.renderer=renderer;
    vm.runtime.requestRedraw=()=>{};
    const errors=[];
    const installation=installVideoProvider(vm,error=>errors.push(error));
    t.after(()=>{
        for(const instance of Object.values(vm.runtime.extensionInstances||{})) instance?._stopLoop?.();
        installation.dispose();
        clearInterval(vm.runtime._steppingInterval);
        vm.quit();
        env.restore();
    });
    await vm.loadProject(fs.readFileSync(path.join(vmRoot,'test/fixtures/default.sb3')));
    const empty=vm.toJSON();
    return {env,vm,renderer,errors,installation,empty,video:vm.runtime.ioDevices.video,
        async add(){await vm.extensionManager.loadExtensionURL('videoSensing');await settle();await settle();return vm.runtime.extensionInstances.videoSensing;},
        project(state,transparency=30){
            const j=JSON.parse(empty);
            const sprite=j.targets.find(target=>!target.isStage);
            sprite.blocks={b1:{opcode:'videoSensing_videoToggle',next:null,parent:null,inputs:{},fields:{VIDEO_STATE:[state,null]},shadow:false,topLevel:true,x:0,y:0}};
            const stage=j.targets.find(target=>target.isStage);
            stage.videoState=state;stage.videoTransparency=transparency;
            j.extensions=['videoSensing'];
            return JSON.stringify(j);
        }
    };
}

const live=env=>env.streams.filter(s=>s.track.readyState==='live').length;

test('camera is requested only when video is enabled; preview follows transparency and mirroring',async t=>{
    const f=await fixture(t);
    assert.equal(f.env.calls.length,0);
    const ext=await f.add();
    assert.equal(f.env.calls.length,1);
    assert.equal(f.env.calls[0].audio,false);
    assert(f.env.calls[0].video);
    assert.equal(f.video.videoReady,true);

    const drawable=f.renderer.drawables.get(f.video._drawable);
    assert.equal(drawable.layer,'video');
    assert.equal(drawable.visible,true);
    assert.equal(drawable.ghost,50);
    assert.deepEqual(drawable.scale,[640/480*100,100]);
    assert.deepEqual(drawable.position,[0,0]);
    let skin=f.renderer.skins.get(f.video._skinId);
    assert.deepEqual(Array.from(skin.data.slice(0,4)),[0,0,255,255]);

    ext.videoToggle({VIDEO_STATE:'on-flipped'});
    await sleep(80);
    skin=f.renderer.skins.get(f.video._skinId);
    assert.deepEqual(Array.from(skin.data.slice(0,4)),[255,0,0,255]);
    assert.equal(f.env.calls.length,1,'changing direction reuses the camera');

    ext.setVideoTransparency({TRANSPARENCY:25});
    assert.equal(drawable.ghost,25);
    ext.setVideoTransparency({TRANSPARENCY:100});
    assert.equal(drawable.ghost,100);
    assert(f.video.getFrame({format:'image-data'}),'transparent preview still supplies frames for sensing');
    f.video.postData({forceTransparentPreview:true});
    ext.setVideoTransparency({TRANSPARENCY:0});
    assert.equal(drawable.ghost,100);
    f.video.postData({forceTransparentPreview:false});
    assert.equal(drawable.ghost,0);

    f.renderer.edges={left:-240,right:240,top:180,bottom:-180};
    await sleep(80);
    assert.deepEqual(drawable.scale,[100,100]);

    const canvas=f.video.getFrame({format:'canvas',dimensions:[20,10],mirror:false,cacheTimeout:0});
    assert.equal(canvas.width,20);assert.equal(canvas.height,10);
    const first=f.video.getFrame({format:'image-data',cacheTimeout:10000});
    const second=f.video.getFrame({format:'image-data',cacheTimeout:10000});
    assert.equal(first,second);

    ext.videoToggle({VIDEO_STATE:'off'});
    assert.equal(live(f.env),0);
    assert.equal(drawable.visible,false);
    assert.equal(f.video.getFrame({format:'image-data'}),null);
    assert.equal(f.video._renderPreviewFrame,null);
    assert(f.renderer.skins.get(f.video._skinId).data.every(v=>v===0));
    assert.equal(canvas.width,0);
});

test('video sensing blocks sample camera frames and detect motion even when the preview is transparent',async t=>{
    const f=await fixture(t);
    f.env.frame=images[0];
    const ext=await f.add();
    ext.setVideoTransparency({TRANSPARENCY:100});
    const points=[];
    const sprite=f.vm.runtime.targets.find(target=>!target.isStage);
    sprite.drawableID=999;
    f.renderer._allDrawables[999]={
        updateCPURenderAttributes(){},
        getFastBounds:()=>({left:-320,right:320,top:180,bottom:-180}),
        isTouching(position){points.push(position[0]);return true;}
    };
    let motion=0,local=0;
    const realNow=Date.now;
    let now=realNow();
    Date.now=()=>now;
    try {
        for(const image of [images[0],images[1],images[0],images[2],images[0],images[3]]) {
            f.env.frame=image;
            now+=100;
            ext._stopLoop();
            ext._loop();
            ext._stopLoop();
            motion=Math.max(motion,ext.videoOn({SUBJECT:'Stage',ATTRIBUTE:'motion'}));
            local=Math.max(local,ext.videoOn({SUBJECT:'this sprite',ATTRIBUTE:'motion'},{target:sprite}));
        }
    } finally {
        Date.now=realNow;
    }
    assert(motion>0,'stage motion was '+motion);
    assert(local>0,'sprite motion was '+local);
    assert(points.length>0);
    assert(points.some(x=>x<-300),'local sensing covers the left edge of a wide stage');
    assert(points.some(x=>x>300),'local sensing covers the right edge of a wide stage');
    assert.equal(ext.whenMotionGreaterThan({REFERENCE:-1},{target:sprite}),true);

    ext.videoToggle({VIDEO_STATE:'off'});
    await sleep(80);
    assert.equal(ext.videoOn({SUBJECT:'Stage',ATTRIBUTE:'motion'}),-1);
});

test('stopping releases the camera and green flag restores the saved video state',async t=>{
    const f=await fixture(t);
    const ext=await f.add();
    ext.videoToggle({VIDEO_STATE:'on-flipped'});await settle();
    f.vm.greenFlag();await settle();
    assert.equal(f.env.calls.length,1,'restarting a running project keeps its camera');
    f.vm.stopAll();
    f.installation.suspend();
    assert.equal(live(f.env),0);
    f.vm.greenFlag();await settle();await settle();
    assert.equal(f.env.calls.length,2);
    assert.equal(live(f.env),1);
    assert.equal(f.video.mirror,false);

    ext.videoToggle({VIDEO_STATE:'off'});
    f.installation.suspend();
    f.vm.greenFlag();await settle();
    assert.equal(live(f.env),0,'a camera turned off by a block stays off');
});

test('restoring a cached page reopens only a camera that pagehide released',async t=>{
    const f=await fixture(t);
    const ext=await f.add();
    ext.videoToggle({VIDEO_STATE:'on-flipped'});await settle();

    const hideAndShow=async()=>{
        window.dispatchEvent(Object.assign(new Event('pagehide'),{persisted:true}));
        assert.equal(live(f.env),0);
        window.dispatchEvent(Object.assign(new Event('pageshow'),{persisted:true}));
        await settle();await settle();
    };

    await hideAndShow();
    assert.equal(f.env.calls.length,2);
    assert.equal(live(f.env),1,'returning to the page restores a camera released by pagehide');
    assert.equal(f.video.mirror,false);

    f.vm.stopAll();
    f.installation.suspend();
    assert.equal(live(f.env),0);
    await hideAndShow();
    assert.equal(f.env.calls.length,2,'returning to the page does not reopen a stopped camera');
    assert.equal(live(f.env),0);
    assert.equal(f.video.videoReady,false);

    f.vm.greenFlag();await settle();await settle();
    assert.equal(f.env.calls.length,3);
    assert.equal(live(f.env),1,'green flag still restores the camera after Stop');

    window.dispatchEvent(Object.assign(new Event('pagehide'),{persisted:true}));
    await f.vm.loadProject(f.empty);
    await f.add();
    f.vm.runtime.extensionInstances.videoSensing.videoToggle({VIDEO_STATE:'off'});
    const calls=f.env.calls.length;
    window.dispatchEvent(Object.assign(new Event('pageshow'),{persisted:true}));
    await settle();await settle();
    assert.equal(f.env.calls.length,calls);
    assert.equal(live(f.env),0);
});

test('restoring a cached page reopens a camera that was turned on directly after Stop',async t=>{
    const f=await fixture(t);
    const ext=await f.add();
    f.vm.stopAll();
    f.installation.suspend();
    assert.equal(live(f.env),0);

    ext.videoToggle({VIDEO_STATE:'on-flipped'});await settle();await settle();
    assert.equal(live(f.env),1);
    assert.equal(f.env.calls.length,2);

    window.dispatchEvent(Object.assign(new Event('pagehide'),{persisted:true}));
    assert.equal(live(f.env),0);
    window.dispatchEvent(Object.assign(new Event('pageshow'),{persisted:true}));
    await settle();await settle();
    assert.equal(live(f.env),1,'the camera active before pagehide is restored');
    assert.equal(f.video.videoReady,true);
    assert.equal(f.video.mirror,false);
    assert.equal(f.env.calls.length,3);

    f.vm.stopAll();
    f.installation.suspend();
    window.dispatchEvent(Object.assign(new Event('pagehide'),{persisted:true}));
    window.dispatchEvent(Object.assign(new Event('pageshow'),{persisted:true}));
    await settle();await settle();
    assert.equal(live(f.env),0,'stopping again keeps the camera off');
    assert.equal(f.env.calls.length,3);
});

test('a failed camera enable after Stop preserves restoration on the next green flag',async t=>{
    const f=await fixture(t);
    await f.add();
    f.vm.stopAll();
    f.installation.suspend();
    assert.equal(live(f.env),0);

    f.env.mode='deny';
    assert.equal(await f.installation.provider.enableVideo(),false);
    assert.equal(f.errors.length,1);
    assert.equal(live(f.env),0);

    window.dispatchEvent(Object.assign(new Event('pagehide'),{persisted:true}));
    window.dispatchEvent(Object.assign(new Event('pageshow'),{persisted:true}));
    await settle();await settle();
    assert.equal(live(f.env),0,'returning to the page still keeps the stopped camera off');
    assert.equal(f.env.calls.length,2);

    f.env.mode='grant';
    f.vm.greenFlag();await settle();await settle();
    assert.equal(f.env.calls.length,3,'green flag retries the camera');
    assert.equal(live(f.env),1);
    assert.equal(f.video.videoReady,true);
});

test('unloading a project releases camera and renderer resources; saved projects restore their state',async t=>{
    const f=await fixture(t);
    const old=await f.add();
    const skin=f.video._skinId,drawable=f.video._drawable;
    assert.notEqual(skin,-1);
    assert.notEqual(drawable,-1);
    const destroyed=trackDestruction(f.renderer);
    await f.vm.loadProject(f.empty);await settle();
    assert.equal(live(f.env),0);
    assert(destroyed.skins.includes(skin));
    assert(destroyed.drawables.includes(drawable));
    assert(![...f.renderer.drawables.values()].some(d=>d.layer==='video'));
    assert.equal(f.video._skinId,-1);
    assert.equal(f.video._drawable,-1);
    assert.equal(old._disposed,true);
    assert.equal(f.env.calls.length,1,'unloading into a project without video does not reopen the camera');

    await f.vm.loadProject(f.project('off'));await settle();
    assert(f.vm.extensionManager.isExtensionLoaded('videoSensing'));
    assert.equal(f.env.calls.length,1,'a project saved with video off does not request permission');

    await f.vm.loadProject(f.project('on-flipped',35));await settle();await settle();
    assert.equal(f.env.calls.length,2);
    assert.equal(live(f.env),1);
    assert.equal(f.video.mirror,false);
    assert.equal(f.renderer.drawables.get(f.video._drawable).ghost,35);

    await f.vm.loadProject(f.empty);
    await f.add();
    assert.equal(live(f.env),1);
    const lastSkin=f.video._skinId,lastDrawable=f.video._drawable;
    f.vm.extensionManager.deleteExtensionById('videoSensing');
    assert.equal(live(f.env),0);
    assert.equal(f.renderer.skins.has(lastSkin),false);
    assert.equal(f.renderer.drawables.has(lastDrawable),false);
});

test('permission granted after stopping or switching projects releases the late stream',async t=>{
    const f=await fixture(t);
    f.env.mode='defer';
    const ext=await f.add();
    ext.videoToggle({VIDEO_STATE:'on'});await settle();
    assert.equal(f.env.calls.length,1,'repeated enable calls share one permission request');
    ext.videoToggle({VIDEO_STATE:'off'});

    f.env.mode='grant';
    ext.videoToggle({VIDEO_STATE:'on'});await settle();await settle();
    assert.equal(live(f.env),1);
    f.env.pending.shift()();await settle();await settle();
    assert.equal(f.env.streams[1].track.readyState,'ended');
    assert.equal(live(f.env),1,'the stale result does not stop the newer stream');

    await f.vm.loadProject(f.empty);
    f.env.mode='defer';
    await f.add();
    await f.vm.loadProject(f.empty);
    f.env.pending.shift()();await settle();await settle();
    assert.equal(live(f.env),0);
    assert.equal(f.video._drawable,-1);
});

test('denied permission and disconnected cameras leave no preview and allow retrying',async t=>{
    const f=await fixture(t);
    f.env.mode='deny';
    const ext=await f.add();
    assert.equal(f.errors.length,1);
    assert.equal(f.errors[0].name,'NotAllowedError');
    assert.equal(f.video._drawable,-1);
    assert.equal(f.video.getFrame({}),null);

    f.env.mode='grant';
    ext.videoToggle({VIDEO_STATE:'on'});await settle();await settle();
    assert.equal(live(f.env),1);
    assert.equal(f.video.videoReady,true);
    f.env.streams[0].track.listeners.ended();
    assert.equal(f.video.videoReady,false);
    assert.equal(f.renderer.drawables.get(f.video._drawable).visible,false);

    f.installation.dispose();
    assert.equal(await f.installation.provider.enableVideo(),false);
});

test('unsupported camera environments report an error without throwing',async t=>{
    const env=environment();
    t.after(()=>env.restore());
    Object.defineProperty(globalThis,'navigator',{value:{},configurable:true,writable:true});
    const errors=[];
    const provider=new BrowserVideoProvider(error=>errors.push(error));
    assert.equal(await provider.enableVideo(),false);
    assert.equal(errors.length,1);
    assert.equal(provider.getFrame(),null);
});
