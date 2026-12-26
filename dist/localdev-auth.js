(function(root){
  'use strict';
  // dist/localdev-auth.js — 本地开发身份（localdev 模式专用）。
  // 只在 /api/auth/config 返回 localdev:true 时被 dist/app.js 启用；
  // 生产（cloud/local）模式完全走 dist/auth.js 的 Supabase 认证路径，
  // 本文件不参与。令牌是服务器签发的 HMAC 会话令牌，存 localStorage，
  // 刷新后依然有效；退出即清除。用户列表来自服务器上的 local-users.json。
  const STORAGE_KEY='qingzhang-localdev-session';
  let session=null;
  const listeners=new Set();
  const notify=()=>{for(const listener of listeners){try{listener(currentUser());}catch{/* A view must not interrupt sign-in or sign-out. */}}};
  const persist=()=>{try{session?root.localStorage.setItem(STORAGE_KEY,JSON.stringify(session)):root.localStorage.removeItem(STORAGE_KEY);}catch{/* 存储不可用时仅保留内存会话 */}};
  const restore=()=>{try{session=JSON.parse(root.localStorage.getItem(STORAGE_KEY)||'null');}catch{session=null;}return session;};
  const currentUser=()=>session&&session.user&&session.user.id?session.user:null;
  async function signIn(userId){
    const response=await fetch('/api/localdev/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({userId})});
    const data=await response.json().catch(()=>({}));
    if(!response.ok)throw Error(data.message||'本地登录失败。');
    // 最小增量：记录本次登录登记的会话 id（服务端 login 响应的 sessionId，
    // 供安全面板识别「当前设备」）。旧响应体（无 sessionId）与旧 localStorage
    // 会话（无 sessionId 字段）完全兼容：currentSessionId() 返回 null，
    // 面板如实不标注当前设备。token 原文的暴露面不变（不新增）。
    session={token:data.token,user:data.user,sessionId:data.sessionId||null};
    persist();
    notify();
    return currentUser();
  }
  async function signOut(){
    // 带 Bearer 调用登出（服务端真实撤销调用者当前凭证——新格式撤销其会话，
    // 旧格式令牌按治理机制认领后撤销）。token 取自现有会话、只进请求头，
    // 绝不回显到响应/日志/页面。离线（本地服务不可达）或撤销失败：仍清除
    // 本地会话并如实返回——不虚构「服务端已撤销」（撤销失败下次使用该令牌
    // 自然 401 与否由服务端状态决定）。
    try{
      const headers={'Content-Type':'application/json'};
      if(session&&session.token)headers.Authorization='Bearer '+session.token;
      await fetch('/api/localdev/logout',{method:'POST',headers});
    }catch{/* 本地服务未运行时也要清除本地会话 */}
    session=null;
    persist();
    notify();
  }
  // 与 authHeaders() 约定一致：返回可用令牌或 null。
  async function accessToken(){
    return session?.token||null;
  }
  // 资料改名（Settings Profile）：更新本地会话的显示名并持久化。服务端权威
  // 是 GET/PUT /api/profile；本方法只同步全局用户态（#sideUserName/
  // #topUserAvatar 与各页 currentUser() 的消费面），同名 key 持久化与
  // persist() 一致，重载 restore() 后仍生效。
  function updateUserName(name){
    if(!session||!session.user)return currentUser();
    // 会话 id 原样保留（改名不产生新会话；sessionId 缺席兼容旧会话）。
    session={token:session.token,user:{...session.user,name:String(name||'')},sessionId:session.sessionId||null};
    persist();
    return currentUser();
  }
  // 最小增量：当前登录登记的会话 id（无则 null——旧响应体/旧 localStorage
  // 会话兼容）。只暴露会话 id，绝不新增 token 原文的暴露面。
  const currentSessionId=()=>(session&&session.sessionId)||null;
  const api={signIn,signOut,accessToken,currentUser,restore,currentSessionId,updateUserName,getSession:()=>session,
    onAuthStateChange(listener){listeners.add(listener);return()=>listeners.delete(listener);}};
  root.QingZhangLocalDevAuth=api;
})(typeof window==='undefined'?globalThis:window);
