/* Simplified Price List UI and multi-sheet Excel parser. */
(function(){
 'use strict';
 var pending=null,booted=false,$=function(id){return document.getElementById(id)};
 var esc=function(v){return String(v==null?'':v).replace(/[&<>"']/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]})};
 var money=function(v){var n=Number(v);return isFinite(n)?'₹'+Math.round(n).toLocaleString('en-IN'):'—'};
 var clean=function(v){return String(v==null?'':v).replace(/\u00a0/g,' ').replace(/\s+/g,' ').trim()};
 var norm=function(v){return clean(v).toLowerCase().replace(/[^a-z0-9]/g,'')};
 if(!document.getElementById('plStockDotStyles')){var st=document.createElement('style');st.id='plStockDotStyles';st.textContent='.pl-stock-dot{display:inline-block;width:8px;height:8px;border-radius:50%;background:#16a34a;margin-right:7px;vertical-align:middle;box-shadow:0 0 0 3px rgba(22,163,74,.12)}';document.head.appendChild(st)}
 var num=function(v){if(typeof v==='number'&&isFinite(v))return Math.round(v);var t=clean(v).replace(/[₹,\s]/g,'');if(!t||!/^[-+]?\d*\.?\d+$/.test(t))return null;var n=Number(t);return isFinite(n)?Math.round(n):null};
 function modelKey(value){
  var s=clean(value).toUpperCase().replace(/[^A-Z0-9]+/g,' ').trim();
  if(s.indexOf('XUV3XO EV')>=0||s.indexOf('XUV 3XO EV')>=0)return 'XUV 3XO EV';
  if(s.indexOf('X3XO')>=0||s.indexOf('XUV 3XO')>=0)return 'XUV 3XO';
  if(s.indexOf('XUV 7XO')>=0||s.indexOf('7XO')===0)return 'XUV 7XO';
  if(s.indexOf('SCORPIO N')>=0||s.indexOf('SCORPIO-N')>=0)return 'SCORPIO-N';
  if(s.indexOf('THAR ROXX')>=0)return 'THAR ROXX';
  if(s.indexOf('THAR OG')>=0||s==='NEW THAR')return 'NEW THAR';
  if(s.indexOf('BOLERO NEO PLUS')>=0||s.indexOf('NEO PLUS')>=0)return 'BOLERO NEO PLUS';
  if(s.indexOf('BOLERO NEO')>=0||s.indexOf('NEO ')===0)return 'BOLERO NEO';
  if(s.indexOf('SCORPIO CLASSIC')>=0||s.indexOf('SCORPIO CLIASSIC')>=0)return 'SCORPIO CLASSIC';
  if(s.indexOf('BOLERO')>=0)return 'BOLERO';
  if(s.indexOf('BE 6')>=0||s==='BE6')return 'BE 6';
  if(s.indexOf('XEV 9E')>=0||s==='XEV9E')return 'XEV 9E';
  if(s.indexOf('XEV 9S')>=0||s==='XEV9S')return 'XEV 9S';
  return s;
 }
 function variantKey(value){
  return clean(value).toUpperCase().replace(/\+/g,' PLUS ').replace(/\bBS[\s_.-]*6(?:\.?2)?\b/g,' ').replace(/\bREFRESH\b|\bNEW\b/g,' ').replace(/\bSPT\b/g,'SPORTEQ').replace(/\bLNCH\b/g,'LAUNCH').replace(/[^A-Z0-9]+/g,'');
 }
 function variantMatch(stockValue,priceValue){
  var rawA=clean(stockValue).toUpperCase(),rawB=clean(priceValue).toUpperCase();
  var critical=[/(?:^|[^A-Z0-9])(MT|AT)(?:$|[^A-Z0-9])/i,/(?:^|[^A-Z0-9])(2WD|4WD)(?:$|[^A-Z0-9])/i,/(?:^|[^A-Z0-9])([4679]\s*STR)(?:$|[^A-Z0-9])/i,/(?:^|[^A-Z0-9])(CNG|DSL|DIESEL|PETROL|GASOLINE|G|D|P)(?:$|[^A-Z0-9])/i];
  for(var i=0;i<critical.length;i++){var ma=rawA.match(critical[i]),mb=rawB.match(critical[i]);if(ma&&mb&&ma[1].replace(/\s/g,'')!==mb[1].replace(/\s/g,''))return false}
  var a=variantKey(rawA),b=variantKey(rawB);if(!a||!b)return true;if(a===b||a.indexOf(b)>=0||b.indexOf(a)>=0)return true;
  var aa=a.match(/[A-Z]+|[0-9]+/g)||[],bb=b.match(/[A-Z]+|[0-9]+/g)||[],common=aa.filter(function(x){return bb.indexOf(x)>=0});
  return common.length>=Math.min(2,Math.ceil(Math.min(aa.length,bb.length)*0.65));
 }
 function modelFromSheet(title,variant){
  var t=clean(title).toUpperCase(),v=clean(variant).toUpperCase();
  if(t.indexOf('BOLERO,')>=0||t.indexOf('BOLERO NEO')>=0&&t.indexOf('SCORPIO')>=0){
   if(v.indexOf('SCORPIO')>=0)return 'SCORPIO CLASSIC';
   if(v.indexOf('NEO+')===0||v.indexOf('NEO PLUS')===0)return 'BOLERO NEO PLUS';
   if(v.indexOf('NEO')===0)return 'BOLERO NEO';
   return 'BOLERO';
  }
  return modelKey(title);
 }
 function departmentFor(fileName,model,stockRows){
  var key=modelKey(model),found=(stockRows||[]).filter(function(r){return modelKey(r.model)===key&&r.department}),depts=Array.from(new Set(found.map(function(r){return r.department})));
  if(depts.length===1)return depts[0];
  var m=key.toUpperCase(),f=String(fileName||'').toUpperCase();
  if(/^(BE 6|XEV 9E|XEV 9S|XUV 3XO EV)$/.test(m)||/MEAL|ELECTRIC|EV PRICE/.test(f))return 'EV';
  if(/ALFA|TREO|ZOR|E-ALFA/.test(m))return 'LMM';
  if(/CAMPER|MAXX|SUPRO|VEERO|PICKUP/.test(m))return 'Commercial';
  return 'Personal';
 }
 function modelTitle(rows){
  var row=rows[4]||[];
  for(var i=0;i<row.length;i++){var t=clean(row[i]);if(/model\s*:/i.test(t)){var v=t.replace(/^.*?model\s*:/i,'').trim();if(v)return v;for(var j=i+1;j<row.length;j++)if(clean(row[j]))return clean(row[j])}}
  return '';
 }
 function effectiveDate(rows){
  for(var i=0;i<Math.min(7,rows.length);i++)for(var j=0;j<(rows[i]||[]).length;j++){
   var t=clean(rows[i][j]);if(/effective\s*from|w\.?e\.?f\.?/i.test(t)){var rest=t.replace(/.*?(effective\s*from|w\.?e\.?f\.?)\s*:?/i,'').trim();if(rest)return rest;for(var k=j+1;k<(rows[i]||[]).length;k++)if(clean(rows[i][k]))return clean(rows[i][k])}
  }return '';
 }
 function parseSheet(rows,fileName,sheetName,stockRows){
  var hi=-1,col=-1;
  for(var i=0;i<rows.length;i++){var row=rows[i]||[];for(var j=0;j<row.length;j++)if(clean(row[j]).toLowerCase()==='particulars'){hi=i;col=j;break}if(hi>=0)break}
  if(hi<0)return {items:[],warning:'No Particulars header'};
  var header=rows[hi]||[],variantRow=header.slice(),valid=variantRow.slice(col+1).filter(function(v){return !!clean(v)}).length,alt=rows[hi+1]||[],altCount=alt.slice(col+1,col+1+variantRow.length).filter(function(v){return !!clean(v)&&num(v)===null}).length;
  if(altCount>=Math.max(2,Math.ceil(valid*0.55)))variantRow=alt;
  var title=modelTitle(rows),eff=effectiveDate(rows),customer='';
  for(var r=0;r<Math.min(8,rows.length);r++)for(var c=0;c<(rows[r]||[]).length;c++)if(/customer\s*type/i.test(clean(rows[r][c])))customer=clean(rows[r][c+1]||'').replace(/^:/,'').trim();
  var byCol={},colourByCol={};
  for(var rr=hi+1;rr<rows.length;rr++){
   var dr=rows[rr]||[],label=clean(dr[col]);if(!label)continue;
   if(/\b(colou?r|shade|paint)\b/i.test(label)){for(var cx=col+1;cx<variantRow.length;cx++){var colourValue=clean(dr[cx]);if(colourValue&&!/^[-—]+$/.test(colourValue))colourByCol[cx]=colourValue;}continue;}
   var vals=[];
   for(var cc=col+1;cc<variantRow.length;cc++)vals.push(num(dr[cc]));
   if(vals.some(function(x){return x!==null}))vals.forEach(function(value,index){if(value===null)return;var abs=col+1+index;if(!byCol[abs])byCol[abs]=[];byCol[abs].push({label:label,value:value})});
  }
  var skippedColumns=0;
  for(var sc=col+1;sc<variantRow.length;sc++){if(!clean(variantRow[sc])&&rows.slice(hi+1).some(function(r){return num((r||[])[sc])!==null}))skippedColumns++;}
  var items=[];
  for(var vc=col+1;vc<variantRow.length;vc++){
   var variant=clean(variantRow[vc]);if(!variant)continue;var components=byCol[vc]||[];if(!components.length)continue;
   var ex=0,rto=0,tcs=0,insurance=0,total=0,other=0;
   components.forEach(function(p){var l=p.label.toLowerCase();if(/ex[\s-]*showroom/.test(l))ex=p.value;else if(!ex&&/vehicle\s*price/.test(l))ex=p.value;if(/\btcs\b/.test(l))tcs=p.value;if(/insurance/.test(l)&&!/zero dep/.test(l))insurance=p.value;if(/road tax|registration/.test(l))rto=p.value;if(/total\s*on[\s-]*road/.test(l))total=p.value;});
   components.forEach(function(p){var l=p.label.toLowerCase();if(!/ex[\s-]*showroom|vehicle\s*price|\btcs\b|insurance|road tax|registration|total\s*on[\s-]*road|discount|rebate|benefit|zero dep/.test(l))other+=Number(p.value)||0;});
   var vehicle=modelFromSheet(title,variant),department=departmentFor(fileName,vehicle,stockRows);
   items.push({department:department,vehicle:vehicle,variant:variant,colour:colourByCol[vc]||'',exShowroom:ex,rto:rto,other:other,onRoadTotal:total,tcs:tcs,insurance:insurance,components:components,sourceFile:fileName,sourceSheet:sheetName,effectiveDate:eff,customerType:customer,variantCode:(variant.match(/\b(NCH|C11|C7)\s*$/i)||[])[1]||''});
  }
  return {items:items,warning:items.length?'':'No price columns found',skippedColumns:skippedColumns};
 }
 function parseCommercialSheet(rows,fileName,sheetName){
  var headerIndex=-1,cols={};
  function headerKey(v){return clean(v).toLowerCase().replace(/[^a-z0-9]/g,'')}
  for(var r=0;r<rows.length;r++){
   var row=rows[r]||[],found={};
   for(var c=0;c<row.length;c++){
    var h=headerKey(row[c]);
    if(h==='model')found.model=c;
    else if(h==='exsr'||h==='exshowroom'||h==='exs')found.ex=c;
    else if(h==='rto')found.rto=c;
    else if(h.indexOf('ins0')===0)found.ins0=c;
    else if(h.indexOf('inswithdis')===0)found.insWithDis=c;
    else if(h==='exew'||h.indexOf('executiveweight')===0)found.exe=c;
    else if(h==='rsa')found.rsa=c;
    else if(h==='bmc')found.bmc=c;
    else if(h==='tcs')found.tcs=c;
    else if(h==='asse'||h.indexOf('accessor')===0)found.accessories=c;
    else if(h==='total')found.total=c;
    else if(h.indexOf('consumerscheme')===0)found.consumerScheme=c;
   }
   if(found.model!=null&&found.ex!=null&&found.total!=null){headerIndex=r;cols=found;break;}
  }
  if(headerIndex<0)return {items:[],warning:'CV header row not found (MODEL / EX S-R / TOTAL required)'};
  var labels={ex:'EX S-R',rto:'RTO',ins0:'INS 0% (ND+C+E)',insWithDis:'INS With Dis (ND+C+E)',exe:'EXE W',rsa:'RSA',bmc:'BMC',tcs:'TCS',accessories:'asse',total:'TOTAL',consumerScheme:'Consumer Scheme'};
  var items=[],skipped=0,calculated=0;
  function value(row,key){return cols[key]==null?null:num(row[cols[key]])}
  for(var rr=headerIndex+1;rr<rows.length;rr++){
   var row=rows[rr]||[],model=clean(row[cols.model]);
   if(!model)continue;
   var ex=value(row,'ex');
   if(ex===null||ex<=0){skipped++;continue;}
   var rto=value(row,'rto')||0,ins0=value(row,'ins0')||0,insWithDis=value(row,'insWithDis'),exe=value(row,'exe')||0,rsa=value(row,'rsa')||0,bmc=value(row,'bmc')||0,tcs=value(row,'tcs')||0,accessories=value(row,'accessories')||0,consumerScheme=value(row,'consumerScheme')||0,total=value(row,'total'),totalCalculatedFallback=false;
   if(total===null){total=ex+rto+ins0+exe+rsa+bmc+tcs+accessories;calculated++;totalCalculatedFallback=true;}
   var components=[];
   ['ex','rto','ins0','insWithDis','exe','rsa','bmc','tcs','accessories','total','consumerScheme'].forEach(function(key){
    var v=value(row,key);if(v!==null)components.push({label:labels[key],value:v});
   });
   items.push({department:'Commercial',vehicle:model,variant:'',colour:'',exShowroom:ex,rto:rto,other:exe+rsa+bmc+accessories,onRoadTotal:total,tcs:tcs,insurance:ins0,insuranceWithDiscount:insWithDis,consumerScheme:consumerScheme,components:components,sourceFile:fileName,sourceSheet:sheetName,sourceTitle:clean((rows[0]||[])[0]||''),commercialPriceList:true,totalCalculatedFallback:totalCalculatedFallback});
  }
  return {items:items,warning:items.length?'':'No valid Commercial model rows found',skippedRows:skipped,calculatedTotals:calculated};
 }
 async function parseFiles(files,department){
  if(!window.XLSX)throw new Error('Excel reader could not load. Reload the page with internet access and try again.');
  var all=[],warnings=[],sheets=0,fileObjects=[];
  for(var i=0;i<files.length;i++){
   var file=files[i],buf=await file.arrayBuffer(),wb=XLSX.read(buf,{type:'array',cellDates:true}),fileRows=0;
   if(department==='Commercial'&&!wb.SheetNames.some(function(n){return norm(n)==='cv'}))throw new Error('Commercial workbook must contain a worksheet named CV.');
   for(var s=0;s<wb.SheetNames.length;s++){
    var name=wb.SheetNames[s];if(department==='Commercial'&&norm(name)!=='cv')continue;
    var matrix=XLSX.utils.sheet_to_json(wb.Sheets[name],{header:1,defval:'',raw:false});
    var parsed=department==='Commercial'?parseCommercialSheet(matrix,file.name,name):parseSheet(matrix,file.name,name,[]);
    sheets++;
    if(parsed.items.length){parsed.items.forEach(function(x){x.department=department;});all=all.concat(parsed.items);fileRows+=parsed.items.length;}
    else warnings.push(file.name+' / '+name+': '+parsed.warning);
    if(parsed.skippedColumns)warnings.push(file.name+' / '+name+': '+parsed.skippedColumns+' numeric column(s) without a variant name were skipped');
    if(parsed.skippedRows)warnings.push(file.name+' / '+name+': '+parsed.skippedRows+' row(s) skipped because the model or ex-showroom price was missing');
    if(parsed.calculatedTotals)warnings.push(file.name+' / '+name+': '+parsed.calculatedTotals+' total(s) calculated because the workbook had no cached formula result');
   }
   if(!fileRows)throw new Error('No valid '+department+' price rows were found in '+file.name+'. Check the selected department file.');
   file.priceListDepartments=[department];fileObjects.push(file);
  }
  var seen=new Map(),uniqueRows=[],duplicates=[],duplicateConflicts=[];
  function priceSignature(row){var components=(row.components||[]).map(function(p){return [String(p.label||'').trim().toLowerCase(),Number(p.value||0)];}).sort(function(a,b){return a[0].localeCompare(b[0]);});return JSON.stringify([Number(row.exShowroom||0),Number(row.rto||0),Number(row.tcs||0),Number(row.insurance||0),Number(row.other||0),Number(row.onRoadTotal||0),components]);} all.forEach(function(x){var k=norm(x.department)+'|'+norm(x.vehicle)+'|'+norm(variantKey(x.variant))+'|'+norm(x.colour),prior=seen.get(k);if(prior){duplicates.push(x.vehicle+' / '+x.variant);if(priceSignature(prior)!==priceSignature(x)){duplicateConflicts.push({vehicle:x.vehicle,variant:x.variant,firstExShowroom:Number(prior.exShowroom||0),duplicateExShowroom:Number(x.exShowroom||0),firstRto:Number(prior.rto||0),duplicateRto:Number(x.rto||0),firstSheet:prior.sourceSheet,duplicateSheet:x.sourceSheet});}return;}seen.set(k,x);uniqueRows.push(x);});
  return {rows:uniqueRows,files:files.map(function(f){return f.name;}),fileObjects:fileObjects,sheets:sheets,warnings:warnings,duplicates:duplicates,duplicatesSkipped:duplicates.length,duplicateConflicts:duplicateConflicts,department:department};
 }
 function allowedDepartments(){
  var api=window.SVMBackend;
  if(api&&typeof api.allowedDepartments==='function')return api.allowedDepartments();
  var profile=api&&api.profile,all=['Personal','EV','Commercial','LMM'],role=String(profile&&profile.designation||'').trim().toLowerCase();
  if(profile&&(profile.is_super_admin||['super admin','admin','general manager'].indexOf(role)>=0))return all;
  var assigned=profile&&Array.isArray(profile.department_access)&&profile.department_access.length?profile.department_access:[profile&&profile.department].filter(Boolean);
  return all.filter(function(d){return assigned.some(function(x){return String(x).trim().toLowerCase()===d.toLowerCase()})});
 }
 function getRows(){var by=window.plData||{},out=[];Object.keys(by).forEach(function(k){(by[k]||[]).forEach(function(x){out.push(Object.assign({department:k},x))})});return out}
 function unique(a){return Array.from(new Set(a.filter(Boolean))).sort(function(x,y){return String(x).localeCompare(String(y))})}
 function fillSelect(el,values,placeholder,labelFn){if(!el)return;var cur=el.value,html='<option value="">'+esc(placeholder)+'</option>';values.forEach(function(v){html+='<option value="'+esc(v)+'">'+esc(labelFn?labelFn(v):v)+'</option>'});el.innerHTML=html;if(values.indexOf(cur)>=0)el.value=cur}
 function departmentRows(){
  var selected=$('plDepartmentFilter')?.value||'';
  return getRows().filter(function(r){return !selected||String(r.department||'').toLowerCase()===selected.toLowerCase()});
 }
 function populateFilters(){
  var departments=allowedDepartments(),dept=$('plDepartmentFilter')?.value||'',rows=departmentRows(),model=$('plStockVehicle')?.value||'',models=unique(rows.map(function(r){return clean(r.vehicle)}));
  fillSelect($('plDepartmentFilter'),departments,'All permitted departments',function(v){return ({Personal:'Personal Vehicle',EV:'Electric Vehicle',Commercial:'Commercial Vehicle',LMM:'LMM Vehicles'})[v]||v});
  if(dept&&departments.indexOf(dept)>=0)$('plDepartmentFilter').value=dept;
  rows=departmentRows();models=unique(rows.map(function(r){return clean(r.vehicle)}));
  fillSelect($('plStockVehicle'),models,'All vehicles');if(model&&models.indexOf(model)>=0)$('plStockVehicle').value=model;
 }
 function stockFilterChanged(which){if(which==='department'&&$('plStockVehicle'))$('plStockVehicle').value='';populateFilters();render()}
 function resetFilters(){['plDepartmentFilter','plStockVehicle','plSearch'].forEach(function(id){if($(id))$(id).value=''});populateFilters();render()}
 function setupBreakupPopover(){
  var body=$('plRows');if(!body||body.dataset.breakupPopoverBound==='1')return;
  body.dataset.breakupPopoverBound='1';
  body.addEventListener('click',function(event){
   var summary=event.target.closest('.pl-breakup summary');if(!summary)return;
   event.preventDefault();
   var details=summary.closest('.pl-breakup'),opening=!details.open;
   body.querySelectorAll('.pl-breakup[open]').forEach(function(el){el.open=false;var old=el.querySelector('.pl-breakup-content');if(old)old.style.cssText=''});
   if(!opening)return;
   details.open=true;
   var panel=details.querySelector('.pl-breakup-content');if(!panel)return;
   var rect=summary.getBoundingClientRect(),width=Math.min(360,window.innerWidth-24),left=Math.max(12,Math.min(rect.left,window.innerWidth-width-12));
   var maxHeight=Math.min(420,window.innerHeight-24),top=rect.bottom+7;
   if(top+maxHeight>window.innerHeight-12&&rect.top>maxHeight+12)top=Math.max(12,rect.top-maxHeight-7);
   panel.style.cssText='position:fixed!important;left:'+left+'px!important;right:auto!important;top:'+top+'px!important;width:'+width+'px!important;max-width:calc(100vw - 24px)!important;max-height:'+maxHeight+'px!important;overflow:auto!important;z-index:100000!important;display:block!important;box-sizing:border-box!important';
  });
  document.addEventListener('click',function(event){
   if(event.target.closest('.pl-breakup'))return;
   body.querySelectorAll('.pl-breakup[open]').forEach(function(el){el.open=false;var panel=el.querySelector('.pl-breakup-content');if(panel)panel.style.cssText=''});
  });
  window.addEventListener('resize',function(){body.querySelectorAll('.pl-breakup[open]').forEach(function(el){el.open=false;var panel=el.querySelector('.pl-breakup-content');if(panel)panel.style.cssText=''})});
  window.addEventListener('scroll',function(){body.querySelectorAll('.pl-breakup[open]').forEach(function(el){el.open=false;var panel=el.querySelector('.pl-breakup-content');if(panel)panel.style.cssText=''})},true);
 }
 function breakup(item){
  var parts=(item.other_data||item).components||[];if(!parts.length)return '<span class="muted">—</span>';
  return '<details class="pl-breakup"><summary>View breakup</summary><div class="pl-breakup-content">'+parts.map(function(p){return '<div class="pl-breakup-row"><span>'+esc(p.label)+'</span><b>'+money(p.value)+'</b></div>'}).join('')+'</div></details>';
 }
 function render(){
  populateFilters();var rows=departmentRows(),model=$('plStockVehicle')?.value||'',q=clean($('plSearch')?.value).toLowerCase(),out=rows;
  if(model)out=out.filter(function(x){return modelKey(x.vehicle)===modelKey(model)});if(q)out=out.filter(function(x){var text=[x.vehicle,x.variant,x.colour,x.source_file,x.sourceFile,x.sourceSheet].join(' ').toLowerCase();return text.indexOf(q)>=0});
  out.sort(function(a,b){return String(a.vehicle).localeCompare(String(b.vehicle))||String(a.variant).localeCompare(String(b.variant))});
  var body=$('plRows');if(body){setupBreakupPopover();body.innerHTML=out.length?out.map(function(x){
   var d=x.other_data||x,ex=Number(x.exShowroom!=null?x.exShowroom:x.ex_showroom||d.exShowroom||0),rto=Number(x.rto||d.rto||0),total=Number(d.onRoadTotal||d.totalOnRoad||0),other=Number(d.other||0);
   if(!other&&Array.isArray(d.components))other=d.components.reduce(function(sum,p){var l=String(p.label||'').toLowerCase();return /ex[\s-]*showroom|vehicle\s*price|\btcs\b|insurance|road tax|registration|total\s*on[\s-]*road|discount|rebate|benefit|zero dep/.test(l)?sum:sum+(Number(p.value)||0)},0);
   if(!total)total=ex+Number(d.tcs||0)+Number(d.insurance||0)+rto+other;
   return '<tr><td><b>'+esc(x.vehicle)+'</b></td><td>'+esc(x.variant)+'</td><td>'+esc(x.colour||d.colour||'—')+'</td><td>'+money(ex)+'</td><td>'+money(d.tcs||0)+'</td><td>'+money(d.insurance||0)+'</td><td>'+money(rto)+'</td><td>'+money(other)+'</td><td><b>'+money(total)+'</b></td><td>'+breakup(x)+'</td></tr>';
  }).join(''):'<tr><td colspan="10" class="empty">'+(rows.length?'No uploaded price list matches these filters. Try another model or use direct search.':'No price lists have been uploaded yet. Use Upload Price Lists to add the Excel files.')+'</td></tr>';}
  if($('plResultsSummary'))$('plResultsSummary').textContent=out.length+' variant price(s)'+(rows.length?' · '+rows.length+' total uploaded':'');
  try{plData=window.plData||{}}catch(e){}
 }
 function status(msg,error){var el=$('plInlineStatus');if(el){el.textContent=msg||'';el.className='pl-inline-status'+(error?' error':'')}}
 async function refresh(){
  status('Refreshing price lists…');var api=window.SVMBackend;if(!api){status('Secure backend is still starting. Try Refresh again in a moment.',true);return}
  await api.loadPriceLists(true);render();status('Price list is up to date.');
 }
 function showPreview(rows){var body=$('plPreviewRows');body.innerHTML=rows.slice(0,60).map(function(x){return '<tr><td>'+esc(x.sourceFile+' / '+x.sourceSheet)+'</td><td>'+esc(x.vehicle)+'</td><td>'+esc(x.variant)+'</td><td>'+esc(x.department)+'</td><td>'+money(x.exShowroom)+'</td><td>'+money(x.onRoadTotal)+'</td></tr>'}).join('')+(rows.length>60?'<tr><td colspan="6" class="muted">Showing first 60 of '+rows.length+' variants. All detected variants will be saved.</td></tr>':'')}
 async function previewDepartment(department,input){
  var file=input&&input.files&&input.files[0];
  if(!file){status('Select an Excel file for '+department+'.',true);return;}
  if(!/\.(xlsx|xls)$/i.test(file.name)){status('Only Excel .xlsx or .xls workbooks are supported.',true);input.value='';return;}
  var api=window.SVMBackend,btn=$('plUploadButton');
  if(!api||!api.has('price_list_management','create')){status('You do not have permission to upload price lists.',true);input.value='';return;}
  if(allowedDepartments().indexOf(department)<0){status('You do not have access to the '+department+' department.',true);input.value='';return;}
  if(btn){btn.disabled=true;btn.textContent='Reading Excel…';}
  try{
   pending=await parseFiles([file],department);
   if(!pending.rows.length)throw new Error('No price rows were detected. Check the workbook layout.');
   $('plUploadPreview').style.display='';
   $('plPreviewSummary').textContent=pending.rows.length+' '+department+' price row(s) detected from '+file.name+'.';
   $('plPreviewWarnings').textContent=(pending.warnings.length?pending.warnings.join(' · ')+' ':'')+(pending.duplicates.length?pending.duplicates.length+' repeated variant row(s) detected. ':'')+(pending.duplicateConflicts&&pending.duplicateConflicts.length?'BLOCKED: '+pending.duplicateConflicts.length+' duplicate variant(s) have conflicting prices. Correct the Excel file before publishing. ':'')+'Department is fixed to '+department+'. Preview only — database has not been changed.';
   showPreview(pending.rows);
   if($('plDepartmentUploadPanel'))$('plDepartmentUploadPanel').style.display='none';
   status(department+' upload preview ready. Review the rows before publishing.');
  }catch(e){pending=null;$('plUploadPreview').style.display='none';if(input)input.value='';status(e.message||String(e),true);}
  finally{if(btn){btn.disabled=false;btn.textContent='＋  Upload Price List';}}
 }
 async function publish(){
  if(!pending){status('Preview Excel files before saving.',true);return}if(pending.duplicateConflicts&&pending.duplicateConflicts.length){status('Publishing blocked: '+pending.duplicateConflicts.length+' duplicate variant(s) have different prices. Correct the Excel file and upload again.',true);return}var api=window.SVMBackend,btn=$('plPublishButton');
  if(!api||!api.publishPriceList){status('Secure backend is not ready. Refresh and try again.',true);return}
  if(!api.has('price_list_management','create')){status('You do not have permission to upload price lists.',true);return}
  var groups={};pending.rows.forEach(function(x){(groups[x.department]||(groups[x.department]=[])).push(x)});if(btn){btn.disabled=true;btn.textContent='Saving…'}
  try{var uploadedDepartment=pending.department;var report=await api.publishPriceList(groups,pending.files.join('; '),pending.fileObjects,pending.duplicatesSkipped||0);pending=null;$('plUploadPreview').style.display='none';var usedInput=$('plDeptFile'+uploadedDepartment);if(usedInput)usedInput.value='';await refresh();var summary='Added '+report.added+' · Updated '+report.updated+' · Skipped '+report.skipped+' duplicate(s)';if($('plUploadReport')){$('plUploadReport').style.display='block';$('plUploadReport').textContent=summary+' · Current published total '+report.total+' variants.';}status(report.added+report.updated?'Price list updated. '+summary+'.':'No new entries found. '+summary+'.');}
  catch(e){status(e.message||String(e),true)}finally{if(btn){btn.disabled=false;btn.textContent='＋  Upload Price List'}}
 }
 function mountDepartmentUploadControls(){
  var page=$('view-price-list'),head=page&&page.querySelector('.page-head'),button=$('plUploadButton');
  if(!page||!head||!button||$('plDepartmentUploadPanel'))return;
  var departmentHeader=page.querySelector('.pl-preview-table thead th:nth-child(4)');if(departmentHeader)departmentHeader.textContent='Department';
  button.textContent='＋  Upload Price List';
  button.onclick=function(){var panel=$('plDepartmentUploadPanel');if(panel)panel.style.display=panel.style.display==='none'?'':'none';};
  var panel=document.createElement('div');panel.id='plDepartmentUploadPanel';panel.className='card';
  panel.style.cssText='display:none;margin:0 0 16px;padding:16px 18px;';
  panel.innerHTML='<div style="font-weight:750;margin-bottom:4px">Upload by Department</div><div class="card-desc" style="margin-bottom:14px">Choose the matching department. Each file will be validated and saved only to that department.</div><div id="plDepartmentUploadGrid" style="display:grid;grid-template-columns:repeat(auto-fit,minmax(190px,1fr));gap:10px">'+
   ['Personal','EV','Commercial','LMM'].map(function(dept){var label=({Personal:'Personal Vehicle',EV:'Electric Vehicle',Commercial:'Commercial Vehicle',LMM:'LMM Vehicles'})[dept];return '<div class="pl-dept-upload-card" style="border:1px solid var(--line);border-radius:10px;padding:12px;display:flex;align-items:center;justify-content:space-between;gap:8px"><div><div style="font-weight:700;font-size:13px">'+label+'</div><div style="font-size:11px;color:var(--muted);margin-top:3px">Excel .xlsx / .xls</div></div><button class="btn primary" type="button" data-pl-upload-dept="'+dept+'">Choose File</button><input id="plDeptFile'+dept+'" type="file" accept=".xlsx,.xls" hidden></div>';}).join('')+
   '</div>';
  head.insertAdjacentElement('afterend',panel);
  panel.querySelectorAll('[data-pl-upload-dept]').forEach(function(btn){btn.addEventListener('click',function(){var dept=btn.getAttribute('data-pl-upload-dept');$('plDeptFile'+dept).click();});});
  ['Personal','EV','Commercial','LMM'].forEach(function(dept){$('plDeptFile'+dept).addEventListener('change',function(){previewDepartment(dept,this);});});
  var api=window.SVMBackend,canCreate=api&&api.has('price_list_management','create'),allowed=allowedDepartments();
  panel.querySelectorAll('[data-pl-upload-dept]').forEach(function(btn){var dept=btn.getAttribute('data-pl-upload-dept');if(!canCreate||allowed.indexOf(dept)<0)btn.closest('.pl-dept-upload-card').style.display='none';});
  if(!canCreate)button.style.display='none';
 }
 function cancelPreview(){
  pending=null;
  if($('plUploadPreview'))$('plUploadPreview').style.display='none';
  ['Personal','EV','Commercial','LMM'].forEach(function(dept){var input=$('plDeptFile'+dept);if(input)input.value='';});
  status('Upload preview cancelled.');
 }
 function setup(){
  if(booted)return;booted=true;mountDepartmentUploadControls();
  if($('plUploadButton')&&window.SVMBackend&&!window.SVMBackend.has('price_list_management','create'))$('plUploadButton').style.display='none';
  // Keep startup light; Price List data loads when its workspace or quotation lookup needs it.
  render();
 }
 window.plStockFilterChanged=stockFilterChanged;window.plResetFilters=resetFilters;window.plRender=render;window.plRefresh=refresh;window.plPreview=function(){var panel=$('plDepartmentUploadPanel');if(panel)panel.style.display='';};window.plPublish=publish;window.plCancelPreview=cancelPreview;
 window.addEventListener('svm:ready',setup);
 if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',function(){if(window.SVMBackend)setup()},{once:true});else if(window.SVMBackend)setup();
})();

/* Access-control refresh + immutable Super Admin UI override. */
(function(){
 'use strict';
 var channel=null, watchedUser='';
 function applySuperAdminAccess(){
  var api=window.SVMBackend,profile=api&&api.profile;
  if(!profile||!profile.is_super_admin)return;
  document.querySelectorAll('.sidebar [data-page], .sidebar [data-group], .sidebar .nav-section, [data-page]').forEach(function(el){
   if(el.dataset.page==='password')return;
   el.style.display='';
  });
  document.querySelectorAll('.quick[data-go]').forEach(function(el){el.style.display=''});
 }
 function watchOwnAccess(){
  var api=window.SVMBackend;
  if(!api||!api.client||!api.user)return;
  var uid=api.user.id;
  if(!uid||uid===watchedUser)return;
  watchedUser=uid;
  try{
   var client=api.client();
   channel=client.channel('employee-access-refresh-'+uid)
    .on('postgres_changes',{event:'UPDATE',schema:'public',table:'profiles',filter:'user_id=eq.'+uid},function(payload){
     if(payload.new&&payload.new.user_id===uid)window.location.reload();
    })
    .subscribe();
  }catch(err){console.warn('Employee access live refresh could not start:',err);}
 }
 function ready(){applySuperAdminAccess();watchOwnAccess();}
 window.addEventListener('svm:ready',ready);
 if(window.SVMBackend)ready();
})();
