/* Mockup chrome only: ?theme=dark|light, ?shot hides the toggle, toggle button flips the theme. */
(function(){const q=new URLSearchParams(location.search);let t=q.get('theme');
if(!t){try{t=localStorage.getItem('lc-theme')}catch(e){}}
if(t)document.documentElement.setAttribute('data-theme',t);
if(q.has('shot'))document.documentElement.classList.add('shot');
document.addEventListener('DOMContentLoaded',()=>{
 document.querySelectorAll('a.tab').forEach(a=>{const u=new URL(a.getAttribute('href'),location.href);if(t)u.searchParams.set('theme',t);if(q.has('shot'))u.searchParams.set('shot','');a.href=u.pathname.split('/').pop()+u.search});
 const b=document.createElement('button');b.className='mk-toggle';b.textContent='Light / dark';
 b.onclick=()=>{const cur=document.documentElement.getAttribute('data-theme')||(matchMedia('(prefers-color-scheme:dark)').matches?'dark':'light');const n=cur==='dark'?'light':'dark';document.documentElement.setAttribute('data-theme',n);try{localStorage.setItem('lc-theme',n)}catch(e){}};
 document.body.appendChild(b)});})();
/* Cadence ring: draws n week segments around a circle with an open gap at 12 o'clock.
   states: done | now | todo | peak | dl (deload, dashed). Production: port to src/ui/components/CadenceRing.tsx */
function cadenceRing(host,{states,size=120,stroke=10,gap=26,center=''}){
 const n=states.length,R=(size-stroke)/2,c=size/2,span=360-gap,seg=span/n,pad=Math.min(5,seg*.18);
 const pt=(a)=>{const r=(a-90)*Math.PI/180;return [c+R*Math.cos(r),c+R*Math.sin(r)]};
 let p='';states.forEach((s,i)=>{const a0=gap/2+i*seg+pad/2,a1=gap/2+(i+1)*seg-pad/2,[x0,y0]=pt(a0),[x1,y1]=pt(a1);
  const cls={done:'seg-done',now:'seg-now',todo:'trk',peak:'seg-pk',dl:'seg-dl'}[s];
  const dash=s==='dl'?' stroke-dasharray="2 7"':'';const w=s==='now'?stroke+2:stroke;
  p+=`<path class="${cls}" d="M${x0.toFixed(2)} ${y0.toFixed(2)}A${R} ${R} 0 0 1 ${x1.toFixed(2)} ${y1.toFixed(2)}" fill="none" stroke-width="${w}" stroke-linecap="round"${dash}/>`});
 const [dx,dy]=pt(0);
 host.innerHTML=`<svg class="ring" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" role="img" aria-label="${host.dataset.label||''}">${p}<circle cx="${dx}" cy="${dy+0}" r="0" /><text x="${c}" y="${c}" text-anchor="middle" dominant-baseline="central" style="font:400 ${size*.34}px var(--font-display);fill:var(--text);font-variation-settings:'opsz' 144">${center}</text></svg>`}
