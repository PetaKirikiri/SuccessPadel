// Display only. The original roster ID and name still identify the customer on bookings.
function customerDisplay(member) {
  const clean = value => String(value ?? '').trim().replace(/\s+/g,' ');
  const key = value => clean(value).normalize('NFC').toLowerCase();
  const annotations = [];
  const membership = [];
  const role = /\s+(\((?:dad|mum|mom|son|daughter)\)|\((?:mom|mum|dad)x|dad|mum|mom|daughter|(?:พ่อ|แม่)(?!ค้า|บ้าน)[\p{Script=Thai}A-Za-z]*|ลูก)$/iu;
  const coach = /(?:^|\s)(\(?(?:c[. :\-ฺ]+(?:tong|bia|david|davd|nueng|neung|peta|tae|beer)|coach(?:\s+(?:tong|bia|david|nueng|neung|peta|tae|beer))?|(?:โค้ช|โค๊ช|ครู)(?:\s*(?:เดวิด|ตอง|หนึ่ง))?)\)?)$/i;

  function readable(name) {
    // Change only uniformly upper/lowercase Latin words. Keep mixed case and initials.
    if (/[A-Z]/.test(name) && /[a-z]/.test(name)) return name;
    return name.replace(/\p{Script=Latin}+/gu, word => {
      if (word.length <= 2 && word === word.toUpperCase()) return word;
      return word[0].toUpperCase() + word.slice(1).toLowerCase();
    });
  }

  function extract(value, isNickname) {
    let name = clean(value);
    const annual = name.match(/\s+((?:รายปี(?:\s*หมดอายุ)?|หมดอายุ)\s*(?:(\d{1,2})\/(\d{1,2})\/(\d{4}|\d{2}))?)$/);
    if (annual) {
      const [, original, day, month, year] = annual;
      const iso = year && [year.length===2?'20'+year:year,month.padStart(2,'0'),day.padStart(2,'0')].join('-');
      if (!iso || iso !== member.membershipExpiry || member.type !== 'Member') membership.push(original);
      name = name.slice(0,annual.index);
    }
    const prefix = !isNickname && name.match(/^(\d{3})\s*(?=\p{L})/u);
    if (prefix && (annual || prefix[1] === clean(member.cardNumber) || prefix[1].startsWith('0'))) {
      if (prefix[1] !== clean(member.cardNumber)) membership.unshift(prefix[1]);
      name = name.slice(prefix[0].length);
    }
    // Peel labels from the end so a club or friend note can sit beside a coach label.
    // The old roster uses both a private-use glyph and the Thai mai ek tone mark.
    const contextLabel = /(?:^|\s)(?:#\s*)?(Tps Samui|เพื่อน\s*[\p{L}\p{M}\uF70A]+(?:\s+[\p{L}\p{M}\uF70A]+)?)$/iu;
    const coachLabel = /\s+(\(coach\s+[\p{L}\p{M}]+\)|(?:โค้ช|โค๊ช)\s+[\p{L}\p{M}]+)$/iu;
    const labels = [];
    for (;;) {
      const label = name.match(coachLabel) || name.match(coach) || name.match(contextLabel);
      if (!label || (!isNickname && label.index === 0)) break;
      labels.unshift(label[1].replace(/^\((.*)\)$/,'$1').replace(/\uF70A/g,'\u0E48'));
      name = name.slice(0,label.index);
    }
    annotations.push(...labels);
    // "Son" can be a surname. A lowercase role or an explicit parenthesis is a stronger cue.
    const familyRole = part => part.match(role) || part.match(/\s+(son)$/);
    const parts = name.split(/\s*(,|&|\+|\/|\band\b)\s*/i);
    if (parts.length > 1 && parts.every((part,index) => index%2 || familyRole(part))) {
      // Keep the link between each person and their role on a shared customer record.
      annotations.push(name);
      name = parts.filter((_,index)=>index%2===0).map(part=>part.slice(0,familyRole(part).index)).join(' & ');
    } else if (parts.length===1) {
      const relation = familyRole(name);
      if (relation) {
        const tag=relation[1].replace(/^\((.*)\)$/,'$1').replace(/^\((mom|mum|dad)x$/i,'$1');
        const labels={dad:'Dad',mom:'Mum',mum:'Mum',son:'Son',daughter:'Daughter'};
        annotations.push(labels[tag.toLowerCase()] || tag);
        name = name.slice(0,relation.index);
      } else if (isNickname && /^(?:dad|mom|mum|พ่อ|แม่|ลูก)$/i.test(name)) {
        annotations.push(name);
        name = '';
      }
    }
    return readable(name);
  }

  const fullName = extract(member.name,false) || clean(member.name);
  const nick = extract(member.nickname,true);
  const nickname = key(nick)===key(fullName) ? '' : nick;
  const display = nickname || fullName;
  // An explicit edit, including clearing the note, takes precedence over inferred annotations.
  const noteFor = parts => typeof member.staffNote==='string' ? member.staffNote :
    parts.filter((part,i)=>parts.findIndex(other=>key(other)===key(part))===i).join(' · ');
  const note = noteFor([...annotations,...membership]);
  return {display,fullName,nickname,note,staffNote:note,compactNote:noteFor(annotations)};
}

// Keep inferred notes when staff clean a name, without saving a blank override
// when they add a label. An intentional note edit or clear always wins.
function customerNoteOnSave(previous, member, value) {
  const prior = customerDisplay(previous || {}).note;
  if (value !== prior) return value;
  if (!previous || typeof previous.staffNote === 'string' || !prior ||
      (member.name === previous.name && member.nickname === (previous.nickname || ''))) return;
  const inferred = customerDisplay(member).note.split(' · ').filter(Boolean);
  const missing = prior.split(' · ').filter(part=>!inferred.includes(part));
  if (missing.length) return [...missing,...inferred].join(' · ');
}
