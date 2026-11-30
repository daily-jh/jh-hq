(function(){
'use strict';
var b=document.getElementById('hqInstallHome'),d=document.getElementById('hqInstallHelp');if(!b||!d)return;
var promptEvent=null,standalone=()=>window.matchMedia('(display-mode: standalone)').matches||navigator.standalone===true;
function sync(){b.hidden=standalone();}
window.addEventListener('beforeinstallprompt',function(e){e.preventDefault();promptEvent=e;sync();});
window.addEventListener('appinstalled',function(){promptEvent=null;sync();});
b.addEventListener('click',async function(){if(promptEvent){var e=promptEvent;promptEvent=null;try{await e.prompt();await e.userChoice;}catch(err){d.showModal();}sync();}else d.showModal();});
d.querySelector('button').addEventListener('click',function(){d.close();});sync();
})();