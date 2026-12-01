/* Chat de groupe privé : réservé aux comptes inscrits dans la table des membres */
(function(){
  const $=i=>document.getElementById(i),C=window.tfCloud,T="/rest/v1/tradeflow_chat",list=$("chatlist"),main=document.querySelector("main");
  let hold=0;
  const show=t=>$("chatstate").textContent=t,info=t=>{if(Date.now()>hold)show(t)},alarm=t=>{hold=Date.now()+8000;show(t)},ready=v=>{$("chatform").hidden=!v;list.hidden=!v};
  const badge=n=>{$("ccount").textContent=n?(n>99?"99+":n):"";$("menubtn").classList.toggle("unread",!!n)};
  if(!C){ready(false);info("Le chat utilise la synchronisation : renseignez d'abord le fichier config.js de votre site.");return}
  let uid=null,me=null,timer=0,running=null,again=false,round=0,failed="";
  const shown=new Map();
  const visible=()=>location.hash==="#chat"&&!document.hidden&&!main.hidden;
  const mark=()=>"tradeflow-lu-"+uid;
  const lastRead=()=>{try{return Number(localStorage.getItem(mark()))||0}catch{return 0}};
  const clear=()=>{shown.clear();list.textContent="";badge(0);$("chatwho").textContent=""};
  const when=iso=>{const d=new Date(iso),h=d.toLocaleTimeString("fr-FR",{hour:"2-digit",minute:"2-digit"});
    return d.toDateString()===new Date().toDateString()?h:d.toLocaleDateString("fr-FR",{day:"2-digit",month:"2-digit"})+" "+h};
  function bubble(m){
    const e=document.createElement("article"),head=document.createElement("header"),who=document.createElement("b"),time=document.createElement("time"),text=document.createElement("p");
    e.className="cmsg"+(m.user_id===uid?" mine":"");e.dataset.id=m.id;who.textContent=m.author;time.textContent=when(m.created_at);time.dateTime=m.created_at;text.textContent=m.body;
    head.append(who,time);
    if(m.user_id===uid||me.admin){const x=document.createElement("button");x.type="button";x.className="cdel";x.textContent="×";x.title="Supprimer";x.setAttribute("aria-label","Supprimer le message");
      x.onclick=async()=>{if(!confirm("Supprimer ce message pour tout le monde ?"))return;
        try{await C.api(`${T}?id=eq.${m.id}`,{method:"DELETE"});await tick()}catch{alarm("La suppression a échoué. Réessayez.")}};head.append(x)}
    e.append(head,text);return e;
  }
  async function refresh(){
    const s=C.session();
    if(!s){if(uid)$("chattext").value="";uid=me=null;hold=0;clear();ready(false);info("Connectez-vous dans Paramètres → Synchronisation entre téléphones pour utiliser le chat.");return}
    if(s.uid!==uid){if(uid)$("chattext").value="";uid=s.uid;me=null;hold=0;clear();info("Chargement…");ready(false)}
    const stale=()=>C.session()?.uid!==uid;
    const check=async()=>{
      const members=await C.api("/rest/v1/tradeflow_members?select=user_id,pseudo,admin&order=pseudo");
      if(stale())return false;
      const mine=members.find(m=>m.user_id===uid);
      if(!mine){me=null;clear();ready(false);hold=0;info("Votre compte n'est pas encore membre du chat. Demandez à l'administrateur de vous ajouter.");return false}
      if(me&&me.admin!==mine.admin){shown.clear();list.textContent=""}
      me=mine;$("chatwho").textContent=`${me.pseudo} · ${members.length} membre${members.length>1?"s":""}`;return true;
    };
    if((!me||round++%10===0)&&!await check())return;
    const index=await C.api(T+"?select=id,user_id&order=id.desc&limit=100");
    if(stale()||!me)return;
    if(!index.length&&!await check())return;
    ready(true);
    const near=list.scrollHeight-list.scrollTop-list.clientHeight<80,ids=new Set(index.map(m=>m.id));
    for(const [id,e] of shown)if(!ids.has(id)){e.remove();shown.delete(id)}
    const missing=index.map(m=>m.id).filter(id=>!shown.has(id));
    if(missing.length){
      const rows=await C.api(`${T}?select=id,user_id,author,body,created_at&id=in.(${missing.join(",")})&order=id.asc`);
      if(stale())return;
      for(const m of rows){if(shown.has(m.id))continue;const e=bubble(m),next=[...list.children].find(c=>Number(c.dataset.id)>m.id);list.insertBefore(e,next||null);shown.set(m.id,e)}
      if(near&&visible())list.scrollTop=list.scrollHeight;
    }
    info(shown.size?"":"Aucun message pour l'instant. Lancez la discussion.");
    const top=index[0]?.id||0;
    if(visible()){try{localStorage.setItem(mark(),top)}catch{}badge(0)}
    else badge(index.filter(m=>m.id>lastRead()&&m.user_id!==uid).length);
  }
  async function once(){
    if(document.hidden)return;
    try{await refresh();failed=""}
    catch(e){failed=e.code;info(e.code==="reseau"?"Hors connexion : le chat reprendra au retour du réseau."
      :e.code==="session"?"Session expirée : reconnectez-vous dans Paramètres."
      :e.code==="PGRST205"||e.code==="42P01"?"Chat non installé : exécutez le fichier 3-supabase-chat.sql dans Supabase."
      :"Le chat est indisponible pour le moment.")}
  }
  /* une seule actualisation à la fois ; la promesse se termine quand les données sont à jour */
  function tick(){
    if(running){again=true;return running}
    clearTimeout(timer);
    return running=(async()=>{do{again=false;await once()}while(again);running=null;timer=setTimeout(tick,visible()&&!failed?4000:30000)})();
  }
  async function opened(){await tick();if(location.hash==="#chat")list.scrollTop=list.scrollHeight}
  $("chatform").addEventListener("submit",async ev=>{
    ev.preventDefault();const box=$("chattext"),body=box.value.trim();if(!body||$("chatsend").disabled)return;
    $("chatsend").disabled=true;
    try{await C.api(T,{method:"POST",body:{body},prefer:"return=minimal"});if(box.value.trim()===body)box.value="";hold=0;await tick();list.scrollTop=list.scrollHeight}
    catch(e){alarm(e.code==="P0001"?"Trop de messages : patientez une minute.":e.code==="reseau"?"Hors connexion : votre message n'est pas parti, il reste dans la zone de saisie."
      :"Envoi refusé. Vérifiez que votre compte est membre du chat.")}
    $("chatsend").disabled=false;
  });
  $("chattext").addEventListener("keydown",e=>{if(e.key==="Enter"&&!e.shiftKey&&!e.isComposing&&matchMedia("(pointer:fine)").matches){e.preventDefault();$("chatform").requestSubmit()}});
  addEventListener("hashchange",opened);addEventListener("online",tick);
  document.addEventListener("visibilitychange",()=>{if(!document.hidden)tick()});
  new MutationObserver(()=>{if(!main.hidden)opened()}).observe(main,{attributeFilter:["hidden"]});
  C.on(tick);opened();
})();
