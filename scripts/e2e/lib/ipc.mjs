// Talking to the real Rust backend from a spec, and answering one command in the page for states a spec can't reach
// (a Google account with no real Google, say). Both work the same on the dev-server binary and on a release build
// (tauri://localhost), because they go through Tauri's own IPC, never through the dev server's source modules.

/** `invoke(cmd, { req })` against the real backend. Resolves `{ ok }` or `{ err: { code, message, field } }`. */
export const invoke = (s, cmd, req = {}) =>
  s.execAsync(
    `const done=arguments[arguments.length-1];` +
      `window.__TAURI_INTERNALS__.invoke(arguments[0],{req:arguments[1]}).then(v=>done({ok:v===undefined?null:v}))` +
      `.catch(e=>done({err:typeof e==='object'&&e?{code:e.code,message:e.message,field:e.details&&e.details.field}:{code:'?',message:String(e)}}))`,
    [cmd, req],
  );

/** `invoke` that resolves the value, or null when the command fails. */
export const call = async (s, cmd, req = {}) => {
  const r = await invoke(s, cmd, req);
  return r && 'ok' in r ? r.ok : null;
};

/**
 * Answer `cmd` in the page with `value` (a JSON value) instead of asking the backend; `undefined` stops faking it.
 * Returns true once the fake is in place.
 *
 * How: Tauri's IPC entry points (`__TAURI_INTERNALS__.invoke`, `.ipc`) are read-only, but with the isolation pattern
 * every call is handed to the isolation iframe through `frame.contentWindow.postMessage({ cmd, callback, error, … })`.
 * The spec gives that one iframe element its own `contentWindow` getter: a call to a faked command is answered with
 * `__TAURI_INTERNALS__.runCallback(callback, value)` (the way Rust answers), everything else goes to the real frame
 * unchanged. Nothing is added to the app; it only lives in this page until it reloads.
 */
export const fakeCommand = (s, cmd, value) =>
  s.exec(
    `const cmd=arguments[0],val=arguments[1],off=arguments[2];const T=window.__TAURI_INTERNALS__;` +
      `if(!window.__e2eFakes){` +
      `const frame=document.querySelector('iframe#__tauri_isolation__');if(!frame)return 'no isolation iframe (the app no longer uses the isolation pattern?)';` +
      `const real=Object.getOwnPropertyDescriptor(HTMLIFrameElement.prototype,'contentWindow').get;const fakes=new Map();window.__e2eFakes=fakes;` +
      `Object.defineProperty(frame,'contentWindow',{configurable:true,get(){const w=real.call(frame);if(!w)return w;return {postMessage(data,origin){` +
      `if(data&&typeof data==='object'&&fakes.has(data.cmd)){const v=JSON.parse(fakes.get(data.cmd));setTimeout(()=>T.runCallback(data.callback,v),0);return}` +
      `return w.postMessage(data,origin)}}}})}` +
      `if(off)window.__e2eFakes.delete(cmd);else window.__e2eFakes.set(cmd,JSON.stringify(val));return true`,
    [cmd, value === undefined ? null : value, value === undefined],
  );
