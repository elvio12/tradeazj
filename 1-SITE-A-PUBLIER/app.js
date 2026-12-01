/* Application iPhone et web : base de données locale (IndexedDB), export de fichiers et bouton retour */
(function(){
  const cache=new Map(),subs=[];
  const copy=v=>JSON.parse(JSON.stringify(v));
  const opened=new Promise((ok,ko)=>{
    const r=indexedDB.open("tradeflow",1);
    r.onupgradeneeded=()=>r.result.createObjectStore("docs");
    r.onerror=()=>ko(r.error);
    r.onsuccess=()=>{const db=r.result,c=db.transaction("docs").objectStore("docs").openCursor();
      c.onerror=()=>ko(c.error);
      c.onsuccess=()=>{const cur=c.result;if(!cur){ok(db);return}cache.set(cur.key,cur.value);cur.continue()}};
  });
  const parent=k=>k.slice(0,k.lastIndexOf("/"));
  const snapshot=path=>({docs:[...cache].filter(([k])=>parent(k)===path).map(([k,v])=>({id:k.slice(path.length+1),data:()=>copy(v)})),metadata:{fromCache:false}});
  function write(db,key,value){
    return new Promise((ok,ko)=>{
      const t=db.transaction("docs","readwrite"),s=t.objectStore("docs");
      if(value===undefined)s.delete(key);else s.put(value,key);
      t.oncomplete=()=>{if(value===undefined)cache.delete(key);else cache.set(key,value);
        for(const x of subs)if(x.path===parent(key))try{x.next(snapshot(x.path))}catch(e){console.error(e)}
        ok()};
      t.onabort=t.onerror=()=>ko(t.error||new Error("écriture impossible"));
    });
  }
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
