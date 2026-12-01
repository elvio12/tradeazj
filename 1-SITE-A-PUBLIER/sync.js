/* Synchronisation entre appareils : copie locale d'abord, puis échange avec Supabase quand le réseau est disponible */
(function(){
  const $=i=>document.getElementById(i),S=window.tfStore,SESSION="tradeflow-session",TABLE="/rest/v1/tradeflow_docs";
  const cfg=window.TRADEFLOW_SYNC||{},url=String(cfg.url||"").trim().replace(/\/+(rest\/v1\/?)?$/,""),key=String(cfg.key||"").trim();
  const role=k=>{try{return JSON.parse(atob(k.split(".")[1].replace(/-/g,"+").replace(/_/g,"/"))).role}catch{return null}};
  const watchers=[];let known="",seen="";let session=null,running=false,again=false,fullNext=true,head=0,timer=0,leaving=false;
  const say=t=>$("smsg2").textContent=t,state=t=>$("sstate").textContent=t;
  const read=()=>{try{return JSON.parse(localStorage.getItem(SESSION))}catch{return null}};
  const keep=s=>{session=s;try{s?localStorage.setItem(SESSION,JSON.stringify(s)):localStorage.removeItem(SESSION)}catch{}};
  const fail=(code,status)=>Object.assign(new Error(code),{code,status});

  async function call(path,{method="GET",body,token,prefer}={}){
    const headers={apikey:key};if(token)headers.Authorization="Bearer "+token;
    if(body!==undefined)headers["Content-Type"]="application/json";if(prefer)headers.Prefer=prefer;
    let r;try{r=await fetch(url+path,{method,headers,body:body===undefined?undefined:JSON.stringify(body),cache:"no-store",signal:AbortSignal.timeout(30000)})}catch{throw fail("reseau")}
    const text=await r.text();let json=null;try{json=text?JSON.parse(text):null}catch{}
    if(!r.ok)throw fail(json?.error_code||json?.code||json?.error||"http",r.status);
    return json;
  }
  const fromAuth=j=>({access:j.access_token,refresh:j.refresh_token,expires:Date.now()+(j.expires_in||3600)*1000,uid:j.user.id,email:j.user.email});
  /* un seul renouvellement à la fois, même avec plusieurs onglets */
  const locked=fn=>navigator.locks?navigator.locks.request("tradeflow-session",fn):fn();
  async function token(force){
    const used=session?.access;
    if(!force&&session&&session.expires-Date.now()>60000)return used;
    return locked(async()=>{
      const now=read();if(!now)throw fail("session");
      session=now;if(now.access!==used&&now.expires-Date.now()>60000)return now.access;
      try{keep(fromAuth(await call("/auth/v1/token?grant_type=refresh_token",{method:"POST",body:{refresh_token:now.refresh}})))}
      catch(e){if(e.status===400||e.status===401||e.status===403){keep(null);throw fail("session")}throw e}
      return session.access});
  }
  async function api(path,options){
    try{return await call(path,{...options,token:await token()})}
    catch(e){if(e.status!==401)throw e;return call(path,{...options,token:await token(true)})}
  }
  async function all(query){
    const rows=[];for(let o=0;;o+=1000){const page=await api(`${TABLE}?${query}&limit=1000&offset=${o}`);rows.push(...page);if(page.length<1000)return rows}
  }
  /* Réception : comparaison des numéros de version, puis téléchargement des seuls éléments modifiés */
  async function pull(first){
    const index=await all("select=path,seq,deleted&order=path");
    const meta=await S.meta(),wanted=index.filter(r=>first||(meta.get(r.path)?.seq!==r.seq&&!meta.get(r.path)?.dirty));
    await S.apply(wanted.filter(r=>r.deleted),first);
    const full=wanted.filter(r=>!r.deleted).map(r=>r.path);
    for(let i=0;i<full.length;i+=10){
      const list=full.slice(i,i+10).map(p=>`"${p}"`).join(",");
      await S.apply(await api(`${TABLE}?select=path,data,seq,deleted&path=in.(${encodeURIComponent(list)})`),first);
    }
    head=index.reduce((m,r)=>Math.max(m,r.seq),0);
  }
  const same=uid=>{if(session?.uid!==uid)throw fail("session")};
  async function push(uid){
    same(uid);
    const todo=await S.pending();
    for(let i=0;i<todo.length;){
      const batch=[];let size=0;
      while(i<todo.length&&batch.length<100){const n=JSON.stringify(todo[i].data||null).length;if(batch.length&&size+n>1500000)break;batch.push(todo[i++]);size+=n}
      same(uid);
      const done=await api(TABLE+"?on_conflict=user_id,path&select=path,seq",{method:"POST",prefer:"resolution=merge-duplicates,return=representation",
        body:batch.map(x=>({user_id:session.uid,path:x.path,data:x.data,deleted:x.deleted}))});
      await S.sent(batch,done);
    }
  }
  const MESSAGES={reseau:"Hors connexion : les changements seront envoyés au retour du réseau.",session:"Session expirée : reconnectez-vous.",
    PGRST205:"Table introuvable : exécutez le fichier supabase.sql dans Supabase.","42P01":"Table introuvable : exécutez le fichier supabase.sql dans Supabase.",
    "42501":"Accès refusé par Supabase : relancez le fichier supabase.sql."};
  async function sync(full){
    if(!session||leaving)return false;
    if(full)fullNext=true;
    if(running){again=true;return false}
    running=true;let ok=false;state("Synchronisation…");
    try{
      const run=async()=>{
        const uid=session.uid,owner=await S.owner();
        if(owner&&owner!==uid)throw fail("autre");
        if(!owner||(await S.meta()).get("@pending")){await S.claim(uid);await pull(true);same(uid);await S.link(uid);fullNext=false}
        await push(uid);
        let need=fullNext;
        if(!need){const top=await api(TABLE+"?select=seq&order=seq.desc&limit=1");need=(top[0]?.seq||0)!==head}
        if(need){await pull(false);fullNext=false}
        await push(uid);
      };
      await(navigator.locks?navigator.locks.request("tradeflow-sync",run):run());
      ok=true;say("");state("À jour à "+new Date().toLocaleTimeString("fr-FR",{hour:"2-digit",minute:"2-digit"}));
    }catch(e){
      state(e.code==="reseau"?"En attente du réseau":"Non synchronisé");
      say(MESSAGES[e.code]||`La synchronisation a échoué (${e.status||""} ${e.code||e.message}).`);
    }
    running=false;show();
    if(again){again=false;soon()}
    return ok;
  }
  const soon=()=>{clearTimeout(timer);timer=setTimeout(()=>sync(),800)};
  function show(){
    $("sform").hidden=!!session;$("sin").hidden=!session;
    if(session)$("swho").textContent="Compte : "+session.email;else state("Désactivée");
    const now=session?session.uid:"";if(now)seen=now;if(now!==known){known=now;for(const f of watchers)f()}
  }

  $("sform").addEventListener("submit",async ev=>{
    ev.preventDefault();const email=$("semail").value.trim(),password=$("spass").value;
    if(!email||!password){say("Indiquez l'adresse e-mail et le mot de passe du compte de synchronisation.");return}
    $("sgo").disabled=true;say("Connexion…");
    try{
      const s=fromAuth(await call("/auth/v1/token?grant_type=password",{method:"POST",body:{email,password}}));
      const owner=await S.owner();
      if(owner&&owner!==s.uid){
        if(!confirm("Ce téléphone contient les données d'un autre compte. Les effacer d'ici et charger celles de ce compte ? Les changements non synchronisés de l'ancien compte seront perdus."))
          {say("Connexion annulée.");$("sgo").disabled=false;return}
        await S.wipe();keep(s);location.reload();return;
      }
      keep(s);$("sform").reset();fullNext=true;show();await sync(true);
    }catch(e){say(e.code==="reseau"?"Connexion impossible : vérifiez le réseau et l'adresse du projet dans config.js."
      :e.code==="invalid_credentials"||e.code==="invalid_grant"?"Adresse e-mail ou mot de passe incorrect."
      :e.code==="email_not_confirmed"?"Ce compte n'est pas confirmé : recréez-le avec l'option de confirmation automatique."
      :`Connexion refusée (${e.status||""} ${e.code}). Vérifiez config.js.`)}
    $("sgo").disabled=false;
  });
  $("snow").onclick=()=>sync(true);
  $("sout").onclick=async()=>{
    $("sout").disabled=true;await sync(true);
    const left=(await S.pending()).length;
    if(!left||confirm(`${left} changement(s) ne sont pas encore envoyés. Se déconnecter quand même ? Ils restent sur ce téléphone.`)){
      leaving=true;try{await call("/auth/v1/logout?scope=local",{method:"POST",token:session?.access})}catch{}
      keep(null);leaving=false;show();say("Déconnecté. Les données restent sur ce téléphone.");
    }
    $("sout").disabled=false;
  };
  $("spform").addEventListener("submit",async ev=>{
    ev.preventDefault();const a=$("snew").value;
    if(a.length<10){say("Le nouveau mot de passe doit contenir au moins 10 caractères.");return}
    if(a!==$("snew2").value){say("Les deux saisies sont différentes.");return}
    try{await api("/auth/v1/user",{method:"PUT",body:{password:a}});$("spform").reset();say("Mot de passe de synchronisation modifié.")}
    catch(e){say(`Le changement a échoué (${e.code}).`)}
  });

  if(!url||!key){$("sform").hidden=$("sin").hidden=true;state("Non configurée");say("Renseignez le fichier config.js de votre site pour activer la synchronisation.");return}
  if(/^sb_secret_/.test(key)||role(key)==="service_role"){$("sform").hidden=$("sin").hidden=true;state("Bloquée");keep(null);
    say("DANGER : config.js contient une clé secrète. Supprimez-la du site, désactivez-la dans Supabase et utilisez la clé « publishable ».");return}
  session=read();window.tfCloud={api,session:()=>session,on:f=>watchers.push(f)};show();
  S.onChange(()=>{if(session)soon()});
  addEventListener("online",()=>sync(true));
  addEventListener("storage",e=>{if(e.key!==SESSION)return;const next=read();
    /* un autre compte s'est connecté ailleurs : repartir d'une page vierge */
    if(next&&seen&&next.uid!==seen){session=null;location.reload();return}session=next;show()});
  document.addEventListener("visibilitychange",()=>{if(!document.hidden)sync(true)});
  setInterval(()=>{if(!document.hidden)sync()},20000);
  sync(true);
})();
