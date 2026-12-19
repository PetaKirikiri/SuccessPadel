const ball='<svg viewBox="0 0 60 60" fill="none" stroke="currentColor" stroke-width="2.6"><path d="M9 8C25 20 25 40 9 52M51 8C35 20 35 40 51 52"/></svg>'

import {supabase} from '../src/lib/supabaseClient'
const panel=document.querySelector('#panel')
const message=document.querySelector('output')
const label=document.querySelector('small')
const base='/loyalty-card'
const uuid=/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i
let animation
async function rpc(name,params){
 const {data,error}=await supabase.rpc(name,params)
 if(error) throw new Error(error.message==='Demo limit'?'Too many codes. Try later.':'Connection failed. Try again.')
 return data
}
function fail(error){message.textContent=error.message}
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
 const data=await rpc('demo_card',{holder,code:uuid.test(code)?code:null})
 label.textContent='#'+(data.ref||holder.slice(0,6))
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
 if(location.pathname.replace(/\/$/,'')===base && !location.hash){
   location.replace('/bookings?staff=1&section=loyalty')
   return
 }
 await player(location.hash.slice(1))
}
render().catch(fail)
window.addEventListener('hashchange',()=>render().catch(fail))
