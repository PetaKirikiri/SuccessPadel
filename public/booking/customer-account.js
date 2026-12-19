import {phoneKey, phoneMatches} from './customer-phone.js';
import {packageLimit, setPackageRemaining} from './package-balances.js';

if (!bookingGuest) setupCustomerAccounts();

function setupCustomerAccounts() {
  const allowed = () => ['owner','front_desk'].includes(bookingStaffRole);
  const account = memberNode('dialog',null,'modal-back customer-account');
  account.setAttribute('aria-labelledby','account-name');
  account.innerHTML = `<div class="modal">
    <button type="button" class="close" aria-label="Close customer">×</button>
    <header><div class="account-photo"></div><div><h2 id="account-name"></h2><div class="account-meta"></div></div></header>
    <div class="account-contact"><div></div><button type="button" class="account-link">Edit details</button></div>
    <section class="account-loyalty" aria-label="Loyalty card"></section>
    <section class="account-packages">
      <div class="account-heading"><h3>Packages</h3><button type="button" class="account-link">+ Existing package</button></div>
      <div class="account-list"></div>
    </section>
  </div>`;
  const editor = memberNode('dialog',null,'modal-back balance-editor');
  editor.setAttribute('aria-labelledby','balance-title');
  editor.innerHTML = `<form class="modal">
    <h2 id="balance-title"></h2><div class="account-meta"></div>
    <div class="balance-fields"></div>
    <div class="balance-error" role="alert"></div>
    <div class="balance-actions"><button type="button" class="secondary">Cancel</button><button type="submit" class="primary">Save</button></div>
  </form>`;
  document.body.append(account,editor);
  const loyalty = account.querySelector('.account-loyalty');
  const list = account.querySelector('.account-list');
  const form = editor.querySelector('form');
  const fields = form.querySelector('.balance-fields');
  const error = form.querySelector('.balance-error');
  let currentId, generation = 0, saving = false;
  const member = () => memberRecords.find(m => !m.deleted && m.id === currentId);
  const active = version => version === generation && account.open && allowed() && !!member();

  function action(label, fn, accessibleName) {
    const button = memberNode('button',label,'account-link');
    button.type = 'button';
    button.onclick = fn;
    if (accessibleName) button.setAttribute('aria-label',accessibleName);
    return button;
  }
  function close() {
    generation++;
    currentId = null;
    if (editor.open) editor.close();
    if (account.open) account.close();
    account.querySelector('.account-contact + .balance-error')?.remove();
    loyalty.replaceChildren();
    list.replaceChildren();
  }
  window.bookingCustomerAccount = {close};
  account.querySelector('.close').onclick = close;
  account.oncancel = () => close();
  form.querySelector('.secondary').onclick = () => editor.close();
  editor.oncancel = event => { if (saving) event.preventDefault(); };

  document.getElementById('member-rows').addEventListener('click',event => {
    const row = event.target.closest('.customer-row');
    if (!allowed() || !row || event.target.closest('button:not(.member-person),label,input,a,select,textarea')) return;
    currentId = row.dataset.memberId;
    if (!member()) return;
    account.showModal();
    render();
    account.scrollTop = 0;
  });
  function editDetails(phone = false) {
    const version = generation;
    openMember(currentId);
    if (phone) memberField('phone').focus();
    memberModal.addEventListener('close',() => {
      if (version !== generation) return;
      if (active(version)) render();
      else close();
    },{once:true});
  }
  account.querySelector('.account-contact button').onclick = () => editDetails();
  account.querySelector('.account-packages button').onclick = () => editPackage();

  function render() {
    const customer = member();
    const status = customerMembership(customer);
    const expiry = memberExpiry(customer);
    const membership = status === 'regular' ? 'Non-member' :
      (status === 'expired' ? 'Expired' : 'Padel member') + (expiry ? ' · '+memberDate(expiry) : '');
    account.querySelector('.account-photo').replaceChildren(portrait(customer.name,false,customer.id));
    account.querySelector('h2').textContent = customer.name;
    account.querySelector('.account-meta').textContent = [customer.nickname,membership,customer.cardNumber].filter(Boolean).join(' · ');
    const contact = account.querySelector('.account-contact div');
    const details = [customer.phone,customer.email,customer.line && 'LINE '+customer.line,customer.whatsapp && 'WhatsApp '+customer.whatsapp].filter(Boolean);
    contact.replaceChildren(...(details.length ? details : ['No contact details']).map(value => memberNode('span',value)));
    loadLoyalty(++generation);
    renderPackages();
  }

  async function loadLoyalty(version) {
    const customer = member();
    loyalty.removeAttribute('aria-busy');
    const heading = memberNode('div',null,'account-heading');
    heading.append(memberNode('h3','Loyalty card'));
    loyalty.replaceChildren(heading);
    if (!customer.name.trim() || !phoneKey(customer.phone) || phoneMatches(memberRecords,customer.phone).length !== 1) {
      const missing = !phoneKey(customer.phone);
      heading.append(action(missing?'Add phone':'Edit details',() => editDetails(true)));
      loyalty.append(memberNode('div',missing?'Valid phone required':'Check customer name and shared phone number.','account-meta'));
      return;
    }
    loyalty.setAttribute('aria-busy','true');
    try {
      const card = await staffRequest('loyalty-customer',{customerId:customer.id});
      if (active(version)) renderLoyalty(card);
    } catch (failure) {
      if (!active(version)) return;
      heading.append(action('Retry',() => loadLoyalty(++generation)));
      loyalty.append(memberNode('div',failure.message,'balance-error'));
    } finally {
      if (version === generation) loyalty.removeAttribute('aria-busy');
    }
  }

  function renderLoyalty(card) {
    const heading = memberNode('div',null,'account-heading');
    heading.append(memberNode('h3','Loyalty card'),action('Edit',() => editLoyalty(card),'Edit loyalty card'));
    const totals = memberNode('div',null,'account-totals');
    const stamps = memberNode('span',card.stamps+' / 10 stamps');
    const free = memberNode('strong',card.freePlays+(card.freePlays===1?' free play':' free plays'));
    totals.append(stamps,free);
    const balls = memberNode('div',null,'account-stamps');
    balls.setAttribute('aria-hidden','true');
    for (let i=1;i<=10;i++) {
      const ball = memberNode('span',String(i));
      if (i<=card.stamps) {
        ball.className='stamped';
        ball.innerHTML='<svg viewBox="0 0 32 32" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M5 4Q19 16 5 28M27 4Q13 16 27 28"/></svg>';
      }
      balls.append(ball);
    }
    loyalty.replaceChildren(heading,totals,balls);
    const scanned = card.scanned && new Date(card.scanned).toLocaleDateString('en-GB',{timeZone:'Asia/Bangkok',day:'numeric',month:'short',year:'numeric'});
    if (card.ref) loyalty.append(memberNode('div',['#'+card.ref,scanned && 'Last scan '+scanned].filter(Boolean).join(' · '),'account-meta'));
  }

  function renderPackages() {
    const today = bangkokToday();
    const packages = allPackages().filter(p=>p.memberId===currentId);
    const ended = p => p.expires < today || remainingPackage(p)===0;
    packages.sort((a,b)=>Number(ended(a))-Number(ended(b)) || a.expires.localeCompare(b.expires));
    list.replaceChildren();
    if (!packages.length) list.append(memberNode('div','No packages','account-meta'));
    for (const pack of packages) {
      const row = memberNode('div',null,'account-package-row');
      const title = packageProducts[pack.kind]?.name || 'Package';
      const info = memberNode('div');
      const dates = (pack.expires < today ? 'Expired ' : 'Expires ')+memberDate(pack.expires);
      info.append(memberNode('b',title),memberNode('div',dates,'account-meta'));
      row.append(addOnIcon(pack.kind.startsWith('padel')?'padel':'pilates'), info,
        memberNode('strong',remainingPackage(pack)+' / '+pack.count+' left'),
        action('Edit',() => editPackage(pack),'Edit '+title+' '+memberDate(pack.expires)));
      list.append(row);
    }
  }

  function openEditor(title, submit) {
    const version = generation;
    const revision = calendarDataset?.revision;
    form.querySelector('h2').textContent = title;
    form.querySelector('.account-meta').textContent = member().name;
    error.textContent = '';
    form.inert = false;
    form.onsubmit = async event => {
      event.preventDefault();
      if (!active(version) || saving) return;
      saving = true;
      form.inert = true;
      error.textContent = '';
      try {
        await submit(version,revision);
        if (active(version)) editor.close();
      } catch (failure) {
        if (!active(version)) return;
        if (failure.status===409 || revision!==calendarDataset?.revision) {
          editor.close();
          render();
          const notice = memberNode('div','Balances changed. Check the latest amounts before editing.','balance-error');
          notice.setAttribute('role','alert');
          account.querySelector('.account-contact').after(notice);
          account.scrollTop=0;
        } else {
          error.textContent = calendarSaveMessage(failure,'Could not save balance.');
        }
      } finally {
        saving = false;
        form.inert = false;
      }
    };
    account.querySelector('.account-contact + .balance-error')?.remove();
    editor.showModal();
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
    openEditor('Loyalty card',async version => {
      const result = await staffRequest('loyalty-adjust',{
        customerId:currentId,phone:member().phone,expectedVersion:card.version,
        stamps:stamps.valueAsNumber,freePlays:free.valueAsNumber,
      });
      if (active(version)) renderLoyalty(result);
    });
  }

  function editPackage(pack) {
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
    openEditor(pack ? packageProducts[pack.kind]?.name || 'Package' : 'Add existing package', async (version,revision) => {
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
  }
}
