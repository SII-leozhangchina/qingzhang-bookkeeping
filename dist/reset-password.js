(function(){
  'use strict';
  const $=selector=>document.querySelector(selector),auth=window.QingZhangAuth;
  // Scrub tokens before fetching config or making any other network request.
  let callback=location.hash;
  if(callback)history.replaceState(null,'',location.pathname);
  const requestForm=$('#recoveryRequestForm'),resetForm=$('#recoveryResetForm');
  let pending=false,cooldownUntil=0,timer=null;
  function message(selector,text){$(selector).textContent=text;$(selector).hidden=!text;}
  function error(text){message('#recoveryError',text);}
  function updateSend(){
    const seconds=Math.max(0,Math.ceil((cooldownUntil-Date.now())/1000));
    $('#recoverySend').disabled=pending||seconds>0;
    $('#recoverySend').textContent=pending?'正在发送…':seconds?`${seconds} 秒后可重发`:'发送重置邮件';
    if(seconds&&!timer)timer=setTimeout(()=>{timer=null;updateSend();},1000);
  }
  function showRequest(){
    $('#recoveryTitle').textContent='忘记密码';
    $('#recoveryDescription').textContent='输入注册邮箱，我们会发送设置新密码的链接。';
    requestForm.hidden=false;resetForm.hidden=true;$('#recoveryAgain').hidden=true;
    updateSend();
  }
  requestForm.addEventListener('submit',async event=>{
    event.preventDefault();
    if(pending||Date.now()<cooldownUntil)return;
    pending=true;updateSend();error('');message('#recoveryStatus','');
    try{
      await auth.requestPasswordReset(new FormData(requestForm).get('email'));
      cooldownUntil=Date.now()+60000;
      message('#recoveryStatus','如果该邮箱已注册，重置邮件将发送到你的邮箱。请查看收件箱和垃圾邮件，点击最新邮件中的链接设置新密码。');
    }catch(e){error(e.message||'发送失败，请稍后再试。');}
    finally{pending=false;updateSend();}
  });
  resetForm.addEventListener('submit',async event=>{
    event.preventDefault();
    if(pending)return;
    const fd=new FormData(resetForm),password=String(fd.get('password')||'');
    if(password!==String(fd.get('confirm')||'')){error('两次输入的密码不一致。');return;}
    pending=true;$('#recoverySave').disabled=true;$('#recoverySave').textContent='正在保存…';$('#recoveryAgain').disabled=true;error('');
    try{
      await auth.resetPassword(password);
      resetForm.reset();resetForm.hidden=true;$('#recoveryAgain').hidden=true;
      $('#recoveryTitle').textContent='密码已更新';
      $('#recoveryDescription').textContent='请返回登录，使用新密码打开你的账本。';
      message('#recoveryStatus','新密码已保存。');
    }catch(e){error(e.message||'保存失败，请稍后再试。');$('#recoveryAgain').hidden=false;}
    finally{pending=false;$('#recoverySave').disabled=false;$('#recoverySave').textContent='保存新密码';$('#recoveryAgain').disabled=false;}
  });
  $('#recoveryAgain').addEventListener('click',()=>{if(pending)return;resetForm.reset();error('');message('#recoveryStatus','');showRequest();});
  async function init(){
    try{
      $('#recoveryDescription').textContent='正在连接…';
      const response=await fetch('/api/auth/config',{cache:'no-store'});
      if(!response.ok)throw Error('暂时无法连接，请刷新页面重试。');
      const config=await response.json();
      if(!config.supabaseUrl||!config.anonKey)throw Error('当前环境未启用邮箱登录。');
      auth.configure({url:config.supabaseUrl,anonKey:config.anonKey,restoreSession:false});
      if(!callback){showRequest();return;}
      try{
        const user=await auth.beginPasswordRecovery(callback);
        $('#recoveryTitle').textContent='设置新密码';
        $('#recoveryDescription').textContent=`为 ${user.email||'你的账号'} 设置新密码。`;
        resetForm.hidden=false;$('#recoveryAgain').hidden=false;
      }catch(e){showRequest();error(e.message||'重置链接已失效，请重新发送重置邮件。');}
    }catch(e){$('#recoveryDescription').textContent='请稍后重试。';error(e.message||'暂时无法连接，请刷新页面重试。');}
    finally{callback='';}
  }
  init();
})();
