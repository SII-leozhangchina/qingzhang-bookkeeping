const esc = value => String(value ?? '').replace(/[&<>"']/g, ch=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
const button = (label, action, value='') => `<button type="button" class="hz-textbtn" data-library="${action}" data-value="${esc(value)}">${label}</button>`;

export function libraryHtml(state) {
  const templates = state.templates || [];
  const tags = new Set([...(state.tags || []), ...state.transactions.flatMap(row=>row.tags||[]), ...templates.flatMap(item=>item.entry.tags||[])]);
  return `<div class="hz-pair"><section class="hz-card"><h2 class="heading">交易模板</h2>
    ${templates.map(item=>`<p><strong>${esc(item.name)}</strong> · ${esc(item.entry.currency)} ${esc(item.entry.amount)}　${button('记一笔','use',item.id)}　${button('编辑','edit',item.id)}　${button('删除','remove',item.id)}</p>`).join('') || '<p>暂无交易模板</p>'}
    ${button('新建模板','new')}</section><section class="hz-card"><h2 class="heading">标签</h2>
    ${[...tags].map(tag=>`<p>${esc(tag)}　${button('重命名','rename',tag)}　${button('移除','untag',tag)}</p>`).join('')}
    ${button('新建标签','tag')}</section></div>`;
}

export function libraryAction(control, state, bridge, categoryOptions) {
  const {library: action, value} = control.dataset;
  if (!action) return false;
  const item = (state.templates||[]).find(row=>row.id===value);
  const editor = (title, html, mutate) => bridge.openEditor(title,html,fd=>bridge.saveLedgerChange(p=>mutate(p,fd), '已保存'));
  if (action === 'new') {
    bridge.openEntry();
    document.querySelector('#addForm').elements.saveTemplate.checked = true;
  } else if (action === 'use' && item) bridge.openEntry(null,false,item.entry);
  else if (action === 'remove' && item) editor('删除模板',`<p>删除「${esc(item.name)}」？</p>`,p=>{p.templates=p.templates.filter(row=>row.id!==value);});
  else if (action === 'edit' && item) {
    const entry = item.entry;
    editor('编辑模板',`<label>模板名称<input class="hz-input" required maxlength="100" name="name" value="${esc(item.name)}"></label>
      <label>金额<input class="hz-input" type="number" step="0.01" required name="amount" value="${esc(entry.flow==='balance'?entry.amount:Math.abs(entry.amount))}"></label>
      ${entry.flow==='transfer'?`<label>转入金额（${esc(entry.targetCurrency)}）<input class="hz-input" required name="targetAmount" type="number" min="0.01" step="0.01" value="${esc(entry.targetAmount)}"></label>`:''}
      <label>分类<select class="hz-select" name="category">${categoryOptions(entry.flow,entry.category)}</select></label>
      <label>备注<textarea class="hz-input" name="note">${esc(entry.note)}</textarea></label>`,(p,fd)=>{
      const current = p.templates.find(row=>row.id===value);
      const name = fd.get('name').trim(), amount = Number(fd.get('amount'));
      if (!name || !Number.isFinite(amount) || Math.abs(amount)>1e12 || (entry.flow!=='balance' && amount<=0)) throw Error('请核对名称与金额');
      if (!current) throw Error('模板已删除');
      current.name = name;
      Object.assign(current.entry,{amount:['income','balance'].includes(entry.flow)?amount:-amount,category:fd.get('category'),note:fd.get('note')});
      if (entry.flow==='transfer') current.entry.targetAmount=Number(fd.get('targetAmount'));
    });
  } else {
    const remove = action === 'untag', title = remove?'移除标签':action==='tag'?'新建标签':'重命名标签';
    editor(title, remove?`<p>从交易与模板中移除「${esc(value)}」？</p>`:`<label>标签名称<input class="hz-input" required maxlength="40" name="name" value="${esc(value)}"></label>`,(p,fd)=>{
      const name = remove?'':fd.get('name').trim();
      if (!remove && (!name || /[,，]/.test(name))) throw Error('标签名称不能为空或包含逗号');
      const update = tags => [...new Set((tags||[]).map(tag=>tag===value?name:tag).filter(Boolean))];
      p.tags=update([...(p.tags||[]),name]);
      for (const row of [...p.transactions,...p.templates.map(template=>template.entry)]) row.tags=update(row.tags);
    });
  }
  return true;
}
