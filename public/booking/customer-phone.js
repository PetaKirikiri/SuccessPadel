// Compare Thai local and international forms without rewriting the stored display value.
export function phoneKey(value) {
  const text=String(value??'').trim().replace(/[().\s-]/g,'');
  if(!/^\+?\d{7,15}$/.test(text))return '';
  const digits=text.replace(/^\+/,'').replace(/^00(?=66)/,'');
  if(/^660?[2-9]\d{7,8}$/.test(digits))return '66'+digits.slice(2).replace(/^0/,'');
  if(/^0[2-9]\d{7,8}$/.test(digits))return '66'+digits.slice(1);
  return digits;
}

export function phoneMatches(members,value) {
  const key=phoneKey(value);
  return key ? members.filter(m=>!m.deleted && phoneKey(m.phone)===key) : [];
}

export function duplicatePhones(members) {
  const groups=new Map();
  for(const m of members){
    const key=!m.deleted && phoneKey(m.phone);
    if(!key)continue;
    if(!groups.has(key))groups.set(key,[]);
    groups.get(key).push(m.id);
  }
  return [...groups].filter(([,ids])=>ids.length>1);
}
