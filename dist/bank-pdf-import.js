(function(root){
  'use strict';
  // These parsers deliberately handle only the verified text-layer layouts. A
  // failed structural or arithmetic check rejects the whole document.
  const HEADERS=['交易时间','交易对方','交易摘要','备注','金额','币种','收/支','账户','来源','清账ID','银行余额'];
  const datePattern=/^\d{4}-\d{2}-\d{2}$/;
  const timePattern=/^\d{2}:\d{2}:\d{2}$/;
  const currencyCodes={'人民币':'CNY','美元':'USD','港币':'HKD','港元':'HKD','欧元':'EUR','日元':'JPY','英镑':'GBP'};
  const x=item=>item.transform[4],y=item=>item.transform[5],s=item=>String(item.str||'').trim();
  const cents=value=>Math.round(value*100);
  const number=text=>{const clean=String(text||'').replace(/[,\s]/g,'');return /^[+-]?\d+(?:\.\d{1,2})?$/.test(clean)?Number(clean):NaN;};
  const textAt=(items,lower,upper)=>items.filter(item=>x(item)>=lower&&x(item)<upper&&s(item)).sort((a,b)=>x(a)-x(b)).map(s).join(' ').trim();
  const isoCurrencies=(()=>{try{return new Set(Intl.supportedValuesOf('currency'));}catch{return new Set(Object.values(currencyCodes));}})();
  const digest=async text=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(text))),n=>n.toString(16).padStart(2,'0')).join('');
  const digestBytes=async bytes=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),n=>n.toString(16).padStart(2,'0')).join('');
  const documentKey=async bytes=>`sha256:${(await digestBytes(bytes)).slice(0,32)}`;

  function pageRows(page,pageNumber){
    const scale=page.width/842,items=page.items.filter(item=>s(item));
    if(!items.some(item=>s(item).includes('中国银行交易流水明细清单')))throw Error(`第 ${pageNumber} 页不是中国银行交易流水明细清单`);
    const header=items.find(item=>s(item)==='记账日期'&&x(item)<100*scale);
    if(!header)throw Error(`第 ${pageNumber} 页缺少交易表头`);
    const countLabel=items.find(item=>/行数\s*[:：]/.test(s(item)));
    const countText=countLabel?items.filter(item=>Math.abs(y(item)-y(countLabel))<2&&x(item)>=x(countLabel)&&x(item)<670*scale).sort((a,b)=>x(a)-x(b)).map(s).join(' '):'';
    const declared=/行数\s*[:：]\s*(\d+)/.exec(countText);
    if(!declared)throw Error(`第 ${pageNumber} 页缺少交易行数，无法核对完整性`);
    const anchors=items.filter(item=>datePattern.test(s(item))&&x(item)<85*scale&&y(item)<y(header)-5).sort((a,b)=>y(b)-y(a));
    if(anchors.length!==Number(declared[1]))throw Error(`第 ${pageNumber} 页声明 ${declared[1]} 笔，实际识别 ${anchors.length} 笔，尚未导入`);
    const rows=[];
    for(let index=0;index<anchors.length;index++){
      const anchor=anchors[index],top=y(anchor),upper=index?((top+y(anchors[index-1]))/2):top+9*scale;
      const lower=index<anchors.length-1?(top+y(anchors[index+1]))/2:top-13*scale;
      const band=items.filter(item=>y(item)<=upper&&y(item)>lower);
      const line=band.filter(item=>Math.abs(y(item)-top)<2.5*scale);
      const date=s(anchor),time=textAt(line,100*scale,160*scale),currencyText=textAt(line,160*scale,215*scale);
      const amount=number(textAt(line,215*scale,285*scale)),balance=number(textAt(line,285*scale,340*scale));
      const transactionName=textAt(line,340*scale,400*scale),channel=textAt(line,400*scale,445*scale);
      const details=band.filter(item=>x(item)>=445*scale&&x(item)<670*scale).sort((a,b)=>y(b)-y(a)||x(a)-x(b))
        .map(item=>s(item).replace(/^[-－—–]{3,}\s*/,''))
        .filter(part=>part&&!/^[-－—–]+$/.test(part));
      const detail=details[0]||'',memo=detail.split(/\s+/)[0]||'';
      const merchant=(memo.replace(/^[-－—–]+/,'').replace(/^(?:支付宝|抖音支付|财付通|微信支付)-/,'')||transactionName).slice(0,100);
      const currency=currencyCodes[currencyText];
      if(!datePattern.test(date)||!timePattern.test(time)||!currency||!Number.isFinite(amount)||!Number.isFinite(balance)||!transactionName||!merchant)
        throw Error(`第 ${pageNumber} 页第 ${index+1} 笔存在无法识别的日期、金额、币种或交易内容，尚未导入`);
      rows.push({date,time,currency,amount:cents(amount)/100,balance:cents(balance)/100,merchant,transactionName,channel,memo});
    }
    return rows;
  }

  async function parsePages(pages){
    if(!pages.length)throw Error('PDF 没有页面');
    const all=pages.flatMap((page,index)=>pageRows(page,index+1));
    if(!all.length)throw Error('PDF 中没有识别到交易记录');
    const firstPage=pages[0].items;
    const cardLine=firstPage.map(s).find(value=>value.includes('借记卡号'))||'';
    const card=/借记卡号\s*[:：]\s*([\d\s]{12,30})/.exec(cardLine)?.[1].replace(/\s/g,'');
    if(!card)throw Error('无法识别银行卡号，未创建账户或导入交易');
    const accounts=[],accountByCurrency=new Map();
    for(const currency of new Set(all.map(row=>row.currency))){
      const rows=all.filter(row=>row.currency===currency);
      for(let i=0;i<rows.length-1;i++){
        if(cents(rows[i].balance-rows[i].amount)!==cents(rows[i+1].balance))
          throw Error(`第 ${i+1} 笔与下一笔余额不连续，无法可靠计算期初余额，尚未导入`);
      }
      const earliest=rows.at(-1),opening=cents(earliest.balance-earliest.amount)/100;
      const fingerprint=await digest(`boc-card:${card}:${currency}`);
      const account={id:`boc-account:${fingerprint}`,name:`中国银行 · 尾号${card.slice(-4)}`,currency,kind:'银行',cardNumber:card,openingBalance:opening,openingDate:earliest.date,hidden:false,
        bankOpening:{id:`boc-opening:${fingerprint}:${earliest.date}`,date:earliest.date,balance:opening}};
      accounts.push(account);accountByCurrency.set(currency,account);
    }
    const occurrences=new Map(),rows=[];
    for(const row of all){
      const account=accountByCurrency.get(row.currency),canonical=JSON.stringify([account.id,row.date,row.time,row.amount,row.balance,row.merchant]);
      const occurrence=(occurrences.get(canonical)||0)+1;occurrences.set(canonical,occurrence);
      const id=`boc-pdf:${await digest(canonical)}:${occurrence}`;
      rows.push([`${row.date} ${row.time}`,row.merchant,row.transactionName,row.memo,String(row.amount),row.currency,row.amount>0?'收入':row.amount<0?'支出':'余额调整',account.name,'中国银行',id,String(row.balance)]);
    }
    return {headers:HEADERS,rows,accounts,provider:'中国银行'};
  }

  const creditFormats={cmb:'cmb-credit-card-v1',pingan:'pingan-credit-card-v1'};
  const creditMoneyPattern=/^[+-]?(?:\d{1,3}(?:,\d{3})+|\d+)\.\d{2}$/;
  function creditMoney(text,label,allowSign=true){
    const clean=String(text||'').replace(/[￥¥]/g,'').replace(/\s/g,'');
    if(!creditMoneyPattern.test(clean)||!allowSign&&/^[+-]/.test(clean))throw Error(`${label}存在无法识别的金额`);
    const parsed=number(clean);
    if(!Number.isFinite(parsed))throw Error(`${label}存在无法识别的金额`);
    return cents(parsed)/100;
  }
  function fullDate(text,label){
    if(!datePattern.test(text))throw Error(`${label}日期格式不受支持`);
    const [year,month,day]=text.split('-').map(Number),date=new Date(Date.UTC(year,month-1,day));
    if(date.getUTCFullYear()!==year||date.getUTCMonth()!==month-1||date.getUTCDate()!==day)throw Error(`${label}日期无效`);
    return text;
  }
  function shortDate(text,year,label){
    const match=/^(\d{2})\/(\d{2})$/.exec(text);
    if(!match)throw Error(`${label}日期格式不受支持`);
    return fullDate(`${year}-${match[1]}-${match[2]}`,label);
  }
  function inferYear(month,statementYear,statementMonth){
    const year=month<=statementMonth?statementYear:statementYear-1;
    return month>=1&&month<=12?year:NaN;
  }
  function lineText(items,lower,upper){
    return items.filter(item=>x(item)>=lower&&x(item)<upper).sort((a,b)=>x(a)-x(b)).map(s).join('').trim();
  }
  function statementLabel(provider,year,month,supplementary){
    return `${provider}信用卡 ${year}年${String(month).padStart(2,'0')}月${supplementary?'（补）':''}`;
  }
  async function buildCreditResult({provider,format,key,account,records,checks,statement}){
    const fingerprint=await digest(`${provider}\0${key}`);
    const identity=account.identity||account.name;
    const accountFingerprint=await digest(`${provider}\0${identity}`);
    const accountId=`credit-account:${accountFingerprint.slice(0,40)}`;
    const last4s=[...new Set(records.map(record=>record.cardLast4).filter(Boolean))].sort();
    const accounts=[{id:accountId,name:account.name,currency:'CNY',kind:'信用卡',openingBalance:0,hidden:false,
      statementKey:`credit-statement-account:${fingerprint}`,cardLast4s:[...new Set([...(account.cardLast4s||[]),...last4s])].sort(),bankName:provider}];
    const occurrences=new Map(),entries=[];
    for(const record of records){
      const signature=JSON.stringify([record.section,record.role,record.transactionDate,record.postedDate,record.merchant,record.originalAmountText,record.originalText,record.cardLast4]);
      const occurrence=(occurrences.get(signature)||0)+1;occurrences.set(signature,occurrence);
      const lineKey=`${key}:${await digest(signature)}:${occurrence}`;
      const originalAmount=creditMoney(record.originalAmountText,`${provider}交易`);
      let amount,flow;
      if(record.role==='purchase'){amount=-Math.abs(originalAmount);flow='expense';}
      else if(record.role==='refund'){amount=Math.abs(originalAmount);flow='income';}
      else if(record.role==='creditAdjustment'){amount=Math.abs(originalAmount);flow='expense';}
      else {amount=-Math.abs(originalAmount);flow='transfer';}
      entries.push({id:`credit-pdf:${lineKey}`,date:record.postedDate,time:`${record.postedDate} 00:00:00`,transactionDate:record.transactionDate,
        merchant:record.merchant.slice(0,100),amount:cents(amount)/100,flow,role:record.role,currency:'CNY',accountId,
        raw:{transactionDate:record.transactionDate,postedDate:record.postedDate,description:record.merchant,originalText:record.originalText,
          originalAmount:record.originalText,originalAmountText:record.originalText,originalRegionCode:record.originalRegionCode||null,
          section:record.section,page:record.page},
        statementLine:{documentKey:key,accountKey:accounts[0].statementKey,lineKey,signature,occurrence,format,role:record.role,
          transactionDate:record.transactionDate,postedDate:record.postedDate,cardLast4:record.cardLast4,section:record.section,
          originalAmount,originalAmountText:record.originalAmountText}});
    }
    return {kind:'credit-card',provider,format,accounts,entries,checks,statement:{documentKey:key,...statement}};
  }

  const cmbSections={还款:'repayment',退款:'refund',消费:'purchase',其他:'other'};
  const cmbTitle=/^招商银行信用卡对账单（个人消费卡账户 (\d{4})年(\d{2})月）（补?）$/;
  function cmbFail(page,detail){throw Error(`招商银行信用卡 PDF 第 ${page} 页${detail}，暂不支持该账单版式`);}
  function cmbTitleInfo(items,page){
    const titles=items.filter(item=>s(item).startsWith('招商银行信用卡对账单'));
    const english=items.filter(item=>s(item).startsWith('CMB Credit Card Statement'));
    if(titles.length!==1||english.length!==1)cmbFail(page,'标题不完整');
    const match=cmbTitle.exec(s(titles[0])),other=/^CMB Credit Card Statement \((\d{4})\.(\d{2})\)$/.exec(s(english[0]));
    if(!match||!other||Math.abs(x(titles[0])-95)>.5||Math.abs(x(english[0])-185)>.5)cmbFail(page,'标题或账单月份无法识别');
    if(match[1]!==other[1]||match[2]!==other[2])cmbFail(page,'中英文账单月份不一致');
    return {year:Number(match[1]),month:Number(match[2]),supplementary:match[3]==='补'};
  }
  function cmbMetadata(first){
    const items=first.items.filter(item=>s(item)),statementItem=items.find(item=>s(item)==='账单日'),dueItem=items.find(item=>s(item)==='到期还款日');
    if(!statementItem||!dueItem||Math.abs(x(statementItem)-44.78)>.5||Math.abs(x(dueItem)-44.78)>.5)cmbFail(1,'缺少账单日或到期还款日');
    const values=items.filter(item=>Math.abs(y(statementItem)-y(item)-10.76)<1&&/^\d{4}年\d{2}月\d{2}日$/.test(s(item)));
    const dueValues=items.filter(item=>Math.abs(y(dueItem)-y(item)-11.63)<1&&/^\d{4}年\d{2}月\d{2}日$/.test(s(item)));
    if(values.length!==1||dueValues.length!==1)cmbFail(1,'账单日或到期还款日不唯一');
    const parts=/^(\d{4})年(\d{2})月(\d{2})日$/.exec(s(values[0])),dueParts=/^(\d{4})年(\d{2})月(\d{2})日$/.exec(s(dueValues[0]));
    const statementDate=fullDate(`${parts[1]}-${parts[2]}-${parts[3]}`,'招商银行账单日');
    const dueDate=fullDate(`${dueParts[1]}-${dueParts[2]}-${dueParts[3]}`,'招商银行到期还款日');
    if(dueDate<statementDate)cmbFail(1,'到期还款日早于账单日');
    const headers=['交易日','记账日','交易摘要','人民币金额','卡号末四位','交易地金额'];
    const anchors=headers.map(label=>items.find(item=>s(item)===label));
    if(anchors.some(item=>!item)||new Set(anchors.map(item=>Math.round(y(item)*100))).size!==1)cmbFail(1,'六列表头缺失');
    const expected=[43.24,91.84,140.44,369,455.4,541.8];
    anchors.forEach((item,index)=>{if(Math.abs(x(item)-expected[index])>.5)cmbFail(1,'六列表头位置不符合已验证版式');});
    const english=['Trans','Date','Post','Date','Description','RMB Amount','Card Number','(last 4 digits)','Original Trans','Amount'];
    for(const label of english)if(!items.some(item=>s(item)===label&&y(item)<y(anchors[0])&&y(item)>y(anchors[0])-18))cmbFail(1,'英文表头缺失');
    return {statementDate,dueDate,headerY:y(anchors[0])};
  }
  function cmbRow(items,anchor,context){
    const {page,section,statementYear,statementMonth,statementDate}=context,postedText=s(anchor);
    const same=items.filter(item=>Math.abs(y(item)-y(anchor))<.15);
    const dates=same.filter(item=>Math.abs(y(item)-y(anchor))<.15&&(x(item)<139.688||/^\d{2}\/\d{2}$/.test(s(item))));
    const expectedDateItems=dates.length===1&&section==='还款'?1:2;
    if(dates.length!==expectedDateItems||dates.length===2&&(x(dates[0])<42.487||x(dates[0])>=91.088)||x(dates.at(-1))<91.088||x(dates.at(-1))>=139.688)cmbFail(page,'存在孤立或错列的交易日期');
    const transactionText=dates.length===2?s(dates[0]):'';
    const postedMonth=Number(postedText.slice(0,2)),postedYear=inferYear(postedMonth,statementYear,statementMonth);
    const postedDate=shortDate(postedText,postedYear,`第 ${page} 页记账日`);
    if(postedDate>statementDate)cmbFail(page,'存在晚于账单日的记账日');
    let transactionDate=null;
    if(transactionText){
      const month=Number(transactionText.slice(0,2)),year=month>postedMonth?postedYear-1:postedYear;
      transactionDate=shortDate(transactionText,year,`第 ${page} 页交易日`);
      if(transactionDate>postedDate)cmbFail(page,'存在交易日倒序');
    }else if(section!=='还款')cmbFail(page,'该交易缺少交易日');
    const amountItems=same.filter(item=>x(item)>=323.288&&x(item)<409.688);
    const cardItems=same.filter(item=>x(item)>=409.688&&x(item)<496.088);
    const originalItems=same.filter(item=>x(item)>=496.088&&x(item)<582.487);
    if(amountItems.length!==1||cardItems.length!==1||originalItems.length!==1)cmbFail(page,'交易行的金额、卡号或交易地金额不完整');
    const originalAmountText=s(amountItems[0]);
    if(!creditMoneyPattern.test(originalAmountText))cmbFail(page,'人民币金额格式不符合已验证版式');
    const originalAmount=creditMoney(originalAmountText,`第 ${page} 页交易`);
    if(!/^\d{4}$/.test(s(cardItems[0])))cmbFail(page,'卡号末四位不是四位数字');
    const originalText=s(originalItems[0]),originalMatch=/^([+-]?(?:\d{1,3}(?:,\d{3})+|\d+)\.\d{2})(?:\(([A-Z]{2})\))?$/.exec(originalText);
    if(!originalMatch)cmbFail(page,'交易地金额或地区代码格式不受支持');
    creditMoney(originalMatch[1],`第 ${page} 页交易地金额`);
    if(Math.sign(creditMoney(originalMatch[1],`第 ${page} 页交易地金额`))!==Math.sign(originalAmount))cmbFail(page,'人民币金额与交易地金额方向不一致');
    const merchantItems=same.filter(item=>x(item)>=139.688&&x(item)<323.288);
    if(!merchantItems.length)cmbFail(page,'交易摘要缺失');
    const extra=same.filter(item=>!merchantItems.includes(item)&&!amountItems.includes(item)&&!cardItems.includes(item)&&!originalItems.includes(item)&&!dates.includes(item));
    if(extra.length)cmbFail(page,'存在无法归类的交易字段');
    const merchant=merchantItems.sort((a,b)=>x(a)-x(b)).map(s).join('');
    if(!merchant)cmbFail(page,'交易摘要为空');
    if(Math.abs(y(anchor)-y(merchantItems[0]))>.15)cmbFail(page,'交易摘要与记账日不在同一行');
    if(section==='还款'&&originalAmount>=0)cmbFail(page,'还款组金额方向异常');
    if(section==='退款'&&originalAmount>=0)cmbFail(page,'退款组金额方向异常');
    if(section==='消费'&&originalAmount<=0)cmbFail(page,'消费组金额方向异常');
    if(section==='其他'&&(!merchant.startsWith('非常境外游汇率补贴-')||originalAmount>=0))cmbFail(page,'存在未验证的其他调整');
    return {transactionDate,postedDate,merchant,originalAmountText,originalText,originalRegionCode:originalMatch[2]||null,
      cardLast4:s(cardItems[0]),section,page,role:section==='其他'||section==='还款'&&/^Visa .+ FX Reward$/.test(merchant)?'creditAdjustment':cmbSections[section],y:y(anchor)};
  }
  async function parseCmb(pages,key){
    if(!pages.length)throw Error('招商银行信用卡 PDF 没有页面');
    let expected=null;
    pages.forEach((page,index)=>{
      const title=cmbTitleInfo(page.items.filter(item=>s(item)),index+1);
      if(expected&&(title.year!==expected.year||title.month!==expected.month||title.supplementary!==expected.supplementary))cmbFail(index+1,'账单月份或补账单标记不一致');
      expected=title;
    });
    const metadata=cmbMetadata(pages[0]),[statementYear,statementMonth]=metadata.statementDate.split('-').map(Number);
    if(statementYear!==expected.year||statementMonth!==expected.month)cmbFail(1,'账单日与标题月份不一致');
    const records=[],sectionTotals={还款:0,退款:0,消费:0,其他:0},sectionCounts={还款:0,退款:0,消费:0,其他:0},groupCounts={repayment:0,refund:0,purchase:0,creditAdjustment:0};
    let section=null,summary=null,summarySeen=false;
    const endPages=pages.flatMap((page,index)=>page.items.some(item=>s(item)==='[END]')?[index+1]:[]);
    if(endPages.length!==1||endPages[0]!==pages.length)throw Error('招商银行信用卡 PDF 缺少唯一的末页 [END]，无法核对完整性');
    for(let pageIndex=0;pageIndex<pages.length;pageIndex++){
      const page=pages[pageIndex],pageNumber=pageIndex+1,items=page.items.filter(item=>s(item));
      const firstSection=items.filter(item=>cmbSections[s(item)]!==undefined);
      const title=items.find(item=>s(item).startsWith('CMB Credit Card Statement'));
      const bodyTop=pageIndex===0?metadata.headerY-18:y(title)-9;
      const bodyBottom=110;
      if(bodyTop<=bodyBottom)cmbFail(pageNumber,'交易区边界异常');
      const body=items.filter(item=>y(item)<bodyTop&&y(item)>bodyBottom);
      const summaryLabel=body.find(item=>s(item)==='本期应还金额'&&x(item)<100);
      const summaryItems=new Set();
      if(summaryLabel){
        if(summary)throw Error('招商银行信用卡 PDF 出现重复账务汇总，无法核对完整性');
        const labelY=y(summaryLabel),labels=['本期应还金额','上期账单金额','上期还款金额','本期账单金额','本期调整金额','循环利息'];
        const labelItems=labels.map(label=>body.filter(item=>s(item)===label&&Math.abs(y(item)-labelY)<1));
        if(labelItems.some(matches=>matches.length!==1))cmbFail(pageNumber,'汇总字段缺失或重复');
        const orderedLabels=labelItems.map(matches=>matches[0]).sort((a,b)=>x(a)-x(b));
        if(orderedLabels.some((item,index)=>s(item)!==labels[index]))cmbFail(pageNumber,'汇总字段顺序异常');
        const english=['New Balance','Balance B/F','Payment','New Charges','Adjustment','Interest'];
        if(english.some(label=>body.filter(item=>s(item)===label&&Math.abs(y(item)-(labelY-9))<1).length!==1))cmbFail(pageNumber,'英文汇总字段缺失或重复');
        const operators=body.filter(item=>['=','-','+'].includes(s(item))&&Math.abs(y(item)-(labelY-6.3))<1).sort((a,b)=>x(a)-x(b)).map(s).join('');
        if(operators!=='=-+-+')cmbFail(pageNumber,'汇总公式符号不完整');
        const values=body.filter(item=>Math.abs(y(item)-(labelY-31.88))<1&&/^[¥￥]/.test(s(item)));
        for(const item of body){if(Math.abs(y(item)-(labelY-31.88))<1||Math.abs(y(item)-labelY)<18)summaryItems.add(item);}
        if(values.length!==6)cmbFail(pageNumber,'汇总金额数量异常');
        const totals=values.sort((a,b)=>x(a)-x(b)).map((item,index)=>creditMoney(s(item),`第 ${pageNumber} 页${labels[index]}`));
        summary={page:pageNumber,labelY,items,totals};summarySeen=true;
      }
      const allowedSection=firstSection.filter(item=>body.includes(item));
      if(allowedSection.length!==firstSection.length)cmbFail(pageNumber,'交易分组标题位置异常');
      const groupOrder=allowedSection.slice().sort((a,b)=>y(b)-y(a)).map(item=>s(item));
      if(new Set(groupOrder).size!==groupOrder.length)cmbFail(pageNumber,'同一页交易分组重复');
      const rank={还款:0,退款:1,消费:2,其他:3};
      if(groupOrder.some((name,index)=>index&&rank[name]<rank[groupOrder[index-1]]))cmbFail(pageNumber,'交易分组顺序异常');
      const anchors=body.filter(item=>x(item)>=91.088&&x(item)<139.688&&/^\d{2}\/\d{2}$/.test(s(item))).sort((a,b)=>y(b)-y(a));
      const consumed=new Set(),pageRows=[];
      for(const anchor of anchors){
        const previousSections=allowedSection.filter(item=>y(item)>y(anchor)).sort((a,b)=>y(a)-y(b));
        if(previousSections.length)section=s(previousSections[0]);
        else if(!section)cmbFail(pageNumber,'交易行不属于任何分组');
        const record=cmbRow(body,anchor,{page:pageNumber,section,statementYear,statementMonth,statementDate:metadata.statementDate,allowMissingTransaction:section==='还款'});
        consumed.add(anchor);
        for(const item of body){if(Math.abs(y(item)-y(anchor))<.15)consumed.add(item);}
        pageRows.push(record);records.push(record);
        // Reconcile the bank's printed sections, independently of ledger roles:
        // FX rewards belong to the bank's repayment total but are not transfers.
        sectionTotals[record.section]+=cents(creditMoney(record.originalAmountText,`第 ${pageNumber} 页交易`));
        sectionCounts[record.section]++;groupCounts[record.role]++;
      }
      const loose=summarySeen?[]:body.filter(item=>!consumed.has(item)&&!allowedSection.includes(item)&&!summaryItems.has(item));
      const continuations=new Map();
      for(const item of loose){
        const inMerchant=x(item)>=139.688&&x(item)<323.288;
        const between=anchors.some((anchor,index)=>index<anchors.length-1&&y(anchor)>y(item)&&y(item)>y(anchors[index+1])&&y(anchor)-y(item)<8&&y(item)-y(anchors[index+1])>3);
        const nearbyGroup=allowedSection.some(group=>Math.abs(y(group)-y(item))<9);
        const standalone=/^(?:\d{2}\/\d{2}|\d{4}|[+-]?(?:\d{1,3}(?:,\d{3})+|\d+)\.\d{2})(?:\([A-Z]{2}\))?$/.test(s(item));
        if(!inMerchant||!between||nearbyGroup||standalone||/[￥¥]/.test(s(item))||cmbSections[s(item)]!==undefined)cmbFail(pageNumber,'存在无法解释的换行、孤立金额或交易字段');
        const above=anchors.filter(anchor=>y(anchor)>y(item)&&y(anchor)-y(item)<8).sort((a,b)=>y(a)-y(b))[0];
        const record=pageRows.find(row=>row.y===y(above));
        if(!record||continuations.has(record))cmbFail(pageNumber,'交易摘要换行边界不明确');
        continuations.set(record,s(item));
      }
      for(const [record,continuation]of continuations)record.merchant+=continuation;
      const unexplained=summarySeen?[]:body.filter(item=>!consumed.has(item)&&!allowedSection.includes(item)&&!summaryItems.has(item)&&
        (/^\d{2}\/\d{2}$/.test(s(item))||creditMoneyPattern.test(s(item).replace(/[￥¥]/g,''))||/^\d{4}$/.test(s(item))));
      if(unexplained.length)cmbFail(pageNumber,'存在孤立日期、卡号或金额');
      if(!pageRows.length&&!allowedSection.length&&!summary&&pageIndex<pages.length-1)cmbFail(pageNumber,'空白续页不受支持');
    }
    if(!summary)throw Error('招商银行信用卡 PDF 缺少账务汇总结构，无法核对完整性');
    if(!records.length)throw Error('招商银行信用卡 PDF 中没有识别到交易记录');
    if(Object.values(sectionCounts).some(count=>count<1))throw Error('招商银行信用卡 PDF 还款、退款、消费或调整分组不完整');
    if(records[0].section!=='还款'||records[0].transactionDate!==null)throw Error('招商银行信用卡 PDF 首笔还款交易日缺失结构与已验证版式不符');
    const rank={还款:0,退款:1,消费:2,其他:3};
    if(records.some((record,index)=>index&&rank[record.section]<rank[records[index-1].section]))throw Error('招商银行信用卡 PDF 跨页交易分组顺序异常');
    if(records.at(-1).section!=='其他')throw Error('招商银行信用卡 PDF 其他调整必须位于末笔交易分组');
    const {totals}=summary;
    const [due,previous,payments,charges,adjustment,interest]=totals.map(cents);
    if(due!==previous-payments+charges-adjustment+interest)cmbFail(summary.page,'汇总公式核对失败');
    const repayment=-sectionTotals.还款,refundAndOther=-(sectionTotals.退款+sectionTotals.其他);
    if(payments!==repayment||charges!==sectionTotals.消费||adjustment!==refundAndOther)cmbFail(summary.page,'交易分组金额与汇总不一致');
    const account={name:'招商银行 · 人民币信用卡账户',identity:'cmb-credit-card:CNY',cardLast4s:[]};
    const checks=[
      {label:'文档结构完整',detail:`共 ${pages.length} 页；逐页标题与 ${expected.year} 年 ${expected.month} 月账单一致，末页含 [END]。`},
      {label:'交易分组金额已核对',detail:'还款、退款、消费及其他调整分别与本期还款、本期账单和本期调整汇总一致。'},
      {label:'本期账务公式已核对',detail:'本期应还金额 = 上期账单金额 - 上期还款金额 + 本期账单金额 - 本期调整金额 + 循环利息。'}
    ];
    return buildCreditResult({provider:'招商银行',format:creditFormats.cmb,key,account,records,checks,
      statement:{statementDate:metadata.statementDate,dueDate:metadata.dueDate,label:statementLabel('招商银行',expected.year,expected.month,expected.supplementary),supplementary:expected.supplementary,
        pageCount:pages.length,transactionCount:records.length,groupCounts,summary:{newBalance:cents(totals[0])/100,balanceBF:cents(totals[1])/100,
          payment:cents(totals[2])/100,newCharges:cents(totals[3])/100,adjustment:cents(totals[4])/100,interest:cents(totals[5])/100}}});
  }

  function pinganFail(detail){throw Error(`平安银行信用卡 PDF ${detail}，无法可靠导入`);}
  function pinganDateAt(items,label){
    const matches=items.filter(item=>s(item)===label);
    if(matches.length!==1)pinganFail(`缺少或重复出现${label}`);
    const values=items.filter(item=>Math.abs(y(item)-y(matches[0]))<1&&x(item)>x(matches[0])&&datePattern.test(s(item)));
    if(values.length!==1)pinganFail(`${label}不唯一`);
    return fullDate(s(values[0]),`平安银行${label}`);
  }
  async function parsePingAn(pages,key){
    if(!pages.length)pinganFail('没有页面');
    const allItems=pages.flatMap((page,index)=>page.items.filter(item=>s(item)).map(item=>({...item,pageNumber:index+1})));
    if(!allItems.some(item=>s(item).startsWith('感谢您使用平安信用卡')||s(item).includes('平安银行')&&s(item).includes('信用卡')))pinganFail('缺少平安信用卡标识');
    const statementDate=pinganDateAt(allItems,'本期账单日'),dueDate=pinganDateAt(allItems,'本期还款日');
    if(dueDate<statementDate)pinganFail('本期还款日早于账单日');
    const statementYear=Number(statementDate.slice(0,4)),statementMonth=Number(statementDate.slice(5,7));
    const greeting=allItems.find(item=>s(item).startsWith('感谢您使用平安信用卡'));
    const monthItems=greeting?allItems.filter(item=>item.pageNumber===greeting.pageNumber&&Math.abs(y(item)-y(greeting))<1&&x(item)>x(greeting)).map(item=>/^\s*(\d{2})\s*月的信用卡账单。$/.exec(s(item))).filter(Boolean):[];
    if(monthItems.length!==1||Number(monthItems[0][1])!==statementMonth)pinganFail('欢迎语账单月份与账单日不一致');
    const labels=['本期应还金额','上期账单金额','上期还款金额','本期账单金额','本期调整金额','循环利息'];
    const formulaCandidates=allItems.filter(item=>s(item)==='本期应还金额'&&item.pageNumber>1||s(item)==='本期应还金额'&&allItems.some(other=>other.pageNumber===item.pageNumber&&Math.abs(y(other)-y(item))<1&&s(other)==='上期账单金额'));
    if(formulaCandidates.length!==1)pinganFail('账务汇总中的本期应还金额缺失或重复');
    const formulaY=y(formulaCandidates[0]),formulaPage=formulaCandidates[0].pageNumber;
    const formulaItems=allItems.filter(item=>item.pageNumber===formulaPage);
    const formulaLabels=labels.map(label=>formulaItems.filter(item=>s(item)===label&&Math.abs(y(item)-formulaY)<1));
    if(formulaLabels.some(matches=>matches.length!==1))pinganFail('账务汇总字段缺失或重复');
    const orderedLabels=formulaLabels.map(matches=>matches[0]).sort((a,b)=>x(a)-x(b));
    if(orderedLabels.some((item,index)=>s(item)!==labels[index]))pinganFail('账务汇总字段顺序异常');
    const operators=formulaItems.filter(item=>['=','-','+'].includes(s(item))&&Math.abs(y(item)-(formulaY-10))<1).sort((a,b)=>x(a)-x(b)).map(s).join('');
    if(operators!=='=-+-+')pinganFail('账务公式符号不完整');
    const summaryItems=formulaItems.filter(item=>Math.abs(y(item)-(formulaY-32.6))<1&&/^[￥¥]/.test(s(item)));
    if(summaryItems.length!==6)pinganFail('汇总金额数量异常');
    const totals=summaryItems.sort((a,b)=>x(a)-x(b)).map((item,index)=>creditMoney(s(item),labels[index]));
    const [due,previous,payments,charges,adjustment,interest]=totals.map(cents);
    if(due!==previous-payments+charges-adjustment+interest)pinganFail('账务公式核对失败');
    const statementDay=allItems.find(item=>s(item)==='本期账单日');
    const topDue=allItems.filter(item=>item.pageNumber===statementDay.pageNumber&&s(item)==='本期应还金额'&&Math.abs(y(item)-y(statementDay))<1);
    const topDueValues=topDue.length===1?allItems.filter(item=>item.pageNumber===statementDay.pageNumber&&Math.abs(y(item)-y(topDue[0]))<1&&x(item)>x(topDue[0])&&/^[￥¥]/.test(s(item))):[];
    if(topDueValues.length!==1||cents(creditMoney(s(topDueValues[0]),'本期应还金额'))!==due)pinganFail('账户汇总与账务公式中的本期应还金额不一致');
    const tableTitle=allItems.find(item=>s(item)==='人民币账户交易明细');
    if(!tableTitle)pinganFail('缺少人民币账户交易明细');
    const tableItems=allItems.filter(item=>item.pageNumber===tableTitle.pageNumber);
    const headers=['交易种类','交易日期','记账日期','交易说明','人民币金额'];
    const headerItems=headers.map(label=>tableItems.filter(item=>s(item)===label));
    if(headerItems.some(matches=>matches.length!==1))pinganFail('交易表头缺失或重复');
    const headerY=y(headerItems[0][0]);
    if(headerItems.some(matches=>Math.abs(y(matches[0])-headerY)>1))pinganFail('交易表头不在同一行');
    const sortedHeaders=headerItems.map(matches=>matches[0]).sort((a,b)=>x(a)-x(b));
    if(sortedHeaders.some((item,index)=>s(item)!==headers[index]))pinganFail('交易表头顺序或位置异常');
    const columnStarts=headerItems.map(matches=>x(matches[0])).sort((a,b)=>a-b);
    const columnEnds=[...columnStarts.slice(1),Math.max(...tableItems.filter(item=>Math.abs(y(item)-headerY)<1).map(item=>x(item)))+50];
    const main=allItems.filter(item=>s(item)==='主卡'),mainEnglish=allItems.filter(item=>s(item)==='Main Card');
    const installment=allItems.filter(item=>s(item)==='分期'),installmentEnglish=allItems.filter(item=>s(item)==='Installment');
    if(main.length!==1||mainEnglish.length!==1)pinganFail('主卡分区缺失或重复');
    if(installment.length>1||installmentEnglish.length>1||installment.length!==installmentEnglish.length)pinganFail('分期分区标签缺失或重复');
    const cardLast4s=[...new Set(allItems.filter(item=>/\*{4,}\d{4}$/.test(s(item))).flatMap(item=>{const match=/\*{4,}(\d{4})$/.exec(s(item));return match?[match[1]]:[];}))];
    if(!cardLast4s.length)pinganFail('未识别到掩码信用卡尾号');
    const records=[],consumed=new Set();
    const anchors=allItems.filter(item=>item.pageNumber>=tableTitle.pageNumber&&datePattern.test(s(item))&&x(item)>columnStarts[2]-8&&x(item)<columnStarts[3]&&y(item)<headerY).sort((a,b)=>a.pageNumber-b.pageNumber||y(b)-y(a));
    if(!anchors.length)pinganFail('没有识别到交易记录');
    for(const anchor of anchors){
      const postedDate=fullDate(s(anchor),'平安银行记账日');
      const same=allItems.filter(item=>item.pageNumber===anchor.pageNumber&&Math.abs(y(item)-y(anchor))<1&&y(item)<headerY&&y(item)>40);
      const transactionItems=same.filter(item=>x(item)>=columnStarts[1]-8&&x(item)<columnStarts[2]&&datePattern.test(s(item)));
      const descriptionItems=same.filter(item=>x(item)>=columnStarts[2]&&x(item)<columnStarts[4]-8&&!/^[￥¥]/.test(s(item)));
      const amountItems=same.filter(item=>x(item)>=columnStarts[4]-8&&/^[￥¥]/.test(s(item)));
      if(transactionItems.length!==1||descriptionItems.length<1||amountItems.length!==1)pinganFail(`第 ${anchor.pageNumber} 页交易日期、说明或金额不完整`);
      const transactionDate=fullDate(s(transactionItems[0]),'平安银行交易日');
      if(transactionDate>postedDate||postedDate>statementDate)pinganFail('交易日期倒序或记账日晚于账单日');
      const originalAmountText=s(amountItems[0]);
      if(!/^[￥¥][+-]?(?:\d{1,3}(?:,\d{3})+|\d+)\.\d{2}$/.test(originalAmountText))pinganFail('人民币金额格式不受支持');
      const originalAmount=creditMoney(originalAmountText,'平安银行交易');
      if(originalAmount===0)pinganFail('零金额交易尚未支持');
      const section=installment.length&&anchor.pageNumber>=installment[0].pageNumber&&y(anchor)<y(installment[0])+3?'installment':/本金[０-９\d]+[－-][０-９\d]+期/.test(descriptionItems.filter(item=>!datePattern.test(s(item))).map(s).join(''))?'installment':'main';
      const merchant=descriptionItems.filter(item=>!datePattern.test(s(item))).sort((a,b)=>x(a)-x(b)).map(s).join('').trim();
      if(!merchant)pinganFail('交易说明为空');
      if(section==='installment'&&!/本金[０-９\d]+[－-][０-９\d]+期/.test(merchant))pinganFail('分期说明不符合已验证的本金结构');
      let role;
      if(section==='installment')role='installmentPrincipal';
      else if(merchant==='智能还款'||merchant==='自动还款')role='repayment';
      else role='purchase';
      if((role==='repayment'&&originalAmount>=0)||(role!=='repayment'&&originalAmount<=0))pinganFail('交易角色与金额方向不一致');
      const extra=same.filter(item=>!transactionItems.includes(item)&&!descriptionItems.includes(item)&&!amountItems.includes(item)&&item!==anchor&&x(item)>=columnStarts[0]-2);
      const unexplained=extra.filter(item=>!main.includes(item)&&!mainEnglish.includes(item)&&!installment.includes(item)&&!installmentEnglish.includes(item)&&!/\*{4,}\d{4}$/.test(s(item)));
      if(unexplained.length)pinganFail(`第 ${anchor.pageNumber} 页存在无法归类的交易字段或换行`);
      same.forEach(item=>consumed.add(item));
      records.push({transactionDate,postedDate,merchant,originalAmountText,originalText:originalAmountText,originalRegionCode:null,
        cardLast4:cardLast4s[0],section,page:anchor.pageNumber,role,y:y(anchor)});
    }
    const loose=allItems.filter(item=>item.pageNumber>=tableTitle.pageNumber&&y(item)<y(main[0])+2&&y(item)>40&&!consumed.has(item));
    const unexplained=loose.filter(item=>!main.includes(item)&&!mainEnglish.includes(item)&&!installment.includes(item)&&!installmentEnglish.includes(item)&&!/\*{4,}\d{4}$/.test(s(item)));
    if(unexplained.length)pinganFail('存在未支持的换行、附属卡或孤立交易字段');
    const positive=records.reduce((sum,record)=>sum+Math.max(0,cents(creditMoney(record.originalAmountText,'平安银行交易'))),0);
    if(charges!==positive)pinganFail('本期账单金额与正金额交易明细不一致');
    const mainCount=records.filter(record=>record.section==='main').length,installmentCount=records.length-mainCount;
    if(!mainCount)pinganFail('主卡交易明细为空');
    const account={name:statementLabel('平安银行',statementYear,statementMonth,false),identity:`pingan-credit-card:${cardLast4s.join('-')}:CNY`,cardLast4s};
    const checks=[
      {label:'账单结构已核对',detail:`共 ${pages.length} 页；人民币交易表头、主卡及分期分区、掩码信用卡尾号均已识别。`},
      {label:'正金额明细已核对',detail:'本期账单金额等于全部正金额交易明细之和；该等式仅用于此账单结构。'},
      {label:'本期账务公式已核对',detail:'本期应还金额 = 上期账单金额 - 上期还款金额 + 本期账单金额 - 本期调整金额 + 循环利息。'}
    ];
    return buildCreditResult({provider:'平安银行',format:creditFormats.pingan,key,account,records,checks,
      statement:{statementDate,dueDate,label:account.name,supplementary:false,pageCount:pages.length,transactionCount:records.length,
        groupCounts:{main:mainCount,installment:installmentCount},summary:{newBalance:cents(totals[0])/100,balanceBF:cents(totals[1])/100,
          payment:cents(totals[2])/100,newCharges:cents(totals[3])/100,adjustment:cents(totals[4])/100,interest:cents(totals[5])/100}}});
  }

  function verifyPosting(row,transaction){
    const amount=Number(row[HEADERS.indexOf('金额')]);
    const flow=amount>0?'income':amount<0?'expense':'balance';
    if(cents(transaction.amount)!==cents(amount)||transaction.flow!==flow)
      throw Error(`${row[0]} 的导入金额或收支方向与银行流水不一致，尚未导入`);
  }

  // 招商银行借记卡「招商银行交易流水」版式。所有结构检查都基于已验证的
  // 文字层坐标；任何一项不符都拒绝整份文件，不做部分导入。
  const cmbDebitColumns=[36,98.7,156.3,234.7,307.9,417.6];
  const cmbDebitLabels=['记账日期','货币','交易金额','联机余额','交易摘要','对手信息'];
  const cmbDebitEnglish=[['Date',36],['Currency',98.7],['Transaction',156.3],['Amount',156.3],['Balance',234.7],['Transaction Type',307.9],['Counter Party',417.6]];
  const cmbDebitMoney=/^-?(?:\d{1,3}(?:,\d{3})+|\d+)\.\d{2}$/;
  const cmbDebitSize={width:595.275,height:841.875};
  function cmbDebitFail(page,detail){throw Error(`招商银行交易流水 PDF 第 ${page} 页${detail}，尚未导入`);}
  function cmbDebitColumn(item){
    const px=x(item);
    for(let index=cmbDebitColumns.length-1;index>=0;index--)if(px>=cmbDebitColumns[index]-1)return index;
    return -1;
  }
  function cmbDebitHeader(items,page){
    const labels=cmbDebitLabels.map(label=>items.filter(item=>s(item)===label));
    if(labels.some(matches=>matches.length!==1))cmbDebitFail(page,'缺少或重复出现中文交易表头');
    const anchors=labels.map(matches=>matches[0]),headerY=y(anchors[0]);
    if(anchors.some(item=>Math.abs(y(item)-headerY)>1))cmbDebitFail(page,'中文交易表头不在同一行');
    if(Math.abs(headerY-(page===1?587.4:789.9))>1.5)cmbDebitFail(page,'中文交易表头位置不符合已验证版式');
    const ordered=anchors.slice().sort((a,b)=>x(a)-x(b));
    if(ordered.some((item,index)=>s(item)!==cmbDebitLabels[index]||Math.abs(x(item)-cmbDebitColumns[index])>1))
      cmbDebitFail(page,'中文交易表头顺序或列位置不符合已验证版式');
    const english=cmbDebitEnglish.map(([label,column])=>{
      const matches=items.filter(item=>s(item)===label&&y(item)<headerY-1&&y(item)>headerY-40);
      if(matches.length!==1)cmbDebitFail(page,`缺少或重复出现英文表头 ${label}`);
      if(Math.abs(x(matches[0])-column)>1)cmbDebitFail(page,`英文表头 ${label} 列位置不符合已验证版式`);
      return matches[0];
    });
    if(y(english[2])<=y(english[3]))cmbDebitFail(page,'英文表头 Transaction 与 Amount 行序不符合已验证版式');
    return {y:headerY,english:new Set(english),amountTop:y(english[3])};
  }
  function cmbDebitFooter(items,page,total){
    const matches=items.filter(item=>x(item)>=480&&y(item)>=15&&y(item)<=50).sort((a,b)=>x(a)-x(b));
    const text=matches.map(s).join('').replace(/\s/g,'');
    const match=/^(\d+)\/(\d+)$/.exec(text);
    if(!match)cmbDebitFail(page,'缺少页码或页码不符合已验证版式');
    if(Number(match[1])!==page||Number(match[2])!==total)
      cmbDebitFail(page,`页码 ${match[1]}/${match[2]} 与实际第 ${page}/${total} 页不一致`);
    return new Set(matches);
  }
  function cmbDebitNotes(items,page,footer,header,total){
    const anchors=items.filter(item=>datePattern.test(s(item))&&Math.abs(x(item)-cmbDebitColumns[0])<=1.5&&y(item)<header.amountTop-2);
    const floor=anchors.length?Math.min(...anchors.map(item=>y(item))):header.amountTop;
    const labels=page===total?items.filter(item=>x(item)<100&&y(item)<floor&&/^(?:说明|温馨提示)\s*[：:]/.test(s(item))):[];
    if(labels.length>1)cmbDebitFail(page,'说明文字重复出现，无法核对完整性');
    if(!labels.length)return new Set();
    const noteY=y(labels[0]),notes=items.filter(item=>!footer.has(item)&&y(item)<=noteY+0.5);
    const divider=items.filter(item=>!footer.has(item)&&x(item)<100&&y(item)>noteY+0.5&&y(item)<=noteY+15&&y(item)<floor
      &&/^[-－—–]{3,}$/.test(s(item)));
    return new Set([...notes,...divider]);
  }
  function cmbDebitFirstPage(items,page){
    const titles=items.filter(item=>s(item)==='招商银行交易流水');
    const englishTitles=items.filter(item=>s(item)==='Transaction Statement of China Merchants Bank');
    if(titles.length!==1||englishTitles.length!==1)cmbDebitFail(page,'缺少唯一的中英文交易流水标题');
    const ranges=items.filter(item=>/^\d{4}-\d{2}-\d{2}\s*--\s*\d{4}-\d{2}-\d{2}$/.test(s(item)));
    if(ranges.length!==1)cmbDebitFail(page,'缺少唯一的账单日期区间');
    const [,start,end]=/^(\d{4}-\d{2}-\d{2})\s*--\s*(\d{4}-\d{2}-\d{2})$/.exec(s(ranges[0]));
    fullDate(start,'招商银行交易流水起始日');fullDate(end,'招商银行交易流水结束日');
    if(start>end)cmbDebitFail(page,'账单日期区间倒序');
    const accounts=items.filter(item=>/^账号\s*[：:]\s*[0-9*]+$/.test(s(item)));
    if(accounts.length!==1)cmbDebitFail(page,'缺少唯一的脱敏账号');
    const mask=/^账号\s*[：:]\s*([0-9*]+)$/.exec(s(accounts[0]))[1];
    if(!/^\d{4,}\*+\d{4}$/.test(mask))cmbDebitFail(page,'账号不是已验证的掩码格式');
    const accountLabels=items.filter(item=>s(item)==='Account No');
    if(accountLabels.length!==1||Math.abs(x(accountLabels[0])-261)>2)cmbDebitFail(page,'英文 Account No 缺失或列位置不符合已验证版式');
    return {start,end,mask};
  }
  function cmbDebitPageRows(page,pageNumber,header,footer,notes){
    const items=page.items.filter(item=>s(item));
    const anchors=items.filter(item=>datePattern.test(s(item))&&Math.abs(x(item)-cmbDebitColumns[0])<=1.5&&y(item)<header.amountTop-2)
      .sort((a,b)=>y(b)-y(a));
    for(const anchor of anchors){
      try{fullDate(s(anchor),`第 ${pageNumber} 页记账日期`);}catch(error){cmbDebitFail(pageNumber,`存在无效日期 ${s(anchor)}`);}
      if(notes.size&&y(anchor)<=Math.max(...[...notes].map(item=>y(item)))+0.5)cmbDebitFail(pageNumber,'说明文字与交易数据重叠，无法核对完整性');
    }
    const rows=[],consumed=new Set(header.english);
    for(let index=0;index<anchors.length;index++){
      const anchor=anchors[index],anchorY=y(anchor);
      const upper=Math.min(anchorY+9,index?(anchorY+y(anchors[index-1]))/2:anchorY+9);
      const lower=Math.max(anchorY-9,index<anchors.length-1?(anchorY+y(anchors[index+1]))/2:anchorY-9);
      const band=items.filter(item=>y(item)<=upper&&y(item)>lower);
      const cells=[[],[],[],[],[],[]];
      for(const item of band){
        if(footer.has(item)||notes.has(item))continue;
        const column=cmbDebitColumn(item);
        if(column<0)cmbDebitFail(pageNumber,'存在无法归类的交易字段');
        if(column===0){
          if(item!==anchor)cmbDebitFail(pageNumber,'同一交易行出现多个记账日期');
          consumed.add(item);continue;
        }
        const offset=y(item)-anchorY;
        if(column===5){
          if(Math.abs(offset)>0.75&&Math.abs(Math.abs(offset)-6)>1.5)
            cmbDebitFail(pageNumber,'对手信息换行位置不符合已验证版式');
          cells[5].push(item);consumed.add(item);continue;
        }
        if(Math.abs(offset)>0.75)cmbDebitFail(pageNumber,'交易字段与记账日期不在同一行');
        cells[column].push(item);consumed.add(item);
      }
      const currencyText=cells[1].sort((a,b)=>x(a)-x(b)).map(s).join('');
      const amountText=cells[2].sort((a,b)=>x(a)-x(b)).map(s).join('');
      const balanceText=cells[3].sort((a,b)=>x(a)-x(b)).map(s).join('');
      const summary=cells[4].sort((a,b)=>x(a)-x(b)).map(s).join('').trim();
      const counterparty=cells[5].sort((a,b)=>y(b)-y(a)||x(a)-x(b)).map(s).join('').trim();
      if(!/^[A-Z]{3}$/.test(currencyText)||!isoCurrencies.has(currencyText))cmbDebitFail(pageNumber,'存在无法识别的币种');
      if(!cmbDebitMoney.test(amountText)||!Number.isFinite(number(amountText)))cmbDebitFail(pageNumber,'存在无法识别的交易金额');
      if(!cmbDebitMoney.test(balanceText)||!Number.isFinite(number(balanceText)))cmbDebitFail(pageNumber,'存在无法识别的联机余额');
      if(!summary)cmbDebitFail(pageNumber,'存在缺少交易摘要的记录');
      const amount=cents(number(amountText))/100,balance=cents(number(balanceText))/100;
      rows.push({page:pageNumber,date:s(anchor),currency:currencyText,amount,balance,summary,
        counterparty,merchant:(counterparty||summary).slice(0,100)});
    }
    const leftover=items.filter(item=>y(item)<header.y&&!footer.has(item)&&!notes.has(item)&&!consumed.has(item));
    if(leftover.length)cmbDebitFail(pageNumber,'存在无法归类的孤立文本');
    return rows;
  }
  async function parseCmbDebit(pages){
    if(!pages.length)throw Error('招商银行交易流水 PDF 没有页面');
    pages.forEach((page,index)=>{
      const pageNumber=index+1;
      if(Math.abs(page.width-cmbDebitSize.width)>1.5||Math.abs(page.height-cmbDebitSize.height)>1.5)
        cmbDebitFail(pageNumber,`页面尺寸 ${page.width}×${page.height} 与已验证的 A4 版式不一致`);
    });
    const firstItems=pages[0].items.filter(item=>s(item));
    const meta=cmbDebitFirstPage(firstItems,1);
    const all=pages.flatMap((page,index)=>{
      const pageNumber=index+1,items=page.items.filter(item=>s(item));
      const header=cmbDebitHeader(items,pageNumber);
      const footer=cmbDebitFooter(items,pageNumber,pages.length);
      const notes=cmbDebitNotes(items,pageNumber,footer,header,pages.length);
      return cmbDebitPageRows(page,pageNumber,header,footer,notes);
    });
    if(!all.length)throw Error('招商银行交易流水 PDF 中没有识别到交易记录');
    let previous=null;
    for(const row of all){
      if(row.date<meta.start||row.date>meta.end)cmbDebitFail(row.page,`交易日期 ${row.date} 超出账单日期区间`);
      if(previous&&row.date<previous.date)cmbDebitFail(row.page,'交易日期乱序');
      previous=row;
    }
    const accounts=[],accountByCurrency=new Map();
    for(const currency of new Set(all.map(row=>row.currency))){
      const rows=all.filter(row=>row.currency===currency);
      for(let index=0;index<rows.length-1;index++){
        if(cents(rows[index].balance)+cents(rows[index+1].amount)!==cents(rows[index+1].balance))
          throw Error(`第 ${rows[index+1].page} 页 ${rows[index+1].date} 的余额与上一笔不连续，无法可靠计算期初余额，尚未导入`);
      }
      const earliest=rows[0],opening=cents(earliest.balance-earliest.amount)/100;
      const fingerprint=await digest(`cmb-debit-account:${meta.mask}:${currency}`);
      const account={id:`cmb-debit-account:${fingerprint}`,name:`招商银行 · 尾号${meta.mask.slice(-4)}`,currency,kind:'银行',
        openingBalance:opening,openingDate:earliest.date,hidden:false,offerAccountChoice:true,
        bankOpening:{id:`cmb-debit-opening:${fingerprint}:${earliest.date}`,date:earliest.date,balance:opening}};
      accounts.push(account);accountByCurrency.set(currency,account);
    }
    const occurrences=new Map(),rows=[];
    for(const row of all){
      const account=accountByCurrency.get(row.currency);
      const canonical=JSON.stringify([meta.mask,row.currency,row.date,cents(row.amount)/100,cents(row.balance)/100,row.summary,row.counterparty]);
      const occurrence=(occurrences.get(canonical)||0)+1;occurrences.set(canonical,occurrence);
      const id=`cmb-debit-pdf:${await digest(canonical)}:${occurrence}`;
      // 账单原文金额/余额固定两位小数：raw['金额'] 与 raw['银行余额'] 就是
      // row[4]/row[10]，保持 '5.00' / '-20.00' 而不是丢小数位的 '5'。
      // 数值语义不变（rowToTransaction / verifyPosting 都会 Number(...) 解析）。
      rows.push([`${row.date} 00:00:00`,row.merchant,row.summary,'',(cents(row.amount)/100).toFixed(2),row.currency,
        row.amount>0?'收入':row.amount<0?'支出':'余额调整',account.name,'招商银行',id,(cents(row.balance)/100).toFixed(2)]);
    }
    // Newest first: the reconciliation check keeps the first row for an equal
    // timestamp, so the day's final balance must lead the document.
    rows.reverse();
    return {headers:HEADERS,rows,accounts,provider:'招商银行'};
  }

  async function readPageItems(page){
    // PDF.js getTextContent uses ReadableStream async iteration, which Safari
    // 17.4.1 lacks even with PDF.js's legacy build. The reader API is supported.
    const reader=page.streamTextContent().getReader(),items=[];
    let complete=false;
    try{
      while(true){
        const {value,done}=await reader.read();
        if(done){complete=true;return items;}
        items.push(...value.items);
      }
    }finally{
      if(!complete){try{await reader.cancel();}catch{}}
      reader.releaseLock();
    }
  }

  function icbcPageRows(page,pageNumber){
    const items=page.items.filter(item=>s(item));
    const labels=['交易日期','摘要','币种','交易金额','账户余额','对方户名'];
    const found=labels.map(label=>items.filter(item=>s(item)===label));
    if(found.some(list=>list.length!==1))throw Error(`工商银行 PDF 第 ${pageNumber} 页缺少或重复交易表头`);
    const headers=found.map(list=>list[0]);
    const headerY=y(headers[0]);
    if(headers.some(item=>Math.abs(y(item)-headerY)>2))throw Error(`工商银行 PDF 第 ${pageNumber} 页交易表头未对齐`);
    for(let i=1;i<headers.length;i++){
      if(x(headers[i])<=x(headers[i-1]))throw Error(`工商银行 PDF 第 ${pageNumber} 页交易表头顺序异常`);
    }
    const cols=headers.map(x);
    const anchors=items.filter(item=>{
      const text=s(item);
      return x(item)>=cols[0]-12&&x(item)<cols[1]-4&&y(item)<headerY-4&&/^\d{4}-\d{2}-\d{2}(?:\s+\d{2}:\d{2}:\d{2})?$/.test(text);
    }).sort((a,b)=>y(b)-y(a));
    const rows=[];
    for(let index=0;index<anchors.length;index++){
      const anchor=anchors[index],top=y(anchor);
      const upper=index?(top+y(anchors[index-1]))/2:top+9;
      const lower=index<anchors.length-1?(top+y(anchors[index+1]))/2:top-13;
      const band=items.filter(item=>y(item)<=upper&&y(item)>lower);
      const line=band.filter(item=>Math.abs(y(item)-top)<3);
      const rawDate=s(anchor);
      const date=rawDate.slice(0,10);
      const inlineTime=rawDate.slice(11).trim();
      const bandTime=band.filter(item=>item!==anchor&&x(item)>=cols[0]-12&&x(item)<cols[1]-4&&timePattern.test(s(item))).map(s)[0]||'';
      const time=timePattern.test(inlineTime)?inlineTime:timePattern.test(bandTime)?bandTime:'00:00:00';
      const summary=textAt(line,cols[1]-4,cols[2]-4);
      const currencyText=textAt(line,cols[2]-4,cols[3]-4);
      const amount=number(textAt(line,cols[3]-4,cols[4]-4));
      const balance=number(textAt(line,cols[4]-4,cols[5]-4));
      const counterparty=band.filter(item=>x(item)>=cols[5]-4).sort((a,b)=>y(b)-y(a)||x(a)-x(b)).map(s).filter(Boolean).join(' ').trim();
      const currency=currencyCodes[currencyText];
      const merchant=(counterparty.replace(/^(?:支付宝|抖音支付|财付通|微信支付)[-－—–]/,'')||summary).slice(0,100);
      if(!datePattern.test(date)||!currency||!Number.isFinite(amount)||!Number.isFinite(balance)||!merchant)
        throw Error(`工商银行 PDF 第 ${pageNumber} 页第 ${index+1} 笔存在无法识别的日期、金额、币种或交易内容，尚未导入`);
      rows.push({date,time,currency,amount:cents(amount)/100,balance:cents(balance)/100,merchant,summary,counterparty});
    }
    return rows;
  }

  async function parseIcbc(pages){
    if(!pages.length)throw Error('PDF 没有页面');
    const firstItems=pages[0].items.filter(item=>s(item));
    const hasTitle=firstItems.some(item=>s(item).includes('中国工商银行借记卡账户历史明细清单')||s(item).includes('中国工商银行个人账户历史明细'));
    if(!hasTitle)throw Error('第 1 页不是工商银行借记卡账户历史明细清单');
    const firstJoined=firstItems.map(s).join('\n');
    const cardLabel=firstItems.find(item=>/(?:借记卡号|卡号|账号)\s*[:：]/.test(s(item)));
    const cardLine=cardLabel?firstItems.filter(item=>Math.abs(y(item)-y(cardLabel))<2&&x(item)>=x(cardLabel)).sort((a,b)=>x(a)-x(b)).map(s).join(' '):firstJoined;
    const card=/(?:借记卡号|卡号|账号)\s*[:：]\s*([\d\s]{12,30})/.exec(cardLine)?.[1].replace(/\s/g,'');
    if(!card)throw Error('工商银行 PDF 无法识别银行卡号，未创建账户或导入交易');
    const allItems=pages.flatMap(page=>page.items.filter(item=>s(item)));
    const countLabel=allItems.find(item=>/(?:记录总数|交易笔数)\s*[:：]|共\s*\d*\s*(?:条|笔)/.test(s(item)));
    const countLine=countLabel?allItems.filter(item=>Math.abs(y(item)-y(countLabel))<2&&x(item)>=x(countLabel)-10).sort((a,b)=>x(a)-x(b)).map(s).join(' '):'';
    const countMatch=/(?:记录总数|交易笔数)\s*[:：]\s*(\d+)|共\s*(\d+)\s*(?:条|笔)/.exec(countLine);
    const declaredCount=countMatch?Number(countMatch[1]||countMatch[2]):NaN;
    if(!Number.isFinite(declaredCount))throw Error('工商银行 PDF 缺少声明交易笔数，无法核对完整性');
    const all=pages.flatMap((page,index)=>icbcPageRows(page,index+1));
    if(!all.length)throw Error('工商银行 PDF 中没有识别到交易记录');
    if(all.length!==declaredCount)throw Error(`工商银行 PDF 声明 ${declaredCount} 笔，实际识别 ${all.length} 笔，尚未导入`);
    const accounts=[],accountByCurrency=new Map();
    for(const currency of new Set(all.map(row=>row.currency))){
      const rows=all.filter(row=>row.currency===currency);
      const descending=rows.length>1?(rows[0].date>rows.at(-1).date||(rows[0].date===rows.at(-1).date&&cents(rows[0].balance-rows[0].amount)===cents(rows[1].balance))):true;
      for(let i=0;i<rows.length-1;i++){
        const continuous=descending
          ?cents(rows[i].balance-rows[i].amount)===cents(rows[i+1].balance)
          :cents(rows[i].balance+rows[i+1].amount)===cents(rows[i+1].balance);
        if(!continuous)throw Error(`工商银行 PDF 第 ${i+1} 笔与下一笔余额不连续，无法可靠计算期初余额，尚未导入`);
      }
      const earliest=descending?rows.at(-1):rows[0];
      const opening=cents(earliest.balance-earliest.amount)/100;
      const fingerprint=await digest(`icbc-card:${card}:${currency}`);
      const account={id:`icbc-account:${fingerprint}`,name:`工商银行 · 尾号${card.slice(-4)}`,currency,kind:'银行',cardNumber:card,openingBalance:opening,openingDate:earliest.date,hidden:false,
        bankOpening:{id:`icbc-opening:${fingerprint}:${earliest.date}`,date:earliest.date,balance:opening}};
      accounts.push(account);accountByCurrency.set(currency,account);
    }
    const occurrences=new Map(),rows=[];
    for(const row of all){
      const account=accountByCurrency.get(row.currency),canonical=JSON.stringify([account.id,row.date,row.time,row.amount,row.balance,row.merchant]);
      const occurrence=(occurrences.get(canonical)||0)+1;occurrences.set(canonical,occurrence);
      const id=`icbc-pdf:${await digest(canonical)}:${occurrence}`;
      rows.push([`${row.date} ${row.time}`,row.merchant,row.summary,row.counterparty,String(row.amount),row.currency,row.amount>0?'收入':row.amount<0?'支出':'余额调整',account.name,'工商银行',id,String(row.balance)]);
    }
    return {headers:HEADERS,rows,accounts,provider:'工商银行'};
  }

  async function read(buffer,pdfjs){
    let document;
    const bytes=buffer instanceof Uint8Array?new Uint8Array(buffer):new Uint8Array(buffer);
    // PDF.js transfers the byte array to its worker, detaching it in some
    // runtimes. Hash the original bytes before handing them to PDF.js.
    const key=await documentKey(bytes);
    try{document=await pdfjs.getDocument({data:bytes}).promise;}
    catch(error){throw Error(/password/i.test(String(error?.name)+' '+String(error?.message))?'PDF 已加密，请先解除打开密码后再导入':'无法读取 PDF；请确认它是带文字层的银行交易流水');}
    try{
      if(document.numPages>100)throw Error('PDF 超过 100 页，请拆分后导入');
      const pages=[];
      for(let n=1;n<=document.numPages;n++){
        const page=await document.getPage(n),items=await readPageItems(page),viewport=page.getViewport({scale:1});
        pages.push({width:viewport.width,height:viewport.height,items});
      }
      if(!pages.some(page=>page.items.some(item=>s(item))))throw Error('PDF 没有可读取的文字层；扫描件或图片账单请先使用带文字层的原始 PDF，暂不支持 OCR');
      const text=pages.map(page=>page.items.map(s).filter(Boolean).join('\n')).join('\n');
      if(text.includes('招商银行信用卡对账单')&&text.includes('CMB Credit Card Statement'))return await parseCmb(pages,key);
      if(text.includes('感谢您使用平安信用卡')||text.includes('人民币账户交易明细')&&text.includes('平安银行'))return await parsePingAn(pages,key);
      if(text.includes('中国银行交易流水明细清单'))return await parsePages(pages);
      if(text.includes('中国工商银行借记卡账户历史明细清单')||text.includes('中国工商银行个人账户历史明细'))return await parseIcbc(pages);
      if(text.includes('Transaction Statement of China Merchants Bank'))return await parseCmbDebit(pages);
      throw Error('暂不支持该 PDF 账单版式');
    }finally{await document.destroy();}
  }
  root.QingZhangBankPdf={read,parsePages,parseCmbDebit,verifyPosting,parseIcbc,readPageItems,parseCmb,parsePingAn,cmb:{parse:parseCmb},pingan:{parse:parsePingAn},documentKey};
})(typeof window==='undefined'?globalThis:window);
