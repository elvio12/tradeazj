/* Application iPhone et web : base de données locale (IndexedDB), export de fichiers et bouton retour */
(function(){
  const cache=new Map(),subs=[],listeners=[];
  /* Éléments partagés entre appareils : tout sauf la protection par mot de passe, propre à chaque téléphone */
  const ROOT="data/users/local/",SHAPE=/^(?!_verrou$)(_reglages|[A-Za-z0-9-]{1,80}|(_captures\/images|_capital\/mouvements|_taches\/items|_liens\/items)\/[A-Za-z0-9_-]{1,80})$/;
  const rel=k=>k.startsWith(ROOT)&&SHAPE.test(k.slice(ROOT.length))?k.slice(ROOT.length):null;
  const mark=()=>Date.now().toString(36)+Math.random().toString(36).slice(2,8);
  const notify=keys=>{for(const x of subs)if(keys.some(k=>parent(k)===x.path))try{x.next(snapshot(x.path))}catch(e){console.error(e)}};
  const copy=v=>JSON.parse(JSON.stringify(v));
  const opened=new Promise((ok,ko)=>{
    const r=indexedDB.open("tradeflow",2);
    r.onupgradeneeded=()=>{for(const n of ["docs","meta"])if(!r.result.objectStoreNames.contains(n))r.result.createObjectStore(n)};
    r.onerror=()=>ko(r.error);
    r.onsuccess=()=>{const db=r.result,c=db.transaction("docs").objectStore("docs").openCursor();
      c.onerror=()=>ko(c.error);
      c.onsuccess=()=>{const cur=c.result;if(!cur){ok(db);return}cache.set(cur.key,cur.value);cur.continue()}};
  });
  const parent=k=>k.slice(0,k.lastIndexOf("/"));
  const snapshot=path=>({docs:[...cache].filter(([k])=>parent(k)===path).map(([k,v])=>({id:k.slice(path.length+1),data:()=>copy(v)})),metadata:{fromCache:false}});
  function write(db,key,value){
    return new Promise((ok,ko)=>{
      const t=db.transaction(["docs","meta"],"readwrite"),s=t.objectStore("docs"),path=rel(key);
      if(value===undefined)s.delete(key);else s.put(value,key);
      if(path){const m=t.objectStore("meta"),g=m.get(path);g.onsuccess=()=>m.put({seq:g.result&&g.result.seq,dirty:mark()},path)}
      t.oncomplete=()=>{if(value===undefined)cache.delete(key);else cache.set(key,value);
        notify([key]);ok();if(path)for(const f of listeners)f()};
      t.onabort=t.onerror=()=>ko(t.error||new Error("écriture impossible"));
    });
  }
  /* Accès réservé à la synchronisation */
  function run(stores,mode,work){
    return opened.then(db=>new Promise((ok,ko)=>{const t=db.transaction(stores,mode),out={};
      t.oncomplete=()=>ok(out.value);t.onabort=t.onerror=()=>ko(t.error||new Error("stockage indisponible"));work(t,out)}));
  }
  const entries=(store,each,done)=>{const c=store.openCursor();c.onsuccess=()=>{const cur=c.result;if(!cur){done&&done();return}each(cur.key,cur.value);cur.continue()}};
  window.tfStore={
    onChange:f=>listeners.push(f),
    owner:()=>run(["meta"],"readonly",(t,o)=>{const g=t.objectStore("meta").get("@owner");g.onsuccess=()=>o.value=g.result}),
    meta:()=>run(["meta"],"readonly",(t,o)=>{o.value=new Map();entries(t.objectStore("meta"),(k,v)=>o.value.set(k,v))}),
    pending:()=>run(["docs","meta"],"readonly",(t,o)=>{o.value=[];const d=t.objectStore("docs");
      entries(t.objectStore("meta"),(path,m)=>{if(path[0]==="@"||!m.dirty)return;const g=d.get(ROOT+path);
        g.onsuccess=()=>o.value.push({path,mark:m.dirty,data:g.result===undefined?null:g.result,deleted:g.result===undefined})})}),
    sent:(batch,done)=>run(["meta"],"readwrite",t=>{const s=t.objectStore("meta"),seqs=new Map(done.map(r=>[r.path,r.seq]));
      for(const x of batch){const g=s.get(x.path);g.onsuccess=()=>{const m=g.result;if(m&&seqs.has(x.path))s.put({seq:seqs.get(x.path),dirty:m.dirty===x.mark?null:m.dirty},x.path)}}}),
    /* données reçues : un changement local pas encore envoyé est conservé, sauf à la première liaison */
    apply:async(rows,first)=>{const changed=[];
      await run(["docs","meta"],"readwrite",t=>{const d=t.objectStore("docs"),s=t.objectStore("meta");
        for(const r of rows){if(!SHAPE.test(r.path)||(!r.deleted&&(!r.data||typeof r.data!=="object")))continue;
          const g=s.get(r.path);g.onsuccess=()=>{if(!first&&g.result&&g.result.dirty)return;const key=ROOT+r.path;
            if(r.deleted)d.delete(key);else d.put(r.data,key);s.put({seq:r.seq,dirty:null},r.path);changed.push([key,r.deleted?undefined:r.data])}}});
      const keys=changed.filter(([k,v])=>JSON.stringify(cache.get(k))!==JSON.stringify(v)).map(([k,v])=>{if(v===undefined)cache.delete(k);else cache.set(k,v);return k});
      if(keys.length)notify(keys)},
    claim:uid=>run(["meta"],"readwrite",t=>{const s=t.objectStore("meta");s.put(uid,"@owner");s.put(true,"@pending")}),
    /* première liaison : ce qui n'existe que sur ce téléphone est marqué à envoyer */
    link:uid=>run(["docs","meta"],"readwrite",t=>{const s=t.objectStore("meta");
      entries(t.objectStore("docs"),key=>{const path=rel(key);if(!path)return;const g=s.get(path);g.onsuccess=()=>{if(!g.result||g.result.seq===undefined)s.put({dirty:mark()},path)}});
      s.put(uid,"@owner");s.delete("@pending")}),
    wipe:()=>run(["docs","meta"],"readwrite",t=>{const d=t.objectStore("docs");entries(d,k=>{if(rel(k))d.delete(k)});t.objectStore("meta").clear()})
  };
  const database=db=>({collection:path=>({
    onSnapshot:next=>{subs.push({path,next});setTimeout(()=>next(snapshot(path)),0)},
    doc:id=>{const key=path+"/"+id;return{
      get:async()=>({data:()=>cache.has(key)?copy(cache.get(key)):undefined}),
      set:async v=>write(db,key,copy(v)),
      delete:async()=>write(db,key,undefined)}}})});
  const waiting=new Map();let serial=0;
  window.__saved=(id,result)=>{const w=waiting.get(id);if(!w)return;waiting.delete(id);
    if(result==="ok")w.ok();else w.ko(Object.assign(new Error(result),{code:result}))};
  const files={save:({filename,data})=>new Promise((ok,ko)=>{const id=++serial;waiting.set(id,{ok,ko});window.Android.save(id,filename,data)})};
  /* iPhone : la feuille de partage permet d'enregistrer dans « Fichiers » ; ailleurs, téléchargement classique */
  const shared={save:async({filename,data})=>{
    const file=new File([data],filename,{type:"text/csv"});
    if(navigator.canShare&&navigator.canShare({files:[file]})){
      try{await navigator.share({files:[file]})}catch(e){throw Object.assign(new Error("partage"),{code:e.name==="AbortError"?"declined":"error"})}
      return}
    const a=document.createElement("a");a.href=URL.createObjectURL(file);a.download=filename;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(a.href),10000)}};
  window.claude={use:async name=>{
    if(name==="db"){try{const db=await opened;navigator.storage&&navigator.storage.persist&&navigator.storage.persist();return database(db)}catch(e){return null}}
    if(name==="user")return{id:async()=>"local"};
    if(name==="downloads")return window.Android?files:shared;
    return null}};
  /* Renvoie true si le bouton retour a été utilisé par la page */
  window.appBack=function(){
    const id=x=>document.getElementById(x);
    if(!id("gate").hidden){if(mode==="reset"){openGate("unlock");return true}return false}
    if(!id("viewer").hidden){id("viewer").hidden=true;return true}
    if(id("entrybox").open){closeEntry();return true}
    if(id("detail").open){closeDetail();return true}
    if(id("nav").classList.contains("open")){menu(false);return true}
    if(location.hash&&location.hash!=="#accueil"){goPage("accueil");render();return true}
    return false};
})();
