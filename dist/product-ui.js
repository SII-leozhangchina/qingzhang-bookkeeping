(function(root){
  'use strict';
  const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const money=(value,currency='CNY')=>new Intl.NumberFormat('zh-CN',{style:'currency',currency:/^[A-Z]{3}$/.test(currency)?currency:'CNY',minimumFractionDigits:2,maximumFractionDigits:2}).format(value);
  const signed=(value,currency)=>(value>0?'+':value<0?'−':'')+money(Math.abs(value),currency);
  function reviewRuleChoice(id,merchant,selected='none',keyword=''){
    return `<div class="qw-rule-choice"><label class="qw-rule-row"><span>以后如何处理同类交易</span><select class="qw-select" data-review-rule="${esc(id)}" aria-label="为 ${esc(merchant)} 设置分类规则"><option value="none"${selected==='none'?' selected':''}>只确认这一笔</option><option value="merchant"${selected==='merchant'?' selected':''}>记住这个商户（按完整名称匹配）</option><option value="keyword"${selected==='keyword'?' selected':''}>记住记录中的关键词</option></select></label><label class="qw-rule-row qw-rule-keyword${selected==='keyword'?'':' hidden'}" data-review-keyword-field="${esc(id)}"><span>记录关键词</span><input class="qw-keyword-input" type="text" data-review-keyword="${esc(id)}" maxlength="100" placeholder="例如：地铁" value="${esc(keyword)}"></label></div>`;
  }
  function balanceChoice(selected='none',name='balance'){
    return `<div class="qw-balance-choice" role="radiogroup" aria-label="余额是否可见"><label><input type="radio" name="${esc(name)}" value="none"${selected==='none'?' checked':''}><span>不可见</span></label><label><input type="radio" name="${esc(name)}" value="visible"${selected==='visible'?' checked':''}><span>可见</span></label></div>`;
  }
  function comparisonTable(groups,unit,currency,total){
    const current=unit==='week'?'所选周':'所选月',previous=unit==='week'?'前一周':'前一个月';
    return `<div class="qw-compare"><div class="qw-compare-head"><span>项目</span><span>${current}</span><span>${previous}</span><span style="text-align:right">增减金额</span></div>`+groups.map((g,i)=>`<div class="qw-compare-row"><button type="button" class="qw-compare-name" data-compare-row="${i}">${esc(g.name)}<small>${current} ${g.count} 笔 · ${previous} ${g.previousCount} 笔</small></button><button type="button" class="is-num" data-compare-row="${i}" aria-label="查看${esc(g.name)}${current}交易">${money(g.current,currency)}<small style="display:block;font-weight:400;color:var(--ink-muted)">占比 ${total?(g.current/total*100).toFixed(1):0}%</small></button><button type="button" class="is-num" data-compare-row="${i}" data-compare-previous="true" aria-label="查看${esc(g.name)}${previous}交易">${money(g.previous,currency)}</button><span class="qw-delta qw-delta--${g.delta>0?'up':g.delta<0?'down':'flat'}">${signed(g.delta,currency)}<small>${g.percent===null?(g.current?'上期为零，不计算变化率':'持平'):(g.percent>0?'+':'')+g.percent.toFixed(1)+'%'}</small></span></div>`).join('')+'</div>';
  }
  root.QingZhangProductUI={reviewRuleChoice,balanceChoice,comparisonTable};
})(typeof window==='undefined'?globalThis:window);
