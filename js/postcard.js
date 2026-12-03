// 通关零剧透明信片 / 档案卡（仅在玩家点击结局菜单「保存明信片」时按需动态导入，游玩过程零加载）
// 严格遵守：不写时间、不泄露结局名与剧情秘密、统一使用雪夜门廊远景底图、中英双语零缺字。

const CARD_W = 1200;
const CARD_H = 840;
const FRAME_X = 48;
const FRAME_Y = 44;
const FRAME_W = 1104;
const FRAME_H = 621; // 16:9

const ENDING_ROMAN = { back: 'I', stay: 'II', hidden: 'III', page: 'IV' };
const PLAY_URL = 'fxrcred.github.io/surveyors-cabin';

let overlayEl = null;
let currentBlobUrl = null;
let activeEscHandler = null;

function ensureStyle() {
  if (document.getElementById('postcardStyle')) return;
  const style = document.createElement('style');
  style.id = 'postcardStyle';
  style.textContent = `
    #postcardOverlay {
      position: fixed; inset: 0; z-index: 32;
      display: flex; align-items: center; justify-content: center;
      padding: max(12px, env(safe-area-inset-top)) max(16px, env(safe-area-inset-right)) max(12px, env(safe-area-inset-bottom)) max(16px, env(safe-area-inset-left));
      background: rgba(8, 10, 8, .78);
      -webkit-backdrop-filter: blur(4px); backdrop-filter: blur(4px);
      color: #f4efe6; box-sizing: border-box;
    }
    #postcardOverlay[hidden] { display: none; }
    #postcardOverlay .pcBox {
      display: flex; flex-direction: column; align-items: center; gap: 12px;
      max-width: min(92vw, 760px); max-height: 100%;
    }
    #postcardOverlay .pcImg {
      display: block; width: auto; height: auto;
      max-width: 100%; max-height: calc(100dvh - 116px);
      border-radius: 4px;
      box-shadow: 0 14px 44px rgba(0, 0, 0, .65), 0 0 0 1px rgba(244, 239, 230, .2);
      -webkit-touch-callout: default; user-select: auto;
    }
    #postcardOverlay .pcRow {
      display: flex; flex-wrap: wrap; align-items: center; justify-content: center; gap: 10px;
    }
    #postcardOverlay .pcRow button {
      font: inherit; font-size: var(--fs-xs); color: #f4efe6;
      background: rgba(18, 19, 16, .88); box-shadow: none;
      border: 1px solid rgba(244, 239, 230, .45); border-radius: 6px;
      padding: 6px 14px; cursor: pointer; letter-spacing: .5px;
    }
    #postcardOverlay .pcRow button:hover { background: rgba(255, 255, 255, .14); }
    #postcardOverlay .pcHint {
      font-size: var(--fs-xs); opacity: .72; letter-spacing: .5px; margin: 0;
    }
    @media (pointer: coarse) {
      #postcardOverlay .pcRow button { min-height: 44px; padding: 6px 16px; }
    }
    @media (orientation: landscape) and (max-height: 500px) {
      #postcardOverlay .pcBox { gap: 8px; }
      #postcardOverlay .pcImg { max-height: calc(100dvh - 88px); }
    }
  `;
  document.head.appendChild(style);
}

async function ensureFonts() {
  if (!document.fonts) return;
  try {
    await Promise.allSettled([
      document.fonts.load('400 36px "Huiwen Mincho"'),
      document.fonts.load('400 36px "IM Fell English SC"'),
      document.fonts.load('400 20px "IM Fell English"'),
    ]);
    await document.fonts.ready;
  } catch (e) { /* 字体加载 API 异常时直接用已有字体栈 */ }
}

function drawCornerMarks(ctx, x, y, w, h, len) {
  ctx.save();
  ctx.strokeStyle = 'rgba(232, 218, 194, 0.34)';
  ctx.lineWidth = 1.25;
  const corners = [
    [x, y, 1, 1],
    [x + w, y, -1, 1],
    [x, y + h, 1, -1],
    [x + w, y + h, -1, -1],
  ];
  for (const [cx, cy, dx, dy] of corners) {
    ctx.beginPath();
    ctx.moveTo(cx, cy + dy * len);
    ctx.lineTo(cx, cy);
    ctx.lineTo(cx + dx * len, cy);
    ctx.stroke();
  }
  ctx.restore();
}

function drawPaperGrain(ctx, w, h) {
  // 确定性轻纸纹：低对比暖灰细点，不增加外部贴图依赖
  ctx.save();
  let s = 18371;
  const next = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
  ctx.fillStyle = 'rgba(244, 236, 222, 0.025)';
  for (let i = 0; i < 1600; i++) {
    const x = next() * w;
    const y = next() * h;
    const sz = next() > 0.7 ? 2 : 1;
    ctx.fillRect(x, y, sz, sz);
  }
  ctx.restore();
}

export async function renderPostcardCanvas({ captureFrame, endingKind, seenCount, totalEndings = 4, isZh }) {
  await ensureFonts();
  const canvas = document.createElement('canvas');
  canvas.width = CARD_W;
  canvas.height = CARD_H;
  const ctx = canvas.getContext('2d');

  // 1. 深炭纸底与柔光渐变
  const bg = ctx.createLinearGradient(0, 0, 0, CARD_H);
  bg.addColorStop(0, '#181512');
  bg.addColorStop(1, '#12100d');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, CARD_W, CARD_H);
  drawPaperGrain(ctx, CARD_W, CARD_H);

  // 外围双线档案框 + 四角测绘校准线
  ctx.strokeStyle = 'rgba(232, 218, 194, 0.24)';
  ctx.lineWidth = 1;
  ctx.strokeRect(18.5, 18.5, CARD_W - 37, CARD_H - 37);
  ctx.strokeStyle = 'rgba(232, 218, 194, 0.09)';
  ctx.strokeRect(25.5, 25.5, CARD_W - 51, CARD_H - 51);
  drawCornerMarks(ctx, 28, 28, CARD_W - 56, CARD_H - 56, 14);

  // 2. 统一雪夜门廊远景画幅（由调用方同步渲染并还原主画面）
  ctx.save();
  ctx.beginPath();
  ctx.rect(FRAME_X, FRAME_Y, FRAME_W, FRAME_H);
  ctx.clip();
  ctx.fillStyle = '#0c0e11';
  ctx.fillRect(FRAME_X, FRAME_Y, FRAME_W, FRAME_H);
  captureFrame(ctx, FRAME_X, FRAME_Y, FRAME_W, FRAME_H);

  // 柔和四角暗角与下缘衔接，让画面沉进档案纸面
  const vig = ctx.createRadialGradient(
    FRAME_X + FRAME_W * 0.5, FRAME_Y + FRAME_H * 0.48, FRAME_W * 0.24,
    FRAME_X + FRAME_W * 0.5, FRAME_Y + FRAME_H * 0.5, FRAME_W * 0.66
  );
  vig.addColorStop(0, 'rgba(0, 0, 0, 0)');
  vig.addColorStop(1, 'rgba(10, 9, 8, 0.42)');
  ctx.fillStyle = vig;
  ctx.fillRect(FRAME_X, FRAME_Y, FRAME_W, FRAME_H);

  const bottomFade = ctx.createLinearGradient(0, FRAME_Y + FRAME_H - 80, 0, FRAME_Y + FRAME_H);
  bottomFade.addColorStop(0, 'rgba(18, 16, 13, 0)');
  bottomFade.addColorStop(1, 'rgba(18, 16, 13, 0.32)');
  ctx.fillStyle = bottomFade;
  ctx.fillRect(FRAME_X, FRAME_Y + FRAME_H - 80, FRAME_W, 80);
  ctx.restore();

  // 画幅细边框
  ctx.strokeStyle = 'rgba(238, 226, 206, 0.26)';
  ctx.lineWidth = 1;
  ctx.strokeRect(FRAME_X + 0.5, FRAME_Y + 0.5, FRAME_W - 1, FRAME_H - 1);

  // 3. 下方零剧透测绘档案铭牌（严守不写时间、不泄露结局内容）
  const roman = ENDING_ROMAN[endingKind] || 'I';
  const count = Math.max(1, Math.min(totalEndings, Number(seenCount) || 1));
  const footTop = FRAME_Y + FRAME_H;
  const zhFont = '"Huiwen Mincho", "Songti SC", "Noto Serif SC", "SimSun", serif';
  const enScFont = '"IM Fell English SC", "IM Fell English", Georgia, serif';
  const enFont = '"IM Fell English", Georgia, serif';

  ctx.textBaseline = 'alphabetic';
  ctx.textAlign = 'left';

  if (isZh) {
    ctx.fillStyle = '#f2eadc';
    ctx.font = `400 34px ${zhFont}`;
    ctx.fillText('无名测绘员的遗稿', FRAME_X, footTop + 56);

    ctx.fillStyle = 'rgba(232, 218, 194, 0.68)';
    ctx.font = `400 17px ${enScFont}`;
    ctx.fillText("THE SURVEYOR'S CABIN", FRAME_X, footTop + 86);

    ctx.fillStyle = 'rgba(232, 218, 194, 0.54)';
    ctx.font = `400 15px ${zhFont}`;
    ctx.fillText('林中三日 · 调查记录', FRAME_X, footTop + 118);
  } else {
    ctx.fillStyle = '#f2eadc';
    ctx.font = `400 36px ${enScFont}`;
    ctx.fillText("The Surveyor's Cabin", FRAME_X, footTop + 56);

    ctx.fillStyle = 'rgba(232, 218, 194, 0.66)';
    ctx.font = `400 18px ${zhFont}`;
    ctx.fillText('无名测绘员的遗稿', FRAME_X, footTop + 86);

    ctx.fillStyle = 'rgba(232, 218, 194, 0.54)';
    ctx.font = `400 15px ${enFont}`;
    ctx.fillText('Three days in the northern woods', FRAME_X, footTop + 118);
  }

  // 右侧：零剧透结局编号 + 收集进度 + 试玩网址
  const rightX = FRAME_X + FRAME_W;
  ctx.textAlign = 'right';

  if (isZh) {
    ctx.fillStyle = '#e7c998';
    ctx.font = `400 26px ${zhFont}`;
    ctx.fillText(`结局 ${roman} / IV`, rightX, footTop + 54);

    ctx.fillStyle = 'rgba(232, 218, 194, 0.68)';
    ctx.font = `400 15px ${zhFont}`;
    ctx.fillText(`已见 ${count} / ${totalEndings}`, rightX, footTop + 84);
  } else {
    ctx.fillStyle = '#e7c998';
    ctx.font = `400 26px ${enScFont}`;
    ctx.fillText(`Ending ${roman} / IV`, rightX, footTop + 54);

    ctx.fillStyle = 'rgba(232, 218, 194, 0.68)';
    ctx.font = `400 15px ${enScFont}`;
    ctx.fillText(`${count} of ${totalEndings} seen`, rightX, footTop + 84);
  }

  ctx.fillStyle = 'rgba(232, 218, 194, 0.56)';
  ctx.font = `400 15px ${enFont}`;
  ctx.fillText(PLAY_URL, rightX, footTop + 118);

  return { canvas, roman };
}

function canvasToBlob(canvas) {
  return new Promise((resolve) => canvas.toBlob((blob) => resolve(blob), 'image/png'));
}

function closeOverlay(onBack) {
  if (activeEscHandler) {
    window.removeEventListener('keydown', activeEscHandler, true);
    activeEscHandler = null;
  }
  if (overlayEl) overlayEl.hidden = true;
  if (currentBlobUrl) {
    URL.revokeObjectURL(currentBlobUrl);
    currentBlobUrl = null;
  }
  onBack?.();
}

export async function openPostcardModal({ captureFrame, endingKind, seenCount, totalEndings = 4, isZh, touchFP, lbl, onBack }) {
  ensureStyle();
  const { canvas, roman } = await renderPostcardCanvas({ captureFrame, endingKind, seenCount, totalEndings, isZh });
  const blob = await canvasToBlob(canvas);
  const fileName = `surveyors-cabin-ending-${roman}.png`;
  const dataUrl = canvas.toDataURL('image/png');
  if (currentBlobUrl) URL.revokeObjectURL(currentBlobUrl);
  currentBlobUrl = blob ? URL.createObjectURL(blob) : null;

  if (!overlayEl) {
    overlayEl = document.createElement('div');
    overlayEl.id = 'postcardOverlay';
    overlayEl.setAttribute('role', 'dialog');
    overlayEl.setAttribute('aria-modal', 'true');
    overlayEl.innerHTML = `<div class="pcBox"><img class="pcImg" alt=""><div class="pcRow"><button type="button" class="pcSave"></button><button type="button" class="pcBack"></button><span class="pcHint" hidden></span></div></div>`;
    document.body.appendChild(overlayEl);
  }

  const img = overlayEl.querySelector('.pcImg');
  const saveBtn = overlayEl.querySelector('.pcSave');
  const backBtn = overlayEl.querySelector('.pcBack');
  const hintEl = overlayEl.querySelector('.pcHint');

  img.src = dataUrl;
  img.alt = isZh ? '测绘员明信片' : "Surveyor's Postcard";
  saveBtn.innerHTML = lbl('Save Image', '保存图片');
  backBtn.innerHTML = lbl('Back', '返回');

  const canNativeShare = !!(touchFP && blob && typeof File === 'function' && navigator.share && navigator.canShare);
  let shareFile = null;
  if (canNativeShare) {
    try {
      const candidate = new File([blob], fileName, { type: 'image/png' });
      if (navigator.canShare({ files: [candidate] })) shareFile = candidate;
    } catch (e) { shareFile = null; }
  }

  hintEl.innerHTML = lbl('Press and hold to save', '长按图片保存');
  hintEl.hidden = !(touchFP && !shareFile);

  saveBtn.onclick = async () => {
    if (shareFile) {
      try {
        await navigator.share({ files: [shareFile], title: isZh ? '无名测绘员的遗稿' : "The Surveyor's Cabin" });
        return;
      } catch (e) {
        if (e?.name === 'AbortError') return;
      }
    }
    const a = document.createElement('a');
    a.href = currentBlobUrl || dataUrl;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    a.remove();
    saveBtn.innerHTML = lbl('Saved', '已保存');
  };

  backBtn.onclick = () => closeOverlay(onBack);
  overlayEl.onclick = (e) => { if (e.target === overlayEl) closeOverlay(onBack); };

  if (activeEscHandler) window.removeEventListener('keydown', activeEscHandler, true);
  activeEscHandler = (e) => {
    if (e.key !== 'Escape') return;
    e.preventDefault();
    e.stopImmediatePropagation();
    closeOverlay(onBack);
  };
  window.addEventListener('keydown', activeEscHandler, true);

  overlayEl.hidden = false;
  saveBtn.focus();
}
