// What changed on an idle screen. The idle probe (scripts/gates/idle-probe.mjs) counts mutation records; this log
// keeps what they touched, so a spec can say which element keeps changing and tell re-render churn (a value written
// back to what it already was) from a real change. It only lives in the page until `mutationLog` reads it.

/** Start keeping a log of DOM mutations (what each touched, and the value it had before). */
export const startMutationLog = (s) =>
  s.exec(
    `if(window.__e2eMut)window.__e2eMut.mo.disconnect();` +
      `const L={n:0,first:new Map(),by:new Map()};` +
      `const note=(m)=>{const what=m.type==='attributes'?'@'+m.attributeName:m.type==='characterData'?'text':'children';L.n++;` +
      `const k=m.target;let b=L.by.get(k);if(!b){b=new Map();L.by.set(k,b)}b.set(what,(b.get(what)||0)+1);` +
      `if(m.type!=='childList'){let f=L.first.get(k);if(!f){f=new Map();L.first.set(k,f)}if(!f.has(what))f.set(what,m.oldValue)}};` +
      `L.note=note;L.mo=new MutationObserver((l)=>{for(const m of l)note(m)});` +
      `L.mo.observe(document.documentElement,{subtree:true,childList:true,attributes:true,attributeOldValue:true,characterData:true,characterDataOldValue:true});` +
      `window.__e2eMut=L;return true`,
  );

/**
 * Stop the log and summarise it: `{ records, churn: [{ target, what, n }], top: [{ target, what, n }] }`, or null when
 * no log was started in this page. `churn` lists attributes and text that changed but ended on the value they started
 * with: updates with nothing to show (React rewriting a controlled input's `name` on every render was one, R6).
 */
export const mutationLog = (s) =>
  s.exec(
    `const L=window.__e2eMut;if(!L)return null;for(const m of L.mo.takeRecords())L.note(m);L.mo.disconnect();delete window.__e2eMut;` +
      `const who=(e)=>{if(e&&e.nodeType!==1)e=e.parentElement;if(!e||!e.tagName)return '?';const c=typeof e.className==='string'&&e.className.trim()?'.'+e.className.trim().split(/\\s+/).slice(0,2).join('.'):'';` +
      `const n=e.getAttribute('name');const l=e.getAttribute('aria-label');return e.tagName.toLowerCase()+(e.id?'#'+e.id:'')+c+(n?'[name='+n+']':'')+(l?'[aria-label='+l.slice(0,30)+']':'')};` +
      `const top=[];for(const [t,b] of L.by)for(const [what,n] of b)top.push({target:who(t),what,n});top.sort((a,b)=>b.n-a.n);` +
      `const churn=[];for(const [t,f] of L.first)for(const [what,old] of f){const now=what==='text'?t.data:t.getAttribute(what.slice(1));` +
      `if(now===old)churn.push({target:who(t),what,n:L.by.get(t).get(what)})}` +
      `return {records:L.n,churn,top:top.slice(0,8)}`,
  );

/** One line per entry: `input[name=q] @name ×2`. */
export const describeMutations = (entries) => (entries || []).map((e) => `${e.target} ${e.what} ×${e.n}`).join('; ');
