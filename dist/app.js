(() => {
'use strict';
const L=window.QingZhangLedger,BASE_KEY='qingzhang-ledger-v1';
let KEY=BASE_KEY;
const $=s=>document.querySelector(s),$$=s=>[...document.querySelectorAll(s)];
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const uid=()=>crypto.randomUUID?.()||Date.now()+'-'+Math.random().toString(36).slice(2);
const today=L.today,validDate=L.validDate,sortDate=(a,b)=>b.time.localeCompare(a.time);
const money=(n,c='CNY')=>new Intl.NumberFormat('zh-CN',{style:'currency',currency:/^[A-Z]{3}$/.test(c)?c:'CNY',minimumFractionDigits:2,maximumFractionDigits:2}).format(Number(n)||0);
const amountText=t=>`${L.flowOf(t)==='transfer'?'⇄ ':t.amount>0?'+':''}${money(t.amount,t.currency)}`;
const flowNames=L.flowNames,colors=['#719778','#c39872','#8eaab0','#9d99b4','#bb9187','#a8b992','#c6b18b','#81a8a0'];
const cleanColor=c=>/^#[0-9a-f]{6}$/i.test(c||'')?c:'#719778';
const clone=x=>JSON.parse(JSON.stringify(x));
let state,config,classifier,defaultOverrides={},view='overview',editingId=null,toastTimer,lastFocus,editorSubmit;
let stagedEntryOriginal=null,stagedEntryBaseline=null,stagedEntryEditId='';
const importSession=window.QingZhangImportSession.create({getLedger:()=>state,potentialDuplicates,reconcileBankBalances,onChange:renderImportPreview});
const importDraft=importSession.draft;
const {validRepaymentBank,selectedCreditAccount,repaymentDraftFor,ignoredRepaymentIds,validateRepaymentDrafts,currentCreditPlan,selectedImportItems,isSkipDecision,recalculateImportPlan,importAccountCandidates,chooseImportAccount,walletCandidates, chooseWalletAccount, chooseWalletRemember, paymentMethodCandidates,choosePaymentMethodAccount,setImportEntryAccountOverride,clearImportEntryAccountOverride,chooseCreditAccount,chooseRepaymentMode,chooseRepaymentRemember,chooseRepaymentSource,chooseRepaymentLink,chooseImportDuplicate}=importSession;
let projectLedgerEnabled=false,projectSaveQueue=Promise.resolve();
let syncMode='local';
let localDevMode=false;
const revisionLedgerMode=()=>localDevMode||syncMode==='cloud';
let serverRevision=0,syncDirty=false,syncPaused=false,syncGeneration=0;
let recoveryBlocked=false;
let authMode={required:false,active:false};
let accountDeletionEnabled=false,accountDeleting=false;
let orgMode={enabled:false,current:null,detail:null,visible:null,tab:'overview'};
let filters={},page=1,ledgerMode='list',selected=new Set(),clauses=[],analysisBase={},analysisResult=null,manageTab='categories';
function hideLedger(){
  $('#ledgerApp').hidden=true;
  $('#ledgerApp').inert=true;
}
function revealLedger(){
  if(authMode.required&&!authMode.active)return;
  $('#authLoading').classList.add('hidden');
  $('#authModal').classList.add('hidden');
  $('#ledgerApp').hidden=false;
  $('#ledgerApp').inert=false;
  document.body.style.overflow='';
}
const emptyState=()=>({version:2,transactions:[],rules:{},exactRules:{},fallbackByFlow:{},categories:[],accounts:[],tags:[],templates:[],queries:[],importBatches:[],statementLinks:[],demo:false});
function demoTransactions(){const day=new Date().getDate(),m=today().slice(0,7);const samples=[['01','工资收入',12800,'工资劳务','income','银行'],['02','瑞幸咖啡',-28,'餐饮','expense','微信'],['03','盒马鲜生',-136.8,'餐饮','expense','支付宝'],['04','地铁出行',-6,'交通出行','expense','微信'],['05','城市水务',-54.2,'居家账单','expense','银行'],['06','某商户收款',-89,'其他支出','expense','微信'],['07','AI工具订阅',-145,'教育学习','expense','银行'],['08','周末电影',-75,'娱乐休闲','expense','支付宝'],['09','转入零钱',-200,'转账','transfer','银行']];return samples.filter(r=>Number(r[0])<=day).map((r,i)=>L.normalize({id:'demo-'+i,date:m+'-'+r[0],merchant:r[1],amount:r[2],category:r[3],flow:r[4],source:r[5],account:r[5],targetAccount:r[4]==='transfer'?'微信':'',targetAmount:200,note:'演示交易',confidence:i===5?.45:.98,confirmed:i!==5,reason:i===5?'商户信息不足':'演示分类',tags:i===7?['周末']:[]}));}
function load(){try{const raw=localStorage.getItem(KEY);if(raw){const data=JSON.parse(raw);if(!Array.isArray(data.transactions))throw Error('交易数据格式无效');return {...emptyState(),...data,transactions:data.transactions.map(L.normalize),demo:data.demo===true};}}catch(e){$('#storageWarning').textContent='无法读取原有账本，已停止写入。请先备份浏览器数据，避免覆盖。';$('#storageWarning').classList.remove('hidden');throw e;}return {...emptyState(),transactions:demoTransactions(),demo:true};}
function scrubMigratedLedger(data){
  for(const t of data.transactions||[]){
    if(t.source==='ezBookkeeping')t.source='账本迁移';
    if(t.reason==='保留 ezBookkeeping 原有分类')t.reason='保留原有分类';
  }
  for(const a of data.accounts||[])delete a.ezOpening;
  for(const batch of data.importBatches||[]){
    for(const a of batch.createdAccounts||[])delete a.ezOpening;
    for(const change of batch.openingChanges||[]){if(change.before)delete change.before.ezOpening;if(change.after)delete change.after.ezOpening;}
  }
  return data;
}
async function authHeaders(){
  const localToken=window.QingZhangLocalDevAuth?await window.QingZhangLocalDevAuth.accessToken():null;
  if(localToken)return{Authorization:`Bearer ${localToken}`};
  const token=window.QingZhangAuth&&authMode.required?await window.QingZhangAuth.accessToken():null;
  return token?{Authorization:`Bearer ${token}`}:{};
}
async function loadProjectLedger(browserState){
  // Cloud mode: the server is the single source of truth. On any machine the
  // signed-in user's server ledger wins; a stale browser cache is never pushed.
  if(revisionLedgerMode()){
    if(!authMode.active)return emptyState();
    try{
      const response=await fetch('/api/ledger',{cache:'no-store',headers:await authHeaders()});
      if(response.status===401){await handleAuthExpiry();return emptyState();}
      if(!response.ok)throw Error(`读取云端账本失败（${response.status}）`);
      const data=await response.json();
      if (!Number.isInteger(data.revision) || data.revision < 0) throw Error('服务未返回有效账本版本');
      serverRevision=data.revision;
      if(localDevMode && !browserState.demo && Number(browserState.savedAt)>Number(data.ledger?.savedAt||0)){
        const recovery=JSON.parse(localStorage.getItem(`${KEY}:recovery`)||'[]');
        const backup=JSON.stringify({format:'qingzhang-backup',...browserState});
        if(!recovery.includes(backup))localStorage.setItem(`${KEY}:recovery`,JSON.stringify([...recovery,backup]));
      }
      if(!data.ledger){serverRevision=0;localStorage.removeItem(KEY);return emptyState();}
      const cloudState=L.validateBackup(data.ledger);
      const next={...emptyState(),...cloudState,transactions:cloudState.transactions.map(L.normalize),demo:false};
      // Free the replaceable cloud cache for unsynced local backups.
      localStorage.removeItem(KEY);
      syncDirty=false;syncPaused=false;
      return next;
    }catch(error){
      $('#storageWarning').textContent=`云端账本读取失败：${error.message}。当前无法编辑，请刷新重试。`;
      $('#storageWarning').classList.remove('hidden');
      throw error;
    }
  }
  // Local development mode: unchanged project-file behavior.
  if(!['localhost','127.0.0.1','[::1]'].includes(location.hostname))return browserState;
  if(authMode.required&&!authMode.active)return browserState;
  try{
    const status=await fetch('/api/local-ledger/status',{cache:'no-store',headers:await authHeaders()});
    if(status.status===401){await handleAuthExpiry();return browserState;}
    if(!status.ok||!(await status.json()).available)return browserState;
    projectLedgerEnabled=true;
    const response=await fetch('/api/local-ledger',{cache:'no-store',headers:await authHeaders()});
    if(response.status===401){await handleAuthExpiry();return browserState;}
    if(response.status===404){if(!browserState.demo)queueProjectSave(browserState);return authMode.required&&browserState.demo?emptyState():browserState;}
    if(!response.ok)throw Error('无法读取项目数据文件');
    const fileState=L.validateBackup(await response.json());
    if(!browserState.demo&&Number(browserState.savedAt)>Number(fileState.savedAt||0)){queueProjectSave(browserState);return browserState;}
    const next={...emptyState(),...fileState,transactions:fileState.transactions.map(L.normalize),demo:false};
    localStorage.setItem(KEY,JSON.stringify(next));
    return next;
  }catch(error){
    $('#storageWarning').textContent=`项目数据文件读取失败，当前显示浏览器中的账本：${error.message}`;
    $('#storageWarning').classList.remove('hidden');
    return browserState;
  }
}
function queueProjectSave(snapshot){
  if(revisionLedgerMode())return queueCloudSave(snapshot);
  if(!projectLedgerEnabled)return;
  const owner=authMode.required?window.QingZhangAuth.currentUser()?.id:null;
  const headers=authHeaders();
  const body=JSON.stringify({format:'qingzhang-backup',...snapshot});
  projectSaveQueue=projectSaveQueue.catch(()=>{}).then(async()=>{
    const response=await fetch('/api/local-ledger',{method:'POST',headers:{'Content-Type':'application/json',...(await headers)},body});
    if(response.status===401){if(owner===window.QingZhangAuth?.currentUser()?.id)await handleAuthExpiry();throw Error('登录已过期，请重新登录');}
    if(!response.ok)throw Error(`项目数据文件保存失败（${response.status}）`);
    $('#storageWarning').classList.add('hidden');
  }).catch(error=>{
    $('#storageWarning').textContent=`${error.message}。浏览器中的账本仍在，请下载完整备份。`;
    $('#storageWarning').classList.remove('hidden');
  });
}
function archiveUnsyncedBackup(){
  const pending=localStorage.getItem(`${KEY}:unsynced`);
  if(!pending)return true;
  const archives=JSON.parse(localStorage.getItem(`${KEY}:recovery`)||'[]');
  if(!archives.includes(pending)){
    archives.push(pending);
    try{localStorage.setItem(`${KEY}:recovery`,JSON.stringify(archives));}
    catch{return false;}
  }
  return true;
}
function showUnsyncedBackup(message){
  const warning=$('#storageWarning');
  warning.textContent=message;
  warning.classList.remove('hidden');
  const archives=JSON.parse(localStorage.getItem(`${KEY}:recovery`)||'[]');
  const pending=localStorage.getItem(`${KEY}:unsynced`);
  if(pending&&!archives.includes(pending))archives.push(pending);
  archives.forEach((backup,i)=>{
    const button=document.createElement('button');
    button.type='button';button.textContent=archives.length===1?'下载未同步备份':`下载未同步备份 ${i+1}`;
    button.addEventListener('click',()=>download(`清账-未同步备份-${today()}-${i+1}.json`,backup,'application/json'));
    warning.appendChild(button);
  });
  if(recoveryBlocked){
    const button=document.createElement('button');
    button.type='button';button.textContent='下载当前账本';
    button.addEventListener('click',downloadBackup);
    warning.appendChild(button);
  }
}
function queueCloudSave(snapshot){
  if(!revisionLedgerMode()||!authMode.active||accountDeleting)return;
  if(recoveryBlocked)return;
  const owner=confirmedOwner();
  const generation=++syncGeneration;
  const ledger={...clone(snapshot),format:'qingzhang-backup',version:2};
  // Save a recoverable, user-scoped copy before any network operation.
  localStorage.setItem(`${KEY}:unsynced`,JSON.stringify(ledger));
  syncDirty=true;
  if(syncPaused){
    showUnsyncedBackup('尚未同步：同步已暂停。请先下载未同步备份，再刷新核对云端账本。');
    return;
  }
  showUnsyncedBackup('尚未同步：正在上传修改，请稍候。');
  projectSaveQueue=projectSaveQueue.catch(()=>{}).then(async()=>{
    if(syncPaused||!authMode.active||owner!==confirmedOwner())return;
    // Read the revision when this queued request runs, after earlier saves finish.
    const body=JSON.stringify({expectedRevision:serverRevision,ledger});
    const headers=await authHeaders();
    if(!owner || owner!==confirmedOwner() || !authMode.active)return;
    const response=await fetch('/api/ledger',{method:'POST',headers:{'Content-Type':'application/json',...headers},body});
    if(owner!==confirmedOwner() || !authMode.active)return;
    if(response.status===409){
      const data=await response.json().catch(()=>({}));
      throw Error(data.message||'云端账本已在其他设备更新，请下载备份后刷新核对');
    }
    if(response.status===401){await handleAuthExpiry();throw Error('登录已过期，请重新登录');}
    if(!response.ok)throw Error(`云端保存失败（${response.status}）`);
    const data=await response.json();
    if(!Number.isInteger(data.revision)||data.revision!==serverRevision+1)throw Error('云端未确认保存版本');
    serverRevision=data.revision;
    if(generation===syncGeneration){
      syncDirty=false;
      localStorage.removeItem(`${KEY}:unsynced`);
      if(localStorage.getItem(`${KEY}:recovery`))showUnsyncedBackup('当前修改已同步；此前未同步的备份仍在，请下载核对。');
      else $('#storageWarning').classList.add('hidden');
      showToast('已同步到云端');
    }
  }).catch(error=>{
    if(owner!==confirmedOwner()||!authMode.active)return;
    syncPaused=true;
    showUnsyncedBackup(`尚未同步：${error.message}。请下载未同步备份，再刷新核对云端账本。`);
    showToast('尚未同步，修改已保留在本机备份中');
  });
}
async function reloadCloudLedger(){
  if(!revisionLedgerMode()||!authMode.active||syncDirty||syncPaused||recoveryBlocked||accountDeleting||importDraft.committing)return false;
  const generation=syncGeneration,owner=confirmedOwner();
  const response=await fetch('/api/ledger',{cache:'no-store',headers:await authHeaders()});
  if(response.status===401){await handleAuthExpiry();return false;}
  if(!response.ok)throw Error(`读取云端账本失败（${response.status}）`);
  const data=await response.json();
  // A focus refresh must never replace edits made while its request was in flight.
  if(owner!==confirmedOwner()||importDraft.committing||syncDirty||syncPaused||generation!==syncGeneration||!authMode.active||data.revision<serverRevision)return false;
  const cloudState=data.ledger?L.validateBackup(data.ledger):emptyState();
  state=scrubMigratedLedger({...emptyState(),...cloudState,transactions:cloudState.transactions.map(L.normalize),demo:false});
  serverRevision=data.revision||0;
  refreshClassifier();render();
  return true;
}
// 设备加密缓存清理（模块壳 app/ledger-cache.js 的落盘库；本入口不写缓存，
// 只在注销/会话失效时清除该用户的条目，保证两套入口行为一致）。密钥绝不
// 在此出现；IndexedDB 缺席时静默跳过。
function purgeDeviceLedgerCache(userId){
  try{
    if(typeof indexedDB==='undefined')return Promise.resolve();
    return new Promise(resolve=>{
      const request=indexedDB.open('qzcoffer-ledger-cache',1);
      request.onupgradeneeded=()=>{const db=request.result;if(!db.objectStoreNames.contains('entries'))db.createObjectStore('entries',{keyPath:'id'});};
      request.onsuccess=()=>{
        const db=request.result;
        try{
          const transaction=db.transaction('entries','readwrite');
          const store=transaction.objectStore('entries');
          if(userId)store.delete(`personal:${userId}`);
          else store.clear();
          transaction.oncomplete=()=>{db.close();resolve();};
          transaction.onerror=()=>{db.close();resolve();};
          transaction.onabort=()=>{db.close();resolve();};
        }catch{db.close();resolve();}
      };
      request.onerror=()=>resolve();
      request.onblocked=()=>resolve();
    });
  }catch{return Promise.resolve();}
}
async function handleAuthExpiry(){
  // Session no longer verifies: stop server sync and return to the login screen.
  const expiredUserId=window.QingZhangAuth?.currentUser()?.id||window.QingZhangLocalDevAuth?.currentUser()?.id||null;
  projectLedgerEnabled=false;
  authMode.active=false;
  syncPaused=true;serverRevision=0;
  KEY=`${BASE_KEY}:signed-out`;
  await purgeDeviceLedgerCache(expiredUserId);
  hideLedger();
  state=emptyState();
  delete window.QingZhangApp;
  showAuthGate('登录已过期，请重新登录。');
}
async function ensureAuthSession(){
  if(!authMode.required)return true;
  if(localDevMode){
    const auth=window.QingZhangLocalDevAuth;
    if(!auth?.currentUser()){await purgeDeviceLedgerCache(null);return false;}
    try{
      const response=await fetch('/api/auth/verify',{cache:'no-store',headers:await authHeaders()});
      if(response.ok){authMode.active=true;refreshAuthControls();return true;}
      // 真实会话失效（401/403 撤销/过期）：清设备缓存；其余服务端错误不清。
      if(response.status===401||response.status===403)await purgeDeviceLedgerCache(auth.currentUser()?.id||null);
    }catch{/* 网络错误：不清缓存（断网可用缓存语义），回落到登录界面 */}
    return false;
  }
  const auth=window.QingZhangAuth;
  const user=auth?auth.currentUser():null;
  if(!user){await purgeDeviceLedgerCache(null);return false;}
  try{
    const response=await fetch('/api/auth/verify',{cache:'no-store',headers:await authHeaders()});
    if(response.ok){authMode.active=true;refreshAuthControls();return true;}
    if(response.status===401||response.status===403)await purgeDeviceLedgerCache(user.id);
  }catch{/* Verification network error: keep device cache, fall through to login. */}
  return false;
}
async function showLocalDevGate(notice){
  hideLedger();
  $('#authLoading').classList.add('hidden');
  $('#authModal').classList.add('hidden');
  openModal('#localDevAuth');
  document.body.style.overflow='';
  errorAt('#localDevError',notice||'');
  const list=$('#localDevUserList');
  if(!list)return;
  let users=[];
  try{
    const response=await fetch('/api/auth/config',{cache:'no-store'});
    users=response.ok?(await response.json()).users||[]:[];
  }catch{/* 保留空列表 */}
  list.innerHTML='';
  if(!users.length){
    const empty=document.createElement('p');
    empty.className='muted';
    empty.textContent='还没有本地测试用户。运行 node scripts/demo.mjs 创建。';
    list.appendChild(empty);
    return;
  }
  for(const user of users){
    const button=document.createElement('button');
    button.type='button';
    button.className='primary-button';
    button.setAttribute('role','listitem');
    const strong=document.createElement('strong');strong.textContent=user.name;
    const span=document.createElement('span');span.className='muted';span.style.cssText='display:block;font-weight:400;font-size:13px';span.textContent=user.email;
    button.append(strong,span);
    button.addEventListener('click',async()=>{
      button.disabled=true;
      errorAt('#localDevError','');
      try{
        await window.QingZhangLocalDevAuth.signIn(user.id);
        location.reload();
      }catch(error){
        errorAt('#localDevError',error.message||'本地登录失败');
        button.disabled=false;
      }
    });
    list.appendChild(button);
  }
}
function refreshAuthControls(){
  const user=authMode.required?(localDevMode?(window.QingZhangLocalDevAuth?.currentUser()||null):(window.QingZhangAuth?window.QingZhangAuth.currentUser():null)):null;
  const loginBtn=$('#loginBtn'),userBtn=$('#authUser');
  if(loginBtn)loginBtn.classList.toggle('hidden',Boolean(user));
  if(userBtn){userBtn.classList.toggle('hidden',!user);if(user)userBtn.textContent=user.email?user.email.split('@')[0]:'用户';}
  $('#accountSecurity')?.classList.toggle('hidden',!user);
  if($('#accountEmail'))$('#accountEmail').textContent=user?.email||'';
  $('#deleteAccount')?.classList.toggle('hidden',!accountDeletionEnabled);
  const navOrg=$('#navOrganizations');
  if(navOrg)navOrg.hidden=!(orgMode.enabled&&authMode.active);
}
function showAuthGate(notice){
  if(localDevMode){showLocalDevGate(notice);return;}
  const form=$('#authForm');
  if(form)form.reset();
  errorAt('#authError',notice||'');
  $('#authDeletedNotice')?.classList.toggle('hidden',!/(?:^|[?&])account=deleted(?:&|$)/.test(location.search||''));
  if(authMode.required&&!authMode.active){
    hideLedger();
    $('#authLoading').classList.add('hidden');
    openModal('#authModal');
    document.body.style.overflow='';
  }
  refreshAuthControls();
}
async function afterAuthChange(){
  authMode.active=await ensureAuthSession();
  if(authMode.active)location.reload();
  else await handleAuthExpiry();
}
function bindAuthUi(){
  const form=$('#authForm');
  if(!form)return;
  const modal=$('#authModal');
  const submit=$('#authSubmit'),modeControls=modal.querySelectorAll('input[name="authMode"]');
  let submitting=false;
  const mode=()=>modal.querySelector('input[name="authMode"]:checked')?.value||'login';
  const syncMode=()=>{
    const register=mode()==='register';
    $('#confirmField').classList.toggle('hidden',!register);
    $('#authForgotPassword')?.classList.toggle('hidden',register);
    $('#authTitle').textContent=register?'注册':'登录';
    $('#authSubmit').textContent=register?'注册':'登录';
    form.password.autocomplete=register?'new-password':'current-password';
    errorAt('#authError','');
  };
  modal.querySelectorAll('input[name="authMode"]').forEach(radio=>radio.addEventListener('change',syncMode));
  form.addEventListener('submit',async event=>{
    event.preventDefault();
    if(!window.QingZhangAuth||submitting)return;
    const register=mode()==='register';
    const fd=new FormData(form),email=String(fd.get('email')||''),password=String(fd.get('password')||''),confirm=String(fd.get('confirm')||'');
    submitting=true;
    submit.disabled=true;
    submit.textContent=register?'正在注册…':'正在登录…';
    modeControls.forEach(radio=>{radio.disabled=true;});
    errorAt('#authError','');
    try{
      if(register){
        if(confirm!==password)throw Error('两次输入的密码不一致。');
        const result=await window.QingZhangAuth.signUp(email,password);
        if(result.needsConfirmation){errorAt('#authError','注册请求已提交。请查看邮箱中的验证邮件，完成验证后回来登录。若此前已注册，请使用首次设置的密码；重复注册不会修改密码。');return;}
        await afterAuthChange();
      }else{
        await window.QingZhangAuth.signIn(email,password);
        await afterAuthChange();
      }
    }catch(error){errorAt('#authError',error.message||(register?'注册失败，请稍后再试。':'登录失败，请稍后再试。'));}
    finally{
      submitting=false;
      submit.disabled=false;
      submit.textContent=register?'注册':'登录';
      modeControls.forEach(radio=>{radio.disabled=false;});
    }
  });
  const loginBtn=$('#loginBtn');
  loginBtn?.addEventListener('click',()=>showAuthGate(''));
  const userBtn=$('#authUser');
  userBtn?.addEventListener('click',()=>{
    if(!window.QingZhangAuth?.currentUser())return;
    switchView('accounts');
    $('#accountSecurity')?.scrollIntoView({behavior:'smooth',block:'center'});
  });
  $('#accountSignOut')?.addEventListener('click',async()=>{
    if(localDevMode){
      askConfirm('切换用户',`退出当前本地测试用户（${window.QingZhangLocalDevAuth?.currentUser()?.email||''}）后回到用户选择界面；各用户账本互不影响。`,async()=>{
        hideLedger();
        $('#authLoading').classList.remove('hidden');
        await projectSaveQueue;
        await purgeDeviceLedgerCache(window.QingZhangLocalDevAuth?.currentUser()?.id||null);
        await window.QingZhangLocalDevAuth.signOut();
        projectLedgerEnabled=false;authMode.active=false;
        state=emptyState();
        delete window.QingZhangApp;
        KEY=`${BASE_KEY}:signed-out`;
        location.reload();
      });
      return;
    }
    if(!window.QingZhangAuth)return;
    if(!window.QingZhangAuth.currentUser())return;
    askConfirm('退出登录',`退出后会返回首页；服务器上 ${window.QingZhangAuth.currentUser().email||'你的账号'} 的数据保持不变，重新登录即可恢复。`,async()=>{
      hideLedger();
      $('#authLoading').classList.remove('hidden');
      await projectSaveQueue;
      await purgeDeviceLedgerCache(window.QingZhangAuth.currentUser()?.id||null);
      await window.QingZhangAuth.signOut();
      projectLedgerEnabled=false;authMode.active=false;
      // Each user's cached ledger stays under their own key.
      state=emptyState();
      delete window.QingZhangApp;
      location.assign('/');
    });
  });
  $('#deleteAccount')?.addEventListener('click',()=>{
    const user=window.QingZhangAuth?.currentUser();
    if(!user||!accountDeletionEnabled||accountDeleting)return;
    openEditor('注销账号',`<div class="account-deletion-note"><strong>注销后无法恢复</strong><p>将永久删除 ${esc(user.email)} 的登录账号、个人云端账本、分类、设置及共享关系，并清除当前浏览器中该账号的缓存。</p><p>多人组织需保留其他管理员。你下载到设备的备份文件需自行处理。</p></div><button type="button" class="ghost-button" id="deletionBackup">↓ 先下载完整备份</button><label class="field">当前密码<input name="deletePassword" type="password" required maxlength="72" autocomplete="current-password"></label><label class="field">输入“注销账号”确认<input name="deleteConfirmation" required autocomplete="off" placeholder="注销账号"></label>`,async fd=>{
      if(accountDeleting)throw Error('正在处理注销，请稍候。');
      if(String(fd.get('deleteConfirmation')||'')!=='注销账号')throw Error('请输入“注销账号”确认。');
      const password=String(fd.get('deletePassword')||'');
      if(!password)throw Error('请输入当前密码。');
      accountDeleting=true;
      const submit=$('#editorForm button[type="submit"]');
      submit.disabled=true;submit.textContent='正在注销…';
      const paused=syncPaused;
      try{
        await projectSaveQueue;
        syncPaused=true;
        const response=await fetch('/api/auth/account',{method:'DELETE',headers:{'Content-Type':'application/json',...(await authHeaders())},body:JSON.stringify({password,confirmation:'注销账号'})});
        if(response.status!==204){const data=await response.json().catch(()=>({}));throw Error(data.message||'注销失败，请稍后重试。');}
        window.QingZhangAuth.forgetAccount();
        authMode.active=false;projectLedgerEnabled=false;syncDirty=false;syncGeneration++;
        state=emptyState();delete window.QingZhangApp;
        hideLedger();location.assign('/app.html?account=deleted');
      }finally{
        accountDeleting=false;syncPaused=paused;
        submit.disabled=false;submit.textContent='永久注销';
        const field=$('#editorForm [name="deletePassword"]');if(field)field.value='';
      }
    },'永久注销');
    $('#deletionBackup').addEventListener('click',downloadBackup);
    $('#editorForm button[type="submit"]').classList.add('danger-button');
  });
}
function persist(){if(accountDeleting||(authMode.required&&!authMode.active))return false;if(recoveryBlocked){syncDirty=true;showUnsyncedBackup('发现未同步备份，但浏览器空间不足，无法安全保留它。请先下载未同步备份和当前账本；此时的修改尚未保存。');showToast('尚未保存，请先下载备份');return false;}try{state.savedAt=Math.max(Date.now(),Number(state.savedAt||0)+1);if(!revisionLedgerMode())localStorage.setItem(KEY,JSON.stringify(state));queueProjectSave(state);if(!revisionLedgerMode())$('#storageWarning').classList.add('hidden');return true;}catch(e){$('#storageWarning').textContent='保存失败：浏览器空间不足或禁止存储。请下载完整备份，刷新前不要关闭此页面。';$('#storageWarning').classList.remove('hidden');showToast('尚未保存，请先下载完整备份');return false;}}
function saveAndRender(message){const ok=persist();refreshClassifier();render();if(ok&&message)showToast(revisionLedgerMode()?'修改等待云端确认':message);return ok;}
function prepareRealData(){if(state.demo){state.transactions=[];state.accounts=[];state.demo=false;}}
function showToast(message){$('#toast').textContent=message;$('#toast').classList.remove('hidden');clearTimeout(toastTimer);toastTimer=setTimeout(()=>$('#toast').classList.add('hidden'),4500);}
function openModal(id){lastFocus=document.activeElement;$(id).classList.remove('hidden');document.body.style.overflow='hidden';setTimeout(()=>$(id).querySelector('input:not([type=hidden]),select,button')?.focus(),0);}
function openImportEntry(id){
  $('#entryDeleteSaved').classList.add('hidden');
  if(importDraft.backup||importDraft.committing)return;
  const remove = $('[data-import-remove]');
  if (remove) remove.hidden = false;
  const index=importDraft.items.findIndex(t=>t.id===id);if(index<0)return;
  const current=importDraft.items[index],original=importDraft.preview?.creditItems?.find(t=>t.id===id) || importDraft.preview?.items?.find(t=>t.id===id)||current;
  stagedEntryOriginal=clone(original);stagedEntryBaseline=clone(current);stagedEntryEditId=id;editingId=id;
  const form=$('#addForm');form.reset();$('#addTitle').textContent='修正本次导入交易';
  $('#entryTemplate').closest('label').classList.add('hidden');
  $('#entryTemplate').innerHTML=option('','不使用模板');
  form.elements.saveTemplate.closest('label').classList.add('hidden');form.elements.saveTemplate.checked=false;
  $('#importEntryBack').classList.remove('hidden');$('#importEntryBack').type='button';
  errorAt('#addError','');
  const currencies=[...new Set([...allCurrencies(),'USD','EUR','HKD','JPY','GBP'])];
  form.elements.currency.innerHTML=currencies.map(c=>option(c,c)).join('');
  populateEntry(current,importEntryAccounts());
  if(importDraft.preview.creditItems?.some(entry=>entry.id===id)){
    const plan=importDraft.preview.creditPlan;
    const accountOptions=plan.accounts.filter(a=>!a.hidden&&((current.role==='repayment'&&a.kind==='银行')||(current.role!=='repayment'&&a.kind==='信用卡'))&&a.currency===current.currency);
    for(const [name,id]of[['accountId','entryAccount'],['targetAccountId','entryTarget']]){
      const target=current.role==='repayment'&&name==='accountId'?accountOptions:plan.accounts.filter(a=>a.kind==='信用卡'&&a.currency===current.currency);
      $('#'+id).innerHTML=target.map(a=>option(a.id,`${a.name} · ${a.currency}`,current[name])).join('');
      form.elements[name].value=current[name]||'';
    }
  }
  openModal('#addModal');
}
function resetImportEntry(id){
  const original=importDraft.preview?.creditItems?.find(t=>t.id===id) || importDraft.preview?.items?.find(t=>t.id===id);
  if(!original)return;
  importSession.restoreImportEntry(id);
  if(stagedEntryOriginal?.id===id){stagedEntryOriginal=null;stagedEntryBaseline=null;}
  stagedEntryEditId='';
  $('#importEntryBack').classList.add('hidden');
  renderImportPreview();
}
function removeEditedImportRow() {
  if (!stagedEntryOriginal || !importSession.removeImportRow(stagedEntryOriginal.id)) return;
  stagedEntryOriginal = null;
  stagedEntryBaseline = null;
  stagedEntryEditId = '';
  closeImportEntry();
}
function closeImportEntry(){
  closeModals();openModal('#importModal');
}
function importEntryAccounts() {
  const accounts = importDraft.preview?.accountPlan?.accounts || state.accounts;
  const list = new Map(accounts.map(a => [a.id,a]));
  const group = paymentMethodCandidates().find(g => g.key === stagedEntryOriginal?.paymentMethodGroupKey);
  if (group?.account) list.set(group.incomingId, {...group.account, name:'跟随本组归属'});
  return [...list.values()];
}
function closeModals(){const confirm=$('#editorModal');if(confirm.inert||$('#addModal')?.inert)return;if(confirm.dataset?.entryDelete){delete confirm.dataset.entryDelete;confirm.classList.add('hidden');$('#entryDeleteSaved')?.focus?.();return;}if(accountDeleting||$('#importModal')?.inert)return;$('#importEntryBack').classList.add('hidden');$('#entryTemplate').closest('label').classList.remove('hidden');$('#addForm [name="saveTemplate"]').closest('label').classList.remove('hidden');stagedEntryOriginal=null;stagedEntryBaseline=null;stagedEntryEditId='';$$('.modal-backdrop').forEach(n=>n.classList.add('hidden'));document.body.style.overflow='';lastFocus?.focus();}
function openEditor(title,html,submit,buttonLabel='保存'){$('#editorTitle').textContent=title;$('#editorFields').innerHTML=html;$('#editorError').classList.add('hidden');const button=$('#editorForm button[type="submit"]');button.disabled=false;button.textContent=buttonLabel;button.classList.remove('danger-button');editorSubmit=submit;openModal('#editorModal');}
function askConfirm(title,message,action){openEditor(title,`<p class="muted">${esc(message)}</p>`,action,'确认');}
function errorAt(selector,message){$(selector).textContent=message;$(selector).classList.toggle('hidden',!message);}
function refreshClassifier(){classifier=window.QingZhangClassifier.create({...config,fallbackByFlow:{...config.fallbackByFlow,...state.fallbackByFlow},ledgerCategories:state.categories,classifierSettings:state.classifierSettings,disabledRules:state.disabledRules},defaultOverrides);ensureRefundCategory();}
// 「退款」是可见可选的独立单层收入分类：分类器只识别退款（reviewType/refundStatus），
// 落类由这里统一完成；旧账本尚未注册时补注册，不改任何既有交易的分类。
const REFUND_CATEGORY={label:'退款',flow:'income',color:'#c39872',keywords:['退款','退货'],description:'消费退款单独统计，计入 Money in，不计为普通收入。'};
function ensureRefundCategory(){if(!state.categories.some(c=>c.flow==='income'&&c.label==='退款'))state.categories.push({...REFUND_CATEGORY});}

const canAutoConfirm=prediction=>window.QingZhangClassifierRuntime.automaticConfirmation(prediction,classifier.threshold);
function option(value,label,chosen){return `<option value="${esc(value)}"${value===chosen?' selected':''}>${esc(label)}</option>`;}
function options(select,values,first){const old=select.value;select.innerHTML=(first?option('all',first):'')+values.map(v=>typeof v==='string'?option(v,v):option(v.value,v.label)).join('');if([...select.options].some(o=>o.value===old))select.value=old;}
function categoriesFor(flow,includeHidden=false){return (classifier?.categories||state.categories).filter(c=>(!flow||c.flow===flow)&&(includeHidden||!c.hidden));}
function categoryOptions(flow,current='',valuesAsKeys=false){let html=categoriesFor(flow).map(c=>option(valuesAsKeys?L.keyOf(c):c.label,c.label,current)).join('');if(current&&categoriesFor(flow,true).some(c=>c.hidden&&(valuesAsKeys?L.keyOf(c):c.label)===current))html+=option(current,current+'（已有分类）',current);return html;}
function allCurrencies(){return [...new Set(['CNY',...state.accounts.map(a=>a.currency),...state.transactions.map(t=>t.currency)])].sort();}
function ensureAccounts(ledger=state){const seen=new Set(ledger.accounts.map(a=>`${a.name}|${a.currency}`));for(const t of ledger.transactions){for(const [name,currency,target]of[[t.account,t.currency,false],[t.targetAccount,t.targetCurrency||t.currency,true]]){if(!name)continue;let a=ledger.accounts.find(a=>a.id===(target?t.targetAccountId:t.accountId))||ledger.accounts.find(a=>a.name===name&&a.currency===currency);if(!a){a={id:uid(),name,currency,kind:'其他',openingBalance:0,hidden:false};ledger.accounts.push(a);seen.add(`${name}|${currency}`);}if(target)t.targetAccountId=a.id;else t.accountId=a.id;}}L.syncAccountNames(ledger.accounts,ledger.transactions);}
function refreshControls(){
const cats=[...state.categories,...state.transactions.filter(t=>!state.categories.some(c=>L.keyOf(c)===`${t.flow}|${t.category}`)).map(t=>({label:t.category,flow:t.flow}))];
options($('#categoryFilter'),[...new Map(cats.map(c=>[L.keyOf(c),{value:L.keyOf(c),label:`${flowNames[c.flow]} · ${c.label}`}])).values()],'全部分类');
options($('#sourceFilter'),[...new Set(state.transactions.map(t=>t.source))],'全部来源');options($('#accountFilter'),[...new Set(state.accounts.map(a=>a.name))],'全部账户');options($('#tagFilter'),[{value:'__untagged__',label:'无标签'},...[...new Set([...state.tags,...state.transactions.flatMap(t=>t.tags)])].map(t=>({value:t,label:t}))],'全部标签');
options($('#currencyFilter'),allCurrencies(),'全部币种');['overviewCurrency','analysisCurrency'].forEach(id=>options($('#'+id),allCurrencies()));
const old=$('#savedQuery').value;$('#savedQuery').innerHTML=option('','已保存的筛选…')+state.queries.map(q=>option(q.id,q.name,old)).join('');
$('#tagSuggestions').innerHTML=[...new Set([...state.tags,...state.transactions.flatMap(t=>t.tags)])].map(t=>option(t,t)).join('');
}
function switchView(name){view=name;$$('.nav-item').forEach(n=>n.classList.toggle('active',n.dataset.view===name));$$('.view').forEach(n=>n.classList.toggle('hidden',n.id!==name+'View'));renderCurrent();window.scrollTo({top:0,behavior:window.matchMedia('(prefers-reduced-motion: reduce)').matches?'auto':'smooth'});}
function render(){ensureAccounts();refreshControls();const pending=state.transactions.filter(t=>!t.confirmed).length;$('#navReviewCount').textContent=pending;$('#reviewPageCount').textContent=`${pending} 笔分类待核对`;$('#reviewMetric').textContent=`${pending} 笔`;$('#demoNotice').classList.toggle('hidden',!state.demo);$('#todayLabel').textContent=new Date().toLocaleDateString('zh-CN',{year:'numeric',month:'long',day:'numeric',weekday:'long'});renderImportBatches();renderCurrent();}
function renderImportBatches(){const batches=Array.isArray(state.importBatches)?state.importBatches:[];const present=new Set(state.transactions.map(t=>t.id));$('#importBatchList').innerHTML=batches.length?[...batches].reverse().map(batch=>{const remaining=(batch.transactionIds||[]).filter(id=>present.has(id)).length;const date=Date.parse(batch.importedAt);return `<div class="manage-row import-batch-row"><div><strong>${esc(batch.label||'账单导入')}</strong><small>${Number.isFinite(date)?esc(new Date(date).toLocaleString('zh-CN')):'日期未知'} · 导入 ${batch.transactionIds?.length||0} 笔交易${batch.createdAccounts?.length?` · 新建 ${batch.createdAccounts.length} 个账户`:''}${!batch.undoneAt&&remaining!==batch.transactionIds?.length?` · 当前剩余 ${remaining} 笔`:''}</small></div>${batch.undoneAt?'<span class="muted">已撤回</span>':`<button class="text-link danger" data-undo-import="${esc(batch.id)}">撤回本批</button>`}</div>`;}).join(''):'<p class="muted">还没有可撤回的账单导入记录。</p>';}
function undoImport(id){const batch=(state.importBatches||[]).find(b=>b.id===id&&!b.undoneAt);if(!batch){showToast('这批导入不存在或已经撤回');return;}const preview=window.QingZhangImportBatches.undo(state,id);const parts=[`将删除这批目前仍在账本中的 ${preview.removedTransactions} 笔交易`];if(preview.removedAccounts)parts.push(`移除 ${preview.removedAccounts} 个未被其他记录使用的账户`);if(preview.revertedOpenings)parts.push(`恢复 ${preview.revertedOpenings} 个期初余额`);askConfirm('撤回这批导入',`${parts.join('，')}。其他批次和手动记录会保留。建议先「完整备份」以防误撤。`,()=>{const result=window.QingZhangImportBatches.undo(state,id);const previous=state;state=result.state;selected.clear();if(!saveAndRender(`已撤回 ${result.removedTransactions} 笔交易`)){state=previous;throw Error('保存失败，撤回没有完成。');}});}
function renderCurrent(){({overview:renderOverview,transactions:renderTransactions,review:renderReview,insights:renderInsights,categories:renderManage,accounts:renderAccounts,organizations:renderOrganizations}[view]||(()=>{}))();}
function palette(name){return cleanColor(state.categories.find(c=>c.label===name)?.color||colors[[...name].reduce((n,c)=>n+c.charCodeAt(0),0)%colors.length]);}
function bars(groups,total,action=''){return groups.length?groups.map(g=>`<div class="bar-row"><button class="bar-name text-link" ${action?`${action}="${esc(g.name)}"`:''}>${esc(g.name)}</button><span class="bar-track"><span class="bar-fill" style="width:${Math.max(0,Math.min(100,g.amount/(total||1)*100))}%;background:${palette(g.name)}"></span></span><span class="bar-amount">${money(g.amount,$('#overviewCurrency').value)}</span></div>`).join(''):'<div class="empty">这个范围还没有支出记录。</div>';}
function renderOverview(){const currency=$('#overviewCurrency').value||'CNY',r=L.range('month'),rows=L.filter(state.transactions,{...r,currency},state.categories),s=L.summary(rows);$('#overviewPeriod').textContent=`${r.from} — ${r.to}`;$('#monthlyExpense').textContent=money(s.expense,currency);$('#monthlyIncome').textContent=money(s.income,currency);$('#monthlyNet').textContent=money(s.net,currency);$('#expenseHint').textContent=`${s.expenseCount} 笔支出 · 含待确认交易`;$('#savingsHint').textContent=s.savingsRate===null?'暂无收入，暂不计算结余率':`结余率 ${s.savingsRate.toFixed(1)}%`;$('#categoryChart').innerHTML=bars(L.group(rows,'category','expense',state.categories).slice(0,6),s.expense,'data-overview-category');$('#bookSummary').innerHTML=`<div><span>全部交易</span><strong>${state.transactions.length} 笔</strong></div><div><span>账户</span><strong>${state.accounts.length} 个</strong></div><div><span>本月有交易的日子</span><strong>${s.activeDays} 天</strong></div><div><span>本月平均每笔支出</span><strong>${money(s.average,currency)}</strong></div>`;$('#recentList').innerHTML=L.sort(state.transactions).slice(0,6).map(t=>`<div class="transaction-row"><div class="merchant-icon">${t.flow==='transfer'?'⇄':t.flow==='income'?'＋':'·'}</div><div class="transaction-main"><button class="merchant-button" data-edit="${esc(t.id)}">${esc(t.merchant)}</button><span>${esc(t.date)} · ${esc(t.category)}${t.confirmed?'':' · 待确认'}</span></div><div class="transaction-amount ${t.amount>0?'income':''} flow-${t.flow}">${esc(amountText(t))}</div></div>`).join('')||'<div class="empty">还没有交易。导入账单，开始整理吧。</div>';}
const filterFields={search:'searchInput',from:'fromFilter',to:'toFilter',flow:'flowFilter',status:'statusFilter',category:'categoryFilter',account:'accountFilter',tag:'tagFilter',min:'minFilter',max:'maxFilter',source:'sourceFilter',currency:'currencyFilter'};
function readFilters(){const f={};for(const[k,id]of Object.entries(filterFields))f[k]=$('#'+id).value;f.clauses=clone(clauses);f.logic=$('#filterLogic').value;return f;}
function setFilters(f={}){filters=clone(f);for(const[k,id]of Object.entries(filterFields))$('#'+id).value=f[k]??(['search','from','to','min','max'].includes(k)?'':'all');clauses=clone(f.clauses||[]);$('#filterLogic').value=f.logic||'and';$('#periodFilter').value=f.from||f.to?'custom':'all';refreshControls();if(f.category)$('#categoryFilter').value=f.category;renderClauses();page=1;selected.clear();}
function filterProblem(f){if(f.from&&f.to&&f.from>f.to)return '开始日期不能晚于结束日期。';if((f.min!==''&&Number(f.min)<0)||(f.max!==''&&Number(f.max)<0))return '金额筛选请填写非负数。';if(f.min!==''&&f.max!==''&&Number(f.min)>Number(f.max))return '最低金额不能大于最高金额。';return '';}
function filteredRows(){filters=readFilters();return filterProblem(filters)?[]:L.sort(L.filter(state.transactions,filters,state.categories),$('#sortFilter').value);}
function currencySummary(rows){const currencies=[...new Set(rows.map(t=>t.currency))];return currencies.map(c=>{const s=L.summary(rows.filter(t=>t.currency===c));return `<div class="multi-currency"><small>${esc(c)} · ${s.count} 笔</small><span>支出 <b>${money(s.expense,c)}</b>　收入 <b>${money(s.income,c)}</b></span><span>结余 <b>${money(s.net,c)}</b></span></div>`;}).join('')||'<div><small>筛选结果</small><strong>0 笔交易</strong></div>';}
function transactionRow(t){return `<tr><td><input type="checkbox" data-select="${esc(t.id)}" aria-label="选择 ${esc(t.merchant)}" ${selected.has(t.id)?'checked':''}></td><td><button class="merchant-button" data-edit="${esc(t.id)}">${esc(t.merchant)}</button><span class="table-sub">${esc(t.category)} ${!t.confirmed?'<span class="state-tag pending">待确认</span>':''}</span></td><td>${esc(t.date)}<span class="table-sub">${esc(t.time.slice(11,19))}</span></td><td>${esc(t.account)}${t.flow==='transfer'?` → ${esc(t.targetAccountId&&t.targetAccountId===t.accountId?'账户内部划转（合并统计）':t.targetAccount||'未指定')}`:''}<span class="table-sub">${esc(t.source)}</span></td><td>${t.tags.map(tag=>`<span class="tag-chip">${esc(tag)}</span>`).join('')||'—'}</td><td class="transaction-amount ${t.amount>0?'income':''} flow-${t.flow}">${esc(amountText(t))}<span class="table-sub">${flowNames[t.flow]} · ${esc(t.currency)}</span></td><td class="table-actions"><button data-edit="${esc(t.id)}">编辑</button><button data-duplicate="${esc(t.id)}">复制</button><button data-delete="${esc(t.id)}" aria-label="删除 ${esc(t.merchant)}">×</button></td></tr>`;}
function renderTransactions(){const rows=filteredRows(),problem=filterProblem(filters);errorAt('#filterError',problem);selected=new Set([...selected].filter(id=>rows.some(t=>t.id===id)));const pages=Math.max(1,Math.ceil(rows.length/40));page=Math.min(page,pages);const visible=rows.slice((page-1)*40,page*40);$('#transactionsBody').innerHTML=visible.map(transactionRow).join('');$('#transactionsEmpty').classList.toggle('hidden',rows.length>0);$('#filterSummary').innerHTML=currencySummary(rows);$('#pageInfo').textContent=`共 ${rows.length} 笔 · 第 ${page} / ${pages} 页`;$('#prevPage').disabled=page<=1;$('#nextPage').disabled=page>=pages;$('#selectionCount').textContent=selected.size?`已选 ${selected.size} 笔`:'';$('#batchToolbar').classList.toggle('hidden',!selected.size);$('#selectPage').checked=visible.length>0&&visible.every(t=>selected.has(t.id));$('#selectPage').indeterminate=visible.some(t=>selected.has(t.id))&&!$('#selectPage').checked;$('#ledgerList').classList.toggle('hidden',ledgerMode!=='list');$('#ledgerCalendar').classList.toggle('hidden',ledgerMode!=='calendar');if(ledgerMode==='calendar')renderCalendar(rows);}
function renderClauses(){$('#clauseList').innerHTML=clauses.map((c,i)=>`<div class="clause"><select data-clause-field="${i}" aria-label="条件${i+1}字段">${[['merchant','商户'],['note','备注'],['amount','金额绝对值'],['category','分类'],['account','账户'],['tags','标签'],['source','来源']].map(([v,n])=>option(v,n,c.field)).join('')}</select><select data-clause-op="${i}" aria-label="条件${i+1}运算">${(c.field==='amount'?[['eq','等于'],['gte','大于等于'],['lte','小于等于']]:[['contains','包含'],['eq','等于'],['not','不包含']]).map(([v,n])=>option(v,n,c.op)).join('')}</select><input data-clause-value="${i}" aria-label="条件${i+1}值" value="${esc(c.value)}" ${c.field==='amount'?'type="number" min="0"':'type="text"'} placeholder="输入条件值"><button class="close-button" data-clause-remove="${i}" aria-label="移除条件">×</button></div>`).join('');}
function renderCalendar(rows){const key=$('#calendarMonth').value||today().slice(0,7),[y,m]=key.split('-').map(Number);const offset=(new Date(y,m-1,1).getDay()+6)%7,days=new Date(y,m,0).getDate();$('#calendarGrid').innerHTML='<div class="calendar-cell empty"></div>'.repeat(offset)+Array.from({length:days},(_,i)=>{const date=key+'-'+String(i+1).padStart(2,'0'),items=rows.filter(t=>t.date===date),currencies=[...new Set(items.map(t=>t.currency))];const summary=currencies.length===1?L.summary(items):null;return `<button class="calendar-cell ${date===today()?'today':''}" data-calendar-day="${date}" aria-label="查看 ${date} 的 ${items.length} 笔交易"><b>${i+1}</b>${summary?`${summary.expense?`<small class="expense-text">−${money(summary.expense,currencies[0])}</small>`:''}${summary.income?`<small class="income-text">+${money(summary.income,currencies[0])}</small>`:''}`:currencies.length>1?'<small>多币种</small>':''}${items.length?`<small>${items.length} 笔</small>`:''}</button>`;}).join('');}
function renderReview(){
  const rows=L.sort(state.transactions.filter(t=>!t.confirmed));
  $('#reviewEmpty').classList.toggle('hidden',rows.length>0);
  $('#reviewList').innerHTML=rows.map(t=>{
    const canLearn=['expense','income'].includes(t.flow);
    return `<article class="review-card"><div><h3>${esc(t.merchant)}</h3><p>${esc(t.date)} · ${esc(t.account)} · <span class="confidence">置信度 ${Math.round((t.confidence||0)*100)}%</span></p></div><div class="amount">${esc(amountText(t))}</div><div class="reason">识别依据：${esc(t.reason||'请核对导入分类')}</div><details class="review-detail"><summary>详情</summary><div class="detail-body">${t.location?`<div class="detail-row"><span>交易地点</span><span>${esc(t.location)}</span></div>`:''}${t.raw?Object.entries(t.raw).map(([k,v])=>`<div class="detail-row"><span>${esc(k)}</span><span>${esc(v)}</span></div>`).join(''):'<div class="detail-empty">无原始数据</div>'}</div></details>${canLearn?window.QingZhangProductUI.reviewRuleChoice(t.id,t.merchant):''}<div class="review-actions"><button class="text-link" data-edit="${esc(t.id)}">编辑详情</button><select aria-label="为 ${esc(t.merchant)} 选择分类" data-review-category="${esc(t.id)}">${categoryOptions(t.flow,t.category)}</select><button class="primary-button" data-confirm="${esc(t.id)}">确认分类</button></div></article>`;
  }).join('');
}
function confirmReviewedCategory(t,category,ruleMode='none',rawKeyword=''){
  const storedCategory=categoriesFor(t.flow,true).some(c=>c.label===category);
  if(!storedCategory&&!(t.flow==='balance'&&category==='余额调整'))throw Error('请选择有效的分类。');
  if(!['none','merchant','keyword'].includes(ruleMode))throw Error('请选择规则范围。');
  if(!['income','expense'].includes(t.flow)&&ruleMode!=='none')throw Error('此类交易只能确认本笔。');
  if(ruleMode!=='none'&&!storedCategory)throw Error('请先在“分类与标签”中新建这个分类，再保存学习规则。');
  const merchant=classifier.norm(t.merchant),keyword=classifier.norm(rawKeyword),record=classifier.recordText(t);
  if(ruleMode==='merchant'&&!merchant)throw Error('这笔交易没有可用于匹配的商户名称。');
  if(ruleMode==='keyword'&&(!keyword||!record.includes(keyword)))throw Error('请输入这笔交易内容中出现的关键词。');
  t.category=category;delete t.parent;t.confirmed=true;t.confidence=1;t.reason='你已手动确认';delete t.inboxPending;delete t.needsReview;delete t.reviewType;if(t.refundStatus==='unmatched')t.refundStatus='acknowledged';
  if(ruleMode==='merchant'){state.exactRules ||= {};state.exactRules[merchant]=category;}
  if(ruleMode==='keyword'){state.rules ||= {};state.rules[keyword]=category;}
  if(ruleMode==='none')return '分类已确认';
  let updated=0;
  for(const other of state.transactions){
    if(other===t||other.confirmed||other.flow!==t.flow)continue;
    const name=classifier.norm(other.merchant);
    if(ruleMode==='merchant'?name!==merchant:!classifier.recordText(other).includes(keyword))continue;
    const prediction=classifier.classify({...other,description:other.note,direction:other.flow,importedCategory:other.category},state.rules,state.exactRules||{});
    if(!prediction.userRule||prediction.category===other.category)continue;
    other.category=prediction.category;delete other.parent;other.reason=`${prediction.reason}（请核对）`;
    updated++;
  }
  return updated?`分类已确认，另有 ${updated} 笔待确认交易更新了分类建议`:'分类已确认，今后导入会使用这条规则';
}
function analysisFilters(){return {...analysisBase,from:$('#analysisFrom').value,to:$('#analysisTo').value,currency:$('#analysisCurrency').value||'CNY'};}
function compareLabel(value,previous){if(!previous)return value?'上期为零':'无变化';const change=(value-previous)/Math.abs(previous)*100;return `${change>0?'+':''}${change.toFixed(1)}%`;}
function renderInsights(){const f=analysisFilters(),currency=f.currency,from=f.from,to=f.to,problem=from&&to&&from>to?'开始日期不能晚于结束日期。':'';errorAt('#analysisError',problem);const analysisTransactions=orgAnalysis?orgAnalysis.rows:state.transactions;const rows=problem?[]:L.filter(analysisTransactions,f,state.categories),s=L.summary(rows),dimension=$('#analysisDimension').value,flow=$('#analysisFlow').value,groups=L.group(rows,dimension,flow,state.categories),total=flow==='expense'?s.expense:s.income,trend=L.trend(rows,from,to,$('#analysisUnit').value);analysisResult={rows,s,groups,trend,currency,flow,dimension};$('#analysisScope').innerHTML=Object.keys(analysisBase).length?'<span class="scope-badge">正在分析「全部交易」中筛选出的交易</span><button class="text-link" id="clearAnalysisScope">取消从交易页带来的筛选</button>':(orgAnalysis?`<span class="scope-badge">正在分析组织「${esc(orgAnalysis.name)}」的可见交易</span><button class="text-link" id="clearOrgAnalysis">回到我的账本</button>`:'全部账户 · 含待确认交易 · 转账、余额调整不计入收支');$('#analysisMetrics').innerHTML=[['支出',money(s.expense,currency),`${s.expenseCount} 笔 · 平均每笔 ${money(s.average,currency)}`],['收入',money(s.income,currency),`${s.incomeCount} 笔收入`],['结余',money(s.net,currency),s.savingsRate===null?'暂无收入':`结余率 ${s.savingsRate.toFixed(1)}%`]].map(([label,value,hint],i)=>`<article class="metric-card ${i===0?'dark':''}"><span>${label}</span><strong>${value}</strong><small>${hint}</small></article>`).join('');const prev=L.previousRange(from,to),year=L.previousRange(from,to,true);$('#comparison').innerHTML=prev&&!problem?`<span>较前 ${Math.round((Date.parse(to)-Date.parse(from))/86400000)+1} 天：支出 ${compareLabel(s.expense,L.summary(L.filter(analysisTransactions,{...f,...prev},state.categories)).expense)} <small>（${prev.from} — ${prev.to}）</small></span><span>较去年同期：支出 ${compareLabel(s.expense,L.summary(L.filter(analysisTransactions,{...f,...year},state.categories)).expense)}</span>`:'<span>选择起止日期可查看前期与去年同期比较。</span>';$('#distributionTitle').textContent=`${flowNames[flow]}构成`;$('#donutLabel').textContent=`总${flowNames[flow]}`;$('#donutTotal').textContent=money(total,currency);let cursor=0;const positive=groups.filter(g=>g.amount>0),positiveSum=L.sum(positive.map(g=>g.amount));$('#donut').style.background=positive.length?`conic-gradient(${positive.map(g=>{const start=cursor;cursor+=g.amount/positiveSum*100;return `${palette(g.name)} ${start}% ${cursor}%`;}).join(',')})`:'#edf2eb';$('#donutLegend').innerHTML=groups.length?groups.map((g,i)=>`<button class="legend-row" data-group="${i}"><i class="legend-swatch" style="background:${palette(g.name)}"></i>${esc(g.name)}<span>${total?(g.amount/total*100).toFixed(1):0}%</span></button>`).join(''):'<div class="empty">暂无数据</div>';$('#dimensionNote').textContent=dimension==='tags'?'多标签交易分别计入每个标签，占比之和可能超过100%':`${groups.length} 项 · ${rows.length} 笔交易`;const weekday=Array.from({length:7},(_,i)=>({name:['周一','周二','周三','周四','周五','周六','周日'][i],amount:L.summary(rows.filter(t=>(new Date(t.date+'T12:00:00').getDay()+6)%7===i)).expense})),max=Math.max(1,...weekday.map(x=>x.amount));$('#weekdayChart').innerHTML=weekday.map(g=>`<div class="weekday-row"><span>${g.name}</span><div class="bar-track"><div class="bar-fill" style="width:${Math.max(0,g.amount/max*100)}%;background:#86a38a"></div></div><span>${money(g.amount,currency)}</span></div>`).join('');$('#topTransactions').innerHTML=rows.filter(t=>t.flow==='expense').sort((a,b)=>a.amount-b.amount).slice(0,7).map(t=>`<div class="top-entry"><button data-edit="${esc(t.id)}">${esc(t.merchant)}</button><strong>${money(-t.amount,currency)}</strong></div>`).join('')||'<div class="empty">暂无支出</div>';window.QingZhangAnalytics.render({state,filters:f,categories:state.categories,dimension,flow,currency,trend,onTransactions:next=>{setFilters(next);switchView('transactions');},onAssets:date=>{$('#balanceDate').value=date;switchView('accounts');}});const metricLabels=window.QingZhangI18n?.lang()==='en'?{expense:'Expenses',income:'Money in',net:'Net flow'}:{expense:'支出',income:'资金流入',net:'净流量'};$$('[data-flow-metric]').forEach(el=>{el.textContent=metricLabels[el.dataset.flowMetric]||el.textContent;});}
function drillGroup(index){const {groups,dimension,flow}=analysisResult,g=groups[index];if(!g)return;if(orgAnalysis){showToast('组织模式下暂不支持跳转到交易明细，请先回到我的账本。');return;}const f={...analysisFilters(),flow};if(dimension==='parent'||dimension==='category')f.category=`${flow}|${g.name}`;else if(dimension==='tags'){f.tag=g.name==='无标签'?'__untagged__':g.name;}else if(dimension==='merchant')f.clauses=[...(f.clauses||[]),{field:'merchant',op:'eq',value:g.name}];else f[dimension]=g.name;setFilters(f);switchView('transactions');}
function drillTrend(index){const t=analysisResult.trend[index];if(!t)return;if(orgAnalysis){showToast('组织模式下暂不支持跳转到交易明细，请先回到我的账本。');return;}let from=t.date,to=analysisResult.trend[index+1]?.date;const unit=$('#analysisUnit').value;if(t.date.length===4){from=t.date+'-01-01';to=t.date+'-12-31';}else if(t.date.length===7){from=t.date+'-01';to=L.localDate(new Date(Number(t.date.slice(0,4)),Number(t.date.slice(5,7)),0));}else to=unit==='week'?L.dayOffset(from,6):from;const f=analysisFilters();setFilters({...f,from:f.from&&f.from>from?f.from:from,to:f.to&&f.to<to?f.to:to});switchView('transactions');}
function renderManage(){$$('[data-manage]').forEach(b=>b.classList.toggle('selected',b.dataset.manage===manageTab));['categories','tags','templates','rules'].forEach(name=>$('#'+name+'Content').classList.toggle('hidden',name!==manageTab));$('#categoryFlow').classList.toggle('hidden',manageTab!=='categories');$('#newCategory').textContent=manageTab==='categories'?'＋ 新建分类':manageTab==='tags'?'＋ 新建标签':manageTab==='templates'?'＋ 新建模板':'＋ 新建分类规则';const flow=$('#categoryFlow').value,cs=categoriesFor(flow,true);$('#categoriesContent').innerHTML=cs.length?`<article class="category-group">${cs.map(c=>`<div class="category-item ${c.hidden?'archived':''}"><span><i style="display:inline-block;width:10px;height:10px;border-radius:3px;background:${cleanColor(c.color)};margin-right:6px"></i>${esc(c.label)}<small>${state.transactions.filter(t=>t.category===c.label&&t.flow===c.flow).length} 笔${c.hidden?' · 已隐藏':''}</small></span><div><button data-category-edit="${esc(L.keyOf(c))}">编辑</button><button data-category-hide="${esc(L.keyOf(c))}">${c.hidden?'显示':'隐藏'}</button><button data-category-delete="${esc(L.keyOf(c))}">删除</button></div></div>`).join('')}</article>`:'<div class="empty">还没有这个收支类型的分类。</div>';const tags=[...new Set([...state.tags,...state.transactions.flatMap(t=>t.tags)])];$('#tagsContent').innerHTML='<h2>标签</h2><p class="muted">一笔交易可以有多个标签，适合记录项目、旅行或报销用途。</p>'+tags.map(tag=>`<div class="manage-row"><div><strong>${esc(tag)}</strong><small>${state.transactions.filter(t=>t.tags.includes(tag)).length} 笔交易</small></div><div><button class="text-link" data-tag-edit="${esc(tag)}">重命名</button><button class="text-link danger" data-tag-delete="${esc(tag)}">移除标签</button></div></div>`).join('')+(tags.length?'':'<div class="empty">还没有标签。新建一个，或在记账时填写。</div>');$('#templatesContent').innerHTML='<h2>交易模板</h2><p class="muted">保存常用账单，下次只需核对金额与日期。模板不会自动生成交易。</p>'+state.templates.map(t=>`<div class="manage-row"><div><strong>${esc(t.name)}</strong><small>${flowNames[t.entry.flow]||''} · ${esc(t.entry.category)} · ${money(Math.abs(t.entry.amount),t.entry.currency)}</small></div><div><button class="text-link" data-template-use="${esc(t.id)}">记一笔</button><button class="text-link" data-template-edit="${esc(t.id)}">编辑模板</button><button class="text-link danger" data-template-delete="${esc(t.id)}">删除</button></div></div>`).join('')+(state.templates.length?'':'<div class="empty">记账时勾选「保存为模板」，就能快速重复填写。</div>');renderRuleList();}
function editCategory(key){const c=state.categories.find(c=>L.keyOf(c)===key),flow=c?.flow||$('#categoryFlow').value;openEditor(c?'编辑分类':'新建分类',`<label class="field">收支类型<select name="flow" ${c?'disabled':''}>${['expense','income'].map(f=>option(f,flowNames[f],flow)).join('')}</select></label><label class="field">分类名称<input name="label" maxlength="40" required value="${esc(c?.label||'')}"></label><label class="field">颜色<input type="color" name="color" value="${cleanColor(c?.color)}"></label><label class="field">自动分类关键词（逗号分隔）<input name="keywords" value="${esc((c?.keywords||[]).join(', '))}"></label><label class="field">说明<textarea name="description">${esc(c?.description||'')}</textarea></label>`,fd=>{const label=String(fd.get('label')).trim(),nextFlow=c?.flow||fd.get('flow');if(!label)throw Error('请填写分类名称');if(!['expense','income'].includes(nextFlow)||['转账','余额调整'].includes(label)||categoriesFor(null,true).some(x=>x.label===label&&x.label!==c?.label))throw Error('已有同名分类，请使用不同名称。');if(c){const old=c.label;state.transactions.filter(t=>t.category===old&&t.flow===c.flow).forEach(t=>{t.category=label;delete t.parent;});Object.keys(state.rules).forEach(k=>{if(state.rules[k]===old)state.rules[k]=label;});Object.keys(state.exactRules||{}).forEach(k=>{if(state.exactRules[k]===old)state.exactRules[k]=label;});state.templates.forEach(t=>{if(t.entry.category===old&&t.entry.flow===c.flow)t.entry.category=label;});for(const [flow,fallback] of Object.entries({...config.fallbackByFlow,...state.fallbackByFlow})){if(fallback===old)state.fallbackByFlow[flow]=label;}}const next={...c,...(c&&c.label!==label?{custom:true}:{}),label,flow:nextFlow,color:fd.get('color'),keywords:String(fd.get('keywords')||'').split(/[,，]/).map(x=>x.trim()).filter(Boolean),description:String(fd.get('description')||'')};delete next.parent;if(c)Object.assign(c,next);else state.categories.push({...next,custom:true});saveAndRender('分类已保存，相关交易已更新');});}
function editTag(tag=''){openEditor(tag?'重命名标签':'新建标签',`<label class="field">标签名称<input name="name" required maxlength="40" value="${esc(tag)}"></label>`,fd=>{const name=String(fd.get('name')).trim();if(!name||/[,，]/.test(name))throw Error('标签名称不能为空或包含逗号');state.tags=[...new Set([...state.tags.filter(t=>t!==tag),name])];if(tag){state.transactions.forEach(t=>t.tags=[...new Set(t.tags.map(x=>x===tag?name:x))]);state.templates.forEach(t=>t.entry.tags=(t.entry.tags||[]).map(x=>x===tag?name:x));}saveAndRender('标签已保存');});}
function renderRuleList(){
  const exact=Object.entries(state.exactRules||{}).map(([name,category])=>({kind:'merchant',name,category}));
  const keywords=Object.entries(state.rules||{}).map(([name,category])=>({kind:'keyword',name,category}));
  $('#rulesContent').innerHTML='<h2>自动分类规则</h2><p class="muted">确认分类时可记住完整商户名称，或选择记录内容中的关键词。其他待确认交易会更新分类建议，之后导入的账单也会使用规则。</p>'+[...exact,...keywords].map(rule=>`<div class="manage-row"><div><strong>${esc(rule.name)}</strong><small>${rule.kind==='merchant'?'完整商户名称':'记录关键词'} → ${esc(rule.category)}</small></div><div><button class="text-link" data-rule-edit="${esc(rule.name)}" data-rule-kind="${rule.kind}">编辑</button><button class="text-link danger" data-rule-delete="${esc(rule.name)}" data-rule-kind="${rule.kind}">删除</button></div></div>`).join('')+(!exact.length&&!keywords.length?'<div class="empty">还没有规则。在“待核对分类”页面确认一笔交易时即可添加。</div>':'');
}
function editRule(kind='',oldName=''){
  const existing=kind==='merchant'?(state.exactRules||{}):(state.rules||{}),oldCategory=existing[oldName]||'';
  openEditor(oldName?'编辑分类规则':'新建分类规则',`<label class="field">匹配方式<select name="kind">${option('merchant','完整商户名称',kind||'merchant')}${option('keyword','记录内容包含关键词',kind)}</select></label><label class="field">完整商户名称或记录关键词<input name="keyword" required maxlength="100" value="${esc(oldName)}"></label><label class="field">分类<select name="category">${categoryOptions(null,oldCategory)}</select></label>`,fd=>{
    const name=classifier.norm(fd.get('keyword')),nextKind=String(fd.get('kind')),category=String(fd.get('category'));
    if(!name)throw Error('请输入商户名称或关键词。');
    if(!['merchant','keyword'].includes(nextKind))throw Error('请选择匹配方式。');
    if(!categoriesFor(null,true).some(c=>c.label===category))throw Error('请选择有效的分类。');
    if(oldName){if(kind==='merchant')delete state.exactRules[oldName];else delete state.rules[oldName];}
    if(nextKind==='merchant'){state.exactRules ||= {};state.exactRules[name]=category;}
    else{state.rules ||= {};state.rules[name]=category;}
    saveAndRender('规则已保存');
  });
}
function renderAccounts(){const date=$('#balanceDate').value||today(),accounts=L.balances(state.accounts,state.transactions,date),currencies=[...new Set(accounts.map(a=>a.currency))];$('#assetSummary').innerHTML=currencies.map(c=>`<div><small>${esc(c)} · 账户合计</small><strong>${money(L.sum(accounts.filter(a=>a.currency===c).map(a=>a.balance)),c)}</strong></div>`).join('')||'<div><small>账户</small><strong>暂无账户</strong></div>';$('#accountsList').innerHTML=accounts.map(a=>{const rows=state.transactions.filter(t=>t.accountId===a.id||t.targetAccountId===a.id),own=rows.filter(t=>t.date<=date&&t.accountId===a.id),s=L.summary(own),inflow=rows.filter(t=>t.date<=date&&t.flow==='transfer'&&t.targetAccountId===a.id&&t.accountId!==a.id).reduce((n,t)=>n+Math.abs(t.targetAmount??t.amount),0),outflow=own.filter(t=>t.flow==='transfer'&&t.targetAccountId!==a.id).reduce((n,t)=>n+Math.abs(t.amount),0),adjust=own.filter(t=>t.flow==='balance').reduce((n,t)=>n+t.amount,0),expect=cents(a.openingBalance)+cents(s.income)-cents(s.expense)+cents(inflow)-cents(outflow)+cents(adjust),diff=cents(a.balance)-expect;return `<article class="account-card ${a.hidden?'archived':''}"><span class="section-kicker">${esc(a.currency)} · ${esc(a.kind||'其他账户')}${a.hidden?' · 已归档':''}</span><h3>${esc(a.name)}</h3>${a.cardNumber?`<small class="account-card-number">${a.kind==='信用卡'?'信用卡':'银行卡'} ${esc(L.maskedCardNumber(a.cardNumber))}</small>`:''}<strong class="balance">${money(a.balance,a.currency)}</strong><p>期初 ${money(a.openingBalance,a.currency)} · ${rows.length} 笔流水<br>累计收入 ${money(s.income,a.currency)} / 支出 ${money(s.expense,a.currency)}${inflow||outflow?`<br><span class="account-transfer-note">转账转入 ${money(inflow,a.currency)} / 转出 ${money(outflow,a.currency)}（不计入收支）</span>`:''}${own.some(t=>t.flow==='transfer'&&t.targetAccountId===a.id)?'<br>零钱／理财账户内部划转：不影响合计余额':''}${adjust?`<br>余额调整 ${money(adjust,a.currency)}`:''}${diff?`<br><span class="account-reconcile">期初 + 收入 − 支出${inflow||outflow?' + 转入 − 转出':''}${adjust?' + 调整':''} = ${money(expect,a.currency)}${a.openingDate&&a.openingDate>date?' · 截止日早于期初日期':''}</span>`:''}</p><div class="account-actions"><button class="text-link" data-account-filter="${esc(a.name)}">查看流水 →</button><button class="text-link" data-account-edit="${esc(a.id)}">编辑</button><button class="text-link" data-account-hide="${esc(a.id)}">${a.hidden?'恢复':'归档'}</button><button class="text-link danger" data-account-delete="${esc(a.id)}">删除</button></div></article>`;}).join('');}
function cents(n){return Math.round((Number(n)||0)*100);}

// ---------- Organizations (member-managed account sharing) ----------
async function orgFetch(path, options = {}) {
  const response = await fetch(path, {...options, headers: {'Content-Type': 'application/json', ...(await authHeaders()), ...(options.headers || {})}});
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw Error(data.message || `组织请求失败（${response.status}）`);
  return data;
}
function orgError(message){errorAt('#orgError',message||'');}
async function renderOrganizations(){
  if(!orgMode.enabled){$('#organizationsView').innerHTML='<div class="empty">组织功能未启用（需要配置 SUPABASE_SERVICE_KEY）。</div>';return;}
  $('#orgRefresh').classList.remove('hidden');
  let list;
  try{list=await orgFetch('/api/organizations');}
  catch(e){orgError(e.message);return;}
  orgError('');
  $('#orgInvitations').innerHTML=(list.invitations||[]).map(inv=>`
    <div class="panel org-invitation"><div><strong>${esc(inv.name)}</strong><small>邀请你以${inv.role==='admin'?'管理员':'成员'}身份加入</small></div>
    <div class="inline-controls"><button class="primary-button" data-org-accept="${esc(inv.orgId)}">加入</button><button class="ghost-button" data-org-decline="${esc(inv.orgId)}">拒绝</button></div></div>`).join('');
  $('#orgOverview').innerHTML=(list.organizations||[]).length?`
    <div class="section-toolbar"><div class="inline-controls">${(list.organizations||[]).map(o=>`<button class="view-toggle ${orgMode.current===o.id?'selected':''}" data-org-select="${esc(o.id)}">${esc(o.name)}${o.role==='admin'?' · 管理员':''}</button>`).join('')}</div></div>`:`<div class="empty">还没有组织。可以创建一个，或等别人用邮箱/邀请码邀请你。</div>`;
  if(!orgMode.current&&list.organizations?.length)orgMode.current=list.organizations[0].id;
  if(!orgMode.current){$('#orgTabContent').innerHTML='';$('#orgVisibleSummary').innerHTML='';$('#orgCount').textContent='';return;}
  let detail,visible;
  try{
    [detail,visible]=await Promise.all([
      orgFetch(`/api/organizations/${orgMode.current}`),
      orgFetch(`/api/organizations/${orgMode.current}/visible`),
    ]);
    orgMode.detail=detail;orgMode.visible=visible;
  }catch(e){orgError(e.message);return;}
  const rows=visible.rows||[];
  const byCurrency={};
  for(const t of rows){const c=t.currency||'CNY';byCurrency[c]=byCurrency[c]||{expense:0,income:0,count:0};const s=byCurrency[c];if(t.flow==='expense'){s.expense+=-t.amount;s.count++;}else if(t.flow==='income'){s.income+=t.amount;s.count++;}}
  const visibleBalances=(visible.accounts||[]).filter(a=>a.balance!==null);
  $('#orgVisibleSummary').innerHTML=[
    ...Object.entries(byCurrency).map(([c,s])=>`<div><small>${esc(c)} · 可见交易收支</small><strong>${money(s.expense,c)}</strong><span>支出 · ${s.count} 笔可见 · 收入 ${money(s.income,c)}</span></div>`),
    ...(visibleBalances.length?Object.entries(visibleBalances.reduce((acc,a)=>{acc[a.account.currency||'CNY']=(acc[a.account.currency||'CNY']||0)+a.balance;return acc;},{})).map(([c,total])=>`<div><small>${esc(c)} · 可见账户余额合计</small><strong>${money(total,c)}</strong><span>${visibleBalances.length} 个账户公开余额${(visible.accounts||[]).length>visibleBalances.length?` · ${(visible.accounts||[]).length-visibleBalances.length} 个已隐藏`:''}</span></div>`):[]),
  ].join('')||'<div><small>组织</small><strong>暂无可见数据</strong></div>';
  $('#orgCount').textContent=`${(visible.accounts||[]).length} 个共享账户 · ${rows.length} 笔可见交易`;
  renderOrgTab();
}
function renderOrgTab(){
  const {detail,visible,tab}=orgMode;
  const content=$('#orgTabContent');
  if(!detail){content.innerHTML='';return;}
  if(tab==='overview'){
    const groups=detail.sharings.map(s=>{const item=(visible.accounts||[]).find(a=>a.ownerId===s.ownerId&&a.account&&a.account.id===s.accountId);return {s,item};});
    content.innerHTML=`<div class="account-grid">${groups.map(({s,item})=>`
      <article class="account-card org-share-card"><span class="section-kicker">${esc(s.currency)} · ${esc(s.ownerEmail||'成员')} 共享</span><h3>${esc(s.accountName)}</h3>
      <strong class="balance">${s.balanceVisibility==='visible'&&item?money(item.balance,s.currency):'余额已隐藏'}</strong>
      <p>交易明细：${orgDetailLabel(s.detailVisibility)}${s.detailVisibility==='filtered'?'（' + (s.filterMode==='existing'?'仅现有交易':'含今后符合条件的交易')+'）':''}${item?` · 可见 ${item.rows.length} 笔`:''}</p>
      ${s.ownerId===(window.QingZhangAuth?.currentUser()?.id)?`<div class="account-actions"><button class="text-link" data-org-edit-share="${esc(s.accountId)}">调整共享</button><button class="text-link danger" data-org-unshare="${esc(s.accountId)}">停止共享</button></div>`:''}
      </article>`).join('')||'<div class="empty">还没有成员共享账户。每位成员在「成员与共享」里选择自己名下的账户。</div>'}</div>
      <div class="org-actions"><button class="ghost-button" id="orgShareNew">＋ 共享我的账户</button>${detail.members?.some(m=>m.role==='admin')||detail.inviteCode?`<button class="ghost-button" id="orgInvite">邀请成员</button>`:''}</div>`;
  }else if(tab==='transactions'){
    const rows=(visible.rows||[]).slice().sort((a,b)=>b.time.localeCompare(a.time));
    content.innerHTML=rows.length?`<div class="table-wrap"><table><thead><tr><th>交易 / 分类</th><th>日期</th><th>账户 / 共享者</th><th>金额</th></tr></thead><tbody>${rows.slice(0,200).map(t=>`<tr><td><span class="merchant-button">${esc(t.merchant)}</span><span class="table-sub">${esc(t.category||'未分类')}</span></td><td>${esc(t.date)}<span class="table-sub">${esc((t.time||'').slice(11))}</span></td><td>${esc(t.account||'')}${t.sharedBy?`<span class="table-sub">${esc(t.sharedBy)}</span>`:''}</td><td>${amountText(t)}</td></tr>`).join('')}</tbody></table></div>${rows.length>200?`<p class="muted">仅显示最近 200 笔，共 ${rows.length} 笔。</p>`:''}`:'<div class="empty">当前权限下没有可见的交易明细。</div>';
  }else{
    const me=window.QingZhangAuth?.currentUser()?.id;
    const isAdmin=(detail.members||[]).some(m=>m.userId===me&&m.role==='admin');
    content.innerHTML=`
    <div class="org-members"><h2>成员</h2>${detail.members.map(m=>`<div class="manage-row"><div><strong>${esc(m.email)}</strong><small>${m.role==='admin'?'管理员':'成员'} · ${m.status==='active'?'已加入':'待确认'}${m.joinedAt?` · ${esc(new Date(m.joinedAt).toLocaleDateString('zh-CN'))}`:''}</small></div>${isAdmin&&m.userId!==me?`<button class="text-link danger" data-org-remove="${esc(m.userId)}">移除</button>`:m.userId===me?`<button class="text-link danger" id="orgLeave">退出组织</button>`:''}</div>`).join('')}</div>
    <div class="org-share-settings"><h2>我的共享账户</h2>${(detail.sharings||[]).filter(s=>s.ownerId===me).map(s=>`<div class="manage-row"><div><strong>${esc(s.accountName)}</strong><small>明细 ${orgDetailLabel(s.detailVisibility)} · 余额 ${s.balanceVisibility==='visible'?'可见':'不可见'} · ${s.filterMode==='existing'?'仅现有交易':'含今后新增'}</small></div><div class="inline-controls"><button class="text-link" data-org-edit-share="${esc(s.accountId)}">调整</button><button class="text-link danger" data-org-unshare="${esc(s.accountId)}">停止</button></div></div>`).join('')||'<p class="muted">你还没有共享任何账户。</p>'}<button class="ghost-button" id="orgShareNew">＋ 共享我的账户</button></div>
    ${detail.inviteCode?`<div class="org-invite-code"><h2>邀请码</h2><code>${esc(detail.inviteCode)}</code><small>告诉要加入的人：组织页 → 创建组织旁输入邀请码加入。</small></div>`:''}`;
  }
}
function orgDetailLabel(visibility){return visibility==='all'?'全部可见':visibility==='filtered'?'仅符合筛选条件的交易可见':'不可见';}
async function orgCreate(){
  const accounts=state.accounts.filter(a=>!a.hidden);
  openEditor('创建或加入组织','<label class="field">组织名称<input name="name" maxlength="60" required placeholder="例如：家庭账本"></label><label class="field">用邀请码加入已有组织<input name="code" maxlength="6" placeholder="6 位邀请码（可选）"></label>'+orgShareFieldsHtml(accounts,[],{}),
    async fd=>{
    const name=String(fd.get('name')||'').trim(),code=String(fd.get('code')||'').trim();
    let orgId,orgName,created=false,inviteCode='';
    if(!code){
      if(!name)throw Error('请填写组织名称。');
      const result=await orgFetch('/api/organizations',{method:'POST',body:JSON.stringify({name})});
      orgId=result.id;orgName=result.name;created=true;inviteCode=result.inviteCode;
    }else{
      const result=await orgFetch('/api/organizations/join-with-code',{method:'POST',body:JSON.stringify({code})});
      orgId=result.orgId;orgName=result.name;
    }
    orgMode.current=orgId;
    const shareResult=await orgApplyShareFields(fd,orgId,accounts);
    showToast(created?`组织「${orgName}」已创建，邀请码 ${inviteCode}${shareResult}`:`已加入「${orgName}」${shareResult}`);
    await renderOrganizations();
  });
  bindOrgSharePreview(accounts,[]);
}
// Fields shared by the create/join dialog and the standalone sharing dialog:
// multi-select account checkboxes plus the visibility settings that apply to
// every selected account in one batch.
function orgShareFieldsHtml(accounts,sharings,current,accountLabel='选择要共享的账户（可多选，也可先不选）'){
  const sharingsOf=id=>sharings.filter(s=>s.accountId===id);
  if(!accounts.length)return '<p class="muted">当前账本还没有账户，加入组织后可在「成员与共享」里再共享。</p>';
  return `<div id="orgSharingFields">
    <div class="field"><div class="org-check-head"><label>${esc(accountLabel)}</label><span class="inline-controls"><button type="button" class="text-link" id="orgCheckAll">全选</button><button type="button" class="text-link" id="orgCheckNone">全不选</button></span></div>
      <div class="org-account-checks">${accounts.map(a=>`
        <label class="check-label"><input type="checkbox" name="accountIds" value="${esc(a.id)}"${sharingsOf(a.id).length?' checked':''}><span class="org-check-name">${esc(a.name)}<small>${esc(a.currency)} · ${esc(a.kind||'账户')}${sharingsOf(a.id).length?' · 已共享':''}</small></span></label>`).join('')}
      </div></div>
    ${orgSharePermissionFields(current)}</div>`;
}
function orgSharePermissionFields(current={}){
  const tagOptions=[...new Set(state.transactions.flatMap(t=>t.tags||[]))];
  return `    <div class="field"><label>交易明细</label>
      <div class="segmented org-detail-choice">
        <label><input type="radio" name="detail" value="none" ${current.detail_visibility==='none'?'checked':''}><span>不可见</span></label>
        <label><input type="radio" name="detail" value="all" ${!current.detail_visibility||current.detail_visibility==='all'?'checked':''}><span>全部可见</span></label>
        <label><input type="radio" name="detail" value="filtered" ${current.detail_visibility==='filtered'?'checked':''}><span>按条件</span></label>
      </div></div>
    <div class="field hidden" id="orgFilterSection"><label>筛选条件（与「全部交易」一致）</label>
      <div class="filter-grid org-filter-grid">
        <label>标签<select name="tag"><option value="all">全部标签</option>${tagOptions.map(t=>option(t,t,current.filter_json?.tag||'all')).join('')}</select></label>
        <label>收支类型<select name="flow"><option value="all">全部类型</option>${['expense','income','transfer','balance'].map(f=>option(f,flowNames[f],current.filter_json?.flow||'all')).join('')}</select></label>
        <label>最低金额<input type="number" name="min" min="0" step="0.01" placeholder="不限" value="${esc(current.filter_json?.min??'')}"></label>
        <label>最高金额<input type="number" name="max" min="0" step="0.01" placeholder="不限" value="${esc(current.filter_json?.max??'')}"></label>
        <label>商户关键词<input name="merchant" placeholder="包含即匹配" value="${esc(current.filter_json?.search??'')}"></label>
      </div></div>
    <div class="field"><label>符合条件的时间范围</label>
      <div class="segmented org-mode-choice">
        <label><input type="radio" name="mode" value="rolling" ${current.filter_mode!=='existing'?'checked':''}><span>今后符合条件的也共享</span></label>
        <label><input type="radio" name="mode" value="existing" ${current.filter_mode==='existing'?'checked':''}><span>仅现有交易</span></label>
      </div></div>
    <div class="field"><label>当前余额</label>
      ${window.QingZhangProductUI.balanceChoice(current.balance_visibility||'none')}</div>
    <p class="muted" id="orgSharePreview">成员预览：勾选账户并调整选项后实时更新。不勾选则之后再共享。</p>`;
}

function orgSharingTargets(fd){
  const single=fd.get('accountId');
  return [...new Set(single?[String(single),...fd.getAll('extraIds')]:fd.getAll('accountIds'))];
}
function orgSharingSettings(fd){
  const detail=String(fd.get('detail')||'none');
  return {detail_visibility:detail,balance_visibility:String(fd.get('balance')||'none'),
    filter_mode:String(fd.get('mode')||'rolling'),
    filter_json:detail==='filtered'?{
      tag:String(fd.get('tag')||'all'),flow:String(fd.get('flow')||'all'),
      min:String(fd.get('min')||''),max:String(fd.get('max')||''),search:String(fd.get('merchant')||''),
    }:null};
}
async function orgSubmitSharing(fd,orgId,accounts){
  const settings=orgSharingSettings(fd),me=window.QingZhangAuth?.currentUser()?.id;
  let saved=0;const failed=[];
  for(const accountId of orgSharingTargets(fd)){
    const body={org_id:orgId,owner_id:me,account_id:accountId,...settings};
    try{await orgFetch('/api/organizations/'+orgId+'/sharings',{method:'POST',body:JSON.stringify(body)});saved++;}
    catch(e){failed.push((accounts.find(a=>a.id===accountId)?.name||accountId)+'：'+e.message);}
  }
  return {saved,failed};
}
async function orgApplyShareFields(fd,orgId,accounts){
  if(!orgSharingTargets(fd).length)return '，尚未共享账户';
  const {saved,failed}=await orgSubmitSharing(fd,orgId,accounts);
  if(failed.length)throw Error('组织已保存，但共享失败：\n'+failed.join('；'));
  return '，已共享 '+saved+' 个账户';
}
function bindOrgSharePreview(accounts){
  // This node is replaced with the dialog contents. Its listeners cannot leak
  // into later dialogs, unlike listeners on the permanent modal element.
  const fields=$('#orgSharingFields');if(!fields)return;
  const sync=()=>{
    const fd=new FormData($('#editorForm')),settings=orgSharingSettings(fd);
    fields.querySelector('#orgFilterSection')?.classList.toggle('hidden',settings.detail_visibility!=='filtered');
    const chosen=orgSharingTargets(fd).map(id=>accounts.find(a=>a.id===id)).filter(Boolean);
    const rows=state.transactions.filter(t=>chosen.some(a=>t.accountId===a.id||t.targetAccountId===a.id));
    const count=settings.detail_visibility==='all'?rows.length:settings.detail_visibility==='filtered'?L.filter(rows,settings.filter_json,state.categories).length:0;
    const visible=settings.balance_visibility==='visible';
    const balances=visible?L.balances(state.accounts,state.transactions):[];
    const balanceText=visible?(chosen.length===1?money(balances.find(a=>a.id===chosen[0].id)?.balance,chosen[0].currency):'所选账户的当前余额'):'余额不可见';
    fields.querySelector('#orgSharePreview').textContent=chosen.length?chosen.length+' 个账户 · 成员将看到：'+count+' 笔交易 · '+balanceText:'成员预览：勾选账户并调整选项后实时更新。不勾选则之后再共享。';
  };
  fields.querySelector('#orgCheckAll')?.addEventListener('click',()=>{fields.querySelectorAll('input[name="accountIds"]').forEach(i=>{i.checked=true;});sync();});
  fields.querySelector('#orgCheckNone')?.addEventListener('click',()=>{fields.querySelectorAll('input[name="accountIds"]').forEach(i=>{i.checked=false;});sync();});
  fields.addEventListener('change',sync);fields.addEventListener('input',sync);sync();
}
async function orgSaveSharing(){
  const me=window.QingZhangAuth?.currentUser()?.id;
  const mine=(orgMode.detail?.sharings||[]).filter(s=>s.ownerId===me);
  const accounts=state.accounts.filter(a=>!a.hidden);
  if(!accounts.length)throw Error('当前账本没有可共享的账户。');
  if(mine.length){await orgSaveSharingSingle(accounts,mine);return;}
  openEditor('共享我的账户',orgShareFieldsHtml(accounts,[],{},'选择账户（可多选）'),async fd=>{
    if(!orgSharingTargets(fd).length)throw Error('请至少勾选一个账户。');
    const {saved,failed}=await orgSubmitSharing(fd,orgMode.current,accounts);
    if(failed.length)throw Error('已保存 '+saved+' 个账户，失败：\n'+failed.join('；'));
    showToast('已共享 '+saved+' 个账户');await renderOrganizations();
  });
  bindOrgSharePreview(accounts);
}
async function orgSaveSharingSingle(accounts,mine){
  // Existing sharing: single-account editor. On submit, also offer the other
  // accounts that are not shared yet to add in one batch with the same settings.
  const account=accounts.find(a=>a.id===mine[0].accountId)||accounts.find(a=>!mine.some(s=>s.accountId===a.id))||accounts[0];
  const existing=mine.find(s=>s.accountId===account.id)||null;
  const current=existing?{detail_visibility:existing.detailVisibility,balance_visibility:existing.balanceVisibility,filter_json:existing.filter,filter_mode:existing.filterMode}:{detail_visibility:'none',balance_visibility:'none',filter_json:null,filter_mode:'rolling'};
  const unshared=accounts.filter(a=>!mine.some(s=>s.accountId===a.id)&&a.id!==account.id);
  openEditor(existing?'调整共享':'共享我的账户',`<div id="orgSharingFields">
    <label class="field">选择账户<select name="accountId">${[account,...unshared].map(a=>option(a.id,`${a.name} · ${a.currency}${mine.some(s=>s.accountId===a.id)?'（已共享）':''}`,a.id===account.id)).join('')}</select></label>
    ${unshared.length?`<div class="field"><div class="org-check-head"><label>同时用相同设置共享这些账户（可选）</label></div>
      <div class="org-account-checks">${unshared.filter(a=>a.id!==account.id).map(a=>`
        <label class="check-label"><input type="checkbox" name="extraIds" value="${esc(a.id)}"><span class="org-check-name">${esc(a.name)}<small>${esc(a.currency)} · ${esc(a.kind||'账户')}</small></span></label>`).join('')}
      </div></div>`:''}
    ${orgSharePermissionFields(current)}</div>`,
    async fd=>{
      const {saved,failed}=await orgSubmitSharing(fd,orgMode.current,accounts);
      if(failed.length)throw Error('已保存 '+saved+' 个账户，失败：\n'+failed.join('；'));
      showToast('共享设置已保存（'+saved+' 个账户）');await renderOrganizations();
    });
  bindOrgSharePreview(accounts);
}
// Standalone "share my accounts now?" dialog offered right after joining an
// organization via an accepted invitation.
function orgShareNewPrompt(){
  const accounts=state.accounts.filter(a=>!a.hidden);
  if(!accounts.length)return;
  openEditor('共享我的账户',orgShareFieldsHtml(accounts,[],{}),async fd=>{
    const shareResult=await orgApplyShareFields(fd,orgMode.current,accounts);
    showToast(`共享设置已保存${shareResult.replace('，','')}`);
    await renderOrganizations();
  },'保存共享');
  bindOrgSharePreview(accounts,[]);
}
function orgRemoveMember(userId){
  const member=orgMode.detail?.members?.find(m=>m.userId===userId);
  askConfirm('移除成员',`将把 ${member?.email||'该成员'} 移出组织，其共享设置一并删除。`,async()=>{
    await orgFetch(`/api/organizations/${orgMode.current}/remove-member`,{method:'POST',body:JSON.stringify({userId})});
    await renderOrganizations();
  });
}
function bindOrgUi(){
  const heading=$('#organizationsView .page-heading');
  if(!heading)return;
  document.addEventListener('click',async event=>{
    const button=event.target.closest('button');
    if(!button)return;
    const d=button.dataset;
    try{
      if(d.orgSelect){orgMode.current=d.orgSelect;await renderOrganizations();return;}
      if(d.orgTab){orgMode.tab=d.orgTab;$$('[data-org-tab]').forEach(b=>b.classList.toggle('selected',b===button));renderOrgTab();return;}
      if(d.orgAccept){
        await orgFetch(`/api/organizations/${d.orgAccept}/join`,{method:'POST',body:JSON.stringify({})});
        orgMode.current=d.orgAccept;
        await renderOrganizations();
        // Offer sharing right after joining, same as creating an organization.
        if(state.accounts.filter(a=>!a.hidden).length)orgShareNewPrompt();
        return;
      }
      if(d.orgDecline){await orgFetch(`/api/organizations/${d.orgDecline}/decline`,{method:'POST'});await renderOrganizations();return;}
      if(d.orgEditShare){await orgSaveSharing(d.orgEditShare);return;}
      if(d.orgUnshare){const name=(orgMode.detail?.sharings||[]).find(s=>s.accountId===d.orgUnshare)?.accountName||'该账户';askConfirm('停止共享',`成员将不再看到「${name}」的任何数据。`,async()=>{await orgFetch(`/api/organizations/${orgMode.current}/unshare`,{method:'POST',body:JSON.stringify({accountId:d.orgUnshare})});await renderOrganizations();});return;}
      if(d.orgRemove){orgRemoveMember(d.orgRemove);return;}
      if(button.id==='orgCreate'){await orgCreate();return;}
      if(button.id==='orgRefresh'){await renderOrganizations();return;}
      if(button.id==='orgLeave'){askConfirm('退出组织','你名下账户的共享设置会一并删除。',async()=>{await orgFetch(`/api/organizations/${orgMode.current}/leave`,{method:'POST'});orgMode.current=null;await renderOrganizations();});return;}
      if(button.id==='orgShareNew'){await orgSaveSharing();return;}
      if(button.id==='orgShareSkip'){closeModals();return;}
      if(button.id==='orgInvite'){
        openEditor('邀请成员','<label class="field">对方邮箱<input name="email" type="email" required placeholder="member@example.com"></label>',async fd=>{
          await orgFetch(`/api/organizations/${orgMode.current}/invite`,{method:'POST',body:JSON.stringify({email:String(fd.get('email'))})});
          showToast('邀请已发送，对方登录后会在组织页看到');
        });return;
      }
      if(button.id==='orgAnalyze'){
        if(!orgMode.visible?.rows?.length){showToast('当前没有可见交易可分析');return;}
        orgAnalysis={rows:orgMode.visible.rows,name:orgMode.detail?.name||'组织'};
        analysisBase={};
        $('#analysisPeriod').value='all';
        $('#analysisFrom').value='';$('#analysisTo').value='';
        switchView('insights');
        renderInsights();
        return;
      }
    }catch(error){showToast(error.message||'操作失败');}
  });
}
let orgAnalysis=null;

function repaymentPolicyFields(a){
  const policy=a?.repaymentPolicy||{};
  return `<div id="repaymentPolicyFields" class="${a?.kind==='信用卡'?'':'hidden'}"><h3>信用卡还款偏好</h3><p class="muted">默认忽略还款转账，只保留消费、退款和奖励；此模式下信用卡余额不等于银行实际余额。</p><label class="field">导入还款时<select name="repaymentMode">${option('ignore','忽略还款转账',policy.mode!=='record'?'ignore':'')}${option('record','记录银行 → 信用卡转账',policy.mode==='record'?'record':'')}</select></label><label class="field" id="defaultRepaymentAccountField">默认付款银行账户<select name="repaymentAccountId">${option('','请选择付款银行账户',policy.accountId||'')+state.accounts.filter(bank=>!bank.hidden&&bank.kind==='银行'&&bank.currency===(a?.currency||'CNY')).map(bank=>option(bank.id,`${bank.name} · ${bank.currency}`,policy.accountId||'')).join('')}</select><small class="muted">账户被归档或删除后，导入时必须重新选择，不会自动换账户。</small></label></div>`;
}
function editAccount(id){
  const a=state.accounts.find(a=>a.id===id);
  openEditor(a?'编辑账户':'新建账户',`<label class="field">账户名称<input name="name" required maxlength="60" value="${esc(a?.name||'')}"></label><div class="field-row"><label class="field">币种<input name="currency" pattern="[A-Z]{3}" maxlength="3" required value="${esc(a?.currency||'CNY')}" ${a?'readonly':''}></label><label class="field">账户类型<select name="kind">${['现金','银行','微信','支付宝','电子钱包','信用卡','投资','其他'].map(k=>option(k,k,a?.kind||'其他')).join('')}</select></label></div><label class="field ${['银行','信用卡'].includes(a?.kind)?'':'hidden'}" id="bankCardField">银行卡号（选填）<input name="cardNumber" type="text" inputmode="numeric" autocomplete="off" maxlength="32" placeholder="输入完整银行卡号" value="${esc(a?.cardNumber||'')}"><small class="muted">只用于本地账户匹配；账户列表仅显示后四位。</small></label><label class="field">期初余额（负债填负数）<input name="openingBalance" type="number" step="0.01" required value="${a?.openingBalance||0}"></label><p class="muted">期初余额是账本首笔交易之前的余额。已导入的流水会在此基础上加减。</p>${repaymentPolicyFields(a)}`,fd=>{
    const name=String(fd.get('name')).trim(),currency=String(fd.get('currency')).toUpperCase(),kind=String(fd.get('kind')),opening=Number(fd.get('openingBalance'));
    if(!name||!/^[A-Z]{3}$/.test(currency)||!Number.isFinite(opening))throw Error('请检查账户名称、币种和余额');
    if(state.accounts.some(x=>x!==a&&x.name===name&&x.currency===currency))throw Error('已有同名同币种账户');
    const card=['银行','信用卡'].includes(kind)?L.cardNumber(fd.get('cardNumber')):'';
    let repaymentPolicy;
    if(kind==='信用卡'){
      const mode=String(fd.get('repaymentMode')||'ignore'),accountId=String(fd.get('repaymentAccountId')||'');
      if(mode==='record'){
        const bank=state.accounts.find(bank=>bank.id===accountId);
        if(!validRepaymentBank(bank,currency))throw Error('记录信用卡还款需要选择同币种、未归档的默认付款银行账户。');
      }
      repaymentPolicy={mode,...(accountId?{accountId}:{})};
    }
    if(card&&state.accounts.some(x=>x!==a&&x.kind===kind&&x.currency===currency&&x.cardNumber&&L.cardNumber(x.cardNumber)===card))throw Error('同币种的另一个同类型账户已使用该卡号');
    if(a){
      state.transactions.forEach(t=>{if(t.accountId===a.id)t.account=name;if(t.targetAccountId===a.id)t.targetAccount=name;});
      Object.assign(a,{name,kind,openingBalance:opening});
      if(['银行','信用卡'].includes(kind))a.cardNumber=card;else delete a.cardNumber;
      if(repaymentPolicy)a.repaymentPolicy=repaymentPolicy;else delete a.repaymentPolicy;
    }else{
      prepareRealData();
      state.accounts.push({id:uid(),name,currency,kind,...(kind==='银行'||kind==='信用卡'?{cardNumber:card}:{}),...(repaymentPolicy?{repaymentPolicy}:{}),openingBalance:opening,hidden:false});
    }
    saveAndRender('账户已保存');
  });
  const kindInput=$('#editorFields select[name="kind"]');
  const currencyInput=$('#editorFields input[name="currency"]'),bankInput=$('#editorFields select[name="repaymentAccountId"]');
  currencyInput.addEventListener('input',()=>{
    const selected=bankInput.value,currency=currencyInput.value.toUpperCase();
    bankInput.innerHTML=option('','请选择付款银行账户')+state.accounts.filter(bank=>validRepaymentBank(bank,currency)).map(bank=>option(bank.id,`${bank.name} · ${bank.currency}`,selected)).join('');
  });
  kindInput.addEventListener('change',()=>{
    $('#bankCardField').classList.toggle('hidden',!['银行','信用卡'].includes(kindInput.value));
    $('#repaymentPolicyFields').classList.toggle('hidden',kindInput.value!=='信用卡');
  });
}
function renderCategoryOptions(){const form=$('#addForm'),flow=form.elements.entryType.value,current=form.elements.category.value;$('#addCategory').innerHTML=flow==='balance'?option('余额调整','余额调整'):categoryOptions(flow,current);$('#transferFields').classList.toggle('hidden',flow!=='transfer');form.elements.targetAccountId.required=flow==='transfer';form.elements.targetAmount.required=flow==='transfer';form.elements.targetAccountId.disabled=flow!=='transfer';form.elements.targetAmount.disabled=flow!=='transfer';form.elements.amount.min=flow==='balance'?'':'.01';}
function entryAccountOptions(t,accounts=state.accounts){const form=$('#addForm');for(const[name,id]of[['accountId','entryAccount'],['targetAccountId','entryTarget']]){const current=L.originalEntryAccount(t,accounts,name==='targetAccountId')?.id||t?.[name]||form.elements[name].value;$('#'+id).innerHTML=option('',name==='accountId'?'未指定（可稍后设置）':'请选择转入账户')+L.editableEntryAccounts(t,accounts,name==='targetAccountId').map(a=>option(a.id,`${a.name} · ${a.currency}`,current)).join('');}if(t?.accountId)form.elements.accountId.value=t.accountId;}
function populateEntry(t,accounts=state.accounts){const form=$('#addForm');for(const key of ['amount','merchant','date','currency','note','accountId','targetAccountId','targetAmount']){if(t[key]!=null)form.elements[key].value=key==='amount'&&t.flow!=='balance'?Math.abs(t[key]):t[key];}form.elements.entryType.value=t.flow||'expense';form.elements.clock.value=t.time?.slice(11,19)||new Date().toTimeString().slice(0,8);form.elements.tags.value=(t.tags||[]).join(', ');form.elements.status.value=t.confirmed===false?'pending':'confirmed';renderCategoryOptions();form.elements.category.value=t.category||form.elements.category.options[0]?.value||'';entryAccountOptions(t,accounts);form.elements.targetAccountId.value=L.originalEntryAccount(t,accounts,true)?.id||t.targetAccountId||'';}
function openEntry(id=null,duplicate=false,template=null){
  $('#entryDeleteSaved').classList.toggle('hidden', !id || duplicate || !state.transactions.some(row=>row.id===id));
  const remove = $('[data-import-remove]');
  if (remove) remove.hidden = true;
editingId=duplicate?null:id;const form=$('#addForm');form.reset();$('#addTitle').textContent=id&&!duplicate?'编辑交易':duplicate?'复制交易':'记一笔';$('#entryTemplate').closest('label').classList.remove('hidden');form.elements.saveTemplate.closest('label').classList.remove('hidden');$('#importEntryBack').classList.add('hidden');errorAt('#addError','');$('#entryTemplate').innerHTML=option('','不使用模板')+state.templates.map(t=>option(t.id,t.name)).join('');const currencies=[...new Set([...allCurrencies(),'USD','EUR','HKD','JPY','GBP'])];form.elements.currency.innerHTML=currencies.map(c=>option(c,c)).join('');form.elements.date.value=today();form.elements.clock.value=new Date().toTimeString().slice(0,8);entryAccountOptions();renderCategoryOptions();const t=template||state.transactions.find(t=>t.id===id);if(t){populateEntry(t);if(duplicate||template){form.elements.date.value=today();form.elements.clock.value=new Date().toTimeString().slice(0,8);}}openModal('#addModal');}
async function saveEntry(event){
  event.preventDefault();
  const isImportEdit=Boolean(stagedEntryOriginal),accounts=isImportEdit?importEntryAccounts():state.accounts;
  const form=event.currentTarget,fd=new FormData(form),flow=String(fd.get('entryType')),n=Number(fd.get('amount')),date=String(fd.get('date')),merchant=String(fd.get('merchant')||'').trim(),account=accounts.find(a=>a.id===fd.get('accountId')),target=accounts.find(a=>a.id===fd.get('targetAccountId')),currency=String(fd.get('currency')),targetAmount=Number(fd.get('targetAmount'));
  const previous=stagedEntryOriginal||state.transactions.find(t=>t.id===editingId),role=previous?.statementLine?.role;
  if (previous && !isImportEdit && ((fd.get('accountId') && !L.editableEntryAccounts(previous,accounts).includes(account)) ||
      (flow==='transfer' && fd.get('targetAccountId') && !L.editableEntryAccounts(previous,accounts,true).includes(target)))) {
    errorAt('#addError','请选择原账户或同币种的可用账户。');return;
  }
  const sameFinancialShape=Boolean(previous&&flow===previous.flow&&(account?.id||'')===(previous.accountId||'')&&(target?.id||'')===(previous.targetAccountId||'')&&currency===previous.currency&&cents(n)===cents(Math.abs(previous.amount))&&(flow!=='transfer'||cents(targetAmount)===cents(previous.targetAmount)));
  if(!Number.isFinite(n)||(flow!=='balance'&&n<=0)||Math.abs(n)>1e12||!validDate(date)){errorAt('#addError','请填写有效的金额和日期。');return;}
  if(account&&account.currency!==currency){errorAt('#addError','记账币种必须与所选账户一致。');return;}
  if(previous&&['purchase','refund','creditAdjustment','installmentPrincipal','repayment'].includes(role)&&!isImportEdit&&!sameFinancialShape){errorAt('#addError','该账单记录包含特殊记账口径。请保留金额和账户不变，或先撤回对应导入批次后手动重建。');return;}
  const neutralInstallment=role==='installmentPrincipal'&&(isImportEdit||sameFinancialShape);
  if(flow==='transfer'&&(!account||!target||(account.id===target.id&&!(previous?.holdingProduct&&cents(n)===cents(targetAmount))&&!neutralInstallment)||targetAmount<=0||!Number.isFinite(targetAmount))){errorAt('#addError','转账需要两个不同的账户和有效的转入金额。');return;}
  if(flow==='transfer'&&role==='repayment'&&sameFinancialShape&&!window.QingZhangStatementLinks.isCompleteRepayment({...previous,accountId:account?.id,targetAccountId:target?.id,amount:-Math.abs(n),targetAmount,targetCurrency:target?.currency},state.accounts)){errorAt('#addError','信用卡还款必须保留从付款银行账户到信用卡账户的完整转账。');return;}
  if(flow!=='balance'&&!categoriesFor(flow,true).some(c=>c.label===fd.get('category'))){errorAt('#addError','请选择与收支类型对应的分类。');return;}
  const amount = flow==='balance' ? n : !isImportEdit && previous?.flow===flow ? (previous.amount<0?-n:n) : flow==='income'?n:-n;
  const t=L.normalize({...previous,id:editingId||uid(),date,time:`${date} ${fd.get('clock')}${String(fd.get('clock')).length===5?':00':''}`,merchant,amount,flow,currency,category:String(fd.get('category')),accountId:account?.id||'',account:account?.name||'未指定',targetAccountId:flow==='transfer'?target.id:'',targetAccount:flow==='transfer'?target.name:'',targetAmount:flow==='transfer'?targetAmount:0,targetCurrency:flow==='transfer'?target.currency:currency,tags:String(fd.get('tags')||'').split(/[,，]/).map(x=>x.trim()).filter(Boolean),note:String(fd.get('note')||''),source:previous ? previous.source ?? '' : '手动',confidence:1,confirmed:fd.get('status')==='confirmed',reason:isImportEdit?'导入前手动修正':previous?.reason||'手动记录 / 编辑'});
  if(isImportEdit){
    const sourceEntry=importDraft.preview.creditItems?.find(entry=>entry.id===previous.id);
    if(sourceEntry){
      const role=sourceEntry.role;
      if(role==='repayment'){
        if(flow!=='transfer'||!window.QingZhangStatementLinks.isCompleteRepayment(t,importDraft.preview.creditPlan.accounts)){errorAt('#addError','信用卡还款必须是付款银行账户到信用卡账户的完整转账。');return;}
        const sourceAccount=importDraft.preview.creditPlan.accounts.find(a=>a.id===t.accountId);
        importDraft.repaymentSources.set(previous.id,sourceAccount.id);
        importDraft.repaymentDrafts.set(previous.id,{...repaymentDraftFor(previous),mode:'record',accountId:sourceAccount.id});
        importDraft.repaymentOverrides.add(previous.id);
      }else{
    const originalCardId=importDraft.preview.creditPlan.accountIds[sourceEntry.accountId];
        if((role!=='repayment'&&t.accountId!==originalCardId)||(role==='installmentPrincipal'&&t.targetAccountId!==originalCardId)){errorAt('#addError','请先在账单预览中改选信用卡归属账户，或在编辑中选择同一个信用卡账户。');return;}
        if(role==='purchase'&&(flow!=='expense'||amount>=0)){errorAt('#addError','消费必须记为支出，金额不能为负。');return;}
        if(role==='refund'&&(flow!=='income'||amount<=0)){errorAt('#addError','退款必须记为收入，金额不能为负。');return;}
        if(role==='creditAdjustment'&&(flow!=='expense'||amount<=0)){errorAt('#addError','汇率补贴必须保留支出侧正金额，以抵消支出。');return;}
        if(role==='installmentPrincipal'&&(flow!=='transfer'||t.accountId!==t.targetAccountId||cents(t.amount)+cents(t.targetAmount)!==0)){errorAt('#addError','分期本金必须是同一信用卡账户的中性内部结转，不改变总负债。');return;}
      }
    }
    if (t.accountId !== stagedEntryBaseline?.accountId) {
      const inherited = importDraft.accountChoices.get(previous.accountId);
      setImportEntryAccountOverride(previous.id, t.accountId === inherited ? '' : t.accountId);
    }
    importDraft.items[importDraft.items.findIndex(entry=>entry.id===previous.id)]={...t,id:previous.id,role:previous.role,statementLine:previous.statementLine,paymentMethodGroupKey:previous.paymentMethodGroupKey};
    stagedEntryOriginal=null;stagedEntryBaseline=null;stagedEntryEditId='';$('#importEntryBack').classList.add('hidden');
    recalculateImportPlan({preserveDecisions:false});closeImportEntry();renderImportPreview();showToast('已修正本次导入预览，尚未写入账本');return;
  }
  if (previous && (syncMode==='cloud' || localDevMode) && !state.demo) {
    const owner=confirmedOwner();
    const modal=$('#addModal');
    if (modal.inert) return;
    modal.inert=true;
    try {
      await saveConfirmedCloudChange(() => owner && authMode.active && owner===confirmedOwner(), () => {
        const pending=clone(state),index=pending.transactions.findIndex(row=>row.id===previous.id);
        if (index<0 || JSON.stringify(pending.transactions[index])!==JSON.stringify(previous)) throw Error('这笔交易已变更，请重新打开核对。');
        if(t.confirmed)delete t.inboxPending;
        pending.transactions[index]=t;
        pending.tags=[...new Set([...pending.tags,...t.tags])];
        if(fd.get('saveTemplate'))pending.templates.push({id:uid(),name:merchant||t.merchant,entry:{...t,id:undefined,externalId:undefined}});
        ensureAccounts(pending);
        return {state:pending};
      });
      modal.inert=false;
      refreshClassifier();render();closeModals();showToast('交易已保存');
    } catch(error) { errorAt('#addError',error.message); }
    finally { modal.inert=false; }
    return;
  }
  const before=clone(state),wasDemo=state.demo;
  if(!previous||wasDemo)prepareRealData();
  if(t.confirmed)delete t.inboxPending;
  else if(!previous||wasDemo)t.inboxPending=true;
  if(previous&&!wasDemo)state.transactions[state.transactions.indexOf(previous)]=t;else{if(wasDemo)t.id=uid();state.transactions.push(t);}
  state.tags=[...new Set([...state.tags,...t.tags])];
  if(fd.get('saveTemplate'))state.templates.push({id:uid(),name:merchant||t.merchant,entry:{...t,id:undefined,externalId:undefined}});
  ensureAccounts();
  if(saveAndRender('交易已保存')){localStorage.removeItem('qingzhang-entry-draft');closeModals();}else state=before;
}
function batchEditCategory(){const rows=state.transactions.filter(t=>selected.has(t.id)),flows=[...new Set(rows.map(t=>t.flow))];if(flows.length!==1||flows[0]==='balance'){showToast('请选择同一收支类型的交易后批量修改分类');return;}openEditor(`修改 ${rows.length} 笔交易的分类`,`<label class="field">分类<select name="category">${categoryOptions(flows[0])}</select></label>`,fd=>{rows.forEach(t=>{t.category=fd.get('category');delete t.parent;});saveAndRender('选中交易的分类已更新');});}
function batchEditTags(){openEditor(`为 ${selected.size} 笔交易添加标签`,'<label class="field">标签（逗号分隔）<input name="tags" required></label>',fd=>{const tags=String(fd.get('tags')).split(/[,，]/).map(x=>x.trim()).filter(Boolean);state.transactions.filter(t=>selected.has(t.id)).forEach(t=>t.tags=[...new Set([...t.tags,...tags])]);state.tags=[...new Set([...state.tags,...tags])];saveAndRender('标签已添加');});}
  function normalizeHeader(x){return String(x||'').replace(/^\uFEFF/,'').replace(/[\s　（）()【】\[\]：:]/g,'').toLowerCase();}
  function getField(row,headers,names){for(const name of names){const i=headers.findIndex(h=>normalizeHeader(h)===normalizeHeader(name));if(i>=0 && row[i]!==undefined){const value=String(row[i]??'').trim();if(value)return value;}}return '';}
  function parseCSV(text,delimiter){const out=[],row=[];let cell='',quoted=false;for(let i=0;i<text.length;i++){const c=text[i];if(c==='"'){if(quoted&&text[i+1]==='"'){cell+='"';i++;}else quoted=!quoted;}else if(c===delimiter&&!quoted){row.push(cell);cell='';}else if((c==='\n'||c==='\r')&&!quoted){if(c==='\r'&&text[i+1]==='\n')i++;row.push(cell);if(row.some(x=>x.trim()))out.push([...row]);row.length=0;cell='';}else cell+=c;}row.push(cell);if(row.some(x=>x.trim()))out.push(row);return out;}
  function detectDelimiter(text){const lines=text.split(/\r?\n/);const line=lines.find(x=>/交易时间|交易日期|记账日期|transactiondate|date/i.test(x)&&/金额|amount/i.test(x)&&/[,\t;]/.test(x))||lines.find(x=>/[,\t;]/.test(x))||'';return ['\t',',',';'].sort((a,b)=>line.split(b).length-line.split(a).length)[0];}
  function decodeFile(buffer){let text=new TextDecoder('utf-8',{fatal:false}).decode(buffer);const replacements=(text.match(/�/g)||[]).length;if(replacements>Math.max(2,text.length*.005)){try{const gb=new TextDecoder('gb18030').decode(buffer);if((gb.match(/�/g)||[]).length<replacements)text=gb;}catch{}}return text.replace(/^\uFEFF/,'');}
  function parseAmount(value){const raw=String(value||'').trim();const wrapped=/^\(.*\)$/.test(raw);const n=Number(raw.replace(/[¥￥,，\s]/g,'').replace(/[()]/g,''));return Number.isFinite(n)?(wrapped?-Math.abs(n):n):NaN;}
  function parseDate(value){const v=String(value||'').trim();let m=v.match(/(20\d{2})[年\-/.](\d{1,2})[月\-/.](\d{1,2})/);if(m)return `${m[1]}-${m[2].padStart(2,'0')}-${m[3].padStart(2,'0')}`;m=v.match(/^(20\d{2})(\d{2})(\d{2})/);if(m)return `${m[1]}-${m[2]}-${m[3]}`;return '';}
  const digest=async text=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(text))),n=>n.toString(16).padStart(2,'0')).join('');
  async function assignTableStatementLines(files){
    const occurrences=new Map();
    for(const t of files){
      const line=t.statementLine;if(!line)continue;
      const occurrence=(occurrences.get(line.signature)||0)+1;occurrences.set(line.signature,occurrence);
      const lineKey=await digest(`${line.documentKey}|${line.signature}|${occurrence}`);
      Object.assign(line,{lineKey:`row:${lineKey.slice(0,32)}`,occurrence});
      if(!t.id.startsWith('credit-pdf:') && !L.exportedReviewStatus(t.raw)){t.id=`table:${await digest(`${line.documentKey}|${lineKey}`)}`;t.generatedStatementId=true;}
    }
    return files;
  }
  function isCreditPdfFile(file){return /\.pdf$/i.test(file.name)||file.type==='application/pdf';}
  async function hasPdfSignature(file){const buffer=await file.slice(0,5).arrayBuffer();return new TextDecoder().decode(buffer)==='%PDF-';}
  function inferSource(name,headers){const n=name.toLowerCase(),h=headers.join(' ');if(/微信|wechat/.test(n+h))return '微信';if(/支付宝|alipay/.test(n+h))return '支付宝';if(headers.includes('二级分类')||headers.includes('分类')&&headers.includes('清账id'))return '待指定';return '银行';}
function rowToTransaction(row,headers,source){
const field=names=>getField(row,headers,names),rawTime=field(['交易时间','交易创建时间','付款时间','交易日期','记账日期','日期','入账日期','transactiondate','date']),date=parseDate(rawTime);if(!validDate(date))return null;
const rawClock=field(['时间'])||rawTime,timeMatch=rawClock.match(/(?:\s|T|^)(\d{1,2}):(\d{2})(?::(\d{2}))?/),time=`${date} ${timeMatch?`${timeMatch[1].padStart(2,'0')}:${timeMatch[2]}:${timeMatch[3]||'00'}`:'00:00:00'}`;
const status=field(['当前状态','交易状态','状态']);if(/失败|关闭|撤销|取消|未支付|处理中/.test(status))return null;
const merchant=field(['交易对方','收款方','对方户名','对方名称','商户名称','商户','merchant','payee','交易摘要','摘要','用途','商品名称','商品','交易说明','备注','描述'])||'未命名交易';
const rawCategory=field(['交易分类','分类','交易类型','类型']),product=field(['交易说明','商品说明','商品名称','商品','客户摘要','交易摘要','摘要','用途']),remark=field(['备注','附言','说明','描述']),description=[product,remark].filter((x,i,a)=>x&&a.indexOf(x)===i).join(' / ')||rawCategory;
const direction=field(['收/支','收支','收支类型','交易方向','借贷标志','方向']);
const importedCategory=field(['二级分类'])||(headers.includes('状态')||headers.includes('清账id')?field(['分类']):'');
const incomeValue=parseAmount(field(['收入金额','收入','贷方金额','存入金额'])),expenseValue=parseAmount(field(['支出金额','支出','借方金额','取出金额'])),rawValue=field(['金额元','交易金额','金额','发生额','amount','transactionamount']);
const raw={}; headers.forEach((h,i)=>{if(h) raw[h]=String(row[i]??'').trim();});
const posting=window.QingZhangClassifierRuntime.statementAmount({direction,type:field(['交易类型']),income:incomeValue,expense:expenseValue,value:parseAmount(rawValue),signed:/^[+-]/.test(rawValue),source,targetAccount:field(['目标账户','转入账户']),holding:L.holdingProduct({raw})});
if (!posting) return null;
let {amount}=posting;
const location=field(['交易地点','交易场所','地点','场所','门店','商户地址','address','location']),actualSource=field(['来源'])||source;
const predicted=classifier.classify({merchant,description,rawCategory,type:rawCategory,product,remark,status,amount,direction:posting.flow||direction,importedCategory,needsReview:field(['是否需要人工确认']),account:field(['对方账号','交易对方账号']),raw,location,source:actualSource,date,time},state.rules,state.exactRules||{});
const flow=posting.flow||predicted.flow;
if (!posting.flow) amount=flow==='income'?Math.abs(amount):-Math.abs(amount);
// 退款识别保持分类器口径（role/业务类型/退款文本 → reviewType:'refund'），
// 这里只把识别出的退款落到独立单层分类「退款」；普通其他收入不受影响。
const category = flow==='balance'?'余额调整':flow==='transfer'?'转账':(flow==='income'&&predicted.reviewType==='refund')?'退款':predicted.category;
  const incompleteTransfer = flow==='transfer'&&!field(['目标账户','转入账户'])&&!L.holdingProduct({raw});
  const currency=window.QingZhangClassifierRuntime.statementCurrency(field(['币种','货币','currency']));
  if(!currency)return null;
const externalId=field(['原始交易号','交易单号','交易订单号','交易号','订单号','流水号','凭证号','transactionid']);
const confirmed = !posting.uncertainDirection && !incompleteTransfer && status !== '待确认' &&
    Boolean((status === '已确认' && predicted.userRule) || canAutoConfirm(predicted));
  const transaction = L.normalize({id:field(['清账ID'])||uid(),date,time,merchant:merchant.slice(0,100),amount:Math.round(amount*100)/100,flow,category,currency,source:actualSource,account:field(['账户','源账户'])||actualSource,targetAccount:field(['目标账户','转入账户']),targetAmount:parseAmount(field(['转入金额']))||Math.abs(amount),targetCurrency:field(['目标币种'])||currency,tags:field(['标签']).split(/[,，]/).map(t=>t.trim()).filter(Boolean),confidence:predicted.confidence,confirmed,needsReview:posting.uncertainDirection||incompleteTransfer||predicted.needsReview,reviewType:predicted.reviewType,refundStatus:predicted.refundStatus,note:description,reason:posting.uncertainDirection?'原账单没有明确收支方向，请核对':incompleteTransfer?'请核对转入、转出账户':predicted.reason,externalId,raw,location});
  const archivedStatus = L.exportedReviewStatus(raw);
  return archivedStatus ? L.restoreExportedReview(transaction, archivedStatus, categoriesFor(flow,true)) : transaction;
}
const deduplicate = window.QingZhangImportSession.deduplicate;
function alignImportedAccounts(items,plan){for(const t of items){const id=plan.accountIds[t.accountId];if(!id)continue;const account=plan.accounts.find(a=>a.id===id);if(account){t.accountId=account.id;t.account=account.name;}}}
function alignImportedTargets(items,accounts){for(const t of items){if(!t.targetAccountId)continue;const account=accounts.find(a=>a.id===t.targetAccountId);if(!account)throw Error(`交易「${t.merchant}」的目标账户已失效，请重新选择。`);t.targetAccountId=account.id;t.targetAccount=account.name;t.targetCurrency=account.currency;}}
function potentialDuplicates(incoming,existing){
  const byTimeAndAmount=new Map(),key=t=>JSON.stringify([t.time||`${t.date} 00:00:00`,t.currency,L.cents(t.amount)]);
  for(const transaction of existing){const k=key(transaction);if(!byTimeAndAmount.has(k))byTimeAndAmount.set(k,[]);byTimeAndAmount.get(k).push(transaction);}
  const matches=[];
  for(const t of incoming){
    const similar=(byTimeAndAmount.get(key(t))||[]).filter(old=>{
      return t.accountId&&old.accountId?t.accountId===old.accountId:t.account===old.account;
    });
    if(similar.length)matches.push({id:t.id,transaction:t,similar});
  }
  return matches;
}
function accountKindForSource(source){
  // Imported generic CSV statements do not declare an account type; derive it
  // from the recognized statement source so new accounts get a meaningful kind.
  if(source==='微信')return '微信';
  if(source==='支付宝')return '支付宝';
  if(source==='银行')return '银行';
  return '其他';
}
function reconcileBankBalances(pdfItems,plan,unique,existing){
  const latest=new Map();
  for(const t of pdfItems){
    const balance=Number(t.raw?.['银行余额']);
    if(!Number.isFinite(balance)||!t.accountId)continue;
    const key=`${t.accountId}|${t.currency}`,previous=latest.get(key);
    if(!previous||t.time>previous.time)latest.set(key,{accountId:t.accountId,currency:t.currency,time:t.time,statementBalance:L.cents(balance)/100});
  }
  return [...latest.values()].flatMap(entry=>{
    // A verified bank statement may be mapped onto an existing account, so the
    // reconciliation must follow the plan's incoming→ledger account mapping.
    const accountId=plan?.accountIds?.[entry.accountId]||entry.accountId;
    const account=plan.accounts.find(a=>a.id===accountId);
    if (!account) return [];
    const transactions=[...existing,...unique].filter(t=>(t.time||`${t.date} 00:00:00`)<=entry.time);
    const projectedBalance=L.balances([account],transactions,entry.time.slice(0,10))[0].balance;
    return {...entry,accountId,accountName:account.name,projectedBalance,difference:(L.cents(projectedBalance)-L.cents(entry.statementBalance))/100};
  });
}
async function readStatements(files){
  const all=[],pdfItems=[],accounts=[],categories=[],checks=[],statements=[],creditDocuments=[],methodGroups=new Map(), walletStatements=new Map(),externalStatementIds=new Set();let skipped=0,unreadable=0,neutralSkipped=0;
  for(const file of files){
    const isPdf=isCreditPdfFile(file)||(!/\.(csv|txt|tsv|xlsx|json)$/i.test(file.name)&&await hasPdfSignature(file));
    if((!/\.(csv|txt|tsv|xlsx)$/i.test(file.name)&&!isPdf)||file.size>15*1024*1024){unreadable++;continue;}
    const buffer=await file.arrayBuffer();let rows;
    if(isPdf){
      const pdfjs=window.QingZhangPdfjs||await import(new URL('./vendor/pdf.min.js',document.baseURI).href);
      if(!window.QingZhangPdfjs)pdfjs.GlobalWorkerOptions.workerSrc=new URL('./vendor/pdf.worker.min.js',document.baseURI).href;
      const parsed=await window.QingZhangBankPdf.read(buffer,pdfjs);
      if(parsed.kind==='credit-card'){
        if(!Array.isArray(parsed.entries)||!parsed.entries.length)throw Error(`${file.name} 没有可导入的信用卡交易。`);
        accounts.push(...parsed.accounts);checks.push(...(parsed.checks||[]));statements.push(parsed.statement);creditDocuments.push({statement:parsed.statement,accounts:parsed.accounts,entries:parsed.entries});
        all.push(...parsed.entries.map(entry=>{
          const stagedEntry={...entry,category:entry.category||({purchase:'其他支出',refund:'退款',creditAdjustment:'其他支出',repayment:'转账',installmentPrincipal:'转账'}[entry.role]||'其他支出'),source:entry.source||parsed.provider,confidence:entry.confidence??(entry.role==='creditAdjustment'?.5:.95),confirmed:entry.role==='refund'?false:entry.confirmed??entry.role!=='creditAdjustment',reason:entry.reason||'信用卡账单原始分类',tags:entry.tags||[]};
          // Credit card statements carry no category columns, so the role-based
          // fallback category is only a guess. Run purchase/refund rows through
          // the classifier like every other import and mark low-confidence
          // suggestions as pending review instead of confirmed.
          if(['purchase','refund'].includes(entry.role)&&!entry.confirmed){
            const prediction=classifier.classify({...entry,merchant:entry.merchant,description:entry.raw?.description,direction:entry.flow,importedCategory:entry.category,raw:entry.raw,source:parsed.provider,date:entry.date,time:entry.time},state.rules,state.exactRules||{});
            const givenCategory=state.categories.find(c=>c.label===prediction.category&&c.flow===entry.flow);
            if(givenCategory||prediction.userRule||prediction.reviewType==='refund'){
              // 账单退款行落独立「退款」分类；分类器识别口径不变，普通收入不受影响。
              stagedEntry.category=entry.role==='refund'&&prediction.reviewType==='refund'?'退款':prediction.category;
              stagedEntry.confidence=prediction.confidence;
              stagedEntry.reason=prediction.reason||stagedEntry.reason;
              stagedEntry.confirmed=canAutoConfirm(prediction);
              stagedEntry.needsReview=prediction.needsReview;
              stagedEntry.reviewType=prediction.reviewType;
              stagedEntry.refundStatus=prediction.refundStatus;
            }
          }
          return stagedEntry;
        }));
        continue;
      }
      for(const row of parsed.rows){
        const t=rowToTransaction(row,parsed.headers,parsed.provider);
        if(!t)throw Error(`${file.name} 有无法转换的交易行，尚未导入`);
        window.QingZhangBankPdf.verifyPosting(row,t);
        t.accountId=parsed.accounts.find(a=>a.name===t.account&&a.currency===t.currency)?.id||'';
        all.push(t);
        pdfItems.push(t);
      }
      accounts.push(...parsed.accounts);
      continue;
    }
    if(/\.xlsx$/i.test(file.name)){try{const book=XLSX.read(buffer,{type:'array',cellDates:false});rows=XLSX.utils.sheet_to_json(book.Sheets[book.SheetNames[0]],{header:1,raw:false,defval:''}).map(r=>r.map(x=>String(x??'')));}catch{unreadable++;continue;}}
    else{const content=decodeFile(buffer);rows=parseCSV(content,detectDelimiter(content));}
    const hi=rows.findIndex(r=>{const h=r.map(normalizeHeader);return h.some(x=>['交易时间','交易创建时间','交易日期','记账日期','日期','transactiondate','date'].includes(x))&&h.some(x=>x.includes('金额')||x==='amount');});
    if(hi<0){unreadable++;continue;}
    const headers=rows[hi].map(normalizeHeader);
    const documentKey = await digest(Array.from(new Uint8Array(buffer), n => n.toString(16).padStart(2,'0')).join(''));
    const table = window.QingZhangWalletStatementUI.tableContext(file.name, headers, rows.slice(0,hi), inferSource(file.name,headers), documentKey, accounts, methodGroups, walletStatements);
    const tableRows = [];
    for (const row of rows.slice(hi+1)) {
      if (table.shouldSkipNeutral(row)) { neutralSkipped++; continue; }
      const t = rowToTransaction(row, headers, table.source);
      if (!t) { skipped++; continue; }
      await table.stage(t,row);
      if(/还款|信用卡|自动还款|智能还款/.test(t.merchant))t.statementLine.role='bankRepayment';
      all.push(t);tableRows.push(t);
    }
    await assignTableStatementLines(tableRows);
    for(const t of tableRows)if(t.paymentMethodGroupKey)methodGroups.get(t.paymentMethodGroupKey).itemIds.push(t.id);
    for(const t of tableRows)if(t.externalId)externalStatementIds.add(`${t.source}|${t.externalId}`);
  }
  // Generic CSV imports: the transactions' account names come from the source
  // (e.g. 微信/支付宝); give those accounts a matching kind when they are new.
  const genericAccounts=new Map();
  for(const t of all){
    if(t.role||accounts.some(a=>a.id===t.accountId)||!t.account)continue;
    const key=JSON.stringify([t.account,t.currency||'CNY']);
    if(genericAccounts.has(key))continue;
    genericAccounts.set(key,{id:uid(),name:t.account,currency:t.currency||'CNY',kind:accountKindForSource(t.source),openingBalance:0,hidden:false});
  }
  accounts.push(...genericAccounts.values());
  for(const t of all){if(!t.accountId)t.accountId=accounts.find(a=>a.name===t.account&&a.currency===t.currency)?.id||'';}
  const basePlan=window.QingZhangImportAccounts.planAccounts(accounts,state.demo?[]:state.accounts,state.demo?[]:state.transactions);
  const creditChoices=new Map(),creditAccounts=accounts.filter(a=>a.kind==='信用卡'&&a.statementKey),creditEntries=all.filter(t=>t.role);
  for(const account of creditAccounts){
    const exact=state.accounts.filter(a=>!a.hidden&&a.kind==='信用卡'&&a.currency===account.currency&&a.name===account.name);
    const tail=Array.isArray(account.cardLast4s)&&account.cardLast4s.length===1?state.accounts.filter(a=>!a.hidden&&a.kind==='信用卡'&&a.currency===account.currency&&a.cardNumber&&String(a.cardNumber).replace(/[\s-]/g,'').slice(-4)===account.cardLast4s[0]):[];
    if(exact.length===1)creditChoices.set(account.id,exact[0].id);
    else if(tail.length===1)creditChoices.set(account.id,tail[0].id);
  }
  const repaymentSources={};
  for(const account of creditAccounts){
    const cardId=creditChoices.get(account.id),policy=state.accounts.find(card=>card.id===cardId)?.repaymentPolicy;
    if(policy?.mode!=='record')continue;
    for(const entry of creditEntries.filter(entry=>entry.role==='repayment'&&entry.accountId===account.id)){
      const bank=state.accounts.find(bank=>bank.id===policy.accountId);
      if(validRepaymentBank(bank,entry.currency))repaymentSources[entry.id]=bank.id;
    }
  }
  const resolvedCredit=creditEntries.length?window.QingZhangCreditCardImport.buildPlan({entries:creditEntries,accounts:creditAccounts,existingAccounts:state.demo?[]:state.accounts,existingTransactions:state.demo?[]:state.transactions,choices:Object.fromEntries(creditChoices),newAccountIds:creditAccounts.filter(a=>!creditChoices.has(a.id)).map(a=>a.id),repaymentSources,repaymentLinks:{},statementLinks:state.statementLinks||[],importBatches:state.importBatches||[],allowUnresolved:true}):null;
  // Keep statement IDs separate from the ledger IDs used by the visible preview.
  const originalCreditEntries=clone(creditEntries);
  const accountIds={...basePlan.accountIds,...(resolvedCredit?.accountIds||{})};
  for(const t of all){
    if(t.role){const id=resolvedCredit?.accountIds?.[t.accountId];if(id){const account=resolvedCredit.accounts.find(a=>a.id===id);t.accountId=id;t.account=account.name;}}
    else{const id=accountIds[t.accountId];const account=basePlan.accounts.find(a=>a.id===id);if(account){t.accountId=id;t.account=account.name;}}
  }
  const exact = deduplicate(all, state.demo ? [] : state.transactions, {reviewUncertain:true});
  const cross = window.QingZhangStatementLinks.planCrossSource(exact.unique, state, basePlan.accounts);
  const unique = cross.unique, duplicates = exact.duplicates + cross.duplicates;
  const matchedOpeningAccounts = accounts.filter(a => a.bankOpening && cross.matchedBankAccounts.has(basePlan.accountIds[a.id] || a.id)).map(a => a.id);
  const usedAccounts = new Set(unique.map(t => t.accountId));
  const accountPlan = cross.duplicates && !resolvedCredit ? window.QingZhangImportAccounts.planAccounts(
    accounts.filter(a => usedAccounts.has(basePlan.accountIds[a.id] || a.id) || matchedOpeningAccounts.includes(a.id)),
    state.demo ? [] : state.accounts, state.demo ? [] : state.transactions) : basePlan;
  const importedIds=new Set(unique.map(t=>t.id));
  for(const group of methodGroups.values())group.itemIds=group.itemIds.filter(id=>importedIds.has(id));
  const candidates=potentialDuplicates(unique,state.demo?[]:state.transactions);
  const bankReconciliations=reconcileBankBalances(pdfItems,accountPlan,unique,state.demo?[]:state.transactions);
  return {items:unique, duplicates, crossSourceMatches:cross.matches, crossSourceDetails:cross.details, skipped, unreadable,neutralSkipped,candidates,bankItems:pdfItems,bankReconciliations,metadata:{accounts,categories,checks,statements,creditDocuments,matchedOpeningAccounts,walletStatements:[...walletStatements.values()], paymentMethodGroups:[...methodGroups.values()]},accountPlan,creditItems:originalCreditEntries,creditBase:resolvedCredit,creditChoices:Object.fromEntries(creditChoices)};
}
function resetImport(){importSession.reset();$('#paymentMethodList').innerHTML='';stagedEntryOriginal=null;stagedEntryBaseline=null;stagedEntryEditId='';setImportBusy(false);$('#fileInput').value='';$('#importSourceOverride').value='';$('#restoreMode').value='merge';$('#importSourceField').classList.add('hidden');$('#restoreModeField').classList.add('hidden');$('#importStart').classList.remove('hidden');$('#importPreview').classList.add('hidden');$('#confirmImport').disabled=false;errorAt('#importError','');}
function importDecisionKey(t){return t.statementLine?`${t.statementLine.documentKey}|${t.statementLine.lineKey}`:t.id;}
function renderImportPreview(){
  const result=importDraft.preview,candidates=importDraft.candidates;
  $('#removedImportRows').innerHTML = window.QingZhangWalletStatementUI.removedRowsList(importDraft.removedRows, esc);
  const walletReview = window.QingZhangWalletStatementUI.reviewCounts(selectedImportItems(), paymentMethodCandidates(), state.demo ? [] : state.accounts, result.accountPlan?.unresolved || []);
  const credit=result.creditPlan||{},repaymentCandidates=credit.candidates||[],creditConflicts=credit.conflicts||[];
  const unresolvedRepayments=repaymentCandidates.filter(candidate=>!importDraft.repaymentLinks.has(candidate.entry.id)).length+(credit.missingRepaymentSources||[]).length;
  let repaymentPolicyError='';
  try{validateRepaymentDrafts();}catch(error){repaymentPolicyError=error.message;}
  const unresolved=candidates.filter(c=>!importDraft.duplicateDecisions.has(c.id)).length+unresolvedRepayments+creditConflicts.length+(credit.unresolved||[]).length+(repaymentPolicyError?1:0);
  const skipped=candidates.filter(c=>isSkipDecision(importDraft.duplicateDecisions.get(c.id))).length;
  const creditNotice=[...repaymentCandidates.filter(candidate=>!importDraft.repaymentLinks.has(candidate.entry.id)).map(candidate=>`请核对 ${candidate.entry.merchant} 的跨来源还款候选。`),...(credit.missingRepaymentSources||[]).map(id=>`请先为还款 ${id} 选择付款银行账户。`),...creditConflicts.map(item=>typeof item==='string'?item:item.message||JSON.stringify(item)),...(credit.unresolved||[]).map(id=>`请为信用卡账单账户 ${id} 选择归属。`)].join(' ');
  const overlap=$('#importOverlapWarning');
  const crossNotice=result.crossSourceDetails?.length?'匹配到银行卡与支付平台的同一笔交易。同批保留银行记录，分批保留账本已有记录。':'';
  overlap.textContent=[crossNotice,repaymentPolicyError||creditNotice|| (candidates.length?`发现 ${candidates.length} 笔与现有账本时间、金额、账户和币种相同的疑似重复记录。请逐条选择是否导入；未核对完不能确认。`:'')].filter(Boolean).join(' ');
  overlap.classList.toggle('hidden',!overlap.textContent);
  const matched = $('#importCrossSourceDetails');
  matched.innerHTML = window.QingZhangWalletStatementUI.crossSourceDetails(result.crossSourceDetails, esc, false, matched.querySelector('details')?.open);
  $('#importDuplicateReview').classList.toggle('hidden',!candidates.length);
  $('#importDuplicateList').innerHTML=candidates.map(candidate=>{
    const t=candidate.transaction,decision=importDraft.duplicateDecisions.get(candidate.id);
    const similar=candidate.similar.map(old=>`<li><strong>账本已有</strong>：${esc(old.merchant)} · ${esc(old.source)} · ${esc(old.category||'未分类')}</li>`).join('');
    return `<article class="import-duplicate-card"><strong>${esc(t.time)} · ${esc(t.account)} · ${esc(amountText(t))}</strong><p>本次记录：${esc(t.merchant)} · ${esc(t.source)} · ${esc(t.category||'未分类')}</p><ul>${similar}</ul><div class="import-duplicate-actions"><button type="button" class="ghost-button ${decision==='skip'||decision?.choice==='skip'?'selected':''}" data-duplicate-id="${esc(candidate.id)}" data-duplicate-choice="skip" aria-pressed="${decision==='skip'||decision?.choice==='skip'}">同一笔，跳过本次</button><button type="button" class="ghost-button ${decision==='import'?'selected':''}" data-duplicate-id="${esc(candidate.id)}" data-duplicate-choice="import" aria-pressed="${decision==='import'}">不同笔，仍要导入</button></div></article>`;
  }).join('');
  const checks=result.creditItems?.length?[]:result.bankItems?.length?reconcileBankBalances(result.bankItems,result.accountPlan,selectedImportItems(),state.demo?[]:state.transactions):(result.bankReconciliations||[]);
  const balanceCheck=$('#importBalanceCheck');
  balanceCheck.classList.toggle('hidden',!checks.length);
  balanceCheck.innerHTML=checks.map(check=>`<div class="bank-balance-result ${check.difference?'bank-balance-difference':''}"><strong>${esc(check.accountName)} · ${check.difference?'余额有偏差':'余额一致'}</strong><span>截至 ${esc(check.time)}：账单余额 ${esc(money(check.statementBalance,check.currency))}，按当前选择预计账本余额 ${esc(money(check.projectedBalance,check.currency))}${check.difference?`，相差 ${esc(money(Math.abs(check.difference),check.currency))}（账本${check.difference>0?'多':'少'}）`:''}${unresolved?'；待核对项暂按导入计算':''}</span></div>`).join('');
  renderImportAccountReview();renderPaymentMethodReview();
  renderStatementChecks();
  renderRepaymentReview();
  const unresolvedHoldings=renderHoldingReview();
  const remappedAccounts=walletReview.mapped,creditAdded=credit.added||0;
  const hasBankBalances=importDraft.items.some(t=>t.raw?.['银行余额']!==undefined);
  const candidateIds=new Set(candidates.map(c=>c.id)),ignoredRepayments=new Set((credit.ignoredRepayments||[]).map(t=>t.id));
  $('#importSummary').innerHTML=`<span>读取 <strong>${importDraft.items.length}</strong> 笔</span><span>待确认分类 <strong>${importDraft.items.filter(t=>!t.confirmed&&!ignoredRepayments.has(t.id)).length}</strong> 笔</span><span>自动跳过重复 <strong>${result.duplicates||0}</strong> 笔</span><span>无效行 <strong>${result.skipped||0}</strong></span>${result.neutralSkipped?`<span>已跳过不计收支 <strong>${result.neutralSkipped}</strong> 笔</span>`:''}${ignoredRepayments.size?`<span>忽略还款 <strong>${ignoredRepayments.size}</strong> 笔</span>`:''}${candidates.length?`<span>疑似重复 <strong>${candidates.length}</strong> 笔 · 未核对 <strong>${unresolved}</strong> 笔 · 选择跳过 <strong>${skipped}</strong> 笔</span>`:''}${result.unreadable?`<span>未识别文件 ${result.unreadable} 个</span>`:''}${result.accountPlan?`<span>新建账户 <strong>${result.accountPlan.added||0}</strong> 个 · 设置期初余额 <strong>${result.accountPlan.openings}</strong> 个</span>`:''}${creditAdded?`<span>新建信用卡账户 <strong>${creditAdded}</strong> 个（不推算期初）</span>`:''}${Object.keys(credit.reused||{}).length?`<span>复用已核对还款 <strong>${Object.keys(credit.reused).length}</strong> 笔</span>`:''}${remappedAccounts?`<span>归入已有账户 <strong>${remappedAccounts}</strong> 个</span>`:''}${result.accountPlan?.matchedByCard?`<span>按银行卡号匹配已有账户 <strong>${result.accountPlan.matchedByCard}</strong> 个</span>`:''}${importDraft.backup?`<span>${importDraft.backup.accounts.length} 个账户 · ${importDraft.backup.categories.length} 个分类</span>`:''}`;
  $('#previewBalanceHeader').classList.toggle('hidden',!hasBankBalances);
  $('#previewBody').innerHTML=importDraft.items.map(t=>{
    const decision=importDraft.duplicateDecisions.get(t.id),isCandidate=candidateIds.has(t.id);
    const ignoredMethod=importDraft.ignoredMethodGroups.has(t.paymentMethodGroupKey);
    const status=ignoredMethod?'整组忽略，将不导入':ignoredRepayments.has(t.id)?'忽略还款转账':credit.reused?.[t.id]?'已关联，保留原还款':isCandidate?(decision==='skip'||decision?.choice==='skip'?'将跳过':decision==='import'?'保留导入':'待核对'):(t.confirmed?'已确认':'待确认');
    const date=t.statementLine?.role?`${esc(t.date)}<span class="table-sub">交易日：${t.transactionDate?esc(t.transactionDate):'银行未提供'}</span>`:esc(t.date);
    return `<tr class="${ignoredMethod?'import-row-skip':decision==='skip'||decision?.choice==='skip'?'import-row-skip':isCandidate&&!decision?'import-row-review':''}"><td>${date}</td><td>${esc(t.merchant)}${!t.role||t.targetAccount?`<span class="table-sub">${esc(t.account)}${t.targetAccount?` → ${esc(t.targetAccount)}`:''}</span>`:''}</td><td>${esc(t.category)}</td><td>${esc(amountText(t))}</td><td>${status}</td>${hasBankBalances?`<td>${t.raw?.['银行余额']!==undefined?esc(money(Number(t.raw['银行余额']),t.currency)):'—'}</td>`:''}<td>${ignoredRepayments.has(t.id)?`<button type="button" class="text-link" data-repayment-include="${esc(t.id)}">恢复转账</button>`:`<button type="button" class="text-link" data-import-edit="${esc(t.id)}" aria-label="编辑 ${esc(t.merchant)}">编辑</button>`}<button type="button" class="text-link" data-import-reset="${esc(t.id)}" ${stagedEntryEditId===t.id?'':'hidden'}>还原</button></td></tr>`;
  }).join('');
  const openingAccounts=(importDraft.metadata?.accounts||[]).filter(a=>a.bankOpening&&result.accountPlan?.appliedOpeningIds?.includes(a.id));
  const ignoredMethodCount=importDraft.items.filter(t=>importDraft.ignoredMethodGroups.has(t.paymentMethodGroupKey)).length;
  if(ignoredMethodCount)$('#importSummary').insertAdjacentHTML('beforeend',`<span>按收/付款方式忽略 <strong>${ignoredMethodCount}</strong> 笔</span>`);
  const ignoredMethodWarning=ignoredMethodCount===importDraft.items.length&&ignoredMethodCount>0?'所有付款方式组均已忽略，请恢复至少一组。':'';
  if(ignoredMethodWarning){$('#importOverlapWarning').textContent=ignoredMethodWarning;$('#importOverlapWarning').classList.remove('hidden');}
  if(openingAccounts.length){
    $('#previewBody').insertAdjacentHTML('afterbegin',openingAccounts.map(a=>{
      const matched=result.accountPlan.accounts.find(x=>x.id===result.accountPlan.accountIds[a.id])||a;
      return `<tr><td>${esc(a.openingDate)}</td><td>${esc(matched.name)}</td><td>账户期初余额</td><td>${esc(money(a.openingBalance,a.currency))}</td><td>不计入收支</td>${hasBankBalances?'<td>—</td>':''}<td></td></tr>`;
    }).join(''));
  }
  $('#confirmImport').textContent=importDraft.metadata?.accounts.length?'导入交易与账户':'导入这些交易';
  const hasImportWork = Boolean(result.crossSourceMatches?.some(match => match.savedFingerprint) || selectedImportItems().length ||result.accountPlan?.added||result.accountPlan?.openings||creditAdded||Object.keys(credit.reused||{}).length);
  $('#confirmImport').disabled=importDraft.committing||(!importDraft.items.length&&importDraft.removedRows.size>0)||walletReview.unresolved||Boolean(unresolved)||unresolvedHoldings||(!importDraft.backup&&!hasImportWork);
}
function showImportPreview(result){
  importSession.preview(result);stagedEntryOriginal=null;stagedEntryBaseline=null;stagedEntryEditId='';
  $('#importSourceField').classList.toggle('hidden',!importDraft.items.some(t=>t.source==='待指定'));
  $('#restoreModeField').classList.toggle('hidden',!importDraft.backup);
  renderImportPreview();
  $('#importStart').classList.add('hidden');
  $('#importPreview').classList.remove('hidden');
}
// Accounts the statement would create that match no existing account. The user
// may instead map each one onto an existing account (no new account created).
function renderImportAccountReview(){
  const section=$('#importAccountReview'),list=$('#importAccountList');
  const existing=state.demo?[]:state.accounts.filter(a=>!a.hidden);
  const candidates=importAccountCandidates(),hasCredit=(importDraft.metadata?.accounts||[]).some(a=>a.kind==='信用卡'&&a.statementKey);
  if(!importDraft.preview||importDraft.backup||(!candidates.length&&!hasCredit)){section.classList.add('hidden');return;}
  section.classList.remove('hidden');
  const creditRows=hasCredit?(importDraft.metadata.accounts.filter(a=>a.kind==='信用卡'&&a.statementKey).map(a=>{
    const plan=importDraft.preview.creditPlan||{},selected=importDraft.accountChoices.get(a.id)||plan.accountIds?.[a.id]||'';
    const target=plan.accounts?.find(x=>x.id===selected),isNew=target?.id===a.id&&!state.accounts.some(x=>x.id===a.id);
    const existing=state.accounts.filter(x=>!x.hidden&&x.kind==='信用卡'&&x.currency===a.currency);
    const optionsHtml=option('','请选择已有信用卡账户')+existing.map(x=>option(x.id,`${x.name} · ${x.currency}`,target&&!isNew?target.id:'')).join('')+option(`new:${a.id}`,`新建信用卡账户 · ${a.name}`,isNew?`new:${a.id}`:'');
    return `<div class="import-account-row"><div><strong>${esc(a.name)}</strong><small>${esc(a.currency)} · 原始账单账户${a.cardLast4s?.length?` · 卡末位 ${esc(a.cardLast4s.join('、'))}`:''} · 不推算期初</small></div><label class="field">归属信用卡账户<select data-credit-account="${esc(a.id)}">${optionsHtml}</select></label></div>`;
  }).join('')):'';
  list.innerHTML=creditRows+candidates.map(a=>{
    const choice=importDraft.accountChoices.get(a.id);
    // Verified bank statements only offer same-currency bank accounts; the
    // default stays "create a new account", so no extra choice is required.
    const options=a.offerAccountChoice?existing.filter(x=>x.currency===a.currency&&x.kind==='银行'):existing;
    const optionsHtml=option('','（保留）新建账户 · '+a.name+(a.currency?' '+a.currency:''))+options.map(x=>option(x.id,`${x.name} · ${x.currency}`,choice||'')).join('');
    const note=a.offerAccountChoice?'默认新建为「银行」类型账户，也可归入同币种的已有银行账户':`将新建为「${esc(a.kind||'其他')}」类型账户`;
    return `<div class="import-account-row"><div><strong>${esc(a.name)}</strong><small>${esc(a.currency)} · ${note}</small></div><label class="field">归入已有账户<select data-import-account="${esc(a.id)}">${optionsHtml}</select></label></div>`;
  }).join('');
}
function renderPaymentMethodReview() {
  const list = $('#paymentMethodList'), wallets = walletCandidates();
  $('#paymentMethodReview').classList.toggle('hidden', !wallets.length || Boolean(importDraft.backup));
  const view = window.QingZhangWalletStatementUI;
  list.innerHTML = view.render(wallets, paymentMethodCandidates(), view.openDetails(list), {esc, option});
}
function renderStatementChecks(){
  const section=$('#statementCheckReview'),checks=importDraft.metadata?.checks||[];
  section.classList.toggle('hidden',!checks.length);
  section.innerHTML=checks.length?`<h3>原始账单完整性已核对</h3>${checks.map(check=>`<p class="import-help">${esc(typeof check==='string'?check:[check.label,check.detail].filter(Boolean).join(' · '))}</p>`).join('')}`:'';
  const credit=importDraft.preview?.creditPlan,notices=[...(credit?.warnings||[]),...(credit?.conflicts||[]).map(item=>typeof item==='string'?item:item.message||JSON.stringify(item))];
  $('#importStatementNotice').textContent=notices.join(' ');
  $('#importStatementNotice').classList.toggle('hidden',!notices.length);
}
function renderRepaymentReview(){
  const section=$('#repaymentReview'),list=$('#repaymentChoices'),credit=importDraft.preview?.creditPlan;
  const entries=importDraft.items.filter(t=>t.role==='repayment');
  if(!entries.length){section.classList.add('hidden');list.innerHTML='';return;}
  section.classList.remove('hidden');
  const candidates=new Map((credit?.candidates||[]).map(c=>[c.entry.id,c.transactions]));
  const ignored=ignoredRepaymentIds(),ignoredCount=entries.filter(t=>ignored.has(t.id)).length;
  $('#repaymentPolicyNotice').innerHTML=`<strong>${ignoredCount?`本次忽略 ${ignoredCount} 笔还款转账`:'本次按所选付款账户记录还款转账'}</strong><span>消费、退款和奖励不受影响${ignoredCount?'；忽略后信用卡流水余额不等于银行实际余额。':''}</span>`;
  list.innerHTML=entries.map(t=>{
    const draft=repaymentDraftFor(t),overridden=importDraft.repaymentOverrides.has(t.id),record=draft.mode==='record'||overridden;
    const source=importDraft.repaymentSources.get(t.id)||draft.accountId||'',selectedLink=importDraft.repaymentLinks.get(t.id)||'';
    const accounts=state.accounts.filter(a=>!a.hidden&&a.kind==='银行'&&a.currency===t.currency);
    const invalid=record&&!validRepaymentBank(state.accounts.find(a=>a.id===source),t.currency);
    const candidatesHtml=(candidates.get(t.id)||[]).map(old=>`<label class="repayment-candidate"><input type="radio" name="repayment-${esc(t.id)}" value="${esc(old.id)}" data-repayment-link="${esc(t.id)}" ${selectedLink===old.id?'checked':''}> 复用已有还款：${esc(old.account)} → ${esc(old.targetAccount)} · ${esc(old.date)} · ${esc(money(Math.abs(old.amount),old.currency))}</label>`).join('');
    return `<article class="import-account-row"><div><strong>${esc(t.merchant)}</strong><small>${esc(t.date)} · ${esc(money(Math.abs(t.amount),t.currency))} · ${esc(t.targetAccount||t.account)}</small><label class="field">本次处理<select data-repayment-mode="${esc(t.id)}">${option('ignore','忽略这笔还款转账',record?'':'ignore')}${option('record','记录银行 → 信用卡转账',record?'record':'')}</select></label>${invalid?'<p class="form-error">默认付款账户已失效或币种不匹配，请重新选择；不会自动换账户或退回忽略。</p>':''}</div><label class="field ${record?'':'hidden'}">实际付款银行账户<select data-repayment-source="${esc(t.id)}" ${record?'':'disabled'}>${option('','请选择付款银行账户',source)+accounts.map(a=>option(a.id,`${a.name} · ${a.currency}`,source)).join('')}</select></label><label class="check-label ${overridden?'hidden':''}"><input type="checkbox" data-repayment-remember="${esc(t.id)}" ${draft.remember?'checked':''}> 记住以后使用（仅导入成功后保存）</label>${record&&candidatesHtml?`<div class="repayment-candidates"><strong>发现可能的跨来源还款，请选择具体一笔：</strong>${candidatesHtml}<label class="repayment-candidate"><input type="radio" name="repayment-${esc(t.id)}" value="new" data-repayment-link="${esc(t.id)}" ${selectedLink==='new'?'checked':''}> 不是上述还款，新增完整转账</label></div>`:''}</article>`;
  }).join('');
}
function holdingPreview() {
  return window.QingZhangWalletStatementUI.holdingPreview(selectedImportItems(), importDraft.preview?.accountPlan, state.accounts);
}
function renderHoldingReview(){
  const section=$('#holdingReview');
  if(importDraft.backup){section.classList.add('hidden');return false;}
  const {accounts,items}=holdingPreview(),groups=L.holdingCandidates(accounts,items.filter(t=>!t.role));
  section.classList.toggle('hidden',!groups.length);
  $('#holdingChoices').innerHTML=groups.map(g=>{
    const mode=importDraft.holdingChoices[g.key]||g.account.holdingPolicies?.[g.product]?.mode||'';
    return `<label class="field">${esc(g.account.name)} → ${esc(g.product)}（${g.transactions.length} 笔）<select data-holding-choice="${esc(g.key)}">${option('','请选择统计方式',mode)}${option('combined','合并统计：内部划转不减少账户余额',mode)}${option('separate','单独记账：转入独立理财账户',mode)}</select></label>`;
  }).join('');
  return groups.some(g=>!['combined','separate'].includes(importDraft.holdingChoices[g.key]||g.account.holdingPolicies?.[g.product]?.mode));
}
function setImportBusy(busy){
  importDraft.busy=busy;
  $('#fileInput').disabled=busy;
  $('#importStatus').textContent=busy?'正在读取并解析账单，请稍候…':'';
  $('#importStatus').classList.toggle('hidden',!busy);
}
function withImportTimeout(work){
  let timer;
  return Promise.race([work,new Promise((_,reject)=>{
    timer=setTimeout(()=>reject(Error('读取账单超时。请将文件保存到电脑后重试；若仍失败，请更新 Safari 或使用其他浏览器。')),60000);
  })]).finally(()=>clearTimeout(timer));
}
async function handleFiles(files){
  if(importDraft.busy)return;
  errorAt('#importError','');
  files=Array.from(files||[]);
  if(!files.length){errorAt('#importError','没有收到可读取的文件。请先从微信保存到电脑，再点击选择文件。');return;}
  const work=importSession.readFiles(files,{readStatements,withImportTimeout,deduplicate,config});
  setImportBusy(importDraft.busy);
  try{const result=await work;if(result)showImportPreview(result);}
  catch(error){errorAt('#importError',error.message||'文件解析失败');}
  finally{setImportBusy(importDraft.busy);if(!importDraft.busy)$('#fileInput').value='';}
}
function mergeBackup(data,replace){
  if(replace){
    state={...data,categories:data.categories.length?L.singleTierLedger({categories:data.categories}).categories:L.singleTierLedger({categories:clone(config.categories)}).categories,demo:false};
    for(const [key,value] of Object.entries(emptyState())) state[key]??=value;
    return {added:data.transactions.length,duplicates:0};
  }
  prepareRealData();
  const incoming=clone(data.transactions),accountMap=new Map();
  for(const a of data.accounts){const found=state.accounts.find(x=>x.id===a.id)||state.accounts.find(x=>x.name===a.name&&x.currency===a.currency);if(found)accountMap.set(a.id,found);else{state.accounts.push(a);accountMap.set(a.id,a);}}
  for(const t of incoming){const a=accountMap.get(t.accountId),target=accountMap.get(t.targetAccountId);if(a){t.accountId=a.id;t.account=a.name;}if(target){t.targetAccountId=target.id;t.targetAccount=target.name;}}
  const {unique,duplicates}=deduplicate(incoming,state.transactions);
  const transactionMap=new Map(state.transactions.map(t=>[t.id,t]));
  for(const t of incoming)if(unique.some(item=>item.id===t.id))transactionMap.set(t.id,t);
  state.transactions.push(...unique);
  for(const c of data.categories){if(!state.categories.some(x=>L.keyOf(x)===L.keyOf(c)))state.categories.push(c);}
  state.tags=[...new Set([...state.tags,...(data.tags||[]),...incoming.flatMap(t=>t.tags)])];
  state.rules={...(data.rules||{}),...state.rules};state.exactRules={...(data.exactRules||{}),...(state.exactRules||{})};state.fallbackByFlow={...(data.fallbackByFlow||{}),...state.fallbackByFlow};
  for(const key of ['templates','queries'])for(const entry of data[key]||[]){if(!state[key].some(x=>x.id===entry.id))state[key].push(entry);}
  const acceptedLinks=[],linkedIdentities=new Set(state.statementLinks.map(old=>`${old.documentKey}|${old.lineKey}`));
  for(const original of data.statementLinks||[]){
    const linked=transactionMap.get(original.transactionId);
    if(!linked)continue;
    const link={...original,transactionId:linked.id,snapshot:{...original.snapshot,accountId:linked.accountId,targetAccountId:linked.targetAccountId},fingerprint:window.QingZhangStatementLinks.fingerprint(linked)};
    const identity=`${link.documentKey}|${link.lineKey}`;
    if(linkedIdentities.has(identity))continue;
    if(!window.QingZhangStatementLinks.validateLink(link,state).valid)continue;
    acceptedLinks.push(link);linkedIdentities.add(identity);
  }
  state.statementLinks.push(...acceptedLinks);
  for(const batch of data.importBatches||[]){
    if(state.importBatches.some(old=>old.id===batch.id))continue;
    const copy=clone(batch);
    copy.transactionIds=(copy.transactionIds||[]).filter(id=>transactionMap.has(id));
    copy.createdAccounts=(copy.createdAccounts||[]).map(a=>accountMap.get(a.id)).filter(Boolean);
    copy.openingChanges=(copy.openingChanges||[]).filter(change=>accountMap.has(change.id)).map(change=>({...change,id:accountMap.get(change.id).id}));
    const retainedLinks=new Map((copy.statementLinks||[]).filter(link=>acceptedLinks.some(link2=>link2.id===link.id)).map(link=>[link.id,link]));
    copy.statementLinks=(copy.statementLinks||[]).filter(link=>retainedLinks.has(link.id));
    state.importBatches.push(copy);
  }
  return {added:unique.length,duplicates};
}
function prepareStatementImport() {
  return importSession.prepare($('#importSourceOverride').value, {deduplicate, alignImportedAccounts, accountKindForSource, uid});
}

function confirmedOwner() {
  return localDevMode ? window.QingZhangLocalDevAuth?.currentUser()?.id : window.QingZhangAuth?.currentUser()?.id;
}
function saveConfirmedCloudChange(isCurrent, prepare) {
  const save = projectSaveQueue.then(async () => {
    if (!isCurrent()) throw Error('请重新登录后重试。');
    if (syncDirty || syncPaused || recoveryBlocked || accountDeleting) throw Error('请先处理当前账本的同步状态，再确认修改。');
    const expectedRevision = serverRevision;
    const prepared = prepare();
    const pending = prepared.state;
    pending.savedAt = Math.max(Date.now(), Number(pending.savedAt || 0) + 1);
    const headers = await authHeaders();
    if (!isCurrent()) throw Error('登录身份已变化，请重新打开账本。');
    const revision = await window.QingZhangCofferLocal.saveWithRevision({snapshot:pending, revision:expectedRevision, authHeaders:() => headers});
    if (!isCurrent()) throw Error('登录身份已变化，请重新载入账本。');
    serverRevision = revision;
    syncGeneration++;
    state = pending;
    return prepared.result;
  });
  projectSaveQueue = save.catch(() => {});
  return save;
}

async function confirmCloudWalletImport() {
  const owner = confirmedOwner();
  const modal = $('#importModal');
  const isCurrent = () => owner && authMode.active && owner === confirmedOwner();
  importDraft.committing = true;
  modal.inert = true;
  $('#confirmImport').disabled = true;
  try {
    const result = await saveConfirmedCloudChange(isCurrent, () => {
      const prepared = prepareStatementImport();
      const pending = prepared.state;
      ensureAccounts(pending);
      if (prepared.recordBatch) window.QingZhangImportSession.recordBatch(prepared.before, pending, {id:uid(), label:importDraft.fileNames.join('、') || '账单导入', importedAt:new Date().toISOString()});
      return prepared;
    });
    modal.inert = false;
    refreshClassifier();
    render();
    resetImport();
    closeModals();
    setFilters({});
    switchView('transactions');
    showToast(`已导入 ${result.added} 笔，自动跳过 ${result.duplicates} 笔重复记录`);
  } catch (error) {
    if (isCurrent()) errorAt('#importError', error.message);
  } finally {
    modal.inert = false;
    importDraft.committing = false;
    if (isCurrent() && importDraft.preview) renderImportPreview();
  }
}

function confirmImport(){
  if(importDraft.committing)return;
  if((syncMode==='cloud'||localDevMode) && !importDraft.backup && importDraft.metadata?.walletStatements?.length) return confirmCloudWalletImport();
  importDraft.committing=true;$('#confirmImport').disabled=true;
  const original=clone(state);
  try{
  let result, before, recordBatch=false;
  if(importDraft.backup){
    const replace=$('#restoreMode').value==='replace';
    if(replace&&!importDraft.restoreApproved){askConfirm('替换当前账本','将先下载当前账本的 JSON 完整备份，然后用所选文件替换全部交易和设置。',()=>{importDraft.restoreApproved=true;confirmImport();});importDraft.committing=false;renderImportPreview();return;}
    if(replace)downloadBackup();else{before=clone(state);recordBatch=true;}
    result=mergeBackup(clone(importDraft.backup),replace);
  }else{
    const prepared=prepareStatementImport();
    state=prepared.state;before=prepared.before;recordBatch=prepared.recordBatch;result=prepared.result;
  }
  ensureAccounts();
  if(recordBatch){
    window.QingZhangImportSession.recordBatch(before,state,{id:uid(),label:importDraft.fileNames.join('、')||'账单导入',importedAt:new Date().toISOString()});
  }
  if(saveAndRender(`已导入 ${result.added} 笔，自动跳过 ${result.duplicates} 笔重复记录${result.skipped?`，按核对跳过 ${result.skipped} 笔`:''}${result.mappedAccounts?`；归入已有账户 ${result.mappedAccounts} 个`:''}${result.accounts||result.openings?`；新建 ${result.accounts} 个账户，设置 ${result.openings} 个期初余额`:''}`)){resetImport();closeModals();setFilters({});switchView('transactions');return;}
  state=original;errorAt('#importError','导入未保存，账户、交易和关联均未写入。请解决存储问题后重试。');
}catch(e){state=original;errorAt('#importError',e.message);}
finally{importDraft.committing=false;if(importDraft.preview)renderImportPreview();}
}
function csvCell(v){let s=String(v??'');if(typeof v!=='number'&&/^[=+@\-\t\r]/.test(s))s="'"+s;return '"'+s.replace(/"/g,'""')+'"';}
function download(filename,content,type){const url=URL.createObjectURL(new Blob([content],{type})),a=document.createElement('a');a.href=url;a.download=filename;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}
function downloadCSV(filename,lines){download(filename,'\uFEFF'+lines.map(r=>r.map(csvCell).join(',')).join('\r\n'),'text/csv;charset=utf-8');}
// 新导出只有单一「分类」列（具体分类名）；旧「一级分类,二级分类」两列 CSV 仍可导入。
function exportCSV(rows=state.transactions,filename='清账-全部交易'){const headers=['清账ID','日期','时间','商户','金额','币种','分类','收支类型','账户','目标账户','转入金额','目标币种','标签','来源','状态','备注','原始交易号'];downloadCSV(`${filename}-${today()}.csv`,[headers,...L.sort(rows).map(t=>[t.id,t.date,t.time,t.merchant,t.amount,t.currency,t.category,t.flow,t.account,t.targetAccount,t.flow==='transfer'?t.targetAmount:'',t.flow==='transfer'?t.targetCurrency:'',t.tags.join(','),t.source,t.confirmed?'已确认':'待确认',t.note,t.externalId||''])]);showToast(`已导出 ${rows.length} 笔交易`);}
// 新的完整备份只写具体分类：剥离旧一级 parent 字段，其余数据（确认状态、
// 金额、币种、规则引用、批次与关联）原样保留；旧两层备份仍可恢复。
function downloadBackup(){download(`清账-完整备份-${today()}.json`,JSON.stringify({format:'qingzhang-backup',...L.singleTierLedger(state),exportedAt:new Date().toISOString()},null,2),'application/json');showToast('完整备份已下载');}
function exportAnalysis(){const r=analysisResult;if(!r)return;const comparison=window.QingZhangAnalytics.getComparison(),chart=window.QingZhangAnalytics.getChartData();downloadCSV(`清账-分析明细-${today()}.csv`,[['构成类型','维度','项目','笔数','金额','币种'],...r.groups.map(g=>[flowNames[r.flow],$('#analysisDimension').selectedOptions[0].textContent,g.name,g.count,g.amount,r.currency]),[],['图表开始日期','图表结束日期'],...(chart.window?[[chart.window.from,chart.window.to]]:[]),['趋势日期','收入','支出','结余','币种'],...chart.trend.map(t=>[t.date,t.income,t.expense,t.net,r.currency]),[],['环比周期','本期开始','本期结束','上期开始','上期结束','币种'],...(comparison?.periods?[[comparison.unit,...Object.values(comparison.periods.current),...Object.values(comparison.periods.previous),r.currency]]:[]),['项目','本期金额','上期金额','环比金额','环比百分比'],...(comparison?.groups||[]).map(g=>[g.name,g.current,g.previous,g.delta,g.percent===null?'上期为零':g.percent.toFixed(1)+'%'])]);}
function resetAnalysisPeriod(){const r=L.range($('#analysisPeriod').value);$('#analysisFrom').value=r.from;$('#analysisTo').value=r.to;}
function saveQuery(){const chosen=readFilters();openEditor('保存筛选','<label class="field">筛选名称<input name="name" maxlength="80" required placeholder="例如：上月餐饮"></label>',fd=>{const name=String(fd.get('name')||'').trim();if(!name)throw Error('请输入筛选名称');state.queries.push({id:uid(),name,filters:chosen});saveAndRender('筛选已保存');});}
function chooseManageNew(){if(manageTab==='categories')editCategory();else if(manageTab==='tags')editTag();else if(manageTab==='rules')editRule();else {openEntry();$('#addForm').elements.saveTemplate.checked=true;showToast('填写常用交易并保存，可同时建立模板');}}
function deleteTransactions(ids, fromEditor=false) {
  const chosen = new Set(state.transactions.filter(row=>ids.has(row.id)).map(row=>row.id));
  if (!chosen.size) return;
  const owner=confirmedOwner();
  const modal=$('#editorModal');
  askConfirm('删除交易',`确认删除 ${chosen.size} 笔交易？账户余额和统计会一起更新。`, async () => {
    if (modal.inert) return;
    modal.inert = true;
    const prepare = () => {
      const pending=clone(state);
      if (!pending.transactions.some(row=>chosen.has(row.id))) throw Error('交易已变更，请重新核对。');
      pending.transactions=pending.transactions.filter(row=>!chosen.has(row.id));
      return {state:pending};
    };
    try {
      if (syncMode==='cloud' || localDevMode) {
        await saveConfirmedCloudChange(() => owner && authMode.active && owner===confirmedOwner(), prepare);
        refreshClassifier();render();showToast('交易已删除');
      } else {
        const previous=state;
        state=prepare().state;
        if (!saveAndRender('交易已删除')) { state=previous;throw Error('保存失败，请重试。'); }
      }
      selected.clear();
      delete modal.dataset.entryDelete;
    } finally { modal.inert=false; }
  });
  if(fromEditor)modal.dataset.entryDelete='true';
}

function handleAction(event){const button=event.target.closest('button');if(!button)return;const d=button.dataset;
if(button.id==='entryDeleteSaved'&&editingId&&!stagedEntryEditId)return deleteTransactions(new Set([editingId]),true);
if('importRemove' in d)return removeEditedImportRow();
if(d.importRestoreRow)return importSession.restoreRemovedRow(d.importRestoreRow);
if(d.importEdit)return openImportEntry(d.importEdit);
if(d.repaymentInclude)return chooseRepaymentMode(d.repaymentInclude,'record');
if(d.importReset)return resetImportEntry(d.importReset);
if(d.duplicateChoice){
  chooseImportDuplicate(d.duplicateId,d.duplicateChoice);
  $$('[data-duplicate-choice]').find(item=>item.dataset.duplicateId===d.duplicateId&&item.dataset.duplicateChoice===d.duplicateChoice)?.focus();
  return;
}
if(d.view)return switchView(d.view);if(d.goto)return switchView(d.goto);
if(d.undoImport)return undoImport(d.undoImport);
if('import'in d){resetImport();openModal('#importModal');return;}if('close'in d)return stagedEntryOriginal?closeImportEntry():closeModals();
if(d.edit)return openEntry(d.edit);if(d.duplicate)return openEntry(d.duplicate,true);if(d.delete)return deleteTransactions(new Set([d.delete]));
if(d.ledgerMode){ledgerMode=d.ledgerMode;$$('[data-ledger-mode]').forEach(b=>b.classList.toggle('selected',b===button));renderTransactions();return;}
if(d.manage){manageTab=d.manage;renderManage();return;}
if(d.confirm){
  const t=state.transactions.find(t=>t.id===d.confirm);if(!t)return;
  const id=CSS.escape(t.id),category=$(`[data-review-category="${id}"]`)?.value;
  const mode=$(`[data-review-rule="${id}"]`)?.value||'none';
  const keyword=$(`[data-review-keyword="${id}"]`)?.value||'';
  try{const message=confirmReviewedCategory(t,category,mode,keyword);saveAndRender(message);}
  catch(error){showToast(error.message);if(mode==='keyword')$(`[data-review-keyword="${id}"]`)?.focus();}
  return;
}
if(d.categoryEdit)return editCategory(d.categoryEdit);
if(d.categoryHide){const c=state.categories.find(c=>L.keyOf(c)===d.categoryHide);if(c){c.hidden=!c.hidden;saveAndRender(c.hidden?'分类已隐藏，历史交易仍保留':'分类已恢复');}return;}
if(d.categoryDelete){const c=state.categories.find(c=>L.keyOf(c)===d.categoryDelete);if(!c)return;if(state.transactions.some(t=>t.category===c.label&&t.flow===c.flow)||state.templates.some(t=>t.entry.category===c.label)||Object.values(config.fallbackByFlow).includes(c.label)){showToast('分类正在使用或是默认兜底分类，可以隐藏，或先转移相关交易');return;}askConfirm('删除分类',`确认删除「${c.label}」？`,()=>{state.categories=state.categories.filter(x=>x!==c);Object.keys(state.rules).forEach(k=>{if(state.rules[k]===c.label)delete state.rules[k];});Object.keys(state.exactRules||{}).forEach(k=>{if(state.exactRules[k]===c.label)delete state.exactRules[k];});saveAndRender('分类已删除');});return;}
if(d.tagEdit)return editTag(d.tagEdit);if(d.tagDelete){askConfirm('移除标签',`移除「${d.tagDelete}」？交易本身会保留。`,()=>{state.tags=state.tags.filter(t=>t!==d.tagDelete);state.transactions.forEach(t=>t.tags=t.tags.filter(x=>x!==d.tagDelete));state.templates.forEach(t=>t.entry.tags=(t.entry.tags||[]).filter(x=>x!==d.tagDelete));saveAndRender('标签已移除');});return;}
if(d.ruleEdit)return editRule(d.ruleKind,d.ruleEdit);
if(d.ruleDelete){askConfirm('删除分类规则','删除此规则后，后续交易将不再按它自动分类，已有交易保持不变。',()=>{if(d.ruleKind==='merchant')delete state.exactRules[d.ruleDelete];else delete state.rules[d.ruleDelete];saveAndRender('规则已删除');});return;}
if(d.templateUse){const t=state.templates.find(t=>t.id===d.templateUse);if(t)openEntry(null,false,t.entry);return;}
if(d.templateDelete){askConfirm('删除模板','删除这个模板？已记录的交易会保留。',()=>{state.templates=state.templates.filter(t=>t.id!==d.templateDelete);saveAndRender('模板已删除');});return;}
if(d.templateEdit){const t=state.templates.find(t=>t.id===d.templateEdit);if(t)openEditor('编辑模板',`<label class="field">模板名称<input name="name" value="${esc(t.name)}" required maxlength="100"></label><label class="field">默认金额<input name="amount" type="number" min="0.01" step="0.01" value="${Math.abs(t.entry.amount)}" required></label><label class="field">分类<select name="category">${categoryOptions(t.entry.flow,t.entry.category)}</select></label><label class="field">备注<textarea name="note">${esc(t.entry.note)}</textarea></label>`,fd=>{const amount=Number(fd.get('amount'));if(!Number.isFinite(amount)||amount<=0)throw Error('请输入有效金额');t.name=String(fd.get('name')).trim();t.entry.amount=t.entry.flow==='income'?amount:-amount;t.entry.category=fd.get('category');t.entry.note=fd.get('note');saveAndRender('模板已更新');});return;}
if(d.accountEdit)return editAccount(d.accountEdit);if(d.accountHide){const a=state.accounts.find(a=>a.id===d.accountHide);if(a){a.hidden=!a.hidden;saveAndRender(a.hidden?'账户已归档，仍计入总资产':'账户已恢复');}return;}
if(d.accountDelete){const a=state.accounts.find(a=>a.id===d.accountDelete);if(!a)return;if(state.transactions.some(t=>t.accountId===a.id||t.targetAccountId===a.id)){showToast('该账户仍有流水，请归档或先转移流水');return;}askConfirm('删除账户',`确认删除「${a.name}」？`,()=>{state.accounts=state.accounts.filter(x=>x!==a);saveAndRender('账户已删除');});return;}
if(d.accountFilter){setFilters({account:d.accountFilter});switchView('transactions');return;}
if(d.calendarDay){const f=readFilters();setFilters({...f,from:d.calendarDay,to:d.calendarDay});ledgerMode='list';$$('[data-ledger-mode]').forEach(b=>b.classList.toggle('selected',b.dataset.ledgerMode==='list'));renderTransactions();return;}
if(d.overviewCategory){setFilters({...L.range('month'),currency:$('#overviewCurrency').value,flow:'expense',category:'expense|'+d.overviewCategory});switchView('transactions');return;}
if('group'in d)return drillGroup(Number(d.group));if('trend'in d)return drillTrend(Number(d.trend));
if('clauseRemove'in d){clauses.splice(Number(d.clauseRemove),1);renderClauses();page=1;renderTransactions();}
if(button.id==='clearAnalysisScope'){analysisBase={};renderInsights();}
if(button.id==='clearOrgAnalysis'){orgAnalysis=null;renderInsights();}
}
// Settings「你的数据」安全入口的显式意图（?intent=delete-account + 锚点
// #deleteAccount）：init 完成认证/装配后复核当前能力（accountDeletionEnabled
// 来自新鲜 /api/auth/config）、外部云端会话与真实用户；全过才切到账户区并
// 打开既有 #deleteAccount 密码+输入确认编辑器（复用同一守卫流程，绝不自动
// 提交）。任一检查不过 → 如实提示不可用，绝不打开编辑器。
async function handleDeleteAccountIntent(){
  const params=new URLSearchParams(location.search||'');
  if(params.get('intent')!=='delete-account'&&location.hash!=='#deleteAccount')return;
  const user=!localDevMode&&syncMode==='cloud'&&authMode.active?window.QingZhangAuth?.currentUser():null;
  if(!(accountDeletionEnabled&&user)){showToast('当前环境不支持自助注销账号；入口未打开。');return;}
  // 落地页复核：新鲜 config 能力仍开启 + 会话仍经服务端验证（令牌可能已失效）。
  let allowed=false;
  try{
    const response=await fetch('/api/auth/config',{cache:'no-store'});
    const fresh=response.ok?await response.json():null;
    if(fresh?.accountDeletion===true&&fresh?.cloud===true&&!fresh?.localdev){
      const verified=await fetch('/api/auth/verify',{cache:'no-store',headers:await authHeaders()});
      allowed=verified.ok;
    }
  }catch{/* 复核失败按不可用处理 */}
  if(!allowed){showToast('当前环境不支持自助注销账号；入口未打开。');return;}
  switchView('accounts');
  $('#accountSecurity')?.scrollIntoView({behavior:'smooth',block:'center'});
  $('#deleteAccount')?.click();
}
async function init(){try{
$('#authRetry').addEventListener('click',()=>location.reload());
window.addEventListener('pageshow',event=>{if(event.persisted){hideLedger();location.reload();}});
window.addEventListener('focus',()=>{reloadCloudLedger().catch(()=>{});});
window.addEventListener('beforeunload',event=>{if(revisionLedgerMode()&&syncDirty){event.preventDefault();event.returnValue='';}});
const responses=await Promise.all([fetch('./classifier-rules.json'),fetch('./merchant-overrides.json')]);if(!responses[0].ok)throw Error('分类规则加载失败');config=await responses[0].json();defaultOverrides=responses[1].ok?await responses[1].json():{};
{
  const response=await fetch('/api/auth/config',{cache:'no-store'});
  if(!response.ok)throw Error('无法读取登录配置，请重试。');
  const authConfig=await response.json();
  if(typeof authConfig?.required!=='boolean')throw Error('登录配置无效，请重试。');
  if(authConfig.localdev){
    if(!window.QingZhangLocalDevAuth)throw Error('本地开发登录组件加载失败，请重试。');
    window.QingZhangLocalDevAuth.restore();
    authMode={required:true,active:false};
    orgMode.enabled=authConfig.organizations===true;
    accountDeletionEnabled=false;
    localDevMode=true;
  }else if(authConfig.required){
    if(!window.QingZhangAuth)throw Error('登录组件加载失败，请重试。');
    window.QingZhangAuth.configure({url:authConfig.supabaseUrl,anonKey:authConfig.anonKey});
    authMode={required:true,active:false};
    orgMode.enabled=authConfig.organizations===true;
    accountDeletionEnabled=authConfig.accountDeletion===true;
  }
  syncMode=authConfig.cloud?'cloud':'local';
}
bindAuthUi();
bindOrgUi();
window.addEventListener('storage',event=>{if(authMode.required&&!localDevMode&&event.key==='qingzhang-auth')location.reload();if(localDevMode&&event.key==='qingzhang-localdev-session')location.reload();});
const signedIn=!authMode.required||await ensureAuthSession();
if(authMode.required){
  const activeUser=localDevMode?window.QingZhangLocalDevAuth.currentUser():window.QingZhangAuth.currentUser();KEY=signedIn&&activeUser?`${BASE_KEY}:user:${activeUser.id}`:`${BASE_KEY}:signed-out`;
}
if(!signedIn){state=emptyState();showAuthGate('');return;}
state=window.QingZhangClassifierRuntime.currentLedger(scrubMigratedLedger(await loadProjectLedger(syncMode==='cloud'?emptyState():load())),config);
if(revisionLedgerMode()){
  recoveryBlocked=!archiveUnsyncedBackup();
  if(recoveryBlocked)showUnsyncedBackup('发现未同步备份，但浏览器空间不足，无法安全保留它。请先下载未同步备份和当前账本；此时的修改尚未保存。');
  else if(localStorage.getItem(`${KEY}:recovery`))showUnsyncedBackup('发现此前未同步的本机备份。当前显示云端账本，请先下载未同步备份核对，备份不会自动覆盖云端。');
}
if(authMode.required&&!authMode.active)return;
if(syncMode==='cloud'){$('.local-pill').lastChild.textContent='云端账本';$('.privacy-card p').textContent='账本保存在云端数据库，多台电脑登录同一账号即可同步。';}else if(localDevMode||projectLedgerEnabled){$('.local-pill').lastChild.textContent='项目本地账本';$('.privacy-card p').textContent='账本同步保存在项目的私有数据文件中，文件不会上传到 GitHub。';}if(!state.categories.length)state.categories=L.singleTierLedger({categories:clone(config.categories)}).categories;refreshClassifier();ensureAccounts();$('#balanceDate').value=today();$('#calendarMonth').value=today().slice(0,7);refreshControls();setFilters({});$('#analysisUnit').value='day';resetAnalysisPeriod();refreshAuthControls();
document.addEventListener('click',handleAction);
$('#reviewList').addEventListener('change',event=>{
  const select=event.target.closest('[data-review-rule]');if(!select)return;
  const field=$(`[data-review-keyword-field="${CSS.escape(select.dataset.reviewRule)}"]`);
  field?.classList.toggle('hidden',select.value!=='keyword');
  const input=field?.querySelector('input');if(input)input.required=select.value==='keyword';
});
$('#addBtn').addEventListener('click',()=>openEntry());$('#newCategory').addEventListener('click',chooseManageNew);$('#newAccount').addEventListener('click',()=>editAccount());$('#categoryFlow').addEventListener('change',renderManage);$('#balanceDate').addEventListener('change',renderAccounts);$('#overviewCurrency').addEventListener('change',renderOverview);
$('#editorForm').addEventListener('submit',e=>{e.preventDefault();try{const result=editorSubmit(new FormData(e.currentTarget));if(result&&typeof result.then==='function')result.then(()=>closeModals(),error=>{errorAt('#editorError',error.message||'保存失败');});else closeModals();}catch(error){errorAt('#editorError',error.message);}});
$$('.modal-backdrop').forEach(n=>n.addEventListener('click',e=>{if(e.target===n)closeModals();}));document.addEventListener('keydown',e=>{if(e.key==='Escape')closeModals();if(e.key==='Tab'){const modal=$('#editorModal')?.dataset?.entryDelete?$('#editorModal'):$$('.modal-backdrop:not(.hidden)')[0];if(!modal)return;const focusable=[...modal.querySelectorAll('button,input,select,textarea,a[href]')].filter(el=>!el.disabled&&el.getClientRects().length);const first=focusable[0],last=focusable.at(-1);if(e.shiftKey&&document.activeElement===first){e.preventDefault();last?.focus();}else if(!e.shiftKey&&document.activeElement===last){e.preventDefault();first?.focus();}}});
for(const[k,id]of Object.entries(filterFields))$('#'+id).addEventListener(['search','min','max'].includes(k)?'input':'change',()=>{if(k==='from'||k==='to')$('#periodFilter').value='custom';page=1;selected.clear();renderTransactions();});
$('#periodFilter').addEventListener('change',()=>{if($('#periodFilter').value!=='custom'){const r=L.range($('#periodFilter').value);$('#fromFilter').value=r.from;$('#toFilter').value=r.to;}page=1;selected.clear();renderTransactions();});$('#sortFilter').addEventListener('change',()=>{page=1;renderTransactions();});$('#resetFilters').addEventListener('click',()=>{setFilters({});renderTransactions();});$('#prevPage').addEventListener('click',()=>{page--;renderTransactions();});$('#nextPage').addEventListener('click',()=>{page++;renderTransactions();});
$('#selectPage').addEventListener('change',e=>{filteredRows().slice((page-1)*40,page*40).forEach(t=>e.target.checked?selected.add(t.id):selected.delete(t.id));renderTransactions();});$('#transactionsBody').addEventListener('change',e=>{if(e.target.dataset.select){e.target.checked?selected.add(e.target.dataset.select):selected.delete(e.target.dataset.select);renderTransactions();}});
$('#addClause').addEventListener('click',()=>{clauses.push({field:'merchant',op:'contains',value:''});renderClauses();});$('#clauseList').addEventListener('change',e=>{const d=e.target.dataset;if('clauseField'in d){const c=clauses[Number(d.clauseField)];c.field=e.target.value;c.op=c.field==='amount'?'gte':'contains';renderClauses();}if('clauseOp'in d)clauses[Number(d.clauseOp)].op=e.target.value;if('clauseValue'in d)clauses[Number(d.clauseValue)].value=e.target.value;page=1;renderTransactions();});$('#filterLogic').addEventListener('change',()=>{page=1;renderTransactions();});$('#saveQuery').addEventListener('click',saveQuery);$('#savedQuery').addEventListener('change',()=>{const q=state.queries.find(q=>q.id===$('#savedQuery').value);if(q){setFilters(q.filters);renderTransactions();}});$('#deleteQuery').addEventListener('click',()=>{const id=$('#savedQuery').value;if(!id)return;askConfirm('删除已保存的筛选','确认删除这个筛选？交易记录会保留。',()=>{state.queries=state.queries.filter(q=>q.id!==id);saveAndRender('筛选已删除');});});
$('#calendarMonth').addEventListener('change',renderTransactions);for(const[id,step]of [['prevCalendar',-1],['nextCalendar',1]])$('#'+id).addEventListener('click',()=>{const[y,m]=$('#calendarMonth').value.split('-').map(Number);$('#calendarMonth').value=L.localDate(new Date(y,m-1+step,1)).slice(0,7);renderTransactions();});
$('#selectFilteredRows').addEventListener('click', () => {
  filteredRows().forEach(t => selected.add(t.id));
  renderTransactions();
});
$('#batchAccount').addEventListener('click', () => {
  const identity = confirmedOwner;
  const owner = identity();
  window.QingZhangBulkAccountUI.open({
    ledger:() => state, identity, esc, openEditor,
    selection:() => filteredRows().filter(row => selected.has(row.id)).map(row => row.id),
    save:async mutate => {
      const prepare = () => { const pending=clone(state); return {state:pending,result:mutate(pending)}; };
      if (syncMode === 'cloud' || localDevMode) {
        await saveConfirmedCloudChange(() => owner && authMode.active && owner === identity(), prepare);
        render();
        showToast('已更改所选交易的账户');
      } else {
        const previous=state;
        state=prepare().state;
        if (!saveAndRender('已更改所选交易的账户')) { state=previous; render(); throw Error('保存失败，请重试。'); }
      }
    }
  });
});
$('#batchConfirm').addEventListener('click',()=>{state.transactions.filter(t=>selected.has(t.id)).forEach(t=>{t.confirmed=true;t.confidence=1;t.reason='批量确认';delete t.inboxPending;delete t.needsReview;delete t.reviewType;if(t.refundStatus==='unmatched')t.refundStatus='acknowledged';});saveAndRender('选中交易已确认');});$('#batchCategory').addEventListener('click',batchEditCategory);$('#batchTags').addEventListener('click',batchEditTags);$('#batchDelete').addEventListener('click',()=>deleteTransactions(selected));
$('#analyzeFiltered').addEventListener('click',()=>{const f=readFilters();if(filterProblem(f)){showToast(filterProblem(f));return;}analysisBase={...f};delete analysisBase.from;delete analysisBase.to;delete analysisBase.currency;$('#analysisFrom').value=f.from;$('#analysisTo').value=f.to;$('#analysisPeriod').value=f.from||f.to?'custom':'all';if(f.currency!=='all')$('#analysisCurrency').value=f.currency;switchView('insights');});$('#analysisPeriod').addEventListener('change',()=>{if($('#analysisPeriod').value!=='custom')resetAnalysisPeriod();renderInsights();});['analysisFrom','analysisTo','analysisCurrency','analysisDimension','analysisFlow','analysisUnit','analysisChart'].forEach(id=>$('#'+id).addEventListener('change',()=>{if(id==='analysisFrom'||id==='analysisTo')$('#analysisPeriod').value='custom';renderInsights();}));
$('#addForm').addEventListener('submit',saveEntry);$('#importEntryBack').addEventListener('click',closeImportEntry);$('#addForm').querySelectorAll('[name=entryType]').forEach(el=>el.addEventListener('change',renderCategoryOptions));$('#entryAccount').addEventListener('change',()=>{const a=(stagedEntryOriginal?importEntryAccounts():state.accounts).find(a=>a.id===$('#entryAccount').value);if(a)$('#addForm').elements.currency.value=a.currency;});$('#entryTemplate').addEventListener('change',()=>{const t=state.templates.find(t=>t.id===$('#entryTemplate').value);if(t){populateEntry(t.entry);$('#addForm').elements.date.value=today();}});
$('#holdingChoices').addEventListener('change',e=>{if(e.target.dataset.holdingChoice){importDraft.holdingChoices[e.target.dataset.holdingChoice]=e.target.value;renderImportPreview();}});
$('#repaymentReview').addEventListener('change',e=>{try{if(e.target.dataset.repaymentMode)chooseRepaymentMode(e.target.dataset.repaymentMode,e.target.value);if(e.target.dataset.repaymentSource)chooseRepaymentSource(e.target.dataset.repaymentSource,e.target.value);if(e.target.dataset.repaymentLink)chooseRepaymentLink(e.target.dataset.repaymentLink,e.target.value);if(e.target.dataset.repaymentRemember)chooseRepaymentRemember(e.target.dataset.repaymentRemember,e.target.checked);}catch(error){errorAt('#importError',error.message);}});
$('#fileInput').addEventListener('change',e=>{if(e.target.files?.length)handleFiles(e.target.files);});$('#dropzone').addEventListener('dragover',e=>e.preventDefault());$('#dropzone').addEventListener('drop',e=>{e.preventDefault();handleFiles(e.dataTransfer?.files);});$('#chooseAgain').addEventListener('click',resetImport);$('#confirmImport').addEventListener('click',confirmImport);$('#importAccountList').addEventListener('change',e=>{try{if(e.target.dataset.creditAccount)chooseCreditAccount(e.target.dataset.creditAccount,e.target.value);else if(e.target.dataset.importAccount)chooseImportAccount(e.target.dataset.importAccount,e.target.value);}catch(error){errorAt('#importError',error.message);}});$('#paymentMethodList').addEventListener('change',e=>{try{if(e.target.dataset.walletTarget)chooseWalletAccount(e.target.dataset.walletTarget,e.target.value);else if(e.target.dataset.walletRemember)chooseWalletRemember(e.target.dataset.walletRemember,e.target.checked);else if(e.target.dataset.paymentMethod)choosePaymentMethodAccount(e.target.dataset.paymentMethod,e.target.value);}catch(error){errorAt('#importError',error.message);}});$('#restoreMode').addEventListener('change',()=>{if(importDraft.backup)showImportPreview({items:importDraft.backup.transactions,duplicates:$('#restoreMode').value==='replace'?0:deduplicate(importDraft.backup.transactions,state.demo?[]:state.transactions).duplicates});});
$('#clearDemoBtn').addEventListener('click',()=>{prepareRealData();saveAndRender('演示账本已清空');});
$('#wipeData').addEventListener('click',()=>{if(state.demo){prepareRealData();saveAndRender('演示账本已清空');return;}if(!state.transactions.length&&!state.accounts.length){showToast('账本本来就是空的');return;}askConfirm('清空全部数据',`将永久删除${syncMode==='cloud'?'云端账本（所有登录设备同步生效）中的':'当前账本中的'} ${state.transactions.length} 笔交易、${state.accounts.length} 个账户及相关设置，无法恢复。建议先点击「完整备份」。确认清空？`,()=>{state={...emptyState(),categories:L.singleTierLedger({categories:clone(config.categories)}).categories};saveAndRender('账本已清空');setFilters({});switchView('overview');});});$('#backupBtn').addEventListener('click',()=>askConfirm('下载完整备份',`将下载包含 ${state.transactions.length} 笔交易、${state.accounts.length} 个账户及全部设置的 JSON 备份文件。现在下载？`,downloadBackup));$('#exportFiltered').addEventListener('click',()=>{const rows=filteredRows();askConfirm('导出筛选结果',`将导出当前筛选条件下的 ${rows.length} 笔交易为 CSV 文件。现在导出？`,()=>exportCSV(rows,'清账-筛选结果'));});$('#exportAnalysis').addEventListener('click',exportAnalysis);
render();window.QingZhangApp={getState:()=>clone(state),core:L};revealLedger();
await handleDeleteAccountIntent();
}catch(error){console.error(error);hideLedger();$('#authModal').classList.add('hidden');$('#authLoading').classList.remove('hidden');$('#authLoadingMessage').textContent='加载失败，请重新加载。';$('#authRetry').classList.remove('hidden');}}
init();
})();
