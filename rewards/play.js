const ball='<svg viewBox="0 0 60 60" fill="none" stroke="currentColor" stroke-width="2.6"><path d="M9 8C25 20 25 40 9 52M51 8C35 20 35 40 51 52"/></svg>'
import QRCode from 'qrcode'
import {supabase} from '../src/lib/supabaseClient'
const panel=document.querySelector('#panel')
const message=document.querySelector('output')
const label=document.querySelector('small')
const testing = new URLSearchParams(location.search).has('test')
const suffix = testing ? '?test' : ''
async function request(action,params={}){
 if(testing){
   const key='padelRewardsTest'
   const card=JSON.parse(localStorage.getItem(key)||'{"visit":0}')
   if(action==='daily') card.visit++
   if(action==='name') card.name=params.nickname
   localStorage.setItem(key,JSON.stringify(card))
   return card
 }
 const {data,error}=action==='daily'
   ? await supabase.rpc('padel_daily_scan',{holder:params.holder})
   : await supabase.rpc('padel_visit',{action,...params})
 if(error) throw new Error('Connection failed. Try again.')
 message.textContent=data.error||''
 return data
}
function fail(e){message.textContent=e.message}
async function desk(){
 if(testing) label.textContent='TEST'
 else label.textContent='Loyalty Card'
 const canvas=document.createElement('canvas')
 canvas.setAttribute('aria-label','Scan for today’s play')
 await QRCode.toCanvas(canvas,location.origin+'/loyalty-card'+suffix+'#play',{width:900})
 const caption=document.createElement('p')
 caption.textContent='Scan to stamp your card. No sign-in needed.'
 panel.replaceChildren(canvas,caption)
}
async function player(){
 let holder=testing?'test':localStorage.getItem('padelRewards')
 if(!holder){holder=crypto.randomUUID();localStorage.setItem('padelRewards',holder)}
 label.textContent=testing?'TEST · NO VALUE':'#'+holder.slice(0,6)
 const ticket=location.hash.slice(1)
 const data=await request(ticket==='play'?'daily':ticket?'scan':'read',{holder,ticket:ticket||null})
 history.replaceState(null,'','/loyalty-card/my-card'+suffix)
 const n=data.visit%11
 panel.innerHTML='<form><input maxlength="40" aria-label="Name (optional)" placeholder="Name (optional)" autocomplete="given-name"><button hidden>Save</button></form><section></section><footer><strong></strong><div></div></footer>'
 if(testing){
   const add=document.createElement('button')
   add.textContent='Add stamp'
   add.onclick=()=>location.hash='play'
   const reset=document.createElement('button')
   reset.textContent='Reset'
   reset.onclick=()=>{localStorage.removeItem('padelRewardsTest');player().catch(fail)}
   const controls=document.createElement('nav')
   controls.append(add,reset)
   panel.append(controls)
 }
 const input=panel.querySelector('input')
 const save=panel.querySelector('button')
 input.value=data.name||''
 input.oninput=()=>save.hidden=false
 panel.querySelector('form').onsubmit=async e=>{
   e.preventDefault()
   try{await request('name',{holder,nickname:input.value});save.hidden=true;input.blur()}catch(err){fail(err)}
 }
 for(let i=1;i<=10;i++){
   const stamp=document.createElement('span')
   stamp.innerHTML=i<=n?ball:String(i)
   if(i<=n)stamp.className='on'
   if(ticket && !data.error && i===n) stamp.classList.add('hit')
   panel.querySelector('section').append(stamp)
 }
 if(n===10) panel.querySelector('strong').className='ready'
 panel.querySelector('strong').textContent=n===10?'Free play ready':data.visit && !n && ticket && !data.error?'Free play redeemed':n+' / 10 paid'
 panel.querySelector('footer div').textContent=data.visit+(data.visit===1?' visit':' visits')
}
const isDesk=()=>location.pathname.replace(/\/$/,'')==='/loyalty-card' && !location.hash || location.search==='?desk'
function render(){
 if(isDesk()) return desk()
 if(!label.isConnected) document.querySelector('header').append(label)
 return player()
}
render().catch(fail)
window.addEventListener('hashchange',()=>render().catch(fail))
