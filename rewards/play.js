import QRCode from 'qrcode'
import {supabase} from '../src/lib/supabaseClient'
const panel=document.querySelector('#panel')
const message=document.querySelector('output')
const label=document.querySelector('small')
async function request(action,params={}){
 const {data,error}=await supabase.rpc('padel_visit',{action,...params})
 if(error) throw new Error(error.message==='Staff only'?'Sign in as an admin':'Connection failed. Try again.')
 message.textContent=data.error||''
 return data
}
function fail(e){message.textContent=e.message}
async function desk(){
 label.textContent='Reception'
 panel.innerHTML='<div id="result"></div><button>New play</button>'
 const result=panel.firstChild
 const button=panel.lastChild
 async function check(ticket){
   const data=await request('check',{ticket})
   if(data.visit || data.expired){
     result.textContent=data.visit ? [data.name,'#'+data.ref,data.visit%10===0?'Free play redeemed':'Paid play '+data.visit%10+' / 9'].filter(Boolean).join(' · ') : 'Code expired'
     button.disabled=false
     sessionStorage.removeItem('deskTicket')
     return
   }
   setTimeout(()=>check(ticket).catch(fail),2500)
 }
 async function display(ticket){
   button.disabled=true
   sessionStorage.setItem('deskTicket',ticket)
   const canvas=document.createElement('canvas')
   await QRCode.toCanvas(canvas,location.origin+'/loyalty-card#'+ticket,{width:600})
   result.replaceChildren(canvas)
   await check(ticket)
 }
 button.onclick=async()=>{
   button.disabled=true
   try{await display((await request('issue')).code)}
   catch(e){button.disabled=false;fail(e)}
 }
 const pending=sessionStorage.getItem('deskTicket')
 if(pending)await display(pending)
}
async function player(){
 let holder=localStorage.getItem('padelRewards')
 if(!holder){holder=crypto.randomUUID();localStorage.setItem('padelRewards',holder)}
 label.textContent='#'+holder.slice(0,6)
 const ticket=location.hash.slice(1)
 const data=await request(ticket?'scan':'read',{holder,ticket:ticket||null})
 history.replaceState(null,'',location.pathname)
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
(location.search==='?desk'?desk():player()).catch(fail)
window.addEventListener('hashchange',()=>{if(location.hash && location.search!=='?desk')player().catch(fail)})
