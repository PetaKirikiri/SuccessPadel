(() => {
  if (bookingGuest || bookingDemo) return;
  const nav = memberNode('button','Loyalty Card');
  nav.type='button';
  nav.dataset.section='loyalty';
  const page=memberNode('section',null,'page booking-admin-page');
  page.id='loyalty';
  let timer, revision=0;
  const allowed=()=>['owner','front_desk'].includes(bookingStaffRole);
  function enable(){
    if (!allowed() || nav.isConnected) return;
    sidebar.querySelector('[data-section="customers"]').after(nav);
    document.querySelector('.content').append(page);
  }
  function clear(){
    revision++;
    clearTimeout(timer);
    nav.remove();
    page.replaceChildren();
    page.remove();
  }
  function open(){
    if (!allowed()) return;
    enable();
    selectStaffSection(nav);
    const version=++revision;
    clearTimeout(timer);
    page.innerHTML=`<header class="booking-page-header"><h1>Loyalty Card</h1></header>
    <div class="loyalty-grid"><div class="card loyalty-panel">
    <form><label>Date<input type="date" name="date"></label>
    <label>Booking<select name="booking"></select></label>
    <label>Name (optional)<input name="player" maxlength="40" autocomplete="off"></label>
    <fieldset><legend>Court</legend><div class="loyalty-courts">${[1,2,3,4].map(n=>`<label><input type="radio" name="court" value="${n}" required><b>${n}</b></label>`).join('')}</div></fieldset>
    <label>Hours played<input type="number" name="hours" value="1" min="1" step="1" max="24" required></label>
    <button class="primary">Create QR</button></form>
    <div class="loyalty-result" hidden><b></b><img alt="Single-use loyalty QR"><output></output><button type="button" class="primary">New QR</button></div>
    <output role="alert"></output></div>
    <div class="card table-card"><div class="section-head"><h2>Scan history</h2></div>
    <div class="table-wrap booking-data-table"><table class="table"><thead><tr><th>Scanned</th><th>Player</th><th>Court</th><th>Hours</th><th>Added</th><th>Balance</th></tr></thead><tbody></tbody></table></div></div></div>`;
    const form=page.querySelector('form'), fields=form.elements;
    const result=page.querySelector('.loyalty-result'), error=page.querySelector('[role=alert]');
    const valid=()=>revision===version && allowed() && page.isConnected;
    let code=null, entries=[], seq=0;
    fields.date.value=day.value;
    function populate(){
      entries=storedRows('success-padel-bookings').filter(b=>bookingOccursOn(b,fields.date.value)
        && courtNames.includes(b.court) && !b.cancelled && (!b.activity || b.activity==='play'))
        .sort((a,b)=>a.time.localeCompare(b.time));
      fields.booking.replaceChildren(new Option('Manual entry',''));
      entries.forEach((b,i)=>fields.booking.add(new Option([b.time,b.court,b.customer].filter(Boolean).join(' · '),String(i))));
      fill();
    }
    function fill(){
      const b=entries[fields.booking.value];
      fields.player.value=b?.customer || '';
      fields.court.value=b?String(courtNames.indexOf(b.court)+1):'';
      fields.hours.value=b?(b.duration%60===0?b.duration/60:''):1;
    }
    fields.date.onchange=populate;
    fields.booking.onchange=fill;
    populate();
    async function refresh(){
      clearTimeout(timer);
      if(!valid() || !page.classList.contains('active'))return;
      const run=++seq;
      try{
        const data=await staffRequest('loyalty-log',{code});
        if(!valid() || run!==seq)return;
        const rows=page.querySelector('tbody');
        rows.replaceChildren();
        if(!data.rows.length) rows.innerHTML='<tr><td colspan="6">No scans</td></tr>';
        for(const r of data.rows){
          const row=rows.insertRow();
          const stamp=new Date(r.scanned).toLocaleString('en-GB',{timeZone:'Asia/Bangkok',day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'});
          const player=[r.note,r.player!==r.note?r.player:null,'#'+r.ref].filter(Boolean).join(' · ');
          for(const value of [stamp,player,r.court,r.hours,(r.redeemed?'Free play · ':'')+'+'+r.earned,r.balance])row.insertCell().textContent=value;
        }
        if(code && data.status!=='Open'){
          result.querySelector('img').hidden=true;
          result.querySelector('output').textContent=data.status||'Expired';
          code=null;
        }
      }catch(err){
        if(!valid() || run!==seq)return;
        if([401,403].includes(err.status)){location.reload();return}
        error.textContent=err.message;
      }
      if(valid() && run===seq) timer=setTimeout(refresh,code?3000:20000);
    }
    form.onsubmit=async event=>{
      event.preventDefault();
      const button=form.querySelector('button');
      button.disabled=true;
      error.textContent='';
      const params={court:Number(fields.court.value),hours:Number(fields.hours.value),name:fields.player.value.trim()};
      try{
        const data=await staffRequest('loyalty-create',params);
        if(!valid())return;
        code=data.code;
        result.querySelector('b').textContent=[params.name,'Court '+params.court,params.hours+' hr'].filter(Boolean).join(' · ');
        result.querySelector('img').src=data.image;
        result.querySelector('img').hidden=false;
        result.querySelector('output').textContent='';
        result.hidden=false;
        form.hidden=true;
        refresh();
      }catch(err){error.textContent=err.message}
      finally{button.disabled=false}
    };
    result.querySelector('button').onclick=()=>{
      code=null;
      result.hidden=true;
      form.hidden=false;
      populate();
      refresh();
    };
    refresh();
  }
  nav.onclick=open;
  window.bookingLoyaltyUI={enable,open,clear};
  if(allowed()){
    enable();
    if(entryParams.get('section')==='loyalty') open();
  }
})();
