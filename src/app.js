import {DEFAULTS,normalizeOptions,drawWatermark,validateDimensions,MAX_FILE_BYTES,MAX_TOTAL_BYTES,MAX_ITEMS,filenameFor,mimeExtension,clamp} from './engine.js';
import {encodeZip} from './zip.js';


// A language change must never reload a file or replace user-entered content.
const localeKey = 'freekit.language';
let en = !/^zh\b/i.test(navigator.language);
try {
  const preference = localStorage.getItem(localeKey);
  if (['en','zh'].includes(preference)) en = preference === 'en';
} catch { /* private browsing */ }
const tx = (zh, english) => en ? english : zh;
function localize() {
  document.documentElement.lang = tx('zh-CN','en');
  const button = document.getElementById('language');
  button.textContent = tx('English','中文');
  button.lang = tx('en','zh-CN');
  const fields = {en:null,'en-label':'aria-label','en-title':'title','en-placeholder':'placeholder','en-content':'content','en-alt':'alt'};
  for (const [key,attr] of Object.entries(fields)) {
    for (const element of document.querySelectorAll('[data-'+key+']')) {
      const saved = 'data-original-'+key;
      if (!element.hasAttribute(saved)) element.setAttribute(saved, attr ? element.getAttribute(attr) : element.textContent);
      const value = tx(element.getAttribute(saved),element.getAttribute('data-'+key));
      if (attr) element.setAttribute(attr,value);
      else element.textContent=value;
    }
  }
  const feedback=document.querySelector('[data-copy-feedback]');
  feedback.textContent='';
}
document.getElementById('language').addEventListener('click',()=>{
  en = !en;
  try { localStorage.setItem(localeKey, tx('zh','en')); } catch {}
  localize();
  document.dispatchEvent(new Event('languagechanged'));
});
localize();

async function copyPublicText(value) {
  try {
    if (navigator.clipboard?.writeText && window.isSecureContext) {
      await navigator.clipboard.writeText(value);
      return true;
    }
    const field = document.createElement('textarea');
    field.className='temporary-copy';
    field.readOnly=true;
    field.value=value;
    const active=document.activeElement;
    document.body.append(field);
    field.select();
    try { return document.execCommand('copy'); }
    finally { field.remove(); active?.focus({preventScroll:true}); }
  } catch { return false; }
}
document.querySelector('[data-copy-wechat]').addEventListener('click',async()=>{
  const success = await copyPublicText('AIPMAndy');
  document.querySelector('[data-copy-feedback]').textContent=success
    ? tx('已复制微信号 AIPMAndy','Copied WeChat ID AIPMAndy')
    : tx('复制未成功，请长按或选中 AIPMAndy 手动复制。','Select or press and hold AIPMAndy to copy it manually.');
});
const shareButton=document.getElementById('shareTool');
if (shareButton) {
  let timer;
  const feedback = document.createElement('span');
  feedback.className='share-feedback';
  feedback.setAttribute('role','status');
  document.body.append(feedback);
  shareButton.addEventListener('click',async()=>{
    const url=document.querySelector('link[rel=canonical]').href;
    const success=await copyPublicText(url);
    feedback.textContent=success ? tx('已复制工具网址，未包含图片。','Tool link copied. No images included.') : tx('请手动复制 ','Copy manually ')+url;
    clearTimeout(timer);
    timer=setTimeout(()=>feedback.textContent='',success?2800:12000);
  });
}

const $ = (id) => document.getElementById(id);
const state = { files: [], selected: -1, selectedImage: null, logo: null, options: {...DEFAULTS}, revision: 0, busy: false, lastToastTimer: null, renderQueued: false };
const canShareFiles = typeof navigator.share === 'function' && typeof navigator.canShare === 'function';
const input = $('fileInput'), logoInput = $('logoInput'), preview = $('previewCanvas'), pctx = preview.getContext('2d',{alpha:true});

function toast(message) {
  const node=$('toast');node.textContent=message;node.hidden=false;
  clearTimeout(state.lastToastTimer);
  state.lastToastTimer=setTimeout(()=>{node.hidden=true},4400);
}
const SETTINGS_KEY = 'freewatermark-settings-v2';
function saveSettings(){try{localStorage.setItem(SETTINGS_KEY,JSON.stringify(state.options))}catch{}}
function loadSettings(){
  try{
    const current = localStorage.getItem(SETTINGS_KEY);
    if (current) { state.options=normalizeOptions(JSON.parse(current)); return; }
    const legacy = localStorage.getItem('freewatermark-settings-v1');
    if (!legacy) return;
    const saved = JSON.parse(legacy);
    // Refresh old *default* visual values once, while keeping custom choices.
    if (saved.mode === 'tile') {
      if (saved.opacity === 24) saved.opacity = DEFAULTS.opacity;
      if (saved.size === 4.5) saved.size = DEFAULTS.size;
      if (saved.density === 2) saved.density = DEFAULTS.density;
      if (saved.angle === -24) saved.angle = DEFAULTS.angle;
    }
    state.options = normalizeOptions(saved);
    saveSettings();
  }catch{ /* Broken or unavailable storage falls back to clean defaults. */ }
}
function updateButtons(){
  const available=state.selectedImage!==null&&!state.busy&&!!(state.options.text||state.logo);
  $('mobileBar').hidden=!state.selectedImage;
  $('emptyDemoBtn').hidden=!!state.files.length;
  $('watermarkText').disabled=!!state.logo;
  $('editSign').hidden=!!state.logo;
  $('presets').hidden=!!state.logo;
  $('compare').disabled=!(state.options.text||state.logo);
  for(const id of ['downloadBtn','shareBtn','mobileExportBtn'])$(id).disabled=!available;
  $('batchBtn').hidden=state.files.length<2;
  $('batchBtn').disabled=!available;
  $('mobileFileCount').textContent=!state.options.text&&!state.logo
    ?tx('请填写文字或添加 Logo','Add text or a logo')
    :state.files.length?tx(`已选 ${state.files.length} 张 · ${state.logo?'Logo':state.options.text}`,`Selected ${state.files.length} · ${state.logo?'Logo':state.options.text}`):tx('选择截图开始','Choose images');
  $('downloadBtn').textContent=state.busy?tx('正在生成…','Rendering…'):tx('下载图片','Download');
  $('batchBtn').textContent=state.busy?tx('正在打包…','Packing…'):tx(`批量打包 ZIP（${state.files.length} 张）`,`Download ZIP (${state.files.length})`);
}
function setBusy(flag){state.busy=flag;updateButtons();}
function updateSettingsUI(){
  if(document.activeElement!==$('watermarkText'))$('watermarkText').value=state.options.text;
  for(const id of ['opacity','size','density','angle'])$(id).value=state.options[id];
  $('opacityValue').textContent=state.options.opacity+'%';
  $('sizeValue').textContent=state.options.size+'%';
  $('densityValue').textContent=['',tx('疏朗','Airy'),tx('标准','Normal'),tx('紧凑','Close'),tx('密集','Dense')][state.options.density];
  $('angleValue').textContent=state.options.angle+'°';
  for(const b of document.querySelectorAll('[data-preset]')){let selected=b.dataset.preset===state.options.text;
    if(b.dataset.preset==='custom')selected=!['星觉科技','安迪星觉','AI 酋长 Andy'].includes(state.options.text);
    b.classList.toggle('active',selected);b.setAttribute('aria-pressed',String(selected));
  }
  for(const b of document.querySelectorAll('[data-mode]')){const selected=b.dataset.mode===state.options.mode;b.classList.toggle('active',selected);b.setAttribute('aria-pressed',String(selected))}
  const labels={'#111827':tx('深色','Ink'),'#ffffff':tx('白色','White'),'#5c62e8':tx('蓝紫色','Indigo')};
  $('colorValue').textContent=labels[state.options.color]||tx('自定义','Custom');
  for(const b of document.querySelectorAll('[data-color]')){const selected=b.dataset.color===state.options.color;b.classList.toggle('active',selected);b.setAttribute('aria-pressed',String(selected))}
  $('densityRow').hidden=state.options.mode!=='tile';
  $('angleRow').hidden=state.options.mode==='footer'||state.options.mode==='corner';
  $('dragHint').hidden=state.options.mode!=='manual';
  preview.classList.toggle('drag-enabled',state.options.mode==='manual');
  updateButtons();
}
function updateSettings(patch){showResult();state.options=normalizeOptions({...state.options,...patch});saveSettings();updateSettingsUI();requestRender()}
function requestRender(){if(state.renderQueued)return;state.renderQueued=true;requestAnimationFrame(()=>{state.renderQueued=false;renderPreview()})}
function renderPreview(){
  const img=state.selectedImage||sample;
  const naturalWidth=img.naturalWidth||img.width,naturalHeight=img.naturalHeight||img.height;
  const maxEdge=1150,ratio=Math.min(1,maxEdge/Math.max(naturalWidth,naturalHeight));
  const w=Math.max(1,Math.round(naturalWidth*ratio)),h=Math.max(1,Math.round(naturalHeight*ratio));
  if(preview.width!==w||preview.height!==h){preview.width=w;preview.height=h}
  pctx.clearRect(0,0,w,h);pctx.drawImage(img,0,0,w,h);
  if($('compare').getAttribute('aria-pressed')!=='true')drawWatermark(pctx,w,h,state.options,state.logo);
}
function supportedImage(file){const ok=/\.(png|jpe?g|webp|heic|heif|avif)$/i.test(file.name);return (file.type.startsWith('image/')&&file.type!=='image/svg+xml')||(!file.type&&ok)}
function decodeImage(file){
  if(file===sampleEntry)return Promise.resolve(sample);
  return new Promise((resolve,reject)=>{
  const url=URL.createObjectURL(file),img=new Image();let done=false;
  const finish=(err)=>{if(done)return;done=true;URL.revokeObjectURL(url);if(err)reject(err);else resolve(img)};
  img.onload=()=>finish(null);
  img.onerror=()=>finish(new Error(tx(`无法读取「${file.name}」。当前浏览器可能不支持此图片格式，请先转换成 PNG 或 JPG。`,`Cannot open ${file.name}. Convert it to PNG or JPG first.`)));
  img.src=url;
});}
async function readImage(file){
  const img=await decodeImage(file);
  const err=validateDimensions(img.naturalWidth||img.width,img.naturalHeight||img.height);
  if(err)throw Error(tx(err,'Resize to 32 MP or less, with no side over 8,500 px.'));
  return img;
}
function updateFileUI(){
  $('fileRow').hidden=state.files.length===0;
  $('fileCount').textContent=tx(`已选择 ${state.files.length} 张`,`${state.files.length} selected`);
  const wrap=$('fileChips');
  const keepFocus=wrap.contains(document.activeElement);
  wrap.replaceChildren();
  for(let i=0;i<state.files.length;i++){
    const f=state.files[i],button=document.createElement('button');button.type='button';button.className='file-chip'+(state.selected===i?' active':'');button.setAttribute('aria-pressed',String(i===state.selected));button.setAttribute('aria-label',tx(`查看第 ${i+1} 张图片：${f.name}`,`View image ${i+1} · ${f.name}`));
    const icon=document.createElement('span');icon.setAttribute('aria-hidden','true');
    const text=document.createElement('span');text.textContent=f.name;
    button.title=f.name;
    button.append(icon,text);button.addEventListener('click',()=>selectFile(i));wrap.append(button);
    if(keepFocus&&state.selected===i)button.focus({preventScroll:true});
  }
  updateButtons();
}
async function selectFile(index){
  if(state.busy||index<0||index>=state.files.length)return;
  $('incoming').hidden=true;
  const previous=state.files[state.selected];
  $('toast').hidden=true;
  showResult();state.selected=index;state.selectedImage=null;
  const rev=++state.revision;
  $('emptyPreview').hidden=true;
  preview.setAttribute('aria-busy','true');
  $('imageMeta').textContent=tx('读取中…','Opening…');updateFileUI();updateSettingsUI();
  try{
    const file=state.files[index],img=await readImage(file);
    if(rev!==state.revision)return;
    state.selectedImage=img;
    $('emptyPreview').hidden=true;preview.hidden=false;
    $('imageMeta').textContent=file===sampleEntry?'Amalfi · 1400 × 1000 px':`${img.naturalWidth} × ${img.naturalHeight} px · ${formatBytes(file.size)}`;
    renderPreview();updateSettingsUI();
    return true;
  }catch(err){
    if(rev!==state.revision)return;
    // Only drop the unreadable entry from the in-memory selection.
    state.files.splice(index,1);
    if(state.files.length){
      const back=state.files.indexOf(previous);
      if(!await selectFile(back<0?Math.min(index,state.files.length-1):back))return false;
    }else clearFiles();
    toast(err.message||tx('图片读取失败，请更换图片','Try another image.'));
    return false;
  }finally{
    if(rev===state.revision)preview.removeAttribute('aria-busy');
  }
}
function formatBytes(bytes){return bytes<1024?bytes+' B':bytes>=1024*1024?`${(bytes/1024/1024).toFixed(1)} MB`:`${Math.round(bytes/1024)} KB`}
async function addFiles(list){
  if(state.busy)return;
  const existing=state.files.reduce((sum,file)=>sum+file.size,0);
  let total=existing,added=0,errors=[];
  for(const file of Array.from(list||[])){
    if(state.files.length-(state.files.includes(sampleEntry)?1:0)>=MAX_ITEMS){errors.push(tx(`最多 ${MAX_ITEMS} 张`,`Limit of ${MAX_ITEMS} images`));break}
    if(!supportedImage(file)){errors.push(tx('忽略了非图片文件','Skipped an unsupported file.'));continue}
    if(file.size>MAX_FILE_BYTES){errors.push(tx(`「${file.name}」超过单张 30 MB 限制`,`${file.name} exceeds 30 MB.`));continue}
    if(total+file.size>MAX_TOTAL_BYTES){errors.push(tx('图片总大小最多 90 MB','90 MB total limit'));break}
    state.files.push(file);total+=file.size;added++;
  }
  if(added&&state.files.includes(sampleEntry)&&state.files.length>1){
    state.files=state.files.filter(f=>f!==sampleEntry);
  }
  if(added&&!await selectFile(state.files.length-added))return;
  if(!list.length)errors.push(tx('请选择图片文件','Choose an image file.'));
  if(errors.length)toast([...new Set(errors)].join('；'));
  else if(added>1)toast(tx(`已添加 ${added} 张图片，所有图片会共用当前水印设置`,`Added ${added} images using the same watermark.`));
}
function clearFiles(){if(state.busy)return;handoff.reset();state.files=[];state.selected=-1;state.selectedImage=null;state.revision++;
  preview.removeAttribute('aria-busy');$('toast').hidden=true;
  preview.hidden=false;$('emptyPreview').hidden=false;$('imageMeta').textContent='';showResult();requestRender();input.value='';updateFileUI();updateSettingsUI()}
// A local print doubles as a live work surface before the first import.
function makePrint() {
  const card=document.createElement('canvas');
  card.width=1400;card.height=1000;
  const c=card.getContext('2d');
  let seed=6720;
  const random=()=>((seed=seed*16807%2147483647)/2147483647);
  const blue='#163669',cream='#ffefce',green='#134b3b';
  const fill=(path,color)=>{c.fillStyle=color;c.fill(new Path2D(path));};
  const disc=(x,y,r,color)=>{c.fillStyle=color;c.beginPath();c.arc(x,y,r,0,Math.PI*2);c.fill();};
  c.fillStyle=cream;c.fillRect(0,0,1400,1000);
  c.lineWidth=4;c.strokeStyle=blue;c.strokeRect(29,29,1342,942);
  c.save();c.beginPath();c.rect(45,45,1310,910);c.clip();
  c.fillStyle='#a6d8dd';c.fillRect(0,0,1400,680);
  disc(704,329,174,'#ffedba');
  fill('M0 423L255 270L432 430L517 391L649 487L915 290L1074 295L1410 61V615H0Z','#71adb6');
  fill('M779 525Q820 441 928 435L1010 362L1112 353L1238 213L1400 182V604H767Z','#3e7a94');
  fill('M0 190L238 313L307 414L472 440L533 521H0Z',green);
  c.fillStyle='#258ea7';c.fillRect(0,497,1400,330);
  for(let i=0;i<165;i++){
    c.fillStyle=i%2?'#d5f6dc':'#1c6386';
    c.fillRect(random()*1400,498+random()*250,8+random()*94,1+random()*5);
  }
  fill('M599 647L746 647L723 665L614 665Z',blue);
  fill('M604 639H677V499ZM687 639H746L687 539Z',cream);
  fill('M1040 566L1120 566L1097 577H1053Z',blue);
  fill('M1046 560L1092 481V560Z',cream);
  for(let n=0;n<3;n++) {
    for(let x=897+n*85;x<1400;x+=53){
      const y=466-n*48-(x-918)*.19+random()*37;
      c.fillStyle=[cream,'#f1966c','#fadc82','#fffce5'][(random()*4)|0];c.fillRect(x,y,52,48);
      fill(`M${x-4} ${y}l31 -22l29 22Z`,'#b84930');
      c.fillStyle=blue;c.fillRect(x+8,y+9,9,16);c.fillRect(x+32,y+9,9,16);
    }
  }
  for(let x=0;x<=1400;x+=16) {
    c.fillStyle=green;
    c.fillRect(x,713-((x-600)**2)*.00033-random()*45,18,330);
  }
  c.fillStyle=cream;c.fillRect(0,754,1400,222);
  c.textAlign='center';c.fillStyle=blue;c.font='italic bold 152px Georgia,serif';c.fillText('Amalfi',710,893);
  c.font='600 21px Menlo,monospace';c.fillText('C O S T I E R A    ·    I T A L I A',700,937);
  function leaf(x,y,angle,scale,color) {
    c.save();c.translate(x,y);c.rotate(angle);c.scale(scale,scale);
    fill('M0 0Q78 -163 290 0Q138 148 0 0Z',color);
    fill('M3 0Q100 -17 257 -3Q124 -8 3 7Z','#a2b969');c.restore();
  }
  function lemon(x,y,rotation,scale){
    c.save();c.translate(x,y);c.rotate(rotation);c.scale(scale,scale);
    const shape=new Path2D('M-139 -14Q-147 -36 -121 -33C-62 -140 90 -91 121 -24Q143 -20 135 -2Q145 16 121 22C80 103 -69 131 -125 23Q-153 14 -139 -14Z');
    c.fillStyle='#ffcc18';c.fill(shape);c.clip(shape);
    fill('M-150 2Q-11 123 143 -36L167 125H-172Z','#ef9125');
    for(let i=0;i<700;i++) disc(random()*275-138,random()*180-90,random()*2.6,i%2?'#a7791c55':'#fffdd977');
    fill('M-94 -36Q-59 -82 -8 -64Q-47 -60 -94 -36Z',cream);c.restore();
  }
  fill('M0 0H1400V109Q1022 198 910 96Q717 189 615 78Q518 186 192 226Q313 372 0 507Z',green);
  for(const a of [[723,50,2.8],[790,50,.42],[448,111,.39],[544,70,2.55],[90,134,.8],[238,133,.03],[74,177,1.48],[1350,60,2.38],[1237,89,1.56],[1149,79,2.5],[0,676,.3],[198,759,3.9],[1196,760,-1.35],[1139,754,-.17]])leaf(...a,.65+random()*.68,random()>.5?'#19624b':'#448451');
  lemon(302,242,1.91,1.24);lemon(143,391,1.88,1.04);lemon(1108,221,2.08,1.06);lemon(1250,697,-.24,1.15);lemon(189,702,.44,1.42);
  leaf(212,96,.35,.9,green);leaf(1168,86,.55,.95,green);leaf(74,596,-.2,1,green);
  c.restore();
  const paper=c.getImageData(0,0,1400,1000),pixels=paper.data;
  for(let i=0;i<pixels.length;i+=4){
    const tint=(random()-.5)*28;
    pixels[i]+=tint;pixels[i+1]+=tint;pixels[i+2]+=tint;
  }
  c.putImageData(paper,0,0);
  return card;
}
const sample=makePrint();
const sampleEntry={name:'Amalfi.png',type:'image/png',size:0};
function pickImages(){input.click()}
function bindEvents(){
  $('selectBtn').addEventListener('click',pickImages);$('addMoreBtn').addEventListener('click',pickImages);
  input.addEventListener('change',async(e)=>{await addFiles(e.target.files);input.value=''});

  $('emptyDemoBtn').addEventListener('click',()=>{handoff.track('demo');addFiles([sampleEntry])});
  $('editSign').addEventListener('click',()=>{
    const field=$('watermarkText');
    field.focus();field.select();
    field.scrollIntoView({block:'center'});
  });
  $('clearFilesBtn').addEventListener('click',clearFiles);
  $('workspace').addEventListener('dragover',e=>{e.preventDefault();$('dropzone').classList.add('drag-over')});
  $('workspace').addEventListener('dragleave',()=>{$('dropzone').classList.remove('drag-over')});
  $('workspace').addEventListener('drop',async(e)=>{e.preventDefault();$('dropzone').classList.remove('drag-over');await addFiles(e.dataTransfer.files)});
  window.addEventListener('paste',e=>{const files=[...(e.clipboardData?.files||[])].filter(supportedImage);if(files.length){e.preventDefault();addFiles(files)}});
  for(const b of document.querySelectorAll('[data-preset]'))b.addEventListener('click',()=>{
    updateSettings({text:b.dataset.preset==='custom'?'':b.dataset.preset});
    if(b.dataset.preset==='custom')$('watermarkText').focus();
  });
  $('watermarkText').addEventListener('input',e=>updateSettings({text:e.target.value}));
  for(const b of document.querySelectorAll('[data-mode]'))b.addEventListener('click',()=>{
    const mode=b.dataset.mode;
    updateSettings({mode, opacity:mode==='corner'?95:mode==='footer'?90:mode==='manual'?55:DEFAULTS.opacity});
    if(mode==='manual')toast(tx('自由拖动已开启：在图片上按住并移动水印','Drag the watermark on the image or move it with arrow keys.'));
  });
  for(const id of ['opacity','size','density','angle'])$(id).addEventListener('input',e=>updateSettings({[id]:Number(e.target.value)}));
  for(const b of document.querySelectorAll('[data-color]'))b.addEventListener('click',()=>updateSettings({color:b.dataset.color}));
  $('resetStyleBtn').addEventListener('click',()=>updateSettings({...DEFAULTS,text:state.options.text,color:state.options.color}));
  $('logoBtn').addEventListener('click',()=>logoInput.click());
  logoInput.addEventListener('change',async e=>{
    const file=e.target.files?.[0];if(!file)return;
    if(!['image/png','image/jpeg','image/webp'].includes(file.type)||file.size>6*1024*1024){toast(tx('Logo 请使用 6 MB 内的 PNG、JPG 或 WebP 图片','Choose a PNG, JPG or WebP logo up to 6 MB.'));return}
    try{const img=await decodeImage(file);if(validateDimensions(img.naturalWidth,img.naturalHeight))throw Error(tx('Logo 分辨率过高','Logo resolution is too high.'));showResult();state.logo=img;updateButtons();$('logoName').textContent=file.name;$('removeLogoBtn').hidden=false;requestRender();toast(tx('Logo 已添加；水印文字仍可随时切换','Logo added. Remove it to use text again.'));}
    catch(err){toast(err.message||tx('Logo 无法读取','Cannot open this logo.'))}
    logoInput.value='';
  });
  $('removeLogoBtn').addEventListener('click',()=>{showResult();state.logo=null;updateButtons();$('logoName').textContent='';$('removeLogoBtn').hidden=true;requestRender()});
  preview.addEventListener('pointerdown',e=>{
    if(state.options.mode!=='manual'||state.busy)return;
    preview.setPointerCapture(e.pointerId);moveMark(e);
  });
  preview.addEventListener('pointermove',e=>{if(state.options.mode==='manual'&&preview.hasPointerCapture(e.pointerId))moveMark(e)});
  preview.addEventListener('pointerup',e=>{if(preview.hasPointerCapture(e.pointerId))preview.releasePointerCapture(e.pointerId)});
  preview.addEventListener('pointercancel',e=>{if(preview.hasPointerCapture(e.pointerId))preview.releasePointerCapture(e.pointerId)});
  $('downloadBtn').addEventListener('click',()=>exportCurrent(false));
  $('mobileExportBtn').addEventListener('click',()=>exportCurrent(false));
  $('shareBtn').addEventListener('click',()=>exportCurrent(true));
  $('batchBtn').addEventListener('click',exportBatch);

}
function moveMark(e){const r=preview.getBoundingClientRect();const x=clamp((e.clientX-r.left)/r.width,.02,.98),y=clamp((e.clientY-r.top)/r.height,.02,.98);updateSettings({x,y})}
function canvasBlob(canvas,mime){return new Promise((resolve,reject)=>{try{canvas.toBlob(blob=>blob?resolve(blob):reject(Error(tx('图片生成失败，设备内存可能不足','Cannot render this image. Check available memory.'))),mime,(mime==='image/jpeg'||mime==='image/webp') ? .92 : undefined)}catch(err){reject(err)}})}
async function renderImage(img, options, logo, mime){
  const w=img.naturalWidth||img.width,h=img.naturalHeight||img.height;
  const err=validateDimensions(w,h);if(err)throw Error(tx(err,'Resize to 32 MP or less, with no side over 8,500 px.'));
  const canvas=document.createElement('canvas');canvas.width=w;canvas.height=h;
  const ctx=canvas.getContext('2d',{alpha:true});if(!ctx)throw Error(tx('设备无法创建画布','Canvas unavailable.'));
  if(mime==='image/jpeg'){ctx.fillStyle='#ffffff';ctx.fillRect(0,0,w,h)}
  ctx.drawImage(img,0,0,w,h);drawWatermark(ctx,w,h,options,logo);
  const blob=await canvasBlob(canvas,mime);canvas.width=1;canvas.height=1;
  return blob;
}
function downloadBlob(blob,filename){const url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=filename;a.style.display='none';document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),60_000)}
async function exportCurrent(share){
  if(!state.selectedImage||state.busy)return;
  setBusy(true);const opts={...state.options},logo=state.logo,entry=state.files[state.selected],img=state.selectedImage;
  try{
    const mime=$('format').value;
    const blob=await renderImage(img,opts,logo,mime);
    const actual=blob.type||'image/png',filename=filenameFor(entry,state.selected,actual);
    if(actual!==mime)toast(tx('当前浏览器暂不支持此导出格式，已改用 PNG','Format unsupported. Saved a PNG instead.'));
    if(share){
      const file=new File([blob],filename,{type:actual});
      if(canShareFiles&&navigator.canShare({files:[file]})){
        try{await navigator.share({files:[file],title:tx('FreeWatermark 加水印图片','FreeWatermark image')})}
        catch(err){if(err.name==='AbortError')return;downloadBlob(blob,filename)}
      }else{downloadBlob(blob,filename);toast(tx('当前浏览器不支持直接分享，已尝试下载图片','Sharing unavailable. Download started.'))}
    }else downloadBlob(blob,filename);
    offerLayout(opts.mode,1,actual.split('/')[1].toUpperCase());
  }catch(err){toast(tx('导出失败 ','Export failed. ')+(err.message||tx('请尝试缩小图片或切换 PNG','Resize or choose PNG.')))}
  finally{setBusy(false)}
}
async function exportBatch(){
  if(state.busy||state.files.length<2||!state.selectedImage)return;
  setBusy(true);
  const opts={...state.options},logo=state.logo,mime=$('format').value,originalSelection=state.selected;
  const items=[];let total=0;
  try{
    for(let i=0;i<state.files.length;i++){
      let image=state.selectedImage;
      if(i!==originalSelection){
        try{image=await readImage(state.files[i]);}
        catch(err){
          state.files.splice(i,1);
          if(i<state.selected)state.selected--;
          updateFileUI();
          throw Error(err.message+tx(' 已移出当前批次，请重新下载。',' Excluded from this batch. Download again.'));
        }
      }
      const blob=await renderImage(image,opts,logo,mime);
      const bytes=new Uint8Array(await blob.arrayBuffer());total+=bytes.byteLength;
      if(total>180*1024*1024)throw Error(tx('输出超过 180 MB，请减少批次数量，或选 JPG 格式','Output exceeds 180 MB. Try fewer files or choose JPG.'));
      items.push({name:filenameFor(state.files[i],i,blob.type||'image/png'),bytes});
    }
    const zip=encodeZip(items);
    downloadBlob(zip,`FreeWatermark_${state.files.length}_images.zip`);
    offerLayout(opts.mode,items.length,'ZIP');
  }catch(err){toast(tx('批量导出失败 ','Batch failed. ')+(err.message||tx('请尝试减少图片数量','Try fewer files.')))}
  finally{setBusy(false)}
}
// Keep keyboard focus clear of the preview, fixed save bar and transient messages.
document.addEventListener('focusin',event=>{
  const el=event.target;
  if(!el.matches(':focus-visible')||el.closest('dialog'))return;
  const bar=$('mobileBar'),stage=$('previewStage'),message=$('toast');
  const r=el.getBoundingClientRect();
  if(!bar.contains(el)&&bar.offsetHeight){
    const top=!stage.contains(el)&&getComputedStyle(stage).position==='sticky'&&stage.getBoundingClientRect().top<=1?stage.offsetHeight:0;
    const bottom=innerHeight-bar.offsetHeight;
    if(r.top<top+6||r.bottom>bottom-6){
      window.scrollBy(0,r.top+r.height/2-(top+bottom)/2);
    }
  }
  if(!message.hidden){
    const b=message.getBoundingClientRect(),current=el.getBoundingClientRect();
    if(current.bottom>b.top&&current.top<b.bottom)message.hidden=true;
  }
});
function init(){loadSettings();updateSettingsUI();bindEvents();updateFileUI();
  if('serviceWorker' in navigator && location.protocol==='https:')navigator.serviceWorker.register('./sw.js').catch(()=>{});
  $('shareBtn').hidden=!canShareFiles;requestRender();
}

function setCompare(original){
  $('compare').setAttribute('aria-pressed',String(original));
  $('compare').textContent=original?tx('显示水印','Show watermark'):tx('查看原图','Show original');
  requestRender();
}
function showResult(){setCompare(false)}
$('compare').addEventListener('click',()=>setCompare($('compare').getAttribute('aria-pressed')!=='true'));
preview.addEventListener('keydown',e=>{
  if(!e.key.startsWith('Arrow')||state.options.mode!=='manual'||state.busy)return;
  e.preventDefault();
  const step=e.shiftKey?.1:.01;
  updateSettings({x:state.options.x+step*((e.key==='ArrowRight')-(e.key==='ArrowLeft')),
                  y:state.options.y+step*((e.key==='ArrowDown')-(e.key==='ArrowUp'))});
});
document.addEventListener('languagechanged',()=>{
  $('toast').hidden=true;
  showResult(); updateSettingsUI();updateFileUI();
});
// Optional handoff after a local result. No storage or remote event collector.
function resultFlow(product) {
  const node=id=>document.getElementById(id);
  const receipt=node('nextStep'), brief=node('workBrief'), invite=node('incoming');
  const fragment=location.hash.slice(1);
  const shared=fragment.startsWith('try=');
  const localURL=/^https?:$/.test(location.protocol)?new URL(location.pathname,location.origin):new URL(document.querySelector('link[rel=canonical]').href);
  const ref=document.referrer;
  const origin=shared?'shared':ref?(new URL(ref).origin===location.origin?'internal':'external'):'direct';
  // No file information, free text, IDs, campaign parameters or raw URLs in events.
  const track=event=>document.dispatchEvent(new CustomEvent('freekit:step',{detail:{product,event,source:origin}}));
  const text=(id,value)=>{node(id).textContent=value};
  let shown, invitation, recipe, serial=0;
  function refresh(){
    if(shown){
      const [title,info]=shown();
      text('resultTitle',title);
      text('resultDetail',info);
    }
    if(invitation)text('incomingInfo',invitation());
  }
  function finish(render,code,query='',scroll=true){
    ++serial;
    invite.hidden=true;
    shown=render;
    localURL.search=query;
    localURL.hash='try='+code;
    recipe=localURL.href;
    text('linkNotice','');
    node('linkText').hidden=true;
    receipt.hidden=false;
    refresh();
    if(scroll&&!brief.open)requestAnimationFrame(()=>{
      const box=receipt.getBoundingClientRect();
      if(box.bottom>innerHeight-72||box.top<4)receipt.scrollIntoView({block:'center',behavior:'instant'});
    });
  }
  function reset(){
    ++serial;
    receipt.hidden=true;
    shown=recipe=null;
  }
  function accept(info,action){
    if(!shared)return;
    invitation=info||(()=>tx('分享的设置已失效。你仍可以使用下面的工具。','These settings are unavailable. You can still use the tool below.'));
    node('acceptRecipe').hidden=!action;
    if(action)node('acceptRecipe').onclick=()=>{
      if(action()===false)return;
      track('shared_start');
      invite.hidden=true;
    };
    node('dismissRecipe').onclick=()=>{invite.hidden=true};
    invite.hidden=false;
    refresh();
  }
  node('shareRecipe').onclick=async()=>{
    const token=serial,url=recipe;
    if(!url)return;
    let ok=false;
    try{await navigator.clipboard.writeText(url);ok=true}catch{}
    if(token!==serial)return;
    node('linkText').hidden=ok;
    if(ok){
      track('share_copied');
      text('linkNotice',tx('链接已复制，不含原图或输入的文字。','Link copied without images or personal text.'));
    }else{
      node('linkText').value=url;
      node('linkText').focus();
      node('linkText').select();
      text('linkNotice',tx('请手动复制下方链接。','Copy the link below manually.'));
    }
  };
  const fields=['briefGoal','briefScale','briefWhen'].map(node);
  function compose(){
    const choices=fields.map(s=>s.selectedOptions[0].textContent);
    const ready=fields.every(s=>s.value);
    node('copyBrief').disabled=!ready;
    node('draft').hidden=!ready;
    node('draft').value=ready?tx(
      `Andy 你好，我在使用 ${product}。想咨询${choices[0]}，目前${choices[1]}，计划${choices[2]}开始。请介绍适合的服务、交付范围和报价。`,
      `Hi Andy, I use ${product}. I'd like help with ${choices[0]}. ${fields[1].value==='4'?"I'm preparing to publish for the first time.":'I publish '+choices[1]+'.'} I'd like to start ${choices[2]}. Could we discuss scope, deliverables and a quote?`
    ):'';
    text('briefStatus','');
  }
  fields.forEach(field=>field.addEventListener('change',compose));
  node('openBrief').onclick=()=>{
    if(brief.open)return;
    compose();brief.showModal();track('brief_open');
  };
  node('closeBrief').onclick=()=>brief.close();
  node('copyBrief').onclick=async()=>{
    const draft=node('draft');
    if(!draft.value)return;
    try{
      await navigator.clipboard.writeText(draft.value);
      text('briefStatus',tx('需求已复制。请粘贴到官网咨询表单，或自行发送给 Andy。','Copied. Paste it into the consultation form or send it to Andy.'));
      track('brief_copied');
    }catch{
      draft.focus();draft.select();
      text('briefStatus',tx('请手动复制上方需求。','Copy the draft above manually.'));
    }
  };
  node('consultLink').addEventListener('click',()=>track('consult_visit'));
  document.addEventListener('languagechanged',()=>{refresh();text('linkNotice','');compose()});
  // Changing a fragment must not overwrite an open project or replace a private image.
  window.addEventListener('hashchange',()=>{
    invite.hidden=true;
    if(!location.hash.startsWith('#try='))return;
    invitation=()=>tx('链接已更改。请在新标签页打开，当前编辑会保留。','The link changed. Open it in a new tab to keep this work intact.');
    node('acceptRecipe').hidden=true;
    invite.hidden=false;
    refresh();
  });
  track('view');
  return {accept,finish,reset,track,code:shared?fragment.slice(4):null};
}


const handoff=resultFlow('FreeWatermark');

const layouts={
  tile:['平铺','Tile'],corner:['角标','Corner'],footer:['底栏','Footer'],manual:['自由拖动','Drag']
};
function offerLayout(mode,count,format){
  handoff.track('export');
  handoff.finish(()=>[
    format==='ZIP'?tx(`已打包 ${count} 张 · ZIP`,`ZIP ready · ${count} images`):tx('水印图片已生成 · ','Watermarked image ready · ')+format,
    tx(`只分享「${tx(...layouts[mode])}」布局，不含照片、署名或 Logo。`,`Share ${tx(...layouts[mode])} placement only. Photos, credits and logos stay private.`)
  ],mode);
}
init();
if(Object.hasOwn(layouts,handoff.code)){
  handoff.accept(()=>tx(`收到「${tx(...layouts[handoff.code])}」水印布局。可在示例上试用。`,
    `Try the shared ${tx(...layouts[handoff.code])} placement on a sample.`),()=>{
      if(state.files.length||state.busy)return false;
      document.querySelector('[data-mode="'+handoff.code+'"]').click();
      $('emptyDemoBtn').click();
      if(!state.logo){$('watermarkText').focus();$('watermarkText').select()}
  });
}else handoff.accept(null);
