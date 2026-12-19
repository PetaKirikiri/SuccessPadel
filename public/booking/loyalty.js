import {phoneKey,phoneMatches} from './customer-phone.js';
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
    <div class="loyalty-player"><label>Customer<input name="player" required maxlength="100" autocomplete="off" role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="loyalty-matches"></label>
    <div id="loyalty-matches" role="listbox" aria-label="Customers" hidden></div></div>
    <label hidden>Phone number<input type="tel" name="phone" maxlength="30" autocomplete="off" disabled required></label>
    <div class="loyalty-contact"><small></small><button type="button" class="secondary">Edit customer</button></div>
    <fieldset><legend>Court</legend><div class="loyalty-courts">${[1,2,3,4].map(n=>`<label><input type="radio" name="court" value="${n}" required><b>${n}</b></label>`).join('')}</div></fieldset>
    <fieldset><legend>Hours played</legend><div class="loyalty-courts loyalty-hours">${[1,2,3,4].map(n=>`<label><input type="radio" name="hours" value="${n}" required><b>${n}</b></label>`).join('')}
    <select name="longer" aria-label="More hours"><option value="">5+</option>${Array.from({length:20},(_,i)=>`<option value="${i+5}">${i+5}</option>`).join('')}</select></div></fieldset>
    <button class="primary">Create QR</button></form>
    <div class="loyalty-result" hidden><b></b><img alt="Single-use loyalty QR"><output></output><button type="button" class="primary">New QR</button></div>
    <output role="alert"></output></div>
    <div class="loyalty-records">
    <div class="card table-card"><div class="section-head"><h2>Cardholders <span id="holder-count"></span></h2></div>
    <div class="table-wrap booking-data-table"><table class="table" aria-label="Cardholders"><thead><tr><th>Player</th><th>Free plays</th><th>Next reward</th><th>Last scan</th></tr></thead><tbody id="holders"></tbody></table></div></div>
    <div class="card table-card"><div class="section-head"><h2>Scan history</h2></div>
    <div class="table-wrap booking-data-table"><table class="table"><thead><tr><th>Scanned</th><th>Player</th><th>Court</th><th>Hours</th><th>Added</th><th>Balance</th></tr></thead><tbody id="scans"></tbody></table></div></div></div></div>`;
    const form=page.querySelector('form'), fields=form.elements;
    const result=page.querySelector('.loyalty-result'), error=page.querySelector('[role=alert]');
    const valid=()=>revision===version && allowed() && page.isConnected;
    let code=null, entries=[], seq=0;
    const input=fields.player, menu=page.querySelector('#loyalty-matches');
    let current=-1, selected=null;
    const contact=form.querySelector('.loyalty-contact');
    const edit=contact.querySelector('button');
    const phoneInput=fields.phone, submit=form.querySelector('.primary');
    let submitting=false;
    function renderContact(){
      const key=phoneKey(selected?.phone??phoneInput.value);
      const matches=phoneMatches(memberRecords,selected?.phone??phoneInput.value);
      const ambiguous=matches.length>1;
      const matched=matches[0];
      const adding=!selected && !!input.value.trim();
      phoneInput.parentElement.hidden=phoneInput.disabled=!adding;
      edit.hidden=!selected;
      const label=contact.querySelector('small');
      label.textContent=ambiguous?'Multiple customers share this phone. Check Customers.':
        selected?(key?'Phone •••• '+key.slice(-4):'Phone required'):
        adding?(matched?'Existing customer · '+matched.name:key?'New customer':''):'';
      contact.hidden=!selected && !label.textContent;
      submit.disabled=submitting || !input.value.trim() || !key || ambiguous;
      submit.textContent=adding && key && !matched?'Save customer & create QR':'Create QR';
    }
    function selectCustomer(member){
      selected=member||null;
      if(member)input.value=member.name;
      phoneInput.value='';
      error.textContent='';
      renderContact();
    }
    phoneInput.oninput=()=>{error.textContent='';renderContact()};
    phoneInput.onblur=()=>{
      if(phoneInput.value && !phoneKey(phoneInput.value))error.textContent='Enter a valid phone number.';
    };
    edit.onclick=()=>{
      if(!selected)return;
      const id=selected.id;
      openMember(id);
      const phone=memberField('phone');
      phone.required=true;
      phone.oninput=()=>phone.setCustomValidity('');
      phone.onchange=()=>phone.setCustomValidity(/^[0-9]{7,15}$/.test(phone.value.replace(/[+().\s-]/g,''))?'':'Enter a phone number.');
      phone.focus();
      memberModal.addEventListener('close',()=>{
        phone.required=false;
        phone.onchange=phone.oninput=null;
        phone.setCustomValidity('');
        if(!valid())return;
        const saved=memberRecords.find(m=>!m.deleted && m.id===id);
        selectCustomer(saved);
      },{once:true});
    };
    function hideMatches(){
      current=-1;
      menu.hidden=true;
      input.setAttribute('aria-expanded','false');
      input.removeAttribute('aria-activedescendant');
      menu.replaceChildren();
    }
    function suggest(){
      hideMatches();
      const query=playerNameKey(input.value);
      if(!query)return;
      const matches=memberRecords.filter(m=>!m.deleted && m.name && playerNameKey(m.name).includes(query));
      for(const member of matches){
        const item=memberNode('div');
        item.id='loyalty-match-'+menu.childElementCount;
        item.setAttribute('role','option');
        item.append(portrait(member.name,false,member.id),memberNode('b',member.name),
          memberNode('small',member.phone?'•••• '+String(member.phone).replace(/\D/g,'').slice(-4):'No phone'));
        item.onmousedown=e=>e.preventDefault();
        item.onclick=()=>{
          selectCustomer(member);
          hideMatches();
          input.focus();
        };
        menu.append(item);
      }
      menu.hidden=!matches.length;
      input.setAttribute('aria-expanded',String(!menu.hidden));
    }
    input.oninput=()=>{selectCustomer(null);suggest()};
    input.onfocus=()=>{if(!selected)suggest()};
    input.onblur=hideMatches;
    input.onkeydown=event=>{
      if(event.isComposing)return;
      if(event.key==='Escape'){hideMatches();return}
      if(event.key==='Enter' && current>=0){
        event.preventDefault();
        menu.children[current].click();
        return;
      }
      if(!['ArrowDown','ArrowUp'].includes(event.key))return;
      if(menu.hidden)suggest();
      if(menu.hidden)return;
      event.preventDefault();
      const items=menu.children;
      items[current]?.setAttribute('aria-selected','false');
      current=event.key==='ArrowDown'?(current+1)%items.length:(current<=0?items.length:current)-1;
      items[current].setAttribute('aria-selected','true');
      input.setAttribute('aria-activedescendant',items[current].id);
      items[current].scrollIntoView({block:'nearest'});
    };
    fields.date.value=day.value;
    function populate(){
      entries=storedRows('success-padel-bookings').filter(b=>bookingOccursOn(b,fields.date.value)
        && courtNames.includes(b.court) && !b.cancelled && (!b.activity || b.activity==='play'))
        .sort((a,b)=>a.time.localeCompare(b.time));
      fields.booking.replaceChildren(new Option('Manual entry',''));
      entries.forEach((b,i)=>fields.booking.add(new Option([b.time,b.court,b.customer].filter(Boolean).join(' · '),String(i))));
      fill();
    }
    function setHours(hours){
      fields.longer.value=hours>4?String(hours):'';
      for(const button of fields.hours){
        button.checked=Number(button.value)===hours;
        button.required=!fields.longer.value;
      }
    }
    fields.longer.onchange=()=>setHours(Number(fields.longer.value));
    for(const button of fields.hours)button.onchange=()=>setHours(Number(button.value));
    function fill(){
      hideMatches();
      const b=entries[fields.booking.value];
      fields.player.value=b?.customer || '';
      selectCustomer(b?.customerId?memberRecords.find(m=>!m.deleted && m.id===b.customerId):null);
      for(const radio of fields.court)radio.checked=!!b && Number(radio.value)===courtNames.indexOf(b.court)+1;
      setHours(b?(b.duration%60===0?b.duration/60:0):1);
    }
    fields.date.onchange=populate;
    fields.booking.onchange=fill;
    populate();
    const stampFor=value=>new Date(value).toLocaleString('en-GB',{timeZone:'Asia/Bangkok',day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'});
    const playerFor=r=>[r.note,r.player!==r.note?r.player:null,'#'+r.ref].filter(Boolean).join(' · ');
    function showHolders(cards){
      const body=page.querySelector('#holders');
      body.replaceChildren();
      page.querySelector('#holder-count').textContent=cards?.length??'';
      if(!cards?.length){
        const cell=body.insertRow().insertCell();
        cell.colSpan=4;
        cell.textContent=cards?'No cardholders':'Card balances unavailable';
        return;
      }
      for(const card of cards){
        const row=body.insertRow(), ready=Math.floor(card.balance/10), paid=card.balance%10;
        row.insertCell().textContent=playerFor(card);
        const status=row.insertCell();
        status.textContent=ready?ready+' ready':'—';
        if(ready)status.className='reward-ready';
        const meter=document.createElement('progress');
        meter.max=10;
        meter.value=paid;
        meter.setAttribute('aria-label','Next reward');
        row.insertCell().append(meter,' '+paid+'/10');
        row.insertCell().textContent=card.scanned?stampFor(card.scanned):'—';
      }
    }
    async function refresh(){
      clearTimeout(timer);
      if(!valid() || !page.classList.contains('active'))return;
      const run=++seq;
      try{
        const data=await staffRequest('loyalty-log',{code});
        if(!valid() || run!==seq)return;
        showHolders(data.cards);
        const rows=page.querySelector('#scans');
        rows.replaceChildren();
        if(!data.rows.length) rows.innerHTML='<tr><td colspan="6">No scans</td></tr>';
        for(const r of data.rows){
          const row=rows.insertRow();
          for(const value of [stampFor(r.scanned),playerFor(r),r.court,r.hours,(r.redeemed?'Free play · ':'')+'+'+r.earned,r.balance])row.insertCell().textContent=value;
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
      if(submitting || !valid())return;
      renderContact();
      if(submit.disabled)return;
      const court=Number(fields.court.value),hours=Number(fields.longer.value||fields.hours.value);
      const name=input.value.trim(),phone=selected?.phone??phoneInput.value.trim();
      const matches=phoneMatches(memberRecords,phone);
      if(selected && matches[0]?.id!==selected.id){error.textContent='Customer changed. Reload and try again.';return}
      submitting=true;
      submit.disabled=true;
      error.textContent='';
      form.inert=true;
      try{
        let member=matches[0];
        if(!member){
          member={id:'member-'+crypto.randomUUID(),name,phone,type:'Regular',services:['padel'],signup:'',membershipExpiry:''};
          const next=[...memberRecords,member];
          await saveBookingMembers(next);
          if(!allowed())return;
          memberRecords=next;
          drawMembers();
        }
        if(!valid())return;
        selectCustomer(member);
        const params={customerId:member.id,phone:member.phone,court,hours,name:member.name};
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
      finally{submitting=false;form.inert=false;if(valid())renderContact()}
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
