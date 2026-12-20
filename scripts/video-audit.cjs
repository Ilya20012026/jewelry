// Exercise the video dialog in a separate browser with a simulated LiveKit room.
// This never joins the employee room or opens a physical camera/microphone.
const { chromium } = require(process.env.PLAYWRIGHT_CORE_PATH || 'playwright-core');
const assert = require('node:assert/strict');
const fs = require('node:fs');
(async () => {
  const browser = await chromium.launch({executablePath:process.env.EDGE_PATH,headless:true});
  try {
    const page = await browser.newPage();
    const errors=[];
    page.on('pageerror', e=>errors.push(e.message));
    const html = fs.readFileSync('index.html','utf8');
    await page.setContent(html.match(/<dialog id="video_conference_dialog"[^]*?<\/dialog>/)[0]);
    await page.evaluate(()=>{
      window.__rusichAppAuthReady=true;
      window.getCurrentUser=()=>({id:'local'});
      window.rooms=[];
      window.initCloud=async()=>({functions:{invoke:async()=>new Promise(resolve=>{
        window.issue=()=>resolve({data:{server_url:'local',token:'test'}});
      })}});
      window.LivekitClient={
        isBrowserSupported:()=>true,RoomEvent:new Proxy({},{get:(_,key)=>key}),
        Track:{Kind:{Audio:'audio'},Source:{ScreenShare:'screen_share'}},
        Room:class {
          constructor(){
            rooms.push(this);
            this.handlers={};
            this.remoteParticipants=new Map();
            this.localParticipant={identity:'local',isLocal:true,isCameraEnabled:false,
              isMicrophoneEnabled:false,isScreenShareEnabled:false,
              setCameraEnabled:async enabled=>{
                this.localParticipant.isCameraEnabled=enabled;
                if(enabled) {
                  const video=document.createElement('video');
                  this.publication={source:'camera',track:{kind:'video',source:'camera',attach:()=>video,detach:()=>[video]}};
                  this.handlers.LocalTrackPublished(this.publication,this.localParticipant);
                }else this.handlers.LocalTrackUnpublished(this.publication);
              }};
          }
          on(event,fn){this.handlers[event]=fn;}
          async connect(){this.connected=true;}
          async disconnect(){this.connected=false;this.handlers.Disconnected();}
        }
      };
    });
    await page.addScriptTag({path:'src/features/live-video.js'});
    const open=async()=>{
      await page.evaluate(()=>{window.issue=null;openRusichConference();});
      await page.waitForFunction(()=>!!window.issue);
    };
    await open();
    await page.click('#video_conference_close');
    await page.evaluate(()=>issue());
    assert.equal(await page.evaluate(()=>rooms.length),0);
    await open();
    await page.evaluate(()=>issue());
    const camera=page.locator('#video_camera_toggle');
    await page.waitForFunction(()=>!document.getElementById('video_camera_toggle').disabled);
    assert.equal(await camera.getAttribute('aria-pressed'),'false');
    for (const n of [1,0,1]){
      await camera.click();
      assert.equal(await page.locator('#video_conference_grid video').count(),n);
      assert.equal(await page.locator('.has-video').count(),n);
    }
    await page.click('#video_leave');
    await open();
    await page.evaluate(()=>issue());
    await page.waitForFunction(()=>rooms.length===2);
    await page.evaluate(()=>rooms[0].handlers.Disconnected());
    assert.equal(await page.locator('.video-participant').count(),1);
    await page.evaluate(()=>leaveRusichConference());
    assert.equal(await page.evaluate(()=>rooms.some(r=>r.connected)),false);
    assert.deepEqual(errors,[]);
    console.log('Video dialog: pending join cancelled, camera reattached, stale events ignored, logout disconnected');
    // Test WebRTC transport separately with two local peers, generated frames and a silent audio sink.
    const received = await page.evaluate(async () => {
      const tx = new RTCPeerConnection(), rx = new RTCPeerConnection();
      const audio = new AudioContext(), oscillator = audio.createOscillator();
      const sink = audio.createMediaStreamDestination();
      oscillator.connect(sink);
      oscillator.start();
      await audio.resume();
      const canvas = document.createElement('canvas');
      const ctx = canvas.getContext('2d');
      const draw = setInterval(()=>{
        ctx.fillStyle = 'hsl('+(Date.now()%360)+',100%,50%)';
        ctx.fillRect(0,0,canvas.width,canvas.height);
      },60);
      const tracks=[...canvas.captureStream(15).getTracks(),...sink.stream.getTracks()];
      try {
        for(const track of tracks) tx.addTrack(track);
        const signal = async (from,to,offer) => {
          await from.setLocalDescription(offer);
          for(let i=0;i<60 && from.iceGatheringState!=='complete';i++) await new Promise(resolve=>setTimeout(resolve,50));
          await to.setRemoteDescription(from.localDescription);
        };
        await signal(tx,rx,await tx.createOffer());
        await signal(rx,tx,await rx.createAnswer());
        const result={};
        for(let i=0;i<80;i++) {
          await new Promise(resolve=>setTimeout(resolve,100));
          (await rx.getStats()).forEach(stat=>{
            if(stat.type==='inbound-rtp') result[stat.kind]=stat.kind==='video'?stat.framesDecoded:stat.packetsReceived;
          });
          if(result.audio>0 && result.video>0) break;
        }
        return result;
      } finally {
        clearInterval(draw);
        tracks.forEach(t=>t.stop());
        oscillator.stop();
        await audio.close();
        tx.close(); rx.close();
      }
    });
    console.log('WebRTC audio packets and video frames',received);
    assert.ok(received.audio>0 && received.video>0);
  } finally {await browser.close();}
})().catch(err=>{console.error(err);process.exitCode=1;});
