import QRCode from 'qrcode'
import {supabase} from '../src/lib/supabaseClient'
const panel=document.querySelector('#panel')
const message=document.querySelector('output')
const label=document.querySelector('small')
async function request(action,params={}){
 const {data,error}=action==='daily'
   ? await supabase.rpc('padel_daily_scan',{holder:params.holder})
   : await supabase.rpc('padel_visit',{action,...params})
 if(error) throw new Error('Connection failed. Try again.')
 message.textContent=data.error||''
 return data
}
function fail(e){message.textContent=e.message}
async function desk(){
 label.remove()
 const canvas=document.createElement('canvas')
 canvas.setAttribute('aria-label','Scan for today’s play')
 await QRCode.toCanvas(canvas,location.origin+'/loyalty-card#play',{width:900})
 const caption=document.createElement('p')
 caption.textContent='Scan to stamp your card. No sign-in needed.'
 panel.replaceChildren(canvas,caption)
}
async function player(){
 let holder=localStorage.getItem('padelRewards')
 if(!holder){holder=crypto.randomUUID();localStorage.setItem('padelRewards',holder)}
 label.textContent='#'+holder.slice(0,6)
 const ticket=location.hash.slice(1)
 const data=await request(ticket==='play'?'daily':ticket?'scan':'read',{holder,ticket:ticket||null})
 history.replaceState(null,'','/loyalty-card/my-card')
 const n=data.visit%10
 panel.innerHTML='<form><input maxlength="40" aria-label="Name (optional)" placeholder="Name (optional)" autocomplete="given-name"><button hidden>Save</button></form><section></section><footer><strong></strong><div></div></footer>'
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
   stamp.textContent=i===10?'FREE':i<=n?'✓':i
   if(i<=n || (i===10 && n===9))stamp.className='on'
   panel.querySelector('section').append(stamp)
 }
 panel.querySelector('strong').textContent=n===9?'Free play ready':data.visit && !n && ticket && !data.error?'Free play redeemed':n+' / 9 paid'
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
