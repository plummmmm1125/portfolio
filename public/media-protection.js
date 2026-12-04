// Courtesy controls discourage casual copying. Browsers cannot block OS screenshots.
(()=>{
  const svg='<svg xmlns="http://www.w3.org/2000/svg" width="230" height="150"><g transform="translate(115 75) rotate(-25)"><text text-anchor="middle" font-family="PingFang SC,Arial,sans-serif" font-size="14" font-weight="500" fill="#252820" stroke="#fff" stroke-width="2" paint-order="stroke" opacity=".28">李欣玉 · 作品预览</text></g></svg>';
  const background='url("data:image/svg+xml,'+encodeURIComponent(svg)+'")';
  function protect(){
    document.querySelectorAll('img, .scene canvas').forEach(media=>{
      media.draggable=false;
      const host=media.parentElement;
      if(!host || host.classList.contains('media-protected'))return;
      host.classList.add('media-protected');
      if(getComputedStyle(host).position==='static')host.classList.add('media-protected-position');
      const watermark=document.createElement('span');
      watermark.className='media-watermark';watermark.setAttribute('aria-hidden','true');
      watermark.style.backgroundImage=background;
      host.append(watermark);
    });
  }
  protect();
  new MutationObserver(records=>{if(records.some(record=>[...record.addedNodes].some(node=>node.nodeType===1&&!node.classList.contains('media-watermark'))))protect();}).observe(document.body,{childList:true,subtree:true});
  const notice=document.createElement('div');notice.className='media-protection-notice';notice.setAttribute('role','status');notice.setAttribute('aria-live','polite');document.body.append(notice);
  let timer;
  function explain(){notice.textContent='作品仅供在线预览，如需使用请联系李欣玉。';notice.classList.add('is-visible');clearTimeout(timer);timer=setTimeout(()=>notice.classList.remove('is-visible'),2800);}
  const isMedia=target=>target instanceof Element&&!!target.closest('img,canvas,.media-protected');
  document.addEventListener('contextmenu',event=>{if(isMedia(event.target)){event.preventDefault();explain();}});
  document.addEventListener('dragstart',event=>{if(isMedia(event.target))event.preventDefault();});
  document.addEventListener('keydown',event=>{
    if((event.ctrlKey||event.metaKey)&&['s','p'].includes(event.key.toLowerCase())){event.preventDefault();explain();}
  });
})();
