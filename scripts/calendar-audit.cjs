// Standalone fixture, no network or production changes.
const {chromium}=require('playwright-core');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
(async()=>{
  const browser=await chromium.launch({executablePath:process.env.EDGE_PATH,headless:true});
  try {
    for(const width of [320,390,540,768,1280]){
      const page=await browser.newPage({viewport:{width,height:900}});
      const errors=[];
      page.on('pageerror',e=>errors.push(e.message));
      await page.clock.setFixedTime(new Date(2026,11,20,12));
      const html=fs.readFileSync('src/views/company.html','utf8');
      await page.setContent('<div id="app_main" style="display:block;padding:8px"><div class="card">'+
        html.slice(html.indexOf('<div class="calendar-header">'),html.indexOf('<div id="day_tasks_list">'))+
        '<div id="day_tasks_list"></div></div></div>');
      for(const file of ['styles.css','workspace.css']) await page.addStyleTag({path:'src/'+file});
      await page.addScriptTag({path:'src/features/core.js'});
      await page.addScriptTag({path:'src/features/catalog.js'});
      await page.addScriptTag({path:'src/features/calendar.js'});
      await page.evaluate(()=>{
        window.isSupplyPlan=()=>false;
        const task=(id,type,start,end=start)=>({id,type,title:id,date_start:start,date_end:end});
        const date='2026-12-20';
        data={tasks:[
          task('prev','task','2026-11-29','2026-12-02'),
          task('next','supply_task','2026-12-30','2027-01-03'),
          task('five','restock','2026-12-21','2026-12-25'),
          task('blue','task',date),task('green','new_item',date),
          task('span','supply_task','2026-12-18','2026-12-23'),
          task('same','restock','2026-12-26','2026-12-27'),
          {...task('weekly','task','2026-12-03','2026-12-05'),repeat:'weekly'},
          ...Array.from({length:6},(_,i)=>task('bar'+i,['task','new_item','restock'][i%3],'2026-12-09','2026-12-12')),
          ...Array.from({length:12},(_,i)=>task('dot'+i,'task','2026-12-10'))
        ]};
        renderCalendar();
      });
      const grid=page.locator('#calendar_grid');
      const day=n=>grid.locator('[data-date="2026-12-'+String(n).padStart(2,'0')+'"]');
      if(process.env.CALENDAR_PREVIEW)await grid.locator('..').screenshot({path:path.join(process.env.CALENDAR_PREVIEW,'calendar-'+width+'.png')});
      assert.equal(await grid.locator('.cal-bar[title=five]').count(),5);
      assert.equal(await grid.locator('.dot[title=five]').count(),0);
      assert.equal(await day(1).locator('.continued').count(),1);
      assert.equal(await day(31).locator('.continues').count(),1);
      assert.equal(await day(10).locator('.cal-extra').innerText(),'+13');
      assert.equal(await day(10).locator('.cal-bar').count(),3);
      assert.equal(await day(10).locator('.dot').count(),3);
      assert.equal(await day(20).locator('.continues').count(),1);
      assert.equal(await day(21).locator('.continued').count(),1);
      const bars=await grid.locator('.cal-bar[title=five]').evaluateAll(els=>els.map(el=>el.getBoundingClientRect().toJSON()));
      for(let i=1;i<bars.length;i++){
        assert.ok(Math.abs(bars[i-1].right-bars[i].left)<1.5);
        assert.equal(bars[i].top,bars[0].top);
      }
      assert.equal(await day(25).locator('.end').count(),1);
      assert.equal(await day(26).locator('.start').count(),1);
      assert.ok(await grid.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
      await day(20).click();
      assert.deepEqual(await day(20).locator('.dot').evaluateAll(els=>els.map(el=>getComputedStyle(el).backgroundColor).sort()),
        ['rgb(34, 197, 94)','rgb(59, 130, 246)']);
      assert.equal(await day(20).evaluate(el=>getComputedStyle(el).backgroundColor),'rgb(35, 35, 41)');
      await day(10).press('Enter');
      assert.equal(await page.locator('#day_tasks_list .stage').count(),19);
      await page.evaluate(()=>changeMonth(1));
      assert.equal(await grid.locator('.cal-bar[title=next]').count(),3);
      assert.deepEqual(errors,[]);
      console.log(width,'passed');
      await page.close();
    }
  } finally {await browser.close()}
})().catch(err=>{console.error(err);process.exitCode=1});
