const ball='<svg viewBox="0 0 60 60" fill="none" stroke="currentColor" stroke-width="2.6"><path d="M9 8C25 20 25 40 9 52M51 8C35 20 35 40 51 52"/></svg>'
import QRCode from 'qrcode'
import {supabase} from '../src/lib/supabaseClient'
const panel=document.querySelector('#panel')
const message=document.querySelector('output')
const label=document.querySelector('small')
const base='/loyalty-card'
const uuid=/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i
let poll, animation
async function rpc(name,params){
 const {data,error}=await supabase.rpc(name,params)
 if(error) throw new Error(error.message==='Demo limit'?'Too many codes. Try later.':'Connection failed. Try again.')
 return data
}
function fail(error){message.textContent=error.message}
async function refreshLog(key){
 const log=document.querySelector('#log')
 if(!log || document.hidden)return
 try{
   const rows=await rpc('demo_scan_log',{desk:key})
   if(!log.isConnected)return
   const list=log.querySelector('ol')
   list.replaceChildren()
   for(const row of rows){
     const entry=document.createElement('li')
     const name=document.createElement('b')
     name.textContent=[row.note,row.player_name&&row.player_name!==row.note?row.player_name:null,'#'+row.ref].filter(Boolean).join(' · ')
     const total=document.createElement('b')
     total.textContent=row.balance+' total'
     const detail=document.createElement('div')
     const time=new Date(row.scanned).toLocaleString('en-GB',{timeZone:'Asia/Bangkok',day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'})
     detail.textContent=time+' · Court '+row.court_no+' · '+row.hours_played+' hr'
     const change=document.createElement('div')
     change.textContent=(row.redeemed?'Free play · ':'')+'+'+row.added
     entry.append(name,total,detail,change)
     list.append(entry)
   }
   if(!rows.length)list.textContent='No scans'
 }catch{log.querySelector('ol').textContent='Unable to load scans'}
}
function maker(key){
 clearTimeout(poll)
 message.textContent=''
 label.textContent='QR maker'
 if(!document.querySelector('#log')){
   document.querySelector('main').insertAdjacentHTML('beforeend','<aside id="log"><h2>Scan history</h2><ol></ol></aside>')
   setInterval(()=>refreshLog(key),10000)
 }
 refreshLog(key)
 panel.innerHTML=`<form class="maker">
 <label>Name (optional)<input name="note" maxlength="40" autocomplete="off"></label>
 <fieldset><legend>Court</legend><div class="choices">${[1,2,3,4].map(i=>`<label><input type="radio" name="court" value="${i}" required><b>${i}</b></label>`).join('')}</div></fieldset>
 <label>Hours played<input name="hours" type="number" min="1" max="24" step="1" required value="1" inputmode="numeric"></label>
 <button class="primary">OK</button></form>`
 const form=panel.firstChild
 form.onsubmit=async e=>{
   e.preventDefault()
   const values=new FormData(form)
   const params={desk:key,court_no:Number(values.get('court')),hours_played:Number(values.get('hours')),note:values.get('note').trim()}
   form.querySelector('button').disabled=true
   try{
     const code=await rpc('demo_make_scan',params)
     const canvas=document.createElement('canvas')
     canvas.setAttribute('aria-label','Single-use play QR')
     await QRCode.toCanvas(canvas,location.origin+base+'/my-card#'+code,{width:900,margin:4})
     message.textContent=''
     panel.innerHTML='<div class="issued"><p></p><div class="code"></div><button class="primary">New QR</button></div>'
     panel.querySelector('p').textContent=[params.note,'Court '+params.court_no,params.hours_played+' hr'].filter(Boolean).join(' · ')
     const box=panel.querySelector('.code')
     box.append(canvas)
     panel.querySelector('button').onclick=()=>maker(key)
     async function check(){
       if(!box.isConnected)return
       try{
         const status=await rpc('demo_scan_status',{code})
         if(!box.isConnected)return
         if(status!=='Open'){box.textContent=status||'Expired';refreshLog(key);return}
       }catch{}
       poll=setTimeout(check,2500)
     }
     poll=setTimeout(check,1800)
   }catch(err){form.querySelector('button').disabled=false;fail(err)}
 }
}
function draw(data){
 const grid=panel.querySelector('section')
 const title=panel.querySelector('strong')
 let count=data.balance-data.earned
 const paint=(hit)=>{
   grid.replaceChildren()
   const n=count===0?0:(count-1)%10+1
   for(let i=1;i<=10;i++){
     const stamp=document.createElement('span')
     stamp.innerHTML=i<=n?ball:String(i)
     if(i<=n)stamp.className='on'
     if(hit&&i===n)stamp.classList.add('hit')
     grid.append(stamp)
   }
   title.className=count>=10?'ready':''
   title.textContent=count>=10?(Math.floor(count/10)>1?Math.floor(count/10)+' free plays':'Free play ready')+(count%10?' + '+count%10:''):data.redeemed&&!count?'Free play redeemed':count+' / 10 paid'
   if(count<data.balance)animation=setTimeout(()=>{count++;paint(true)},data.earned>5?300:650)
 }
 paint(false)
}
async function player(code){
 let holder=localStorage.getItem('padelDemoPlayer')
 if(!holder){holder=crypto.randomUUID();localStorage.setItem('padelDemoPlayer',holder)}
 label.textContent='#'+holder.slice(0,6)
 const data=await rpc('demo_card',{holder,code:uuid.test(code)?code:null})
 history.replaceState(null,'',base+'/my-card')
 message.textContent=data.error||(code&&!uuid.test(code)?'Ask for a new QR code.':'')
 panel.innerHTML='<form><input maxlength="40" aria-label="Name (optional)" placeholder="Name (optional)" autocomplete="given-name"><button hidden>Save</button></form><section></section><footer><strong></strong><div></div></footer>'
 const input=panel.querySelector('input')
 const save=panel.querySelector('button')
 input.value=data.name||''
 input.oninput=()=>save.hidden=false
 panel.querySelector('form').onsubmit=async e=>{
   e.preventDefault()
   try{await rpc('demo_card',{holder,nickname:input.value});save.hidden=true;input.blur()}catch(err){fail(err)}
 }
 panel.querySelector('footer div').textContent=data.visit+(data.visit===1?' visit':' visits')
 draw(data)
}
async function render(){
 clearTimeout(animation)
 clearTimeout(poll)
 const hash=location.hash.slice(1)
 if(location.search==='?desk'||(!hash&&location.pathname.replace(/\/$/,'')===base)){
   let key=localStorage.getItem('padelDemoDesk')
   if(!key){key=crypto.randomUUID();localStorage.setItem('padelDemoDesk',key)}
   maker(key)
 }else{
   document.querySelector('#log')?.remove()
   await player(hash)
 }
}
render().catch(fail)
window.addEventListener('hashchange',()=>render().catch(fail))
