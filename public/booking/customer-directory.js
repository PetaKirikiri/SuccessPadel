// Only the directory and profile use the display name. Balances belong to the original customer ID.
function membershipWarning(expiry, today) {
  if (!expiry) return '';
  const days = (Date.parse(expiry) - Date.parse(today)) / 86400000;
  if (days === 0) return 'Expires today';
  if (days === 1) return '1 day left';
  if (days >= 28 && days <= 31) return '1 month left';
  return days > 1 && days < 28 ? days + ' days left' : '';
}

function directoryIdentity(member, info) {
  const cell = memberNode('td',null,'directory-person');
  const person = memberNode(member.deleted?'div':'button',null,'member-person');
  if (!member.deleted) {
    person.type = 'button';
    person.setAttribute('aria-label','View '+info.display);
    person.setAttribute('aria-controls','customer-profile');
  }
  const photo = memberPhotoSource(member);
  if (photo) {
    const img = new Image();
    img.src = photo;
    img.alt = '';
    img.className = 'member-photo';
    person.append(img);
  } else {
    const initials = info.display.split(/\s+/).map(word=>word[0]).slice(0,2).join('').toUpperCase();
    person.append(memberNode('span',initials,'member-photo member-initials'));
  }
  const text = memberNode('div');
  text.append(memberNode('b',info.display));
  if (info.fullName !== info.display) text.append(memberNode('small',info.fullName));
  person.append(text);
  cell.append(person);
  const cancellations = customerCancellations(member.id);
  if (cancellations.length) {
    const late = cancellations.filter(booking=>booking.late).length;
    cell.append(memberNode('small',cancellations.length+' cancellation'+(cancellations.length===1?'':'s')+
      (late?' · '+late+' late':''),'customer-meta'));
  }
  return cell;
}

function directoryContact(member) {
  const cell = memberNode('td',null,'directory-contact');
  if (member.phone) cell.append(memberNode('div',member.phone));
  if (member.email) cell.append(memberNode('div',member.email));
  if (member.line) cell.append(memberNode('div','LINE · '+member.line));
  if (member.whatsapp && member.whatsapp!==member.phone) cell.append(memberNode('div','WhatsApp · '+member.whatsapp));
  if (!cell.childElementCount) cell.textContent = '—';
  return cell;
}

function directoryNote(member, info) {
  const cell = memberNode('td',null,'directory-note');
  if (member.deleted) {
    cell.textContent = info.compactNote || '—';
    return cell;
  }
  const button = memberNode('button',info.compactNote || '+ Note','customer-note-button');
  button.classList.toggle('empty',!info.compactNote);
  button.type = 'button';
  button.title = info.compactNote || 'Add note';
  button.setAttribute('aria-label',(info.compactNote?'Edit note for ':'Add note for ')+info.display+(info.compactNote?' · '+info.compactNote:''));
  button.onclick = () => {
    const editor = memberNode('form',null,'customer-note-form');
    const input = memberNode('textarea');
    input.setAttribute('aria-label','Staff note for '+info.display);
    input.maxLength = 1000;
    input.rows = 3;
    input.value = info.note;
    const cancel = memberNode('button','Cancel','secondary');
    const save = memberNode('button','Save','primary');
    const error = memberNode('output');
    error.setAttribute('role','alert');
    cancel.type = 'button';
    cancel.onclick = () => { cell.replaceChildren(button); button.focus({preventScroll:true}); };
    editor.onkeydown = event => {
      if (event.key==='Escape' && !editor.inert) cancel.click();
    };
    editor.onsubmit = async event => {
      event.preventDefault();
      const staffNote = input.value.trim();
      if (staffNote===info.note) return cancel.click();
      const next = memberRecords.map(row=>row.id===member.id?{...row,staffNote}:row);
      editor.inert = true;
      try {
        await saveBookingMembers(next);
        memberRecords = next;
        drawMembers();
      } catch (failure) {
        error.textContent = failure.message || 'Could not save note.';
        editor.inert = false;
      }
    };
    editor.append(input,error,cancel,save);
    cell.replaceChildren(editor);
    input.focus();
  };
  cell.append(button);
  return cell;
}

function directoryActions(member, info) {
  const cell = memberNode('td',null,'directory-actions');
  if (member.deleted) {
    const restore = memberNode('button','Restore','secondary');
    restore.setAttribute('aria-label','Restore '+info.display);
    restore.onclick = ()=>setCustomerDeleted(member.id,false);
    cell.append(restore);
    return cell;
  }
  const edit = memberNode('button',null,'directory-edit');
  edit.type = 'button';
  edit.title = 'Edit details';
  edit.setAttribute('aria-label','Edit '+info.display);
  edit.append(bookingIcon('edit'));
  edit.onclick = () => window.bookingCustomerAccount.open(member.id,true);
  const add = memberNode('button','Add-ons','directory-add');
  add.type = 'button';
  add.setAttribute('aria-label','Add-ons for '+info.display);
  add.prepend(bookingIcon('plus'));
  add.onclick = () => {
    packageAccountId = member.id;
    document.getElementById('package-error').textContent = '';
    drawPackageAccount();
    packageModal.showModal();
  };
  cell.append(edit,add);
  return cell;
}

function drawMembers() {
  const table = customerPage.querySelector('table');
  const all = activeCustomerTab==='all';
  const membership = activeCustomerTab!=='pilates';
  const headings = ['Customer','Notes','Contact',...(all?['Activities']:[]),...(membership?['Membership']:[]),'Packages','LINE',''];
  const labels = headings.map(text=>memberNode('th',text));
  labels.at(-2).title = 'LINE notifications';
  table.querySelector('thead tr').replaceChildren(...labels);
  const fragment = document.createDocumentFragment();
  const today = bangkokToday();
  const query = membersSearch.value.trim().toLocaleLowerCase();
  const packages = activePackages();
  const calendar = ['success-padel-bookings','success-pilates-bookings'].map(storedRows);
  for (const member of memberRecords) {
    if (Boolean(member.deleted)!==showDeletedCustomers) continue;
    const info = customerDisplay(member);
    const expires = memberExpiry(member);
    if (query && ![info.display,info.fullName,info.note,member.name,member.nickname,member.cardNumber,
        member.luckyDrawNumber,member.phone,member.email,member.line,member.whatsapp,member.type,member.signup,
        expires].join(' ').toLocaleLowerCase().includes(query)) continue;
    const services = customerServices(member,packages,calendar);
    const status = customerMembership(member);
    if (!showDeletedCustomers && ((!all && !services.includes(activeCustomerTab)) ||
        (activeCustomerTab==='padel' && customerFilter.value!=='all' && customerFilter.value!==status))) continue;

    const row = memberNode('tr',null,member.deleted?'':'customer-row');
    row.dataset.memberId = member.id;
    row.append(directoryIdentity(member,info),directoryNote(member,info),directoryContact(member));
    if (all) {
      const cell = memberNode('td',null,'directory-activities');
      for (const service of services) cell.append(memberNode('span',service==='padel'?'Padel':'Pilates','customer-badge'));
      if (!services.length) cell.textContent = '—';
      row.append(cell);
    }
    if (membership) {
      const cell = memberNode('td',null,'directory-membership');
      if (!services.includes('padel')) cell.textContent = '—';
      else {
        const active = status==='member';
        const label = active?'Member':status==='expired'?'Expired':'Non-member';
        cell.append(memberNode('span',label,'customer-badge '+(active?'customer-member':status==='expired'?'customer-expired':'')));
        const warning = active && membershipWarning(expires,today);
        if (warning) cell.append(memberNode('small',warning,'membership-warning'));
      }
      row.append(cell);
    }
    const packs = memberNode('td',null,'directory-packages');
    for (const pack of packages) {
      if (pack.memberId!==member.id || (!all && (pack.kind.startsWith('padel')?'padel':'pilates')!==activeCustomerTab)) continue;
      const line = memberNode('div',null,'customer-package');
      const expired = pack.expires<today;
      const balance = remainingPackage(pack)+' / '+pack.count+' left';
      line.append(memberNode('b',packageProducts[pack.kind]?.name||'Package'),
        memberNode('span',balance+(expired?' · Expired':''),expired?'customer-meta customer-expired':'customer-meta'));
      packs.append(line);
    }
    if (!packs.childElementCount) packs.textContent='—';
    const line = customerLineCell(member);
    line.className='directory-line';
    row.append(packs,line,directoryActions(member,info));
    fragment.append(row);
  }
  const body = document.getElementById('member-rows');
  body.replaceChildren(fragment);
  document.getElementById('members-empty').hidden = !!body.childElementCount;
  customerFilter.hidden = activeCustomerTab!=='padel';
  for (const button of customerTabs.querySelectorAll('button')) {
    button.setAttribute('aria-selected',String(button.dataset.customerTab===activeCustomerTab));
  }
  syncBookingCustomers();
}
