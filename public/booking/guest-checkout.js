// Guest padel checkout lives in the same court dialog and uses the existing calendar.
function createGuestCourtCheckout({padel,refreshCalendar,drawCalendar}) {
  const el=memberNode;
  const shell=modal.querySelector('.modal');
  const closeButton=shell.querySelector('#close');
  const title=shell.querySelector('#court-title');
  const context=shell.querySelector('#court-context');
  const calendarViewport=courtCalendar.closest('.calendar-scroll');
  const recordKey='success-padel-pending-checkout-v1';
  const minorCurrency=new Intl.NumberFormat('en-US',{minimumFractionDigits:2,maximumFractionDigits:2});
  const money=minor=>minor%100===0?formatPrice(minor/100):'฿'+minorCurrency.format(minor/100);
  const timeLabel=minute=>clockLabel(String(Math.floor(minute/60)).padStart(2,'0')+':'+String(minute%60).padStart(2,'0'));
  const steps=['duration','players','gear','review','method'];
  let draft=null,step='',origin=null,selectedOffers=[],busy=false,operation=0,timer;
  let pending=null;
  let coachingViewDate=null;

  shell.classList.add('guest-checkout');
  context.classList.add('checkout-context');
  for(const child of shell.children){
    if(child!==closeButton && !child.contains(title) && child!==context){
      child.dataset.checkoutLegacy='';
      child.hidden=true;
      child.inert=true;
    }
  }
  const progress=el('div',null,'checkout-progress');
  progress.setAttribute('role','progressbar');
  progress.setAttribute('aria-label','Booking progress');
  progress.setAttribute('aria-valuemin','1');
  progress.setAttribute('aria-valuemax',String(steps.length));
  const body=el('section',null,'checkout-body');
  body.setAttribute('aria-labelledby','checkout-heading');
  const heading=el('h3',null,'checkout-heading');
  heading.id='checkout-heading';
  heading.tabIndex=-1;
  const fields=el('div',null,'checkout-fields');
  const error=el('div',null,'checkout-error');
  error.setAttribute('role','alert');
  const footer=el('div',null,'checkout-footer');
  body.append(heading,fields,error);
  shell.append(progress,body,footer);
  const checkoutApi='/api/booking-checkout';

  function button(label,cls,action){
    const node=el('button',label,cls);
    node.type='button'; node.onclick=action;
    return node;
  }
  function primary(label,action){
    const next=button(label,'primary checkout-next',action);
    footer.append(next);
    return next;
  }
  function option(label,icon,action,detail,price){
    const node=button(null,'checkout-choice',action);
    if(icon){
      const symbol=el('span',null,'checkout-choice-icon');
      symbol.append(bookingIcon(icon));node.append(symbol);
    }
    const text=el('span',null,'checkout-choice-label');
    text.append(el('strong',label));
    if(detail)text.append(el('small',detail));
    if(Number.isFinite(price))text.append(el('span',money(price),'checkout-choice-price'));
    const arrow=el('span','›','checkout-arrow');
    arrow.setAttribute('aria-hidden','true');node.append(text,arrow);
    return node;
  }
  function options(...choices){
    const group=el('div',null,'checkout-options');
    group.append(...choices);fields.append(group);
    return group;
  }
  function contextForSelection(){
    const session=step==='payment'&&pending?pending:draft;
    const slot=session?.slot;
    const end=slot&&session.duration?' – '+timeLabel(slot.minute+session.duration):'';
    const court=slot?courtNames[slot.resource-1]:null;
    const coach=session?.kind==='coaching' && session.coach;
    title.textContent=coach?'Coaching with '+coach:court||'Padel booking';
    context.hidden=!slot;
    if(slot){
      const time=slotDateTime(session.date,rows[(slot.minute-420)/15])+end;
      context.replaceChildren(bookingIcon('later'),coach?court+' · '+time:time);
    }
  }
  function page(key,label,back){
    step=key;
    contextForSelection();
    shell.dataset.checkoutStep=key;
    heading.textContent=label;
    fields.replaceChildren(); footer.replaceChildren(); error.textContent='';
    footer.hidden=false;
    if(back)footer.append(button('Back','secondary checkout-back',back));
    const visibleSteps=draft?.quote?.checkoutMode==='club'?steps.slice(0,-1):steps;
    const index=visibleSteps.indexOf(key==='coach'?'duration':key);
    progress.hidden=index<0;
    if(!progress.hidden){
      progress.setAttribute('aria-valuenow',String(index+1));
      progress.setAttribute('aria-valuemax',String(visibleSteps.length));
      progress.setAttribute('aria-valuetext',label+' · '+(index+1)+' of '+visibleSteps.length);
    }
    progress.replaceChildren(...(progress.hidden?[]:visibleSteps).map((_,i)=>{
      const part=el('span');if(i<=index)part.classList.add('is-active');return part;
    }));
    requestAnimationFrame(()=>{if(modal.open && step===key)heading.focus({preventScroll:true});});
    modal.scrollTop=0;shell.scrollTop=0;
  }
  function openDialog(){if(!modal.open)modal.showModal();}
  function showType(){
    draft.kind='play';draft.duration=null;draft.coach=null;
    draft.date=origin.date;draft.slot=origin.slot;
    page('type','Booking type');
    const play=button('Play padel','checkout-activity',showDuration);
    play.disabled=!origin.choices.some(slot=>slot.kind==='play');
    options(play,button('Book coaching','checkout-activity',enterCoaching));
    footer.hidden=true;
  }
  function slotPriceMinor(slot){
    const rates=padel.rates;
    if(!rates)return null;
    if(slot.kind==='coaching')return Number.isFinite(rates.coaching)?Math.round(rates.coaching*100):null;
    const court=courtNames[slot.resource-1];
    const indoor=coachingCourts.includes(court);
    if(!Number.isFinite(indoor?rates.indoorRegular:rates.outdoorRegular))return null;
    const price=courtBookingPrice(court,indoor,false,rows[(slot.minute-420)/15],slot.duration,rates);
    return Math.round(price*100);
  }
  function showDuration(){
    draft.kind='play';draft.coach=null;
    page('duration','Duration',showType);
    const available=[60,90,120].map(duration=>origin.choices.find(slot=>slot.kind==='play' && slot.duration===duration)).filter(Boolean);
    const group=options(...available.map(slot=>{
      const endTime='Ends '+timeLabel(slot.minute+slot.duration);
      return option(slot.duration+' min',null,()=>{
        draft.duration=slot.duration; showPlayers();
      },endTime,slotPriceMinor(slot));
    }));
    group.classList.add('checkout-durations');
    if(!available.length)error.textContent='This time is no longer available. Choose another slot.';
  }
  function enterCoaching(){
    draft.kind='coaching';draft.duration=null;draft.coach=null;
    coachingViewDate=null;
    pickingLessonTime=true; returnToBooking.hidden=false;
    courtCalendar.classList.add('select-lesson-slot');
    modal.close(); returnToBooking.focus({preventScroll:true}); renderCoaching();
    void refreshCalendar();
  }
  function exitCoaching(){
    if(!pickingLessonTime)return;
    pickingLessonTime=false;returnToBooking.hidden=true;
    courtCalendar.classList.remove('select-lesson-slot');
    drawCalendar();
    if(origin?.date===day.value)calendarViewport.scrollTop=origin.scrollTop;
  }
  function leavePicker(){exitCoaching();openDialog();}
  function leaveCoaching(){
    if(!draft)return;
    const moved=day.value!==origin.date;
    day.value=origin.date;
    leavePicker();showType();
    if(moved)void refreshCalendar();
  }
  function takeCoach(slot){
    draft.slot=slot;draft.date=day.value;draft.duration=slot.duration;draft.coach=slot.coach;
    if(pickingLessonTime)leavePicker();
    showPlayers();
  }
  function coachDetails(name){const p=coachProfiles[name];return [p?.languages,p?.levels].filter(Boolean).join(' · ');}
  function chooseCoach(offers){
    selectedOffers=offers;
    if(offers.length===1){takeCoach(offers[0]);return;}
    draft.date=day.value;draft.slot=offers[0];draft.duration=offers[0].duration;draft.coach=null;
    if(pickingLessonTime)leavePicker();
    page('coach','Choose coach',enterCoaching);
    options(...offers.map(slot=>option(slot.coach,'whistle',()=>takeCoach(slot),coachDetails(slot.coach),slotPriceMinor(slot))));
  }
  function renderCoaching(){
    if(!pickingLessonTime)return;
    const scrollTop=calendarViewport.scrollTop;
    const focusedOffer=courtCalendar.contains(document.activeElement)?document.activeElement.dataset.offerKey:null;
    const available=padel.loaded===day.value?(padel.slots||[]):[];
    const coaching=available.filter(s=>s.kind==='coaching' && [3,4].includes(s.resource) && s.coach);
    const heading=el('div',null,'calendar-head');
    heading.append(...['Time',...coachingCourts].map(label=>el('div',label)));
    const grid=document.createDocumentFragment();
    grid.append(heading);
    const times=[...new Set(coaching.map(s=>s.minute))].sort((a,b)=>a-b);
    const targetMinute=draft.slot.minute;
    // Prefer the later lesson when two offers are equally close to the chosen time.
    const nearest=times.reduce((best,m)=>Math.abs(m-targetMinute)<=Math.abs(best-targetMinute)?m:best,Infinity);
    let anchorRow,anchorButton,restoreFocus;
    for(const minute of times){
      const row=el('div',null,'calendar-row');
      if(minute===nearest)anchorRow=row;
      row.append(el('div',timeLabel(minute),'time-label'));
      for(const resource of [3,4]){
        const cell=el('div'),slots=coaching.filter(s=>s.minute===minute && s.resource===resource);
        for(const length of [...new Set(slots.map(s=>s.duration))]){
          const offers=slots.filter(s=>s.duration===length);
          const choice=button(null,'calendar-cell court-coaching-offer',()=>chooseCoach(offers));
          choice.dataset.offerKey=[minute,resource,length].join('-');
          if(choice.dataset.offerKey===focusedOffer)restoreFocus=choice;
          if(minute===nearest && (!anchorButton || resource===draft.slot.resource))anchorButton=choice;
          const names=offers.map(s=>s.coach);
          courtEventCard(choice,'open',names.join(' / '),rows[(minute-420)/15],length,'Coaching');
          const card=choice.firstElementChild;
          // Each coach keeps their own language and level under the matching name.
          card.replaceChildren();
          for(const name of names){
            const identity=el('span',null,'checkout-coach-line');
            identity.append(el('strong',name));
            const details=coachDetails(name);
            if(details)identity.append(el('small',details));
            card.append(identity);
          }
          const meta=el('span',null,'checkout-coach-meta');
          meta.append(el('small',length+' min','checkout-coach-duration'));
          const price=slotPriceMinor(offers[0]);
          const labels=[courtNames[resource-1],timeLabel(minute),...names,length+' min'];
          if(Number.isFinite(price)){
            meta.append(el('span',money(price),'checkout-choice-price'));
            labels.push(money(price));
          }
          card.append(meta);
          choice.setAttribute('aria-label',labels.join(' · '));
          cell.append(choice);
        }
        row.append(cell);
      }
      grid.append(row);
    }
    if(!coaching.length)grid.append(el('p',padel.loaded===day.value?'No coaching times available.':'Loading coaching times…'));
    courtCalendar.replaceChildren(grid);
    if(!anchorRow){coachingViewDate=null;return;}
    if(coachingViewDate!==day.value){
      coachingViewDate=day.value;
      const firstRow=heading.nextElementSibling;
      calendarViewport.scrollTop=anchorRow.getBoundingClientRect().top-firstRow.getBoundingClientRect().top;
      if(document.activeElement===returnToBooking)anchorButton.focus({preventScroll:true});
    }else{
      calendarViewport.scrollTop=scrollTop;
      if(focusedOffer)(restoreFocus||anchorButton).focus({preventScroll:true});
    }
  }

  function nameInput(label,value,onInput){
    const field=el('label',null,'checkout-field');
    field.append(el('span',label));
    const input=el('input');input.type='text'; input.maxLength=80;input.value=value;
    input.autocomplete='off';input.oninput=()=>{onInput(input.value);input.removeAttribute('aria-invalid');error.textContent='';};
    field.append(input);return field;
  }
  function showPlayers(){
    const back=draft.kind==='coaching'?(selectedOffers.length>1?()=>chooseCoach(selectedOffers):enterCoaching):showDuration;
    page('players','Booking details',back);
    const lead=nameInput('Booking name',draft.name,value=>{draft.name=value;});
    lead.querySelector('input').autocomplete='name';lead.querySelector('input').required=true;
    fields.append(lead);
    const others=el('div',null,'checkout-players');
    const add=button('Add player','checkout-secondary',()=>{
      if(draft.players.length>=3)return;draft.players.push('');renderPlayers();others.lastElementChild.querySelector('input').focus();
    });
    const split=el('label',null,'checkout-split');
    const check=el('input');check.type='checkbox';check.checked=draft.split;
    check.onchange=()=>{
      draft.split=check.checked;
      if(draft.split && !draft.players.length)add.click();
    };
    split.append(check,'Split payment');
    function renderPlayers(){
      others.replaceChildren();add.hidden=draft.players.length>=3;
      draft.players.forEach((name,index)=>{
        const row=el('div',null,'checkout-player');
        const label='Player '+(index+2);
        const field=nameInput(label,name,v=>{draft.players[index]=v;});
        const remove=button('×','checkout-remove',()=>{
          draft.players.splice(index,1);
          if(!draft.players.length){draft.split=false;check.checked=false;}
          renderPlayers();add.focus();
        });
        remove.setAttribute('aria-label','Remove '+label);row.append(field,remove);others.append(row);
      });
    }
    fields.append(others,add,split);renderPlayers();
    primary('Continue',()=>{
      const inputs=fields.querySelectorAll('input[type=text]'),used=new Set();
      for(const [i,input] of Array.from(inputs).entries()){
        const value=input.value.trim();
        let message='';
        if(!value && (i===0 || draft.split))message=i===0?'Enter the booking name.':'Enter a name for each payer.';
        else if(/[<>&"\u0000-\u001f\u007f]/u.test(value))message='Enter a name using letters, spaces or name punctuation.';
        else if(value && used.has(value.toLocaleLowerCase()))message='This name is already in the booking.';
        if(message){input.setAttribute('aria-invalid','true');error.textContent=message;input.focus();return;}
        used.add(value.toLocaleLowerCase());
      }
      draft.name=draft.name.trim();draft.players=draft.players.map(x=>x.trim()).filter(Boolean);
      showGear();
    });
  }
  function showGear(){
    page('gear','Equipment',showPlayers);
    const total=el('dl',null,'checkout-review checkout-gear-total');
    const totalValue=el('dd');
    const totalRow=el('div',null,'checkout-review-total');
    totalRow.append(el('dt','Total'),totalValue);total.append(totalRow);
    totalValue.setAttribute('aria-live','polite');
    function updateTotal(){
      const rates=padel.rates||{};
      const courtMinor=slotPriceMinor({...draft.slot,kind:draft.kind,duration:draft.duration});
      if(![courtMinor,rates.racketRental,rates.ballRental].every(Number.isFinite)){
        total.hidden=true;return;
      }
      total.hidden=false;
      totalValue.textContent=money(courtMinor+draft.rentals.rackets*Math.round(rates.racketRental*100)+
        draft.rentals.balls*Math.round(rates.ballRental*100));
    }
    for(const [key,label,priceKey] of [['rackets','Rackets','racketRental'],['balls','Balls · set of 3','ballRental']]){
      const row=el('div',null,'checkout-equipment'),text=el('span',null,'checkout-equipment-label');
      text.append(el('strong',label));
      const unit=padel.rates?.[priceKey];
      if(Number.isFinite(unit))text.append(el('small',formatPrice(unit)+(key==='rackets'?' each':' per set')));
      const quantity=el('div',null,'checkout-quantity');const count=el('output');
      count.setAttribute('aria-label',label+' quantity'); count.setAttribute('aria-live','polite');
      const change=(by)=>{draft.rentals[key]+=by;update();updateTotal();};
      const less=button('−','checkout-quantity-button',()=>change(-1));
      const more=button('+','checkout-quantity-button',()=>change(1));
      less.setAttribute('aria-label','Decrease '+label);more.setAttribute('aria-label','Increase '+label);
      function update(){
        count.textContent=String(draft.rentals[key]);
        less.disabled=draft.rentals[key]===0;more.disabled=draft.rentals[key]===4;
      }
      update();quantity.append(less,count,more);row.append(text,quantity);fields.append(row);
    }
    fields.append(total);updateTotal();
    primary('Review booking',getQuote);
  }
  function selection(){
    return {date:draft.date,resource:draft.slot.resource,minute:draft.slot.minute,kind:draft.kind,
      duration:draft.duration,coach:draft.coach,rentals:draft.rentals};
  }
  async function request(data){
    const response=await fetch(checkoutApi,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data),cache:'no-store',signal:AbortSignal.timeout(30000)});
    if(!response.ok){
      const problem=await response.json().catch(()=>({}));
      throw Object.assign(new Error(problem.error||'Checkout unavailable. Try again.'),{status:response.status});
    }
    return response.json();
  }
  function setBusy(value){
    busy=value;closeButton.disabled=value;
    for(const node of [...footer.querySelectorAll('button'),...fields.querySelectorAll('input,button,select')]){
      if(value){if(!node.disabled){node.dataset.checkoutBusy='';node.disabled=true;}}
      else if(node.hasAttribute('data-checkout-busy')){delete node.dataset.checkoutBusy;node.disabled=false;}
    }
    shell.setAttribute('aria-busy',String(value));
  }
  function message(err,fallback){return err?.status?err.message:fallback;}
  async function getQuote(){
    if(busy)return;
    const generation=operation;setBusy(true);error.textContent='';
    try{
      const quote=await request({action:'quote',...selection()});
      if(operation!==generation)return;
      if(!Number.isSafeInteger(quote.totalMinor)||quote.totalMinor<=0)throw Error('Invalid quote');
      draft.quote=quote;draft.accepted=false;showReview();
    }catch(err){
      if(operation!==generation)return;
      error.textContent=message(err,'Could not load the price. Try again.');
      if(err.status===409)void refreshCalendar();
    }finally{if(operation===generation)setBusy(false);}
  }
  function reviewRow(list,key,value,cls){
    const row=el('div',null,cls||'checkout-review-row');
    row.append(el('dt',key),el('dd',value));list.append(row);
  }
  function showReview(){
    page('review','Review booking',showGear);
    const quote=draft.quote,summary=el('dl',null,'checkout-review');
    reviewRow(summary,draft.coach?'Coaching':'Court hire',money(quote.courtMinor));
    reviewRow(summary,'Booked by',draft.name);
    if(draft.players.length)reviewRow(summary,draft.split?'Split with':'Players',draft.players.join(', '));
    if(draft.rentals.rackets)reviewRow(summary,'Racket rental × '+draft.rentals.rackets,money(draft.rentals.rackets*quote.racketUnitMinor));
    if(draft.rentals.balls)reviewRow(summary,'Ball set × '+draft.rentals.balls,money(draft.rentals.balls*quote.ballUnitMinor));
    reviewRow(summary,'Total',money(quote.totalMinor),'checkout-review-total');
    fields.append(summary);
    const policy=el('div',null,'checkout-policy');
    const atClub=quote.checkoutMode==='club';
    policy.append(el('strong',quote.terms?'Payment & cancellation':'Payment'),el('p',atClub?'Pay at the club.':'Full payment confirms your booking.'));
    if(quote.terms)policy.append(el('p',quote.terms));
    const rules=button('Court rules','checkout-secondary',()=>courtRules.showModal());
    policy.append(rules);fields.append(policy);
    const consent=el('label',null,'checkout-consent'),check=el('input');
    check.type='checkbox';check.checked=draft.accepted;
    check.onchange=()=>{draft.accepted=check.checked;error.textContent='';};
    consent.append(check,quote.terms?'I accept the booking terms and court rules.':'I accept the court rules.');fields.append(consent);
    const pay=primary(atClub?'Confirm booking':'Continue to payment',()=>{
      if(!draft.accepted){error.textContent=quote.terms?'Accept the booking terms to continue.':'Accept the court rules to continue.';check.focus();return;}
      if(atClub)void submitBooking('defer');else showMethods();
    });
    if(!atClub && (!quote.terms?.trim() || !quote.termsVersion || !quote.channels?.length)){
      pay.disabled=true;check.disabled=true;
      error.textContent='Online payment is unavailable. Please contact the club.';
    }
  }
  function showMethods(){
    page('method','Payment',showReview);
    const {totalMinor,channels}=draft.quote;
    const summary=el('dl',null,'checkout-review');
    reviewRow(summary,'Total',money(totalMinor),'checkout-review-total');fields.append(summary);
    if(channels.length===1){
      primary(draft.split?'Get payment links':'Pay '+money(totalMinor),()=>submitBooking('hold',channels[0].value));return;
    }
    options(...channels.map(c=>option(c.label,null,()=>submitBooking('hold',c.value))));
  }
  function storePending(){
    try{
      if(pending)window.sessionStorage.setItem(recordKey,JSON.stringify(pending));
      else window.sessionStorage.removeItem(recordKey);
    }catch{}
  }
  async function submitBooking(action,channel){
    if(busy || !draft.accepted)return;
    const selected={...selection(),name:draft.name,players:draft.players,split:draft.split,termsAccepted:true,termsVersion:draft.quote.termsVersion,expectedPrice:draft.quote.totalMinor/100};
    const fingerprint=JSON.stringify(selected);
    if(draft.fingerprint!==fingerprint){draft.fingerprint=fingerprint;draft.id=crypto.randomUUID();}
    const generation=operation;setBusy(true);error.textContent='';
    try{
      const result=await request({action,id:draft.id,...selected,channel});
      if(operation!==generation)return;
      if(result.reference!==draft.id)throw Error('Missing booking reference');
      if(action==='defer'){
        if(result.status!=='confirmed'||result.paymentMode!=='club')throw Error('Unconfirmed booking');
        showPayment(result);return;
      }
      if(!result.token)throw Error('Missing checkout token');
      pending={id:result.reference,token:result.token,date:draft.date,kind:draft.kind,coach:draft.coach,duration:draft.duration,
        slot:{resource:draft.slot.resource,minute:draft.slot.minute}};
      storePending();showPayment(result);void refreshCalendar();
      const share=result.shares?.length===1?result.shares[0]:null;
      const url=share&&!share.paid&&safeLink(share.paymentUrl);
      if(result.status==='pending'&&url)location.assign(url);
    }catch(err){
      if(operation!==generation)return;
      if(err.status===409)void refreshCalendar();
      if(err.status===412){
        setBusy(false);showGear();await getQuote();
        if(operation===generation && step==='review')error.textContent=err.message;
        return;
      }
      error.textContent=message(err,'Could not start checkout. Try again.');
    }finally{if(operation===generation)setBusy(false);}
  }
  function closePayment(){modal.close();}
  async function deferHeld(){
    if(busy||!pending)return;
    const current=pending;
    const generation=operation;setBusy(true);
    try{
      const result=await request({action:'deferHeld',id:current.id,token:current.token});
      if(operation!==generation || pending!==current)return;
      if(result.reference!==current.id || result.status!=='confirmed' || result.paymentMode!=='club')throw Error('Unconfirmed booking');
      showPayment(result);
    }catch(err){
      if(operation!==generation || pending!==current)return;
      error.textContent=message(err,'Could not confirm the booking. Check payment and try again.');
      scheduleStatus();
    }finally{if(operation===generation)setBusy(false);}
  }
  function safeLink(url){
    if(!url)return null;
    try{
      const link=new URL(url,location.origin);
      return link.origin===location.origin && link.pathname==='/api/booking-checkout' && link.searchParams.has('pay')?link.href:null;
    }catch{return null;}
  }
  function showPayment(result){
    clearTimeout(timer);
    const confirmed=result.status==='confirmed',expired=result.status==='expired',review=result.status==='review';
    page('payment',confirmed?'Booking confirmed':expired?'Checkout expired':review?'Payment under review':result.canDefer?'Payment options':'Complete payment');
    if(confirmed||expired||review){
      if(confirmed){
        const receipt=el('dl',null,'checkout-review');
        const kind=pending?.kind??draft?.kind;
        if(kind)reviewRow(receipt,'Session',kind==='coaching'?'Coaching':'Play padel');
        if(Number.isSafeInteger(result.totalMinor))reviewRow(receipt,result.paymentMode==='club'?'Due at club':'Amount paid',money(result.totalMinor),'checkout-review-total');
        fields.append(receipt);
        if(pending?.date || draft?.date)day.value=pending?.date || draft.date;
      }else if(review){
        fields.append(el('p','Contact the club about this payment.','checkout-payment-status'));
      }
      if(review&&pending)fields.append(el('small',result.reference||pending.id,'checkout-reference'));
      pending=null;storePending();void refreshCalendar();primary('Done',closePayment);return;
    }
    if(result.expiresAt){
      const until=new Date(result.expiresAt);
      if(!Number.isNaN(+until))fields.append(el('p','Held until '+new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Bangkok',hour:'numeric',minute:'2-digit',hour12:true}).format(until)+' (Samui)','checkout-payment-status'));
    }
    const list=el('div',null,'checkout-shares');fields.append(list);
    for(const [index,share] of (result.shares||[]).entries()){
      const row=el('div',null,'checkout-share');
      const name=share.name||(!index?draft?.name:draft?.players[index-1])||(result.shares.length>1?'Payer '+(index+1):'Payment');
      const label=el('span',null,'checkout-share-label');label.append(el('strong',name),el('small',money(share.amountMinor)));
      row.append(label);list.append(row);
      const url=safeLink(share.paymentUrl);
      if(share.paid){row.append(el('span','Paid','checkout-share-status'));continue;}
      if(!url){row.append(el('span','Pending','checkout-share-status'));continue;}
      const link=el('a','Pay '+money(share.amountMinor),'primary checkout-pay-link');
      link.href=url;link.target='_blank';link.rel='noopener noreferrer';row.append(link);
      if(result.shares.length>1){
        const copy=button('Copy link','checkout-secondary',async()=>{
          try{
            await navigator.clipboard.writeText(url);
            copy.textContent='Copied';setTimeout(()=>{copy.textContent='Copy link';},1800);
          }catch{
            const field=nameInput('Payment link',url,()=>{});const input=field.querySelector('input');input.readOnly=true;
            copy.replaceWith(field);input.focus();input.select();
          }
        });
        copy.setAttribute('aria-label','Copy payment link for '+name);row.append(copy);
      }
    }
    if(result.error)error.textContent=result.error;
    if(result.canDefer){
      primary('Book and pay at the club',deferHeld);
    }else primary('Check payment',()=>checkPayment());
    scheduleStatus();
  }
  function scheduleStatus(){
    clearTimeout(timer);
    if(modal.open&&pending)timer=setTimeout(()=>{if(!document.hidden)void checkPayment(true);else scheduleStatus();},6500);
  }
  let lastStatus='';
  async function checkPayment(quiet=false){
    if(!pending||busy)return;
    const current=pending;
    const gen=operation;
    if(!quiet)setBusy(true);
    try{
      const result=await request({action:'status',id:current.id,token:current.token});
      if(operation!==gen||pending!==current||!modal.open)return;
      const signature=JSON.stringify([result.status,result.shares,result.error,result.expiresAt,result.canDefer,result.paymentMode]);
      if(!quiet || signature!==lastStatus){lastStatus=signature;showPayment(result);}
      else scheduleStatus();
    }catch(err){
      if(operation!==gen||pending!==current)return;
      if(err.status===404){
        pending=null;storePending();page('payment','Checkout unavailable');primary('Done',closePayment);
      }else{
        if(!quiet)error.textContent=message(err,'Could not check payment. Try again.');scheduleStatus();
      }
    }finally{if(!quiet&&operation===gen)setBusy(false);}
  }
  async function showPayerReceipt(quiet=false){
    const gen=operation;
    try{
      const receipt=await request({action:'receipt'});
      if(gen!==operation)return;
      openDialog();
      const complete=receipt.status==='confirmed',expired=receipt.status==='expired',review=receipt.status==='review';
      page('payment',complete?'Booking confirmed':review?'Payment under review':receipt.paid?'Share paid':expired?'Checkout expired':'Payment pending');
      if(receipt.paid && Number.isSafeInteger(receipt.amountMinor)){
        const detail=el('dl',null,'checkout-review');reviewRow(detail,'Amount paid',money(receipt.amountMinor));fields.append(detail);
      }
      if(review)fields.append(el('p','Contact the club about this payment.','checkout-payment-status'));
      if(complete || receipt.paid || expired || review){primary('Done',closePayment);void refreshCalendar();return;}
      primary('Check payment',()=>showPayerReceipt());
      clearTimeout(timer);timer=setTimeout(()=>{if(modal.open)void showPayerReceipt(true);},6500);
    }catch(err){
      if(gen!==operation || err.status===404)return;
      if(!quiet){
        openDialog();page('payment','Payment status');error.textContent='Could not check payment. Try again.';
        primary('Check payment',()=>showPayerReceipt());
      }
    }
  }
  function resumePayment(){
    const currentUrl=new URL(location.href);
    const returned=currentUrl.searchParams.get('payment')==='returned';
    if(returned){currentUrl.searchParams.delete('payment');history.replaceState(history.state,'',currentUrl);}
    if(!pending){
      try{const saved=JSON.parse(window.sessionStorage.getItem(recordKey)||'null');if(saved?.id&&saved.token)pending=saved;}catch{}
    }
    if(!pending){
      if(returned)void showPayerReceipt();
      return returned;
    }
    openDialog();page('payment','Checking payment');primary('Check payment',()=>checkPayment());void checkPayment();
    return true;
  }
  function open(slot,choices){
    if(resumePayment())return;
    operation++;origin={date:day.value,slot,choices,scrollTop:calendarViewport.scrollTop};selectedOffers=[];
    draft={date:origin.date,slot,kind:'play',duration:null,coach:null,name:'',players:[],split:false,rentals:{rackets:0,balls:0}};
    showType();openDialog();
  }
  modal.addEventListener('cancel',event=>{if(busy)event.preventDefault();});
  modal.addEventListener('close',()=>{if(!pickingLessonTime&&!modal.open){operation++;clearTimeout(timer);setBusy(false);}});
  document.addEventListener('visibilitychange',()=>{if(!document.hidden&&modal.open&&pending)void checkPayment(true);});
  return {open,resumePayment,renderCoaching,leaveCoaching,exitCoaching};
}
