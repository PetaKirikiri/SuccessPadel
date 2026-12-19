import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const script = readFileSync(new URL('../public/booking/customer-display.js',import.meta.url),'utf8');
const customerDisplay = vm.runInNewContext(script+'\ncustomerDisplay');
const customerNoteOnSave = vm.runInNewContext(script+'\ncustomerNoteOnSave');

test('a personal nickname leads while the full name remains available', () => {
  const member=Object.freeze({id:'a',name:'  ALEXANDRA   WELLINGTON ',nickname:'alex'});
  assert.deepEqual({...customerDisplay(member)},{
    display:'Alex', fullName:'Alexandra Wellington', nickname:'Alex', note:'', staffNote:'', compactNote:'',
  });
  assert.equal(customerDisplay({name:'Dan McKenzie',nickname:'DAN MCKENZIE'}).nickname,'');
  assert.equal(customerDisplay({name:'Sao อรุณ'}).display,'Sao อรุณ');
  assert.equal(customerDisplay({name:'Chloë McNeill'}).display,'Chloë McNeill');
  assert.equal(customerDisplay({name:'AJ'}).display,'AJ');
});

test('only recognizable trailing coaching labels move to the staff note', () => {
  for (const tag of ['C Tong','C.David','C.Davd','C Nueng','C ฺBia','Coach David','โค้ชเดวิด','โค้ช','โค้ชหนึ่ง']) {
    const row=customerDisplay({name:'riley '+tag});
    assert.equal(row.display,'Riley');
    assert.equal(row.note,tag);
    assert.equal(row.compactNote,tag);
  }
  const row=customerDisplay({name:'Alex Smith',nickname:'C.David'});
  assert.equal(row.display,'Alex Smith');
  assert.equal(row.nickname,'');
  assert.equal(row.note,'C.David');
  assert.equal(customerDisplay({name:'Alex C Tong',nickname:'C Tong'}).note,'C Tong');
  assert.equal(customerDisplay({name:'Alex Smith',nickname:'Al C Tong'}).display,'Al');
});

test('explicit coach labels keep unfamiliar names, mixed scripts and multiple coaches in notes', () => {
  for (const [name, note] of [
    ['Alex Dale โค้ช david','โค้ช david'],
    ['Alex Dale โค้ช สมชาย','โค้ช สมชาย'],
    ['Alex Dale (Coach Lee)','Coach Lee'],
    ['Alex Dale C David (Coach Lee)','C David · Coach Lee'],
    ['Alex Dale (Coach Tong)','Coach Tong'],
  ]) {
    const row = customerDisplay({name});
    assert.equal(row.display,'Alex Dale');
    assert.equal(row.compactNote,note);
  }
  for (const name of ['โค้ช หนึ่ง','โค้ช สมชาย','Coach Lee','โค้ชหนึ่ง']) {
    const row = customerDisplay({name});
    assert.equal(row.display,name);
    assert.equal(row.note,'');
  }
});

test('club and Thai friend labels are notes even when followed by a coach', () => {
  for (const [suffix, expected] of [
    ['Tps Samui (Coach David)','Tps Samui · Coach David'],
    ['# Tps Samui','Tps Samui'],
    ['C Tong Tps Samui','C Tong · Tps Samui'],
    ['เพื่อนโอเว\uF70Aน','เพื่อนโอเว่น'],
    ['#\u00a0เพื่อนโอเว่น','เพื่อนโอเว่น'],
    ['เพื่อน พี่มิกซ์','เพื่อน พี่มิกซ์'],
    ['เพื่อนBen','เพื่อนBen'],
    ['เพื่อน Peta','เพื่อน Peta'],
    ['เพื่อนพี่อุ๋ย','เพื่อนพี่อุ๋ย'],
  ]) {
    const original=Object.freeze({name:'Alex '+suffix});
    const row=customerDisplay(original);
    assert.equal(row.display,'Alex');
    assert.equal(row.fullName,'Alex');
    assert.equal(row.note,expected);
    assert.equal(row.compactNote,expected);
  }
  const thai=customerDisplay({name:'มาลี เพื่อนโอเว\uF70Aน',nickname:'มาลี เพื่อนโอเว่น'});
  assert.equal(thai.display,'มาลี');
  assert.equal(thai.note,'เพื่อนโอเว่น');
  assert.equal(customerDisplay({name:'Alex',nickname:'# Tps Samui'}).display,'Alex');
  for (const name of ['Alex Samui','Tps Samui','เพื่อนโอเว่น','Alex#156','Alex # 156','Alex Tps Samui Jones']) {
    assert.equal(customerDisplay({name}).display,name);
    assert.equal(customerDisplay({name}).note,'');
  }
});

test('name edits keep inferred notes and respect explicit staff notes and clears', () => {
  const plain={name:'Alex',nickname:''}, club={name:'Alex Tps Samui',nickname:''};
  assert.equal(customerNoteOnSave(plain,club,''),undefined);
  assert.equal(customerNoteOnSave(club,plain,'Tps Samui'),'Tps Samui');
  assert.equal(customerNoteOnSave(club,{...plain,name:'Alex เพื่อนBen'},'Tps Samui'),'Tps Samui · เพื่อนBen');
  assert.equal(customerNoteOnSave(club,plain,''),'');
  assert.equal(customerNoteOnSave(club,plain,'Call first'),'Call first');
  for (const staffNote of ['Weekends','']) {
    const previous={...plain,staffNote};
    assert.equal(customerNoteOnSave(previous,club,staffNote),undefined);
    assert.equal(customerDisplay({...previous,...club}).note,staffNote);
  }
});

test('family labels are readable even with malformed parentheses', () => {
  for (const [name,expected,relation] of [
    ['Robin (Dad)','Robin','Dad'], ['Terry (MomX','Terry','Mum'], ['Benji (Son)','Benji','Son'],
    ['ROBIN พ่อเบนจี้','Robin','พ่อเบนจี้'], ['Robin Dad','Robin','Dad'],
    ['Jamie (DadX','Jamie','Dad'], ['Sam แม่สมชาย','Sam','แม่สมชาย'],
    ['Terry Mum','Terry','Mum'], ['Benji son','Benji','Son'],
  ]) {
    const row=customerDisplay({name});
    assert.equal(row.display,expected);
    assert.equal(row.note,relation);
  }
  const name='Robin (Dad), Terry (MomX and Benji (Son)';
  const shared=customerDisplay({name});
  assert.equal(shared.display,'Robin & Terry & Benji');
  assert.equal(shared.compactNote,name);
});

test('unconfirmed annual and card information stays available outside the directory', () => {
  for (const [name,expected,role,card,date] of [
    ['064 Robin พ่อ รายปี 22/02/27','Robin','พ่อ','064','รายปี 22/02/27'],
    ['065 Terry แม่ รายปี หมดอายุ22/02/27','Terry','แม่','065','รายปี หมดอายุ22/02/27'],
    ['066 Benji ลูก รายปี 22/02/27','Benji','ลูก','066','รายปี 22/02/27'],
  ]) {
    const row=customerDisplay({name});
    assert.equal(row.fullName,expected);
    assert.equal(row.compactNote,role);
    assert.equal(row.staffNote,[role,card,date].join(' · '));
    const matched=customerDisplay({name,cardNumber:card,type:'Member',membershipExpiry:'2027-02-22'});
    assert.equal(matched.staffNote,role);
  }
  const thai=customerDisplay({name:'077สมชาย ตัวอย่าง รายปี หมดอายุ 15/12/26'});
  assert.equal(thai.display,'สมชาย ตัวอย่าง');
  assert.equal(thai.note,'077 · รายปี หมดอายุ 15/12/26');
  assert.equal(thai.compactNote,'');
});

test('explicit staff notes override inferred notes, including a deliberate clear', () => {
  for (const staffNote of ['Linked to another player\nSame contact','']) {
    const member=Object.freeze({name:'Alex C Tong',nickname:'C.David',staffNote});
    const row=customerDisplay(member);
    assert.equal(row.display,'Alex');
    assert.equal(row.staffNote,staffNote);
    assert.equal(row.compactNote,staffNote);
    assert.equal(row.note,staffNote);
  }
});

test('ambiguous surnames, unknown notes and Thai words are not stripped', () => {
  for(const name of ['Oliver Son','Finley ลูกค้าgym','Robins Mumford','Martin David','Coach Lee','Jill C Smith','C.Tong','ชื่อ ไทย','1234 Alex']) {
    const row=customerDisplay({name});
    assert.equal(row.fullName,name);
    assert.equal(row.note,'');
  }
  assert.equal(customerDisplay({name:'   001  '}).fullName,'001');
});

test('membership warnings only cover the final month of a current membership', () => {
  const directory = readFileSync(new URL('../public/booking/customer-directory.js',import.meta.url),'utf8');
  const warning = vm.runInNewContext(directory+'\nmembershipWarning');
  const today = '2026-12-19';
  for (const [expires,expected] of [
    [undefined,''],['2026-12-18',''],[today,'Expires today'],['2026-12-20','1 day left'],
    ['2026-12-30','11 days left'],['2027-01-18','1 month left'],['2027-01-22',''],
  ]) assert.equal(warning(expires,today),expected);
});
