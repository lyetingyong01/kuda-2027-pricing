// Use the same rendered table cells as the customer page, including its currency and rounding.
const get = id => document.getElementById(id);
const W = 1200, H = 1697;
const ink = '#12294e', blue = '#113f87', muted = '#465d79';
function draw(currency, rate, version, pdf) {
  const sheets = [];
  let ctx, y;
  function page() {
    const canvas = document.createElement('canvas');
    canvas.width = W;
    canvas.height = H;
    ctx = canvas.getContext('2d');
    sheets.push(canvas);
    rect(0,0,W,H,'white');
    rect(0,0,W,94,blue);
    text('KUDA  快马海外仓',56,48,34,'white',700);
    text('yongwarehouse.com',W-56,48,26,'white',500,true);
    text('价格版本 '+version+'   ·   '+new Date().toLocaleDateString('zh-CN',{timeZone:'Asia/Kuala_Lumpur'}),56,H-43,21,muted);
    text(currency+'    /    '+sheets.length,W-56,H-43,21,muted,600,true);
    y=122;
  }
  function rect(x,t,w,h,c){ ctx.fillStyle=c;ctx.fillRect(x,t,w,h); }
  function font(size,b){ctx.font=b+' '+size+'px Arial, "PingFang SC", "Microsoft YaHei", "Noto Sans CJK SC", sans-serif';}
  function text(s,x,t,size,color=ink,b=500,right=false,max=W-112){
    font(size,b);ctx.fillStyle=color;ctx.textAlign=right?'right':'left';ctx.textBaseline='middle';
    ctx.fillText(s,x,t,max);
  }
  function room(h){if(y+h>H-82) page();}
  function lines(s,size=22,b=400,color=muted){
    const h=size+10;
    for(const para of s.split('\n')){
      font(size,b);
      let line='';
      for(const ch of para){
        if(ctx.measureText(line+ch).width>W-114){
          room(h);text(line,56,y+h/2,size,color,b);y+=h;line='';font(size,b);
        }
        line+=ch;
      }
      room(h);text(line,56,y+h/2,size,color,b);y+=h;
    }
  }
  page();
  lines(get('page-title').textContent,40,700,ink);
  lines(currency==='MYR'?'马来西亚备货仓 · 电商一件代发    /    马币 MYR':'人民币参考价   ·   1 MYR = '+rate+' CNY   ·   按马币结算',23);
  if(!get('announcement').hidden) lines(get('announcement').textContent,22,500,blue);
  const units=[currency+' / 包裹',currency+' / CBM / 天',currency+' / 件'];
  document.querySelectorAll('#prices table').forEach((table,i)=>{
    const note=table.closest('section').querySelector('.note p');
    room(71+table.rows.length*39+(i===0?26:0)+(note?80:0));
    y+=16;
    text(table.closest('section').querySelector('h2').textContent,56,y+24,29,blue,700);
    text(units[i],W-56,y+24,22,muted,500,true);
    y+=55;
    Array.from(table.rows).forEach((row,j)=>{
      const h=!i&&!j?69:39;
      rect(56,y,W-112,h,!j?'#e4eefc':j%2?'#f7f9fc':'white');
      Array.from(row.cells).forEach((cell,k)=>{
        const small=cell.querySelector('small');
        const value=cell.textContent.replace(small?.textContent||'','').trim();
        const x=k===0?76:!i?W-76-(3-k)*241:W-76;
        text(value,x,y+h/2-(small?12:0),23,j?ink:blue,j?500:700,!!k,i?630:k?225:324);
        if(small)text(small.textContent,x,y+51,19,muted,400,true,229);
      });
      y+=h;
    });
    if(note){y+=6;lines(note.innerText,20);}
  });
  y+=16;room(78);
  lines('计费说明',26,700,blue);
  for(const li of get('notes').children)lines('· '+li.textContent,21);
  if(pdf)return makePDF(sheets);
  const result=document.createElement('canvas');
  const scale=Math.min(1,Math.sqrt(14000000/(W*H*sheets.length)),15000/(H*sheets.length));
  result.width=Math.floor(W*scale);result.height=Math.floor(H*scale)*sheets.length;
  const h=result.height/sheets.length;
  sheets.forEach((sheet,i)=>result.getContext('2d').drawImage(sheet,0,h*i,result.width,h));
  return result.toDataURL('image/png');
}

// PDF pages embed full-resolution JPEGs so Chinese glyphs look identical without external fonts.
function makePDF(sheets){
  const chunks=[], offsets=[0];
  let length=0;
  const put=s=>{
    const bytes=typeof s==='string'?new TextEncoder().encode(s):s;
    chunks.push(bytes);length+=bytes.length;
  };
  function object(id,body,stream){
    offsets[id]=length;
    put(id+' 0 obj\n<< '+body+(stream?' /Length '+stream.length:'')+' >>\n');
    if(stream){put('stream\n');put(stream);put('\nendstream\n');}
    put('endobj\n');
  }
  put('%PDF-1.4\n');
  object(1,'/Type /Catalog /Pages 2 0 R');
  object(2,'/Type /Pages /Count '+sheets.length+' /Kids ['+sheets.map((_,i)=>(3+i*3)+' 0 R').join(' ')+']');
  sheets.forEach((sheet,i)=>{
    const n=3+i*3;
    object(n,'/Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /XObject << /Im '+(n+1)+' 0 R >> >> /Contents '+(n+2)+' 0 R');
    const bytes=atob(sheet.toDataURL('image/jpeg',.96).split(',')[1]);
    object(n+1,'/Type /XObject /Subtype /Image /Width '+W+' /Height '+H+' /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode',Uint8Array.from(bytes,c=>c.charCodeAt(0)));
    object(n+2,'',new TextEncoder().encode('q 595 0 0 842 0 0 cm /Im Do Q'));
  });
  const pos=length;
  put('xref\n0 '+offsets.length+'\n0000000000 65535 f \n');
  for(const offset of offsets.slice(1))put(String(offset).padStart(10,'0')+' 00000 n \n');
  put('trailer\n<< /Size '+offsets.length+' /Root 1 0 R >>\nstartxref\n'+pos+'\n%%EOF');
  return URL.createObjectURL(new Blob(chunks,{type:'application/pdf'}));
}
export function saveSheet(format,currency,rate,version){
  const a=document.createElement('a');
  a.href=draw(currency,rate,version,format==='pdf');
  if(a.href==='data:,') throw Error();
  a.download='KUDA-'+get('page-title').textContent+'-'+currency+'.'+format;
  document.body.append(a);a.click();a.remove();
  if(format==='pdf')setTimeout(()=>URL.revokeObjectURL(a.href),60000);
}
