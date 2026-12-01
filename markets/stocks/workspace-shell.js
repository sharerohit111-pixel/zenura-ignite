/* Additive multi-page shell. Keeps existing trading/auth DOM nodes and feature scripts intact. */
(function(){
 'use strict';
 const main=document.querySelector('main.wrap'); if(!main||document.querySelector('.st-appbar')) return;
 const $=(s)=>main.querySelector(s);
 const top=$('.top'),hero=$('.stock-hero'),notice=$('.notice'),workspace=$('.workspace');
 if(!top||!hero||!workspace) return;
 const watch=workspace.querySelector('.watch'),chart=workspace.querySelector('.chart-panel'),ticket=workspace.querySelector('.order-panel');
 const sections={dashboard:[top,hero,notice],chart:[chart,ticket],watchlist:[watch],options:[$('#option-chain-terminal')],portfolio:[$('.portfolio-panel'),$('.derivative-portfolio-panel'),$('.futures-portfolio-panel')],orders:[$('.paper-order-book'),$('.protective-orders-panel')],futures:[$('.futures-margin-panel'),$('.futures-order-panel'),$('.futures-limit-panel')]};
 const titles={dashboard:['Dashboard','Your Indian paper-trading workspace'],chart:['Chart & Trade','Select an instrument, analyze charts and place virtual orders'],watchlist:['Watchlist','Find and manage your saved instruments'],options:['Option Chain','Live option-chain workspace · CE / PE · Paper execution'],portfolio:['Portfolio & P&L','Holdings, positions and performance'],orders:['Orders & History','Pending, filled and protective paper orders'],futures:['Futures Workspace','Margin preview and futures paper tools']};
 const icons={dashboard:'⌂',chart:'⌁',watchlist:'☷',options:'⌗',portfolio:'▣',orders:'▤',futures:'⇄'};
 const navItems=[['dashboard','Dashboard'],['chart','Chart & Trade'],['watchlist','Watchlist'],['options','Option Chain'],['portfolio','Portfolio & P&L'],['orders','Orders & History'],['futures','Futures']];
 const appbar=document.createElement('header');appbar.className='st-appbar';appbar.innerHTML='<a class="st-appbrand" href="#dashboard"><span class="st-appbrand-mark">Z✦</span><span><b>ZENURA <em>IGNITE</em></b><small>S-TRADE · PAPER TRADING</small></span></a><button class="st-menu-button" type="button" aria-label="Open navigation" aria-expanded="false">☰</button>';
 document.body.insertBefore(appbar,main);
 const backdrop=document.createElement('button');backdrop.type='button';backdrop.className='st-sidebar-backdrop';backdrop.setAttribute('aria-label','Close navigation');
 const sidebar=document.createElement('aside');sidebar.className='st-sidebar';sidebar.setAttribute('aria-label','S-TRADE navigation');
 sidebar.innerHTML='<div class="st-sidebar-head"><b>ZENURA IGNITE</b><button type="button" class="st-close" aria-label="Close navigation">×</button></div><div class="st-nav-group">WORKSPACE</div>';
 navItems.forEach(([id,label])=>{const b=document.createElement('button');b.type='button';b.className='st-nav-link';b.dataset.go=id;b.innerHTML='<span class="st-icon">'+icons[id]+'</span><span>'+label+'</span>';sidebar.append(b);});
 const extra=document.createElement('div');extra.className='st-nav-group';extra.textContent='PREFERENCES';sidebar.append(extra);
 const settings=document.createElement('button');settings.type='button';settings.className='st-nav-link';settings.dataset.go='settings';settings.innerHTML='<span class="st-icon">⚙</span><span>Settings & Display</span>';sidebar.append(settings);
 const share=document.createElement('button');share.type='button';share.className='st-nav-link st-share-app';share.id='st-share-app';share.innerHTML='<span class="st-icon" aria-hidden="true">↗</span><span>Share App</span>';
 const shareStatus=document.createElement('p');shareStatus.className='st-share-status';shareStatus.setAttribute('role','status');shareStatus.setAttribute('aria-live','polite');shareStatus.hidden=true;
 share.addEventListener('click',async()=>{
  const url=new URL(window.location.href);
  [...url.searchParams.keys()].forEach(key=>{if(/^(utm_|fbclid$|gclid$)/i.test(key))url.searchParams.delete(key)});
  const data={title:'ZENURA IGNITE · Paper / Virtual Trading',text:'Explore ZENURA IGNITE Paper / Virtual Trading.',url:url.toString()};
  try{
   if(navigator.share){await navigator.share(data);shareStatus.textContent='Share sheet opened';shareStatus.hidden=false;return;}
   if(navigator.clipboard&&window.isSecureContext){await navigator.clipboard.writeText(data.url);}
   else{const field=document.createElement('textarea');field.value=data.url;field.setAttribute('readonly','');field.style.position='fixed';field.style.opacity='0';document.body.append(field);field.select();const copied=document.execCommand('copy');field.remove();if(!copied)throw new Error('Clipboard unavailable');}
   shareStatus.textContent='App link copied';shareStatus.hidden=false;
  }catch(error){if(error&&error.name==='AbortError')return;shareStatus.textContent='Sharing unavailable in this browser';shareStatus.hidden=false;}
 });
 sidebar.append(share,shareStatus);
 document.body.append(backdrop,sidebar);
 const content=document.createElement('div');content.className='st-main';
 const views={};
 Object.entries(sections).forEach(([id,nodes])=>{const view=document.createElement('section');view.className='st-view';view.dataset.view=id;if(id!=='dashboard'){const h=document.createElement('div');h.className='st-view-head';h.innerHTML='<div><h1>'+titles[id][0]+'</h1><p>'+titles[id][1]+'</p></div>';view.append(h);}nodes.filter(Boolean).forEach(node=>view.append(node));content.append(view);views[id]=view;});
 const dash=views.dashboard;
 const shortcuts=document.createElement('div');shortcuts.className='st-shortcuts';shortcuts.setAttribute('aria-label','Quick workspace links');
 [['chart','⌁','Chart & Trade','Analyze and place paper orders'],['watchlist','☷','Watchlist','Search and save instruments'],['options','⌗','Option Chain','Explore CE / PE contracts'],['portfolio','▣','Portfolio & P&L','Review holdings and returns'],['orders','▤','Orders & History','Track every paper order'],['futures','⇄','Futures','Margin and futures workspace']].forEach(([id,icon,label,sub])=>{const b=document.createElement('button');b.type='button';b.className='st-shortcut';b.dataset.go=id;b.innerHTML='<span class="st-icon">'+icon+'</span><span>'+label+'<small>'+sub+'</small></span>';shortcuts.append(b);});dash.append(shortcuts);
 const settingsView=document.createElement('section');settingsView.className='st-view';settingsView.dataset.view='settings';settingsView.innerHTML='<div class="st-view-head"><div><h1>Settings & Display</h1><p>Appearance and language controls</p></div></div><div class="st-shortcuts"><div class="st-shortcut"><span class="st-icon">◐</span><span>Chart appearance<small>Use the chart theme control below</small></span></div><div class="st-shortcut"><span class="st-icon">文</span><span>Language<small>Use the Hindi / English toggle</small></span></div></div>';content.append(settingsView);views.settings=settingsView;
 main.replaceWith(content);
 const bottom=document.createElement('nav');bottom.className='st-bottom-nav';bottom.setAttribute('aria-label','Primary navigation');
 [['dashboard','⌂','Home'],['options','⌗','Option Chain'],['portfolio','▣','Live Pos. / P&L'],['watchlist','☷','Quick Watchlist'],['chart','⌁','Chart']].forEach(([id,icon,label])=>{const b=document.createElement('button');b.type='button';b.dataset.go=id;b.innerHTML='<span class="st-icon">'+icon+'</span><span>'+label+'</span>';bottom.append(b);});document.body.append(bottom);
 const lang=document.getElementById('paper-language-toggle');if(lang)lang.classList.add('st-language-slot');
 function show(id,updateHash=true){if(!views[id])id='dashboard';Object.entries(views).forEach(([key,v])=>v.classList.toggle('active',key===id));document.querySelectorAll('[data-go]').forEach(b=>b.classList.toggle('active',b.dataset.go===id));if(updateHash&&location.hash!=='#'+id)history.pushState(null,'','#'+id);closeMenu();window.dispatchEvent(new CustomEvent('s-trade:viewchange',{detail:{view:id}}));}
 function closeMenu(){sidebar.classList.remove('open');backdrop.classList.remove('open');appbar.querySelector('button').setAttribute('aria-expanded','false');}
 function openMenu(){sidebar.classList.add('open');backdrop.classList.add('open');appbar.querySelector('button').setAttribute('aria-expanded','true');}
 document.addEventListener('click',e=>{const go=e.target.closest('[data-go]');if(go){e.preventDefault();show(go.dataset.go);}});
 appbar.querySelector('button').addEventListener('click',openMenu);sidebar.querySelector('.st-close').addEventListener('click',closeMenu);backdrop.addEventListener('click',closeMenu);
 window.addEventListener('popstate',()=>show(location.hash.slice(1),false));show(location.hash.slice(1)||'dashboard',false);
})();