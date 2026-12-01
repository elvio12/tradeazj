/* Fonctionnement hors ligne de la version web (inutile dans l'application native) */
if(!window.Capacitor&&"serviceWorker" in navigator&&(location.protocol==="https:"||location.hostname==="localhost"))navigator.serviceWorker.register("sw.js").catch(()=>{});
