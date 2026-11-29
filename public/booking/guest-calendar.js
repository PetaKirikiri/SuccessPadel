// Guest navigation uses the same calendars, date controls and shop renderer as staff.
if (bookingGuest) {
  const publicSections = {padel:'dashboard', pilates:'pilates', shop:'shop'};
  function showGuestSection() {
    const hash = location.hash.slice(1);
    const section = Object.hasOwn(publicSections,hash) ? publicSections[hash] : 'dashboard';
    const button = sidebar.querySelector('[data-section="'+section+'"]');
    selectStaffSection(button);
    if (section !== 'dashboard') checkout.exitCoaching();
    if (section === 'shop') renderShop();
    toolbar();
  }
  for (const [hash, section] of Object.entries(publicSections)) {
    const button = sidebar.querySelector('[data-section="'+section+'"]');
    button.addEventListener('click', () => {
      if(section!=='dashboard')checkout.exitCoaching();
      if (location.hash !== '#'+hash) history.pushState(null, '', '#'+hash);
      toolbar();
    });
  }

  const calendars={
    padel:{grid:courtCalendar,date:day,places:courtNames,draw},
    pilates:{grid:pGrid,date:pDay,places:rooms,draw:pDraw}
  };
  const activeSport=()=>pilates.classList.contains('active')?'pilates':'padel';
  const feedback=memberNode('output','','guest-calendar-status');
  feedback.setAttribute('role','status');
  const timeOf=minute=>rows[(minute-420)/15];
  const attempts=new WeakMap();

  const checkout=createGuestCourtCheckout({
    padel:calendars.padel,
    refreshCalendar:()=>refresh('padel'),
    drawCalendar:()=>{calendars.padel.draw();paint('padel')},
  });
  renderLessonCalendar=checkout.renderCoaching;
  returnToBooking.onclick=checkout.leaveCoaching;

  function openSlot(sport,slot,choices){
    const time=timeOf(slot.minute);
    if(sport==='padel'){
      checkout.open(slot,choices);
    }else{
      pStart(rooms[slot.resource-1],time);
      for(const option of pService.options)option.disabled=!choices.some(s=>s.kind===option.value);
      if(pService.selectedOptions[0]?.disabled)pService.value=slot.kind;
      pDuration.value=String(slot.duration);
      pDuration.disabled=true;
      pPrice();
      bookingError(pModal,'');
    }
  }

  function paint(sport){
    const cal=calendars[sport];
    if(sport==='padel' && pickingLessonTime){renderLessonCalendar();return;}
    const byStart=new Map();
    for(const slot of cal.slots??[]){
      if(sport==='padel' && (slot.kind!=='play' || slot.minute%60!==0))continue;
      const key=slot.resource+'-'+slot.minute;
      if(!byStart.has(key))byStart.set(key,[]);
      byStart.get(key).push(slot);
    }
    // Bind availability to the original cells. Their typography, hour labels,
    // dimensions and pointer feedback are owned by the shared renderer.
    const quarters=sport==='padel'?4:2;
    cal.grid.querySelectorAll('.calendar-row').forEach((row,index)=>{
      const minute=minutes(rows[index-index%quarters]);
      row.querySelectorAll('.calendar-cell').forEach((cell,column)=>{
        const choices=byStart.get((column+1)+'-'+minute);
        const slot=choices?.[0];
        cell.disabled=!slot;
        cell.tabIndex=slot && index%quarters===0?0:-1;
        if(!slot || cell.classList.contains('reserved'))delete cell.dataset.slotTime;
        else cell.dataset.slotTime=clockLabel(timeOf(minute));
        const occupied=cell.classList.contains('reserved');
        const labelTime=occupied?rows[index]:timeOf(minute);
        cell.setAttribute('aria-label',cal.places[column]+' '+clockLabel(labelTime)+(occupied?' reserved':slot?'':' unavailable'));
        cell.onclick=slot?()=>openSlot(sport,slot,choices):null;
      });
    });
  }

  async function save(sport,dialog,button){
    const name=pCustomer.value.trim();
    if(!name){bookingError(dialog,'Enter a name.');pCustomer.focus();return;}
    const data={activity:sport,date:pSelected.date,name,resource:rooms.indexOf(pSelected.room)+1,
      minute:minutes(pSelected.time),kind:pService.value,coach:null,method:pilatesPayment.value};
    const key=JSON.stringify(data);
    data.expectedPrice = pilatesRates[data.kind];
    if(attempts.get(dialog)?.key!==key)attempts.set(dialog,{key,id:crypto.randomUUID()});
    const {id}=attempts.get(dialog);
    button.disabled=true;
    bookingError(dialog,'');
    try{
      const response=await fetch('/api/booking-guest',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({...data,id})});
      const result=await response.json();
      if(response.status===412){
        await refresh(sport);
        pPrice();
        bookingError(dialog,result.error);
        return;
      }
      if(!response.ok){
        if(response.status===409)await refresh(sport);
        throw Error(result.error||'Could not save booking. Try again.');
      }
      if(result.reference!==id)throw Error('Confirmation unavailable. Try again.');
      attempts.delete(dialog);
      dialog.close();
      await refresh(sport);

    }catch(err){bookingError(dialog,err instanceof TypeError?'Connection lost. Try again.':err.message);}
    finally{button.disabled=false;}
  }
  const pilatesSaveButton=document.getElementById('p-save');
  pilatesSaveButton.onclick=()=>save('pilates',pModal,pilatesSaveButton);
  pModal.addEventListener('cancel',event=>{if(pilatesSaveButton.disabled)event.preventDefault();});
  pCustomer.removeAttribute('list');
  // Reuse the toolbar action that opens the original form on the first free cell.
  newBookingButton.onclick=async()=>{
    if(pickingLessonTime){checkout.leaveCoaching();return;}
    if(document.getElementById('shop').classList.contains('active'))sidebar.querySelector('[data-section="dashboard"]').click();
    const sport=activeSport(),cal=calendars[sport];
    const firstSlot=()=>cal.grid.querySelector('.calendar-cell:enabled[tabindex="0"]');
    // A half-hour coaching session can still fit on a day with no full-hour play starts.
    const firstLesson=()=>sport==='padel' && cal.slots?.find(slot=>slot.kind==='coaching');
    newBookingButton.disabled=true;
    try {
      if(!await refresh(sport) || sport!==activeSport())return;
      if(!firstSlot()&&!firstLesson()&&cal.date.value===bangkokToday()){
        cal.date.value=dateOffset(cal.date.value,1);
        if(!await refresh(sport) || sport!==activeSport())return;
      }
      const cell=firstSlot(),lesson=firstLesson();
      if(cell)cell.click();
      else if(lesson)checkout.open(lesson,[]);
      else feedback.textContent='No available times. Choose another date.';
    } finally { newBookingButton.disabled=false; }
  };
  async function refresh(sport) {
    const cal=calendars[sport],date=cal.date.value,seq=cal.seq=(cal.seq||0)+1;
    const stale=cal.loaded!==date;
    if (stale){cal.slots=[];cal.loaded=null;paint(sport);}
    try {
      const response=await fetch('/api/booking-guest?'+new URLSearchParams({activity:sport,date,view:'calendar'}),{cache:'no-store'});
      if(!response.ok)throw Error();
      const {slots,occupied,rates}=await response.json();
      if(seq!==cal.seq || date!==cal.date.value)return false;
      cal.rates=rates||{};
      if (rates) {
        Object.assign(pricing,rates);
        applyPriceConfig();
      }
      slots.sort((a,b)=>a.minute-b.minute || a.resource-b.resource || Number(['play','private'].includes(b.kind))-Number(['play','private'].includes(a.kind)));
      const reserved=occupied.map(({resource,minute,duration,kind})=>({
        date,time:timeOf(minute),duration,customer:'Reserved',publicKind:kind,
        [sport==='padel'?'court':'room']:cal.places[resource-1]
      }));
      if(sport==='padel')bookings=reserved;else pilatesBookings=reserved;
      cal.slots=slots;cal.loaded=date;cal.draw();paint(sport);
      if(sport===activeSport())feedback.textContent='';
      return true;
    } catch{
      if(seq===cal.seq){cal.loaded=null;cal.slots=[];paint(sport);if(sport===activeSport())feedback.textContent='Calendar unavailable. Try again.';}
      return false;
    }
  }
  function render(sport){
    calendars[sport].draw();paint(sport);void refresh(sport);
  }
  draw=()=>render('padel');pDraw=()=>render('pilates');
  for (const [sport,cal] of Object.entries(calendars)) {
    cal.date.min=bangkokToday();
    cal.date.onchange=()=>{if(!cal.date.value||cal.date.value<cal.date.min)cal.date.value=cal.date.min;render(sport);};
  }
  function toolbar(){
    const shop=document.getElementById('shop').classList.contains('active');
    feedback.textContent='';
    feedback.hidden=shop;
    if(!shop)void refresh(activeSport());
  }
  document.addEventListener('visibilitychange',()=>{if(!document.hidden)toolbar();});
  const signIn = memberNode('a',null,'booking-profile-trigger');
  signIn.setAttribute('aria-label','Sign in');
  signIn.title='Sign in';
  signIn.append(bookingIcon('person'));
  signIn.href = '/booking/?staff=1';
  tools.replaceChildren(newBookingButton,feedback,signIn);
  administrationNavigation.setAttribute('aria-label','Shop');
  for (const element of searchBar.querySelectorAll('input[type=search], .board-results, form')) element.remove();
  document.body.dataset.bookingGuest = '';
  showGuestSection();
  staffAccess.hidden = true;
  document.body.removeAttribute('data-booking-locked');
  window.addEventListener('hashchange',showGuestSection);

  async function restoreStaffEntry() {
    const switchToStaff = () => {
      const target = new URL(location.href);
      target.searchParams.set('staff','1');
      location.replace(target.href);
    };
    try {
      const session = await staffRequest('session');
      if (['owner','front_desk'].includes(session.role)) switchToStaff();
    } catch {
      // Keep guest booking open when staff authentication needs attention.
    }
  }
  if (!checkout.resumePayment()) restoreStaffEntry();
}
