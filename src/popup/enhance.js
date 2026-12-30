import detail from 'virtual:detail';
import { activeHosts, hostOf, within } from '../core/sites.js';
import { coveringSite, isOn } from '../core/settings.js';
import { extras } from './extras.js';

export function enhance(api) {
  const { m, el, $, renders, change, get } = api;
  const { id } = m;
  const command = name => document.querySelector('[data-command="'+name+'"]');
  const note = textContent => el('p', {className:'dim', textContent});
  const section = (...children) => el('section', {className:'guide'}, ...children);
  const key = textContent => el('kbd',{textContent});
  const status = text => { if (isOn(get().state)) $('mode').textContent = text; };
  const toggle = (name,checked) => {
    const button=command(name);
    button.classList.remove('primary');
    button.setAttribute('role','switch');
    button.setAttribute('aria-checked',String(checked));
    button.dataset.title ??= button.firstElementChild.textContent;
    button.setAttribute('aria-label',button.dataset.title);
    button.replaceChildren(button.dataset.title,el('span',{textContent:checked?'On':'Off'}));
  };
  if(id==='tabs'){
    const warning=note('Checking tabs in this window…');
    command('save').before(warning);
    command('discard').after(note('Keeps tabs in the tab bar and frees memory.'));
    let count=0;
    renders.push(()=>{command('save').disabled ||= !count;});
    chrome.tabs.query({currentWindow:true}).then(tabs=>{
      count=tabs.filter(detail.savable).length;
      warning.textContent=count ? 'Closes '+count+' '+(count===1?'tab':'tabs')+' in this window. Unsaved form entries are not kept.' : 'No unpinned tabs to save in this window.';
      command('save').disabled=!count||!isOn(get().state);
    });
  }
  if(id==='github'){
    const info=note('Checking token…');
    $('opts').after($('cmds'));
    $('cmds').prepend(el('h2',{},'Connection'),info,note('Optional for branch names, conflicts and latest tags. Stored in this extension. Manage your token to remove it.'));
    command('token').classList.remove('primary');
    detail.readToken().then(value=>{
      info.textContent=!value?'Not connected':detail.looksLikeToken(value)?'Token saved locally':'Invalid token';
    }).catch(()=>{info.textContent='Could not read token status.';});
  }
  if(id==='chatgpt-search'){
    const guide=section(el('h2',{},'In the address bar'),el('p',{},key('c'),'  →  ',key('Space'),'  →  your question'));
    for(const [mode,meaning] of [['brief','Three bullet points'],['explain','Plain language and an example'],['compare','A table of trade-offs'],['custom','Your instruction below']]){
      guide.append(el('p',{},el('strong',{},'/'+mode),'  ',meaning));
    }
    $('opts').before(guide);
  }
  if(id==='hover-zoom') $('opts').after(section(el('h2',{},'Inspect an image'),note('Alt + Enter previews a focused image link. Esc closes it.'),el('p',{},key('Z'),' Zoom   ',key('← ↑ ↓ →'),' Pan   ',key('0'),' Reset')));
  if(id==='neetcode'){
    const hint=note('');
    command('dashboard').after(hint);
    renders.push(async()=>{
      hint.textContent='';
      if(!isOn(get().state))return;
      const n=await chrome.action.getBadgeText({});
      if(isOn(get().state))hint.textContent=n?n+' due for review':'Nothing due. Solve a problem to start.';
    });
  }
  if(id==='skip-silence'){
    const bar=el('div',{className:'presets'});
    const presets={Gentle:[-50,450,2,100],Balanced:[-40,250,3,60],Fast:[-35,150,5,40]};
    for(const [name,[threshold,minSilence,speed,marginAfter]] of Object.entries(presets)){
      const values={threshold,minSilence,speed,marginAfter,marginBefore:0,clickTolerance:0};
      const b=el('button',{textContent:name,onclick:()=>change(()=>Object.assign(get().opts,values))});
      renders.push(()=>b.setAttribute('aria-pressed',String(Object.entries(values).every(([k,v])=>get().opts[k]===v))));
      bar.append(b);
    }
    $('opts').before(section(el('h2',{},'Pause handling'),bar,note('Applies the next time you start.')));
  }
  if(['bionic','low-key','reader','skip-silence','lookup'].includes(id)){
    let generation=0;
    renders.push(async()=>{
      const {host,opts,state,tab}=get(), current=++generation;
      const enabled=isOn(state)&&host&&!coveringSite(state,host);
      if(id==='low-key'||id==='bionic'){
        const name=id==='low-key'?'toggle':'site';
        toggle(name,enabled&&(opts.everywhere||within(hostOf(host),activeHosts(opts.sites))));
        command(name).disabled ||= !enabled||!!opts.everywhere;
        if(id==='low-key')return;
        toggle('page',false);
      }
      if(!enabled)return;
      try{
        const frames=await chrome.scripting.executeScript({
          target:{tabId:tab.id,allFrames:['lookup','skip-silence'].includes(id)},args:[id],
          func:feature=>{
            if(feature==='bionic')return !!globalThis.__ekBionic?.undo;
            if(feature==='reader')return !!globalThis.__ekReader?.host?.isConnected;
            if(feature==='skip-silence')return !!globalThis.__ekSkip?.active;
            const f=document.activeElement;
            return !!String(getSelection()).trim()||!!(f?.type!=='password'&&f?.selectionEnd>f?.selectionStart);
          }
        });
        if(current!==generation)return;
        const active=frames.some(f=>f.result);
        if(id==='bionic')toggle('page',active);
        if(id==='reader')command('open').firstElementChild.textContent=active?'Close reader view':'Open reader view';
        if(id==='skip-silence'){
          command('toggle').firstElementChild.textContent=active?'Stop in this tab':'Start in this tab';
          if(active)status('Skipping silence');
        }
        if(id==='lookup'&&!active){
          command('selection').disabled=true;
          Object.assign($('why-selection'),{hidden:false,textContent:'Select text first.'});
        }
      }catch{ /* Restricted pages cannot expose their document state. */ }
    });
  }
  if(id==='focus'){
    renders.push(()=>{
      const {opts}=get();
      if(!opts.sites.length&&!Object.keys(opts).some(k=>k.startsWith('hide')&&opts[k]))status('Nothing blocked yet');
    });
  }
  if (id==='json') {
    const hint=note('');
    $('opts').after(hint);
    renders.push(async()=>{
      const {tab,host,state}=get();
      if(!host || !isOn(state)){hint.textContent='';return;}
      const result=await chrome.scripting.executeScript({target:{tabId:tab.id},func:()=>globalThis.__ekJsonStatus}).catch(()=>[]);
      hint.textContent=result[0]?.result??'';
    });
  }
  extras(api);
}
