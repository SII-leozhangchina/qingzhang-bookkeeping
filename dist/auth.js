(function(root){
  'use strict';
  // Minimal Supabase Auth REST client. No SDK: the site stays dependency-free
  // including a separate, memory-only password recovery flow.
  const STORAGE_KEY='qingzhang-auth';
  let config={url:'',anonKey:''},session=null,refreshTimer=null,recovery=null;
  const listeners=new Set();

  function configure({url,anonKey,restoreSession=true}){
    config={url:String(url||'').replace(/\/$/,''),anonKey:String(anonKey||'')};
    if(restoreSession)restore();
    return api;
  }
  const headers=()=>({'Content-Type':'application/json','apikey':config.anonKey,'Authorization':'Bearer '+(session?.access_token||config.anonKey)});
  async function request(path,body,auth=false,{method,token}={}){
    const requestHeaders=auth?headers():{'Content-Type':'application/json','apikey':config.anonKey};
    if(token)requestHeaders.Authorization='Bearer '+token;
    const response=await fetch(config.url+path,{method:method||(body===undefined?'GET':'POST'),headers:requestHeaders,body:body===undefined?undefined:JSON.stringify(body)});
    const data=await response.json().catch(()=>({}));
    if(!response.ok){
      // Direct GoTrue REST errors use numeric `code` (HTTP status) plus
      // `error_code`; SDK-shaped errors may put the string code in `code`.
      const code=typeof data.error_code==='string'?data.error_code:typeof data.code==='string'?data.code:'';
      const message=String(data.msg||data.error_description||data.message||'');
      let friendly=message;
      if(code==='over_email_send_rate_limit'||/email rate limit exceeded/i.test(message)){
        const seconds=message.match(/after\s+(\d+)\s+seconds?/i)?.[1];
        friendly=seconds?`请求过于频繁，请等待 ${seconds} 秒后再试。`:'验证邮件发送暂时受限，请稍后再试；若持续出现，请联系管理员检查邮件服务。';
      }else if(code==='email_not_confirmed'||/^email not confirmed$/i.test(message))friendly='邮箱尚未验证，请先点击验证邮件中的链接，再回来登录。';
      else if(code==='invalid_credentials'||/^invalid login credentials$/i.test(message))friendly='邮箱或密码不匹配。若曾重复注册，请使用首次注册时设置的密码；重复注册不会修改密码。忘记密码可点击“忘记密码”重置。';
      else if(['user_already_exists','email_exists'].includes(code)||/^user already registered$/i.test(message))friendly='该邮箱已注册，请切换到登录。重复注册不会修改密码。';
      else if(code==='otp_expired'||(token&&(['bad_jwt','session_not_found','session_expired'].includes(code)||response.status===401)))friendly='重置链接已失效，请重新发送重置邮件。';
      else if(code==='same_password')friendly='新密码不能与原密码相同，请换一个新密码。';
      else if(code==='weak_password')friendly='新密码不符合安全要求，请使用更长的密码后重试。';
      const error=Error(friendly||'请求失败（'+response.status+'）');
      error.code=code;
      error.status=response.status;
      throw error;
    }
    return data;
  }
  function persist(){
    try{session?root.localStorage.setItem(STORAGE_KEY,JSON.stringify(session)):root.localStorage.removeItem(STORAGE_KEY);}catch{/* Storage unavailable: session lives only in memory. */}
    notify();
  }
  function notify(){const user=currentUser();for(const listener of listeners)try{listener(user,session);}catch{/* Listener errors must not break the session flow. */}}
  function restore(){
    try{const raw=root.localStorage.getItem(STORAGE_KEY);session=raw?JSON.parse(raw):null;}catch{session=null;}
    // Keep structurally valid sessions even when expired: the refresh token can renew them.
    if(session&&!(typeof session.access_token==='string'&&typeof session.refresh_token==='string'))session=null;
    scheduleRefresh();
  }
  const valid=s=>s&&typeof s.access_token==='string'&&typeof s.refresh_token==='string'&&s.expires_at>Math.floor(Date.now()/1000)+30;
  const store=s=>{session=s;persist();scheduleRefresh();};
  function clearSession(){session=null;if(refreshTimer){clearTimeout(refreshTimer);refreshTimer=null;}persist();}

  function scheduleRefresh(){
    if(refreshTimer){clearTimeout(refreshTimer);refreshTimer=null;}
    if(!session?.refresh_token)return;
    const delay=(session.expires_at-Math.floor(Date.now()/1000)-60)*1000;
    if(delay<=0){refresh().catch(()=>{});return;}
    refreshTimer=setTimeout(()=>{refreshTimer=null;refresh().catch(()=>{});},delay);
    // Long-lived timers must not pin a Node test process; browsers have no unref.
    if(refreshTimer&&typeof refreshTimer.unref==='function')refreshTimer.unref();
  }
  async function refresh(){
    if(!session?.refresh_token)return null;
    const data=await request('/auth/v1/token?grant_type=refresh_token',{refresh_token:session.refresh_token});
    store(normalize(data));
    return session;
  }
  const normalize=data=>({
    access_token:data.access_token,
    refresh_token:data.refresh_token,
    expires_at:Math.floor(Date.now()/1000)+(Number(data.expires_in)||3600),
    user:data.user,
  });
  function currentUser(){return session?.user&&session.user.id?{id:session.user.id,email:session.user.email||'',name:(session.user.user_metadata?.full_name)||session.user.email||'用户'}:null;}

  async function signUp(email,password){
    email=String(email||'').trim().toLowerCase();
    if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))throw Error('请输入有效的邮箱地址。');
    if(String(password||'').length<6)throw Error('密码至少需要 6 位。');
    const data=await request('/auth/v1/signup',{email,password});
    // Supabase may return a user without a session when email confirmation is on.
    if(data.access_token)store(normalize(data));
    else clearSession();
    return {user:currentUser(),needsConfirmation:!data.access_token};
  }
  async function signIn(email,password){
    const data=await request('/auth/v1/token?grant_type=password',{email:String(email||'').trim().toLowerCase(),password:String(password||'')});
    store(normalize(data));
    return currentUser();
  }
  async function requestPasswordReset(email){
    email=String(email||'').trim().toLowerCase();
    if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))throw Error('请输入有效的邮箱地址。');
    // Use the configured Site URL. Its early recovery router forwards the
    // implicit callback to our isolated reset page, including on another device.
    await request('/auth/v1/recover',{email});
  }
  async function beginPasswordRecovery(hash){
    recovery=null;
    const params=new URLSearchParams(String(hash||'').replace(/^#/,''));
    const token=params.get('access_token');
    if(params.has('error')||params.has('error_code')||params.get('type')!=='recovery'||!token)throw Error('重置链接已失效，请重新发送重置邮件。');
    const user=await request('/auth/v1/user',undefined,false,{token});
    if(!user?.id)throw Error('重置链接已失效，请重新发送重置邮件。');
    // Do not turn recovery into a persisted login or expose the private ledger.
    recovery={token,userId:user.id};
    return {email:user.email||''};
  }
  async function resetPassword(password){
    if(!recovery)throw Error('请先打开邮件中的重置链接。');
    password=String(password||'');
    if(password.length<6||password.length>72)throw Error('密码长度需为 6 至 72 位。');
    const current=recovery;
    await request('/auth/v1/user',{password},false,{method:'PUT',token:current.token});
    recovery=null;
    // Invalidate refresh sessions, then require an explicit password login.
    try{await request('/auth/v1/logout?scope=global',{},false,{token:current.token});}catch{/* Password is already changed; do not report it as a failed reset. */}
    try{
      const saved=JSON.parse(root.localStorage.getItem(STORAGE_KEY)||'null');
      if(saved?.user?.id===current.userId)root.localStorage.removeItem(STORAGE_KEY);
    }catch{/* Unavailable storage must not hide a successful password update. */}
  }
  async function signOut(){
    if(!session)return;
    try{await request('/auth/v1/logout',{},true);}catch{/* Remote logout failure must still clear the local session. */}
    clearSession();
  }
  // Call only after the server confirms permanent deletion. Clear this user's
  // local ledger/recovery copies without touching another account's cache.
  function forgetAccount(){
    const id=currentUser()?.id;
    if(id)try{
      const prefix='qingzhang-ledger-v1:user:'+id,keys=[];
      for(let i=0;i<root.localStorage.length;i++){
        const key=root.localStorage.key(i);
        if(key===prefix||key?.startsWith(prefix+':'))keys.push(key);
      }
      keys.forEach(key=>root.localStorage.removeItem(key));
    }catch{/* Storage may be unavailable; always clear the in-memory session. */}
    clearSession();
  }
  // Resolve a usable access token, refreshing first when close to expiry.
  async function accessToken(){
    if(session&&!valid(session)&&session.refresh_token)await refresh().catch(()=>null);
    return session?.access_token||null;
  }

  const api={configure,signUp,signIn,signOut,requestPasswordReset,beginPasswordRecovery,resetPassword,forgetAccount,accessToken,currentUser,getSession:()=>session,
    onAuthStateChange(listener){listeners.add(listener);return()=>listeners.delete(listener);}};
  if(typeof module!=='undefined'&&module.exports)module.exports=api;
  root.QingZhangAuth=api;
})(typeof window==='undefined'?globalThis:window);
