import {phoneKey, phoneMatches} from './customer-phone.js';
import {packageLimit, setPackageRemaining} from './package-balances.js';
import {setupProfilePhoto} from './account-photo.js?v=1';

if (!bookingGuest) setupCustomerAccounts();

function setupCustomerAccounts() {
  const allowed = () => ['owner','front_desk'].includes(bookingStaffRole);
  const account = memberNode('article',null,'customer-account');
  account.id='customer-profile';
  account.hidden=true;
  account.setAttribute('aria-labelledby','account-name');
  account.innerHTML = `<button type="button" class="account-back" aria-label="Back to customers">
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M20 12H4m7-7-7 7 7 7"/></svg>Customers
    </button>
    <header class="account-identity">
      <button type="button" class="account-photo" aria-label="Change customer photo" aria-expanded="false" aria-controls="account-photo-editor">
        <span class="account-picture"></span>
        <span class="account-camera" aria-hidden="true"><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-linejoin="round" stroke-width="2"><path d="M3 6.5h4L9 4h6l2 2.5h4a1 1 0 0 1 1 1V19a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1V7.5a1 1 0 0 1 1-1Z"/><circle cx="12" cy="13" r="4"/></svg></span>
      </button>
      <div><h1 id="account-name" tabindex="-1"></h1><div class="account-membership"></div></div>
      <button type="button" class="account-edit">Edit details</button>
    </header>
    <div id="account-photo-editor" role="group" aria-label="Customer photo" hidden></div>
    <div class="account-details"></div>
    <div class="account-overview">
      <div class="account-note" hidden><b>Staff notes</b><span></span></div>
      <dl class="account-contact"></dl>
      <div class="account-notice balance-error" role="alert"></div>
      <section class="account-packages">
        <div class="account-heading"><h2>Packages</h2><button type="button" class="account-link">+ Existing package</button></div>
        <div class="account-list"></div>
      </section>
      <section class="account-loyalty" aria-label="Loyalty card"></section>
    </div>`;
  customerPage.append(account);
  const name=account.querySelector('h1');
  const editButton=account.querySelector('.account-edit');
  const loyalty=account.querySelector('.account-loyalty');
  const list=account.querySelector('.account-list');
  const notice=account.querySelector('.account-notice');
  const form=memberNode('form',null,'balance-editor');
  form.setAttribute('aria-labelledby','balance-title');
  form.innerHTML=`<h3 id="balance-title" tabindex="-1"></h3>
    <div class="balance-fields"></div>
    <div class="balance-error" role="alert"></div>
    <div class="balance-actions"><button type="button" class="secondary">Cancel</button><button type="submit" class="primary">Save</button></div>`;
  const fields=form.querySelector('.balance-fields');
  const error=form.querySelector('.balance-error');
  const confirmButton=form.querySelector('button[type=submit]');
  const removeButton=action('Remove package',null);
  removeButton.classList.add('remove-package');
  form.querySelector('.balance-actions').prepend(removeButton);
  let currentId, generation=0, saving=false, directoryScroll, editorTrigger;
  const member=()=>memberRecords.find(m=>!m.deleted && m.id===currentId);
  const active=version=>version===generation && !account.hidden && allowed() && !!member();
  const photoButton=account.querySelector('.account-photo');
  const picture=account.querySelector('.account-picture');
  function showPicture(customer) {
    photoButton.disabled=false;
    photoButton.setAttribute('aria-label',memberPhotoSource(customer)?'Change customer photo':'Add customer photo');
    picture.replaceChildren(portrait(customerDisplay(customer).display,false,customer.id));
  }
  const photoEditor=setupProfilePhoto(account, async photo=>{
    const version=generation;
    if (!active(version) || saving || memberFormInline() || form.isConnected) throw Error('Reopen this customer.');
    const workspace=staffWorkspaceVersion;
    const next=memberRecords.map(row=>row.id===currentId?{...row,photo}:row);
    saving=true;
    try {
      await saveBookingMembers(next);
      if (workspace!==staffWorkspaceVersion || !allowed()) return;
      memberRecords=next;
      drawMembers();
      if (active(version)) showPicture(member());
    } finally {
      saving=false;
    }
  });

  function action(label, fn, accessibleName) {
    const button=memberNode('button',label,'account-link');
    button.type='button';
    button.onclick=fn;
    if (accessibleName) button.setAttribute('aria-label',accessibleName);
    return button;
  }

  function clearProfileHistory() {
    if (!history.state?.customerProfile) return;
    const state={...history.state};
    delete state.customerProfile;
    history.replaceState(state,'');
  }
  // A full reload starts in the directory, even if the previous view was a profile.
  clearProfileHistory();

  function open(id, edit=false, fromHistory=false) {
    if (!allowed() || !customerPage.classList.contains('active') || !account.hidden || saving) return;
    currentId=id;
    if (!member()) return;
    directoryScroll={top:window.scrollY, left:customerPage.querySelector('.table-wrap').scrollLeft};
    if (!fromHistory) history.pushState({...history.state,customerProfile:id},'');
    customerPage.classList.add('show-profile');
    account.hidden=false;
    render();
    window.scrollTo(0,0);
    name.focus({preventScroll:true});
    if (edit) editDetails();
  }
  function close(restore=false) {
    if (account.hidden) return;
    const id=currentId;
    generation++;
    currentId=null;
    if (memberFormInline()) closeMember();
    closeEditor(false);
    account.hidden=true;
    customerPage.classList.remove('show-profile');
    name.textContent='';
    photoEditor.close(false);
    picture.replaceChildren();
    account.querySelector('.account-membership').textContent='';
    account.querySelector('.account-note span').textContent='';
    account.querySelector('.account-contact').replaceChildren();
    notice.textContent='';
    loyalty.replaceChildren();
    list.replaceChildren();
    clearProfileHistory();
    if (restore) {
      const row=Array.from(document.querySelectorAll('#member-rows tr')).find(row=>row.dataset.memberId===id);
      (row?.querySelector('.member-person') || customerNav).focus({preventScroll:true});
      customerPage.querySelector('.table-wrap').scrollLeft=directoryScroll.left;
      window.scrollTo(0,directoryScroll.top);
    }
  }
  function back() {
    if (history.state?.customerProfile===currentId) history.back();
    else close(true);
  }
  window.bookingCustomerAccount={open,close};
  window.addEventListener('popstate',event=>{
    if (event.state?.customerProfile) open(event.state.customerProfile,false,true);
    else close(true);
  });
  account.querySelector('.account-back').onclick=back;
  account.addEventListener('keydown',event=>{
    if (event.key!=='Escape' || event.defaultPrevented || saving) return;
    event.preventDefault();
    if (photoEditor.isOpen()) photoEditor.close();
    else if (form.isConnected) closeEditor();
    else back();
  });
  document.getElementById('member-rows').addEventListener('click',event=>{
    const row=event.target.closest('.customer-row');
    if (!row || event.target.closest('button:not(.member-person),label,input,a,select,textarea,form')) return;
    open(row.dataset.memberId);
  });

  function editDetails(phone=false) {
    if (saving || form.isConnected || photoEditor.isOpen()) return;
    photoButton.disabled=true;
    account.querySelector('.account-details').append(memberForm);
    openMember(currentId);
    if (phone) memberField('phone').focus();
  }
  memberForm.addEventListener('profile-edit-end',()=>{
    if (!currentId) return;
    if (!member()) return back();
    render();
    editButton.focus({preventScroll:true});
    window.scrollTo(0,0);
  });
  editButton.onclick=()=>editDetails();
  const addPackage=account.querySelector('.account-packages button');
  addPackage.onclick=()=>editPackage();

  function render() {
    const customer=member();
    const status=customerMembership(customer);
    const expiry=memberExpiry(customer);
    const membership=status==='regular'?'Non-member':status==='expired'?'Membership expired':'Padel member';
    const info=customerDisplay(customer);
    showPicture(customer);
    name.textContent=info.display;
    const note=account.querySelector('.account-note');
    note.hidden=!info.note;
    note.querySelector('span').textContent=info.note;
    account.querySelector('.account-membership').textContent=[membership,customer.cardNumber && 'No. '+customer.cardNumber].filter(Boolean).join(' · ');
    const contact=account.querySelector('.account-contact');
    contact.replaceChildren();
    for (const [label,value] of [
      ['Full name',info.nickname && info.fullName],['Phone',customer.phone || '—'],['Email',customer.email],
      ['Activities',customerServices(customer).map(s=>s==='padel'?'Padel':'Pilates').join(' · ')],
      ['LINE ID',customer.line],['WhatsApp',customer.whatsapp],
      ['Member since',status!=='regular' && customer.signup && memberDate(customer.signup)],
      [status==='expired'?'Expired':'Membership expires',status!=='regular' && expiry && memberDate(expiry)],
    ]) {
      if (!value) continue;
      const pair=memberNode('div');
      pair.append(memberNode('dt',label),memberNode('dd',value));
      contact.append(pair);
    }
    renderPackages();
    loadLoyalty(++generation);
  }

  function loyaltyRow(value,button) {
    loyalty.replaceChildren(memberNode('h2','Loyalty card'),memberNode('span',value));
    if (button) loyalty.append(button);
  }
  async function loadLoyalty(version) {
    const customer=member();
    loyalty.removeAttribute('aria-busy');
    if (!customer.name.trim() || !phoneKey(customer.phone) || phoneMatches(memberRecords,customer.phone).length!==1) {
      const missing=!phoneKey(customer.phone);
      loyaltyRow(missing?'Valid phone required':'Check customer name and shared phone number.',
        action(missing?'Add phone':'Edit details',()=>editDetails(true)));
      return;
    }
    loyaltyRow('—');
    loyalty.setAttribute('aria-busy','true');
    try {
      const card=await staffRequest('loyalty-customer',{customerId:customer.id});
      if (active(version)) renderLoyalty(card);
    } catch (failure) {
      if (!active(version)) return;
      loyaltyRow(failure.message,action('Retry',()=>loadLoyalty(++generation)));
    } finally {
      if (version===generation) loyalty.removeAttribute('aria-busy');
    }
  }

  function renderLoyalty(card) {
    const free=card.freePlays ? ' · '+card.freePlays+(card.freePlays===1?' free play':' free plays') : '';
    loyaltyRow(card.stamps+'/10 stamps'+free,action('Edit',()=>editLoyalty(card),'Edit loyalty card'));
  }

  function renderPackages() {
    const today = bangkokToday();
    const packages = allPackages().filter(p=>p.memberId===currentId);
    const removed = packages.filter(p=>p.removed);
    const history = memberNode('details',null,'removed-packages');
    history.append(memberNode('summary','Removed packages ('+removed.length+')'));
    const ended = p => p.expires < today || remainingPackage(p)===0;
    packages.sort((a,b)=>Number(ended(a))-Number(ended(b)) || a.expires.localeCompare(b.expires));
    list.replaceChildren();
    if (packages.length===removed.length) list.append(memberNode('div','No packages','account-meta'));
    for (const pack of packages) {
      const row = memberNode('div',null,'account-package-row');
      const title = packageProducts[pack.kind]?.name || 'Package';
      const info = memberNode('div');
      const dates = (pack.expires < today ? 'Expired ' : 'Expires ')+memberDate(pack.expires);
      info.append(memberNode('b',title),memberNode('div',dates,'account-meta'));
      row.append(addOnIcon(pack.kind.startsWith('padel')?'padel':'pilates'), info,
        memberNode('strong',remainingPackage(pack)+' / '+pack.count+' left'),
        pack.removed
          ? action('Restore',()=>changePackageStatus(pack,row),'Restore '+title+' '+memberDate(pack.expires))
          : action('Edit',() => editPackage(pack,row),'Edit '+title+' '+memberDate(pack.expires)));
      (pack.removed?history:list).append(row);
    }
    if (removed.length) list.append(history);
  }

  function changePackageStatus(pack,row) {
    const verb=pack.removed?'Restore':'Remove';
    const title=packageProducts[pack.kind]?.name || 'package';
    fields.replaceChildren(memberNode('div',remainingPackage(pack)+' / '+pack.count+' left · '+
      memberDate(pack.purchased)+' – '+memberDate(pack.expires),'account-meta'));
    openEditor(verb+' '+title+'?',row,async (version,revision)=>{
      const rows=allPackages();
      const target=rows.find(item=>item.id===pack.id && item.memberId===currentId);
      if (revision!==calendarDataset?.revision || !target || target.removed!==pack.removed) {
        throw Error('Package changed. Reopen the customer.');
      }
      // Keep receipts and session links, including credits already used.
      if (pack.removed) delete target.removed;
      else target.removed=true;
      await writeCalendarRows(packageKey,rows);
      if (!active(version)) return;
      drawMembers();
      renderPackages();
    });
    confirmButton.textContent=verb+' package';
    confirmButton.classList.toggle('confirm-removal',!pack.removed);
  }

  function closeEditor(restore=true) {
    photoButton.disabled=false;
    form.remove();
    fields.replaceChildren();
    form.onsubmit=null;
    removeButton.onclick=null;
    account.classList.remove('editing-balance');
    if (restore) (editorTrigger?.isConnected ? editorTrigger : name).focus({preventScroll:true});
    editorTrigger=null;
  }
  form.querySelector('.secondary').onclick=()=>closeEditor();

  function openEditor(title, target, submit) {
    removeButton.hidden=true;
    confirmButton.classList.remove('confirm-removal');
    confirmButton.textContent='Save';
    photoButton.disabled=true;
    const version=generation;
    const revision=calendarDataset?.revision;
    editorTrigger=target.querySelector('button');
    form.querySelector('h3').textContent=title;
    error.textContent='';
    form.inert=false;
    form.onsubmit=async event=>{
      event.preventDefault();
      if (!active(version) || saving) return;
      saving=true;
      form.inert=true;
      error.textContent='';
      try {
        await submit(version,revision);
        if (active(version)) closeEditor();
      } catch (failure) {
        if (!active(version)) return;
        if (failure.status===409 || revision!==calendarDataset?.revision) {
          closeEditor();
          render();
          notice.textContent='Balances changed. Check the latest amounts before editing.';
          notice.scrollIntoView({block:'nearest'});
        } else {
          error.textContent=calendarSaveMessage(failure,'Could not save balance.');
        }
      } finally {
        saving=false;
        form.inert=false;
      }
    };
    notice.textContent='';
    account.classList.add('editing-balance');
    target.after(form);
    form.querySelector('h3').focus({preventScroll:true});
    form.scrollIntoView({block:'nearest'});
  }

  function counter(label, value, max) {
    const row = memberNode('div',null,'balance-counter');
    const group = memberNode('div');
    const input = memberNode('input');
    input.type='number';
    input.inputMode='numeric';
    input.min=0;
    input.max=max;
    input.required=true;
    input.value=value;
    input.setAttribute('aria-label',label);
    const minus = action('−',() => {input.stepDown(); update();},'Decrease '+label.toLowerCase());
    const plus = action('+',() => {input.stepUp(); input.oninput();},'Increase '+label.toLowerCase());
    function update() {
      minus.disabled = input.valueAsNumber <= 0;
      plus.disabled = input.valueAsNumber >= Number(input.max);
    }
    input.oninput=update;
    update();
    group.append(minus,input,plus);
    row.append(memberNode('span',label),group);
    fields.append(row);
    return input;
  }

  function editLoyalty(card) {
    fields.replaceChildren();
    const stamps = counter('Stamps',card.stamps,10);
    const free = counter('Free plays',card.freePlays,999);
    const update = stamps.oninput;
    stamps.oninput = () => {
      if (stamps.valueAsNumber===10 && free.valueAsNumber<999) {
        stamps.value=0;
        free.stepUp();
        free.oninput();
      }
      update();
    };
    if (card.ref) {
      const scanned=card.scanned && new Date(card.scanned).toLocaleDateString('en-GB',{timeZone:'Asia/Bangkok',day:'numeric',month:'short',year:'numeric'});
      fields.append(memberNode('div',['#'+card.ref,scanned && 'Last scan '+scanned].filter(Boolean).join(' · '),'account-meta'));
    }
    openEditor('Edit loyalty card',loyalty,async version => {
      const result = await staffRequest('loyalty-adjust',{
        customerId:currentId,phone:member().phone,expectedVersion:card.version,
        stamps:stamps.valueAsNumber,freePlays:free.valueAsNumber,
      });
      if (active(version)) renderLoyalty(result);
    });
  }

  function editPackage(pack,row) {
    fields.replaceChildren();
    const records = calendarDataset?.records ?? {
      'success-padel-bookings':storedRows('success-padel-bookings'),
      'success-pilates-bookings':storedRows('success-pilates-bookings'),
    };
    const kind = memberNode('select');
    for (const [key,spec] of Object.entries(packageProducts)) kind.add(new Option(spec.name+' × '+spec.count,key));
    if (pack) kind.value=pack.kind;
    else {
      const label = memberNode('label','Package');
      label.append(kind);
      fields.append(label);
    }
    const max = pack ? packageLimit(pack,records) : packageProducts[kind.value].count;
    const remaining = counter('Sessions left',pack ? remainingPackage(pack) : max,max);
    const purchased = memberNode('input'), expires = memberNode('input');
    purchased.type = expires.type = 'date';
    purchased.required = expires.required = true;
    purchased.value = pack?.purchased || bangkokToday();
    expires.value = pack?.expires || packageExpiry(purchased.value,packageProducts[kind.value]);
    if (!pack || pack.imported) {
      const dates = memberNode('div',null,'balance-dates');
      for (const [name,input] of [['Start date',purchased],['Expiry date',expires]]) {
        const label=memberNode('label',name);
        label.append(input);
        dates.append(label);
      }
      fields.append(dates);
      expires.min=purchased.value;
      purchased.onchange=()=>{
        expires.min=purchased.value;
        if (!pack && purchased.value) expires.value=packageExpiry(purchased.value,packageProducts[kind.value]);
      };
      kind.onchange=()=>{
        remaining.max=remaining.value=packageProducts[kind.value].count;
        remaining.oninput();
        purchased.onchange();
      };
    } else fields.append(memberNode('div','Expires '+memberDate(pack.expires),'account-meta'));
    const id=pack?.id || 'package-'+crypto.randomUUID();
    openEditor(pack ? 'Edit '+(packageProducts[pack.kind]?.name || 'package') : 'Add existing package',row || addPackage.parentElement, async (version,revision) => {
      if (revision !== calendarDataset?.revision) throw Error('Calendar changed.');
      const updated = pack ? {...pack} : {id,memberId:currentId,kind:kind.value,count:packageProducts[kind.value].count,imported:true};
      if (updated.imported) {
        updated.purchased=purchased.value;
        updated.expires=expires.value;
      }
      const next=setPackageRemaining(updated,records,remaining.valueAsNumber);
      const rows = allPackages();
      await writeCalendarRows(packageKey, pack ? rows.map(row=>row.id===id?next:row) : [...rows,next]);
      if (!active(version)) return;
      drawMembers();
      renderPackages();
    });
    if (pack) {
      removeButton.hidden=false;
      removeButton.onclick=()=>changePackageStatus(pack,row);
    }
  }
}
