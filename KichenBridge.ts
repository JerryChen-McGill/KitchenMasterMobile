import type { KitchenGame } from './useKitchenGame';
import type { Ingredient, IngredientId, Recipe } from './types';
import { GAME_STAGE_HEIGHT, SHIFT_BELL_TIME, SHIFT_URGENT_TIME } from './constants';
import { tr } from './i18n';
import { CUSTOMER_PORTRAITS, getMaxCustomers, getPopularityCap } from './customerRoster';
import { vibrate } from './kitchenHaptics';

declare global {
  interface Window { BetterUI?: { init(scope: Document | HTMLElement): { destroy(): void } } }
}

export const escapeHTML = (value: unknown) => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]!));
const icon = (name: string) => `<svg aria-hidden="true"><use href="#i-${name}"/></svg>`;
// 首屏性能：首页只显示标题/按钮，游戏区被 visibility:hidden 覆盖，但浏览器仍会下载
// 已写入 DOM 的 img。首页阶段把游戏区的图片换成 1x1 透明占位（真实地址存在 data-src），
// 点“开始游戏”后 update() 会用真实 src 重渲染这三块，图片才开始加载。
// 这样首屏从 ~3.9MB / 21 张图降到只有首页背景图，进入游戏才按需取图。
let deferGameImages = false;
const BLANK_IMG = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==';
const img = (src: string, className = '', alt = '') => deferGameImages
  ? `<img class="${className}" src="${BLANK_IMG}" data-src="${escapeHTML(src)}" alt="${escapeHTML(alt)}" loading="lazy" decoding="async">`
  : `<img class="${className}" src="${escapeHTML(src)}" alt="${escapeHTML(alt)}">`;
const disabled = (value: boolean) => value ? ' disabled' : '';
const actionButton = (label: string, action: string, blocked = false, extra = '') => `<button type="button" class="logic-button ui-press ui-focus" data-action="${action}"${disabled(blocked)} ${extra}>${escapeHTML(label)}</button>`;
const ingredientArt = (item: Ingredient) => item.image || `./assets/${item.id}.png`;

// Tap anywhere on the tile to buy; the price tag stays visible in the top-left corner.
export function ingredientMarkup(item: Ingredient, stock: number, paused: boolean, money: number, pending: number, arrival: number, missing = false): string {
  const remaining = (seconds: number) => 100 * seconds / item.deliveryTime;
  const countdown = pending ? `<span class="delivery-countdown" aria-hidden="true">
    <svg viewBox="0 0 48 48"><circle cx="24" cy="24" r="21" stroke="#b9cc99"/>
      <circle class="delivery-progress" cx="24" cy="24" r="21" pathLength="100" stroke-dasharray="100" stroke-dashoffset="${remaining(arrival)}"
        style="--next-offset:${remaining(arrival - 1)};animation-play-state:${paused ? 'paused' : 'running'}"/>
    </svg>${arrival}</span>` : icon('plus');
  const blocked = paused || money < item.price || stock + pending >= 10;
  return `<article class="ingredient-card${stock === 0 ? ' is-empty' : ''}${missing ? ' is-missing' : ''}" data-ingredient="${item.id}">
    <button class="ingredient-buy ui-press ui-focus" data-buy="${item.id}" aria-label="进货${escapeHTML(item.name)}，花费${item.price}金币${pending ? `，配送中${pending}件，下一件${arrival}秒到达` : ''}" title="配送 ${item.deliveryTime} 秒，库存上限 10"${disabled(blocked)}>
      <span class="ingredient-face">
        <span class="price-tag" aria-hidden="true">￥${item.price}</span>
        <span class="ingredient-picture">${img(ingredientArt(item))}</span>
        <span class="ingredient-name">${escapeHTML(item.name)}</span>
        <span class="ingredient-bottom"><span class="ingredient-value quantity-value">×${stock}</span></span>
      </span>
      <span class="add-button${pending ? ' is-delivering' : ''}" aria-hidden="true">${countdown}</span>
    </button>
  </article>`;
}

type ModalMode = 'menu' | 'dish-confirm' | 'settings' | 'station' | 'tutorial' | 'tutorial-confirm' | 'exit' | 'sellout' | 'results' | 'leaderboard' | null;

export class KichenBridge {
  private api: KitchenGame | null = null;
  private localMode: ModalMode = null;
  private activeMode: ModalMode = null;
  private stationId = 0;
  private pendingRecipeId: string | null = null;
  private menuExpanded = false;
  private trigger: HTMLElement | null = null;
  private customersRendered = false;
  private interaction: { destroy(): void } | undefined;
  private previousHud: {money:number;popularity:number;timeLeft:number;status:string} | null = null;
  // The guide tracks task progress while the game owns every practice action.
  private wasTutorialActive = false;
  private tutorialPurchased = new Set<IngredientId>();
  private tutorialMenuPeek = false;
  private tutorialStationPeek = false;
  private tutorialFeedback = '';
  private tutorialFeedbackTarget = '';
  private tutorialCompletedStep: number | null = null;
  private renderedTutorialStep: number | null = null;
  private renderedTutorialCompletedStep: number | null = null;
  private readonly onClick = (event: MouseEvent) => this.click(event);
  private readonly onKey = (event: KeyboardEvent) => this.key(event);
  private readonly onResize = () => this.fit();

  constructor() {
    for (const id of ['game', 'frame', 'customers', 'stoves', 'ingredients', 'overlay', 'modal-content', 'tutorial-panel']) this.element(id);
    this.element('game').classList.add('kitchen-game');
    this.element('customers').setAttribute('data-tutorial', 'orders');
    this.element('customers').setAttribute('tabindex', '0');
    this.element('ingredients').setAttribute('data-tutorial', 'supplies');
    this.element('stoves').setAttribute('data-tutorial', 'stoves');
    this.element('menu').setAttribute('data-tutorial', 'recipes');
    this.element('timer').setAttribute('data-tutorial', 'timer');
    document.querySelectorAll('.money,.reputation').forEach(element => element.setAttribute('data-tutorial', 'stats'));
    this.element('pause').setAttribute('data-tutorial', 'timer');
    this.element('overlay').insertAdjacentHTML('afterbegin', `<div id="tutorial-highlight" class="tutorial-highlight" hidden aria-hidden="true">
      <svg class="tutorial-shade" viewBox="0 0 940 ${GAME_STAGE_HEIGHT}" preserveAspectRatio="none"><defs>
        <mask id="kitchen-tutorial-mask" maskUnits="userSpaceOnUse" x="0" y="0" width="940" height="${GAME_STAGE_HEIGHT}">
          <rect width="940" height="${GAME_STAGE_HEIGHT}" fill="white"/><rect id="tutorial-cutout" rx="24" fill="black"/>
        </mask></defs><rect width="940" height="${GAME_STAGE_HEIGHT}" fill="#2b170db3" mask="url(#kitchen-tutorial-mask)"/>
      </svg><div id="tutorial-spotlight" class="tutorial-spotlight"></div></div>`);
    document.addEventListener('click', this.onClick);
    document.addEventListener('keydown', this.onKey);
    window.addEventListener('resize', this.onResize);
    window.visualViewport?.addEventListener('resize', this.onResize);
    this.interaction = window.BetterUI?.init(document);
    this.fit();
  }

  destroy() {
    document.removeEventListener('click', this.onClick);
    document.removeEventListener('keydown', this.onKey);
    window.removeEventListener('resize', this.onResize);
    window.visualViewport?.removeEventListener('resize', this.onResize);
    this.interaction?.destroy();
    document.getElementById('tutorial-highlight')?.remove();
    document.querySelector('.reputation')?.classList.remove('dish-confirm-highlight');
    document.querySelector('.topbar')?.classList.remove('dish-confirm-active');
    const overlay = document.getElementById('overlay');
    if (overlay && overlay.parentElement !== this.element('game')) this.element('game').appendChild(overlay);
  }

  private element(id: string): HTMLElement {
    const element = document.getElementById(id);
    if (!element) throw new Error(`Kichen UI missing #${id}`);
    return element;
  }

  private resetTutorialPractice() {
    this.tutorialPurchased.clear();
    this.menuExpanded = false;
    this.tutorialMenuPeek = false;
    this.tutorialStationPeek = false;
    this.tutorialFeedback = '';
    this.tutorialFeedbackTarget = '';
    this.tutorialCompletedStep = null;
    this.renderedTutorialCompletedStep = null;
  }

  private completePracticeStep(message: string, target = '') {
    if (!this.api || this.api.tutorialStep === null) return;
    this.tutorialCompletedStep = this.api.tutorialStep;
    this.tutorialFeedback = message;
    this.tutorialFeedbackTarget = target;
    this.update(this.api!);
  }

  private tutorialTaskCard() {
    const api = this.api;
    if (!api || api.tutorialStep === null) return '';
    const stepIndex = api.tutorialStep;
    const step = api.tutorialSteps[stepIndex];
    const complete = this.tutorialCompletedStep === stepIndex;
    const canAdvance = complete || step.kind !== 'practice';
    const progress = stepIndex === 1 && !complete
      ? `<div class="tutorial-purchase-progress" role="status" aria-label="${tr('采购进度', api.language)}"><strong>${this.tutorialPurchased.size}/3</strong></div>`
      : '';
    const instruction = complete ? this.tutorialFeedback || tr('非常棒！', api.language) : step.text;
    const startsGame = step.kind === 'finish';
    const actionText = startsGame ? (api.isTutorialReplay ? '继续游戏' : '开始游戏') : canAdvance ? '下一步' : '跳过';
    const action = actionButton(tr(actionText, api.language), canAdvance ? 'next-tutorial' : 'skip-tutorial', false, startsGame ? 'data-tutorial-start' : '');
    const intro = stepIndex === 0 && !complete ? `${tr(api.isTutorialReplay ? '新手教程（保留本局进度）' : '新手教程（不影响开局）', api.language)} <span aria-hidden="true">·</span> ` : '';
    const headingType = step.kind === 'info' ? '说明' : '任务';
    const tasks = api.tutorialSteps.filter(item => item.kind !== 'info');
    const taskProgress = step.kind !== 'info'
      ? `<span class="tutorial-step-number">${tasks.indexOf(step) + 1}/${tasks.length}</span>`
      : '';
    return `<section class="tutorial-panel" role="dialog" aria-modal="false" aria-labelledby="tutorial-panel-heading" aria-describedby="tutorial-task-instruction">
      <header class="tutorial-panel-header">
        <h1 class="tutorial-panel-heading" id="tutorial-panel-heading">
          <span class="tutorial-hat" aria-hidden="true"></span>
          <span class="tutorial-heading-label">${intro}${tr(headingType, api.language)}</span>
          ${taskProgress}
        </h1>
        <button type="button" class="tutorial-close ui-press ui-focus" data-action="close-tutorial" aria-label="${tr('关闭指引', api.language)}">${icon('close')}</button>
      </header>
      <div class="tutorial-task-card">
        <span class="tutorial-hat tutorial-hat-watermark" aria-hidden="true"></span>
        <h2 class="tutorial-task-title${complete ? ' is-success' : ''}" id="tutorial-task-instruction"${complete ? ' role="status"' : ''}>${escapeHTML(instruction)}</h2>
        ${progress}
      </div>
      <footer class="tutorial-task-actions">${action}</footer>
    </section>`;
  }

  private finishTutorialPractice() {
    const api = this.api;
    if (!api) return;
    this.resetTutorialPractice();
    this.localMode = null;
    api.closeTutorial();
  }

  private moveToNextPracticeStep() {
    const api = this.api;
    if (!api || api.tutorialStep === null) return;
    const current = api.tutorialStep;
    if (current === api.tutorialSteps.length - 1) { this.finishTutorialPractice(); return; }
    if (current === 2) { this.tutorialMenuPeek = false; this.menuExpanded = false; }
    if (current === 3) this.tutorialStationPeek = false;
    this.tutorialFeedback = '';
    this.tutorialFeedbackTarget = '';
    this.tutorialCompletedStep = null;
    this.localMode = null;
    api.nextTutorial();
  }

  private fit() {
    const viewport = window.visualViewport;
    const width = viewport?.width || window.innerWidth;
    const height = viewport?.height || window.innerHeight;
    const scale = Math.min(width / 940, height / GAME_STAGE_HEIGHT, 1);
    this.element('frame').style.width = `${940 * scale}px`;
    this.element('frame').style.height = `${GAME_STAGE_HEIGHT * scale}px`;
    this.element('game').style.transform = `scale(${scale})`;
    if (this.api?.tutorialStep !== null && this.api) this.positionTutorial();
  }

  private positionTutorial() {
    const api = this.api;
    if (!api || api.tutorialStep === null) return;
    const panel = this.element('tutorial-panel');
    const height = panel.offsetHeight;
    if (this.activeMode === 'station') {
      this.element('overlay').style.setProperty('--tutorial-panel-height', `${height}px`);
    }
    const step = api.tutorialSteps[api.tutorialStep];
    const targets = Array.from(document.querySelectorAll<HTMLElement>(this.tutorialFeedbackTarget || step.target));
    if (!targets.length) return;
    const stage = this.element('game').getBoundingClientRect();
    const scale = stage.width / 940;
    const bounds = targets.map(element => element.getBoundingClientRect());
    const left = Math.max(0, (Math.min(...bounds.map(rect => rect.left)) - stage.left) / scale - 12);
    const top = Math.max(0, (Math.min(...bounds.map(rect => rect.top)) - stage.top) / scale - 12);
    const right = Math.min(940, (Math.max(...bounds.map(rect => rect.right)) - stage.left) / scale + 12);
    const bottom = Math.min(GAME_STAGE_HEIGHT, (Math.max(...bounds.map(rect => rect.bottom)) - stage.top) / scale + 12);
    const cutout = this.element('tutorial-cutout');
    Object.entries({ x:left, y:top, width:right-left, height:bottom-top }).forEach(([name,value]) => cutout.setAttribute(name, String(value)));
    const spotlight = this.element('tutorial-spotlight');
    Object.assign(spotlight.style, { left:`${left}px`, top:`${top}px`, width:`${right-left}px`, height:`${bottom-top}px` });
    // Choose the side with room so the explanation never covers the area being taught.
    const below = GAME_STAGE_HEIGHT - bottom - 28 - 24;
    const above = top - 28 - 24;
    const aboveTarget = Math.max(24, top - 28 - height);
    let panelTop = below < height && below < above ? aboveTarget : bottom + 28;
    const gameModal = this.element('modal');
    if (!gameModal.hidden && this.activeMode === 'station') {
      const modalBounds = gameModal.getBoundingClientRect();
      const modalTop = (modalBounds.top - stage.top) / scale;
      const modalBottom = (modalBounds.bottom - stage.top) / scale;
      const candidates = [panelTop, 24, GAME_STAGE_HEIGHT - height - 24]
        .map(value => Math.max(24, Math.min(GAME_STAGE_HEIGHT - height - 24, value)))
        .filter((value, index, all) => all.indexOf(value) === index);
      const overlap = (candidate: number) => Math.max(0, Math.min(candidate + height, modalBottom) - Math.max(candidate, modalTop));
      panelTop = candidates.sort((a, b) => overlap(a) - overlap(b))[0] ?? panelTop;
    }
    panel.style.top = `${panelTop}px`;
    panel.dataset.placement = panelTop > bottom ? 'below' : 'above';
    spotlight.dataset.target = step.target;
  }

  private renderCustomers(html: string) {
    const target = this.element('customers');
    if (target.dataset.rendered === html) return;
    const template = document.createElement('template');
    template.innerHTML = html;
    const incoming = Array.from(template.content.children) as HTMLElement[];
    const previous = Array.from(target.children) as HTMLElement[];
    const previousById = new Map(previous.map(node => [node.dataset.customerOrder || '', node]));
    const oldLeft = new Map(previous.map(node => [node.dataset.customerOrder || '', node.getBoundingClientRect().left]));
    const active = document.activeElement as HTMLElement | null;
    const focusedOrder = active && target.contains(active) ? active.closest<HTMLElement>('[data-order]')?.dataset.order : null;
    // 暂停（含新手指引）时顾客直接就位：入场动画会让 positionTutorial 取到滑入途中的坐标，
    // 导致高亮框落错位置；暂停态本也不需要有顾客滑入。
    const allowEntrance = this.customersRendered && !this.api?.state.isPaused;
    const nextNodes = incoming.map((next, index) => {
      const id = next.dataset.customerOrder || '';
      const node = previousById.get(id);
      if (!node) {
        if (allowEntrance) {
          next.classList.add('customer-arriving');
          next.style.animationDelay = `${index * 70}ms`;
          next.addEventListener('animationend', () => next.classList.remove('customer-arriving'), { once:true });
          next.addEventListener('animationend', () => { next.style.animationDelay = ''; }, { once:true });
        }
        return next;
      }
      previousById.delete(id);
      node.setAttribute('aria-label', next.getAttribute('aria-label') || '顾客');
      node.innerHTML = next.innerHTML;
      return node;
    });
    previousById.forEach(node => node.remove());
    nextNodes.forEach(node => target.appendChild(node));

    if (allowEntrance) {
      nextNodes.forEach(node => {
        const before = oldLeft.get(node.dataset.customerOrder || '');
        if (before === undefined || node.classList.contains('customer-arriving')) return;
        const delta = before - node.getBoundingClientRect().left;
        if (Math.abs(delta) < 1) return;
        node.style.transition = 'none';
        node.style.transform = `translateX(${delta}px)`;
      });
      void target.offsetWidth;
      nextNodes.forEach(node => {
        if (node.classList.contains('customer-arriving') || !node.style.transform) return;
        node.style.transition = 'transform 460ms cubic-bezier(.22,.72,.24,1)';
        node.style.transform = '';
        node.addEventListener('transitionend', event => {
          if (event.propertyName === 'transform') node.style.transition = '';
        }, { once:true });
      });
    }
    this.customersRendered = true;
    target.dataset.rendered = html;
    if (focusedOrder) {
      Array.from(target.querySelectorAll<HTMLElement>('[data-order]'))
        .find(element => element.dataset.order === focusedOrder)?.focus({ preventScroll:true });
    }
  }

  // Preserve keyboard focus and the scroll position when a clock updates a list.
  private html(id: string, html: string) {
    const target = this.element(id);
    if (target.dataset.rendered === html) return;
    const focus = document.activeElement as HTMLElement | null;
    const key = focus && target.contains(focus) ? ['data-action', 'data-order', 'data-stove', 'data-buy', 'id'].map(name => [name, focus.getAttribute(name)]).find(([, value]) => value) : null;
    const scroll = target.scrollLeft;
    const scrollTop = target.scrollTop;
    target.innerHTML = html;
    target.dataset.rendered = html;
    target.scrollLeft = scroll;
    target.scrollTop = scrollTop;
    if (key) Array.from(target.querySelectorAll<HTMLElement>('button,select,input')).find(el => el.getAttribute(key[0]!) === key[1])?.focus({ preventScroll: true });
  }

  private spawnHudDelta(element:HTMLElement,delta:number) {
    const host=element.parentElement;
    if(!host||window.matchMedia('(prefers-reduced-motion: reduce)').matches)return;
    host.querySelectorAll('.hud-delta').forEach(node=>node.remove());
    const badge=document.createElement('span');
    badge.className=`hud-delta ${delta>0?'is-up':'is-down'}`;
    badge.textContent=`${delta>0?'+':'-'}￥${Math.abs(delta).toFixed(1)}`;
    badge.setAttribute('aria-hidden','true');
    host.appendChild(badge);
    badge.addEventListener('animationend',()=>badge.remove(),{once:true});
  }

  private updateHudNumber(element:HTMLElement,label:string,delta:number,animate:boolean,showDelta=false) {
    element.classList.add('hud-number');
    if(element.textContent!==label)element.textContent=label;
    if(!animate){element.classList.remove('hud-increase','hud-decrease');element.onanimationend=null;return;}
    if(delta===0)return;
    element.classList.remove('hud-increase','hud-decrease');
    void element.offsetWidth;
    element.classList.add(delta>0?'hud-increase':'hud-decrease');
    element.onanimationend=()=>{element.classList.remove('hud-increase','hud-decrease');};
    if(showDelta)this.spawnHudDelta(element,delta);
  }

  update(api: KitchenGame) {
    this.api = api;
    const tutorialActive = api.tutorialStep !== null;
    if (tutorialActive && !this.wasTutorialActive) this.resetTutorialPractice();
    if (!tutorialActive && this.wasTutorialActive) this.resetTutorialPractice();
    this.wasTutorialActive = tutorialActive;
    const { state, restaurant, language } = api;
    const text = (value: string) => tr(value, language);
    if (api.showHomepage) this.menuExpanded = false;
    this.element('homepage').hidden = !api.showHomepage;
    this.element('game').classList.toggle('homepage-open',api.showHomepage);
    this.element('home-record-title').textContent = text('我的记录');
    this.element('home-best-label').textContent = text('最高余额');
    this.element('home-best').textContent = api.bestBalance !== null ? `￥${api.bestBalance.toFixed(1)}` : api.recordLoading ? '…' : (api.recordSaved ? text('暂无记录') : '—');
    this.element('home-best').classList.toggle('is-empty',api.bestBalance === null);
    this.element('home-best').setAttribute('aria-busy',String(api.recordLoading));
    this.element('home-record-note').hidden = api.recordLoading || api.recordSaved;
    this.element('home-record-note').textContent = text(api.bestBalance === null ? '历史记录暂时无法读取' : '当前记录暂未保存到本机');
    this.element('home-start-label').textContent = text('开始游戏');
    this.element('home-leaderboard-label').textContent = text('查看排行榜');
    [['freezer-title','食材冷藏柜'],['freezer-temperature-label','冷藏温度'],['freezer-equipment','商用冷藏设备'],['freezer-status-label','运行中']].forEach(([id,label]) => {
      const element = document.getElementById(id);
      const translated = text(label);
      if (element && element.textContent !== translated) element.textContent = translated;
    });
    (this.element('home-start') as HTMLButtonElement).disabled = false;
    (this.element('home-leaderboard') as HTMLButtonElement).disabled = false;
    const previous=this.previousHud;
    const newRound=state.gameStatus==='playing'&&previous&&(previous.status!=='playing'||state.timeLeft>previous.timeLeft);
    const animateHud=Boolean(previous&&!api.showHomepage&&state.gameStatus!=='idle'&&!newRound);
    const amount = this.element('money');
    const amountLabel = state.money.toFixed(1).replace(/\.0$/, '');
    amount.parentElement?.classList.toggle('is-compact', amountLabel.length >= 6);
    amount.closest('.money')?.setAttribute('aria-label', `${text('资金')} ￥${amountLabel}`);
    this.updateHudNumber(amount,amountLabel,previous?state.money-previous.money:0,animateHud,true);
    const reputation = document.querySelector('.reputation');
    if (reputation) {
      const unavailableDishCount = state.unavailableRecipeIds?.length ?? 0;
      const popularityCap = getPopularityCap(unavailableDishCount);
      const capped = unavailableDishCount > 0;
      const currentLabel = capped ? String(state.popularity) : `${state.popularity}%`;
      const capLabel = capped ? ` / ${popularityCap}` : '';
      reputation.setAttribute('aria-label', `${text('人气')} ${currentLabel}${capLabel}`);
      let currentElement = reputation.querySelector<HTMLElement>('.reputation-current');
      let capElement = reputation.querySelector<HTMLElement>('.reputation-cap');
      if (!currentElement) {
        currentElement = reputation.querySelector<HTMLElement>('span');
        currentElement?.classList.add('reputation-current');
      }
      if (!capElement && currentElement) {
        capElement = document.createElement('span');
        capElement.className = 'reputation-cap';
        currentElement.after(capElement);
      }
      if (currentElement && capElement) {
        capElement.hidden = !capped;
        capElement.textContent = capLabel;
        this.updateHudNumber(currentElement,currentLabel,previous?state.popularity-previous.popularity:0,animateHud);
      }
    }
    this.previousHud={money:state.money,popularity:state.popularity,timeLeft:state.timeLeft,status:state.gameStatus};
    this.element('header-brand').setAttribute('alt', language === 'en' ? 'Kitchen Master' : '厨房大师');
    const pausePressed = state.isPaused;
    this.element('pause').innerHTML = icon(pausePressed ? 'play' : 'pause');
    this.element('pause').setAttribute('aria-pressed', String(pausePressed));
    this.element('pause').setAttribute('aria-label', text(pausePressed ? '继续游戏' : '暂停游戏'));
    this.element('pause-ribbon').hidden = !state.isPaused || api.showHomepage;
    this.element('pause-ribbon').textContent = text('营业已暂停');
    const timeLabel = api.formatTime(state.timeLeft);
    const timer = this.element('timer');
    const shiftActive = state.gameStatus === 'playing';
    this.element('time-left').textContent = timeLabel;
    timer.setAttribute('aria-label', `${text('剩余营业时间')} ${timeLabel}`);
    timer.classList.toggle('is-urgent', shiftActive && state.timeLeft <= SHIFT_URGENT_TIME);
    const shiftWarning = this.element('shift-warning');
    const warningText = shiftActive && state.timeLeft <= SHIFT_BELL_TIME && state.timeLeft > SHIFT_BELL_TIME - 3 ? text('最后 30 秒') : '';
    if (shiftWarning.textContent !== warningText) shiftWarning.textContent = warningText;
    this.element('settings').setAttribute('aria-label', text('游戏设置'));
    this.element('settings').setAttribute('aria-expanded', String(api.isSettingsOpen));
    this.element('close-modal').setAttribute('aria-label', text('关闭'));

    const orders = api.showHomepage ? restaurant.recipes.slice(0, getMaxCustomers(state.popularity)).map((recipe, i) => ({ id: `preview-${i}`, dishId: recipe.id, expiryTime: 80, maxTime: 80, type: CUSTOMER_PORTRAITS[i], portraitId: CUSTOMER_PORTRAITS[i], isCooking: false })) : state.activeOrders;
    // 首页阶段不下载游戏区图片（顾客/灶台/食材/锅具），进入游戏后再加载。
    deferGameImages = api.showHomepage;
    this.renderCustomers(orders.map((order, i) => {
      const recipe = restaurant.recipes.find(item => item.id === order.dishId);
      if (!recipe) return '';
      const ready = state.stoves.some(stove => stove.isDone && stove.dishId === order.dishId);
      const status = ready ? text('上菜') : order.isCooking ? text('制作中') : text('烹饪');
      const stateName=ready?'ready':order.isCooking?'cooking':'waiting';
      const stateIcon=ready?'<path d="m5 12 4 4L19 6"/>':order.isCooking?'<circle cx="12" cy="12" r="8"/><path d="M12 7v5l3 2"/>':'';
      const action=stateName==='waiting'?`<span class="order-price">￥${recipe.salePrice}</span><span class="order-status-label">${text('烹饪')}</span>`:`<span class="order-status-label">${status}</span>`;
      const patiencePercent = Math.max(0, Math.min(100, order.expiryTime / order.maxTime * 100));
      const isUrgent = order.expiryTime <= 20;
      return `<article class="customer" data-customer-order="${order.id}" aria-label="顾客 ${i + 1}">${img(api.customerPortraits[order.portraitId], 'customer-art')}
        <span class="patience${isUrgent ? ' is-urgent' : ''}" role="meter" aria-label="顾客耐心" aria-valuenow="${order.expiryTime}" aria-valuemin="0" aria-valuemax="${order.maxTime}"><i style="height:${patiencePercent}%" aria-hidden="true"></i></span>
        <button class="order-bubble ui-press ui-focus${ready ? ' is-ready' : ''}${isUrgent ? ' is-urgent' : ''}" data-order="${order.id}" aria-label="${escapeHTML(recipe.name)}：${status}"${disabled(api.showHomepage || state.isPaused || (order.isCooking && !ready))}>
          <span class="order-status status-${stateName}">${stateIcon?`<svg viewBox="0 0 24 24" aria-hidden="true">${stateIcon}</svg>`:''}${action}</span>${img(recipe.image || '', 'dish-image', recipe.name)}
          <span class="dish-name">${escapeHTML(recipe.name)}</span><span class="served-label">已上菜 ✓</span>
        </button></article>`;
    }).join(''));
    this.element('customers').setAttribute('aria-label', `${orders.length} 位顾客`);

    this.html('stoves', state.stoves.map(stove => {
      const pot = restaurant.cookwareTypes.find(item => item.id === stove.cookwareId);
      const recipe = restaurant.recipes.find(item => item.id === stove.dishId);
      const installing = stove.installTimeLeft > 0;
      const unaffordable = !stove.isInstalled && !installing && state.money < restaurant.stoveInstallCost;
      const label = !stove.isInstalled ? installing ? `安装中 ${stove.installTimeLeft}s` : `${text('建造灶台')} ￥${restaurant.stoveInstallCost}` : stove.isCooking ? `${recipe?.name} ${stove.timeRemaining}s` : stove.isDone ? `${recipe?.name} · ${text('已做好')}` : pot?.name || text('放置锅具');
      // 未安装的灶台位：建造灶台独占一行，价格与耗时放第二行；按钮本身已显示文案，不再重复悬浮气泡
      const stationContent = !stove.isInstalled ? installing ? escapeHTML(label) : `<span class="station-build-title">${text('建造灶台')}</span><span class="station-build-info"><span>￥${restaurant.stoveInstallCost}</span><span>⏱ ${restaurant.stoveInstallTime}s</span></span>` : '';
      const stoveCooking = stove.isCooking;
      return `<button class="stove ui-press ui-focus${stoveCooking ? ' is-cooking' : ''}${stove.isDone ? ' is-done' : ''}${!stove.isInstalled ? ' is-locked' : ''}${unaffordable ? ' is-unaffordable' : ''}" data-stove="${stove.id}" aria-label="灶台 ${stove.id + 1}：${escapeHTML(label)}"${disabled(api.showHomepage || state.isPaused || installing || unaffordable)}>
        <span class="burner" aria-hidden="true"></span>${pot ? img(pot.visualAsset, 'cookware') : ''}${stove.isInstalled ? `<span class="stove-name">${escapeHTML(pot?.name || label)}</span>` : ''}
        ${!stove.isInstalled ? `<span class="station-label">${stationContent}</span>` : recipe && (stoveCooking || stove.isDone) ? `<span class="station-dish">${img(recipe.image || '')}<span>${escapeHTML(label)}</span></span><span class="station-progress"><i style="width:${stove.isDone ? 100 : stove.progress}%"></i></span>` : !pot ? `<span class="station-label">＋<small>${text('放置锅具')}</small></span>` : ''}
      </button>`;
    }).join(''));

    this.html('ingredients', Object.values(restaurant.ingredients).filter((item): item is Ingredient => Boolean(item)).sort((a, b) => a.price - b.price).map(item => {
      const deliveries = state.pendingDeliveries.filter(delivery => delivery.ingredientId === item.id);
      return ingredientMarkup(item, state.inventory[item.id], state.isPaused || api.showHomepage, state.money,
        deliveries.length, deliveries.length ? Math.min(...deliveries.map(delivery => delivery.timeLeft)) : 0, api.ingredientHint.ids.includes(item.id));
    }).join(''));
    // 游戏区图片渲染完毕，恢复真实 src 渲染，避免影响菜单/结算等弹窗里的图片。
    deferGameImages = false;

    const toast = this.element('toast');
    const showToast = Boolean(api.notification);
    toast.textContent = showToast ? text(api.notification!.msg) : '';
    toast.classList.toggle('visible', showToast);
    toast.classList.toggle('is-error', showToast && api.notification?.type === 'error');
    toast.classList.toggle('is-success', showToast && api.notification?.type === 'success');
    toast.classList.toggle('is-neutral', showToast && api.notification?.type === 'neutral');
    let mode: ModalMode = this.localMode;
    if (api.showHomepage) mode = this.localMode === 'leaderboard' ? 'leaderboard' : null;
    else if (api.roundConfirmation) mode = api.roundConfirmation === 'restart' ? 'exit' : 'tutorial-confirm';
    else if (api.showResults) mode = this.localMode === 'leaderboard' ? 'leaderboard' : 'results';
    else if (api.tutorialStep !== null) mode = this.localMode === 'station' ? 'station' : 'tutorial';
    else if (api.state.gameStatus === 'ended') mode = 'sellout';
    else if (api.isSettingsOpen) mode = 'settings';
    this.renderInlineMenu(mode);
    this.modal(mode);
  }

  private setMenuExpanded(expanded: boolean) {
    if (this.menuExpanded === expanded) return;
    this.menuExpanded = expanded;
    this.api?.playMenuSfx(expanded);
    void vibrate('medium', 120);
  }

  private renderInlineMenu(mode: ModalMode) {
    const api = this.api!;
    const expanded = this.menuExpanded || mode === 'menu';
    const button = this.element('menu') as HTMLButtonElement;
    const panel = this.element('inline-menu-panel') as HTMLElement & { inert: boolean };
    const sheet = this.element('inline-menu-cards');
    const hasUnavailableRecipes = (api.state.unavailableRecipeIds?.length ?? 0) > 0;
    const english = api.language === 'en';
    this.element('game').querySelector('.scene')?.classList.toggle('menu-expanded', expanded);
    button.setAttribute('aria-expanded', String(expanded));
    button.setAttribute('aria-label', tr(expanded ? '折叠菜单' : '展开菜单', api.language));
    this.element('menu-button-label').textContent = tr('菜单', api.language);
    this.element('menu-toggle-mark').textContent = expanded ? '−' : '+';
    panel.setAttribute('aria-hidden', String(!expanded));
    panel.inert = !expanded;
    panel.lang = api.language;
    sheet.lang = api.language;
    sheet.setAttribute('aria-label', english ? 'Six dishes' : '六道菜');
    sheet.classList.toggle('has-off-menu', hasUnavailableRecipes);
    const cap = this.element('menu-popularity-cap');
    cap.hidden = !hasUnavailableRecipes;
    const popularityCap = getPopularityCap(api.state.unavailableRecipeIds?.length ?? 0);
    cap.textContent = english ? `Popularity cap: ${popularityCap}` : `人气上限：${popularityCap}`;
    // Keep the menu art lazy-loaded on the home screen; refresh its cards when opened.
    if (expanded) this.html('inline-menu-cards', api.sortedRecipes.map(recipe => this.recipeCard(recipe)).join(''));
  }

  private recipeCard(recipe: Recipe) {
    const api = this.api!;
    const english = api.language === 'en';
    const isUnavailable = api.state.unavailableRecipeIds?.includes(recipe.id) ?? false;
    const needs = Object.entries(recipe.ingredients).map(([id, count]) => {
      const item = api.ingredients[id as IngredientId]!;
      return `<span>${img(ingredientArt(item), '', item.name)}${count > 1 ? `<b>×${count}</b>` : ''}</span>`;
    }).join('');
    const wok = recipe.requiredStationType === 'wok';
    const pot = english ? (wok ? 'Wok' : 'Pot') : (wok ? '炒锅' : '煮锅');
    const action = isUnavailable ? 'put-on-menu' : 'request-take-down';
    const blocked = api.state.gameStatus !== 'playing' || api.state.isPaused;
    return `<article class="menu-card${isUnavailable ? ' is-off-menu' : ''}" data-recipe="${escapeHTML(recipe.id)}">
      <div class="menu-card-top">${img(recipe.image, 'menu-dish', recipe.name)}
        <div class="menu-card-heading"><h2>${escapeHTML(recipe.name)}</h2><strong class="menu-price">￥${recipe.salePrice}</strong></div>
      </div>
      <div class="menu-needs" role="group" aria-label="${english ? 'Ingredients' : '所需食材'}"><div class="menu-needs-items">${needs}</div></div>
      ${isUnavailable ? `<span class="menu-soldout-badge" role="status">${english ? 'SOLD OUT' : '已售罄'}</span>` : ''}
      <div class="menu-card-bottom"><footer><span>${img('./assets/menu-clock.svg')}${recipe.cookingTime}${english ? 's' : ' 秒'}</span>
        <span role="img" aria-label="${escapeHTML(pot)}">${img(wok ? './assets/menu-wok.svg' : './assets/menu-boiling.svg')}</span></footer>
        <div class="menu-management">${actionButton(english ? (isUnavailable ? 'List' : 'Take down') : (isUnavailable ? '上架' : '下架'), action, blocked, `data-recipe-action="${escapeHTML(recipe.id)}"`)}</div>
      </div>
    </article>`;
  }

  private modal(mode: ModalMode) {
    const api = this.api!;
    const overlay = this.element('overlay');
    const tutorialActive = api.tutorialStep !== null;
    const tutorialPanel = this.element('tutorial-panel');
    tutorialPanel.hidden = !tutorialActive;
    if (tutorialActive) this.html('tutorial-panel', this.tutorialTaskCard());
    const taskComplete = api.tutorialStep !== null && this.tutorialCompletedStep === api.tutorialStep;
    const taskJustCompleted = taskComplete && this.renderedTutorialCompletedStep !== api.tutorialStep;
    document.querySelector('.reputation')?.classList.toggle('dish-confirm-highlight', mode === 'dish-confirm');
    document.querySelector('.topbar')?.classList.toggle('dish-confirm-active', mode === 'dish-confirm');
    if (mode === 'menu') {
      const game = this.element('game');
      if (overlay.parentElement !== game) game.appendChild(overlay);
      overlay.className = 'overlay';
      this.element('modal').hidden = true;
      overlay.setAttribute('aria-hidden', 'true');
      (overlay as HTMLElement & { inert: boolean }).inert = true;
      this.element('tutorial-highlight').hidden = true;
      this.activeMode = 'menu';
      Array.from(game.children).forEach(child => {
        if (child === overlay || child.id === 'toast') return;
        (child as HTMLElement & { inert: boolean }).inert = Boolean(api.showHomepage && child.id !== 'homepage');
      });
      this.renderedTutorialStep = api.tutorialStep;
      return;
    }
    // A full-page leaderboard must not inherit the game's canvas scaling.
    const parent = mode === 'leaderboard' ? document.body : this.element('game');
    if (overlay.parentElement !== parent) parent.appendChild(overlay);
    const changed = this.activeMode !== mode;
    const lessonAdvanced = api.tutorialStep !== this.renderedTutorialStep;
    const roundConfirm = mode === 'exit' || mode === 'tutorial-confirm';
    this.activeMode = mode;
    overlay.classList.remove('menu-open');
    overlay.classList.toggle('settings-open', mode === 'settings');
    overlay.classList.toggle('station-open', mode === 'station');
    overlay.classList.toggle('tutorial-open', tutorialActive);
    overlay.classList.toggle('round-confirm-open', roundConfirm);
    overlay.classList.toggle('round-end-open', mode === 'sellout' || mode === 'results' || mode === 'leaderboard');
    overlay.classList.toggle('sellout-open', mode === 'sellout');
    overlay.classList.toggle('results-open', mode === 'results');
    overlay.classList.toggle('leaderboard-open', mode === 'leaderboard');
    this.element('tutorial-highlight').hidden = !tutorialActive;
    const modal = this.element('modal');
    modal.hidden = !mode || mode === 'tutorial';
    modal.style.top = '';
    modal.style.maxHeight = '';
    modal.setAttribute('aria-labelledby',mode === 'leaderboard' ? 'board-title' : 'modal-title');
    if (mode === 'dish-confirm') modal.setAttribute('aria-describedby', 'dish-confirm-description');
    else if (roundConfirm) modal.setAttribute('aria-describedby', 'round-confirm-description');
    else modal.removeAttribute('aria-describedby');
    const overlayOpen = Boolean(mode) || tutorialActive;
    overlay.classList.toggle('open', overlayOpen);
    overlay.setAttribute('aria-hidden', String(!overlayOpen));
    (overlay as HTMLElement & { inert: boolean }).inert = !overlayOpen;
    Array.from(this.element('game').children).forEach(child => {
      if (child === overlay || child.id === 'toast') return;
      (child as HTMLElement & { inert: boolean }).inert = (Boolean(mode) && mode !== 'tutorial') || (api.showHomepage && child.id !== 'homepage');
    });
    if (!mode && !tutorialActive) {
      if (changed && this.trigger?.isConnected) this.trigger.focus({ preventScroll: true });
      this.renderedTutorialStep = null;
      this.renderedTutorialCompletedStep = taskComplete ? api.tutorialStep : null;
      return;
    }
    let title = '', content = '';
    const text = (value: string) => tr(value, api.language);
    switch (mode) {
      case 'dish-confirm': {
        const recipe = api.recipes.find(item => item.id === this.pendingRecipeId);
        if (!recipe) { this.localMode = null; break; }
        const currentCap = getPopularityCap(api.state.unavailableRecipeIds?.length ?? 0);
        const nextCap = getPopularityCap((api.state.unavailableRecipeIds?.length ?? 0) + 1);
        const nextPopularity = Math.min(nextCap, Math.max(0, api.state.popularity - 25));
        title = text('确认下架菜品？');
        const warning = api.language === 'en'
          ? `Taking ${recipe.name} off the menu deducts 25 popularity points and lowers the cap to ${nextCap}. Popularity/cap: ${api.state.popularity} / ${currentCap} → ${nextPopularity} / ${nextCap}. Continue?`
          : `下架「${recipe.name}」会扣除25点人气，并将人气上限降至${nextCap}。本次人气/上限：${api.state.popularity} / ${currentCap} → ${nextPopularity} / ${nextCap}。确定下架吗？`;
        content = `<p class="dialog-copy dish-confirm-warning" id="dish-confirm-description">${escapeHTML(warning)}</p><div class="dish-confirm-actions">${actionButton(text('确认下架'), 'confirm-take-down')}${actionButton(text('取消'), 'cancel-take-down')}</div>`;
        break;
      }
      case 'settings': {
        title = text('游戏设置');
        const settingsButton = (action: string, glyph: string, label: string, value?: string, enabled?: boolean) => {
          const isSwitch = enabled !== undefined;
          const labelHTML = escapeHTML(label);
          const attributes = isSwitch ? `role="switch" aria-label="${labelHTML}" aria-checked="${enabled}"`
            : action === 'language' ? 'id="settings-language"' : '';
          return `<button type="button" class="logic-button ui-press ui-focus" data-action="${action}" ${attributes}>${icon(glyph)}<span class="settings-copy">${labelHTML}${value ? `：<span class="settings-value">${escapeHTML(value)}</span>` : ''}</span><span class="${isSwitch ? 'settings-switch' : 'settings-chevron'}" aria-hidden="true"></span></button>`;
        };
        const audioState = (enabled: boolean) => text(enabled ? '已开启' : '已关闭');
        content = `<div class="settings-list">
          <div class="settings-preferences">
            ${settingsButton('language', 'globe', text('语言'), api.language === 'zh' ? '中文' : 'English')}
            ${settingsButton('bgm', 'music', text('背景音乐'), audioState(!api.isBgmMuted), !api.isBgmMuted)}
            ${settingsButton('sound', 'sound', text('音效'), audioState(!api.isMuted), !api.isMuted)}
          </div>
          <div class="settings-actions">
            ${settingsButton('tutorial', 'gamepad', text('游戏教程'))}
            ${settingsButton('exit', 'restart', text('重新开始'))}
          </div>
        </div>
        <div class="settings-art" aria-hidden="true"><span class="tutorial-hat tutorial-hat-watermark"></span>${icon('utensils')}</div>`;
        break;
      }
      case 'station': {
        const stove = api.state.stoves.find(item => item.id === this.stationId);
        if (!stove) break;
        title = `${text('灶台')} ${stove.id + 1}`;
        if (stove.isCooking || stove.isDone) {
          const recipe = api.recipes.find(item => item.id === stove.dishId);
          const order = api.state.activeOrders.find(item => item.dishId === stove.dishId);
          const status = stove.isCooking ? `${text('制作中')} ${stove.timeRemaining}s` : text('已做好');
          const serve = stove.isDone && order ? actionButton(text('上菜'), `serve:${order.id}`, api.state.isPaused) : '';
          const clear = actionButton(text(stove.isCooking ? '取消制作' : '丢弃菜品'), `${stove.isCooking ? 'cancel' : 'discard'}:${stove.id}`, api.state.isPaused);
          content = `<article class="station-card station-dish-card">
            <div class="station-card-body">${img(recipe?.image || '', 'station-card-image')}
              <div class="station-card-copy"><h2>${escapeHTML(recipe?.name)}</h2><p class="station-stock">${escapeHTML(status)}</p></div>
            </div>
            <div class="station-footer">${serve}${clear}</div>
          </article>`;
        } else {
          const cards = api.restaurant.cookwareTypes.map(pot => {
            const equipped = stove.cookwareId === pot.id;
            const stock = api.state.cookwareInventory[pot.id] || 0;
            const label = equipped ? text('使用中') : stock ? text('装备') : `${text('购买并装备')} ￥${pot.price}`;
            const blocked = equipped || api.state.isPaused || (!stock && api.state.money < pot.price);
            return `<article class="station-card${equipped ? ' is-equipped' : ''}" data-cookware="${escapeHTML(pot.id)}">
              <div class="station-card-body">${img(pot.visualAsset, 'station-card-image')}
                <div class="station-card-copy">
                  <h2>${escapeHTML(pot.name)}</h2>
                  <p class="station-card-description">${escapeHTML(pot.description)}</p>
                  <p class="station-stock">${text('仓库')} ×${stock}</p>
                </div>
              </div>
              ${actionButton(label, `equip:${pot.id}`, blocked)}
            </article>`;
          }).join('');
          const remove = stove.cookwareId ? `<div class="station-footer">${actionButton(text('撤下当前锅具'), `remove:${stove.id}`, api.state.isPaused)}</div>` : '';
          content = `<p class="station-help">${text('选择锅具。换下的锅具会存回仓库。')}</p><div class="station-cookware-grid">${cards}</div>${remove}`;
        }
        break;
      }
      case 'tutorial': {
        title = '';
        content = '';
        break;
      }
      case 'exit':
      case 'tutorial-confirm': {
        const restart = mode === 'exit';
        title = text(restart ? '确认重新开始？' : '查看游戏教程？');
        const copy = text(restart ? '重新开始后，本局进度将清空。' : '当前游戏已暂停。看完教程后，将从原进度继续。');
        content = `<div class="tutorial-task-card round-confirm-copy">
          <span class="tutorial-hat tutorial-hat-watermark" aria-hidden="true"></span>
          <p id="round-confirm-description">${escapeHTML(copy)}</p>
        </div><div class="round-confirm-actions">
          ${actionButton(text('继续游戏'), 'close')}
          ${actionButton(text(restart ? '确认重新开始' : '看教程'), restart ? 'start' : 'begin-tutorial-replay')}
        </div>`;
        break;
      }
      case 'sellout':
        title = text('仓库清仓');
        content = `<p class="dialog-copy">${text('剩余食材按半价折现')}</p>${this.balanceSummary()}<p class="ending-note">${text('清仓入账')} +￥${(api.selloutAmount || 0).toFixed(1)}${text('，已计入余额')}</p><div class="ending-actions">${actionButton(text(api.selloutReady ? '确认结算' : '正在清仓…'), 'settle', !api.selloutReady)}</div>`;
        break;
      case 'results': {
        title = text('本局经营成绩');
        // While a clip is generated/published, surface a live percentage so a
        // long finalization never looks like a frozen screen.
        const vp = api.videoProgress || 0;
        const busyVideo = api.videoBusy || api.isSharingRecording;
        const progressBar = busyVideo && vp > 0 && vp < 100
          ? `<div class="video-progress" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${vp}" aria-label="${text('视频进度')}"><span style="width:${vp}%">${vp}%</span></div>` : '';
        // Share video is the dominant action; poster share is secondary;
        // save-video / restart form a compact footer row (restart bottom-right).
        content = `${this.balanceSummary()}<div class="ending-actions">${!api.leaderboardUnavailable ? actionButton(text('查看排行榜'), 'open-leaderboard') : ''}<div class="publish-actions">${actionButton(text(api.isSharingPoster ? '正在制作海报…' : '发布图片笔记'), 'share-poster', api.isSharingPoster || api.isSharingRecording)}${actionButton(text(api.isPublishingComment ? '正在打开评论区…' : '发布成绩评论'), 'publish-comment', api.isPublishingComment)}${actionButton(text(api.isSharingRecording ? '正在准备视频笔记…' : '发布本局视频'), 'share', api.isSharingRecording || api.isSharingPoster)}</div><div class="ending-footer-row">${actionButton(text('保存视频'), 'save-video', api.isSharingRecording || api.isSharingPoster)}${actionButton(text('重新开始'), 'start')}</div></div>${progressBar}${api.posterMessage ? `<p class="ending-note" role="status">${escapeHTML(text(api.posterMessage))}</p>` : ''}${api.recordingMessage ? `<p class="ending-note" role="status">${escapeHTML(text(api.recordingMessage))}</p>` : ''}${api.commentMessage ? `<p class="ending-note" role="status">${escapeHTML(text(api.commentMessage))}</p>` : ''}`;
        break;
      }
      case 'leaderboard': {
        title = text('经营排行榜');
        content = this.leaderboardPage();
        break;
      }
    }
    if (mode !== 'tutorial' && mode !== null) {
      const titleHat = mode === 'settings' ? '<span class="tutorial-hat settings-hat" aria-hidden="true"></span>'
        : roundConfirm ? '<span class="tutorial-hat" aria-hidden="true"></span>' : '';
      this.html('modal-title', `${titleHat}${escapeHTML(title)}`);
      const settingsAction = mode === 'settings' && !changed && document.activeElement instanceof HTMLButtonElement
        && modal.contains(document.activeElement) ? document.activeElement.dataset.action : undefined;
      this.html('modal-content', content);
      if (settingsAction && !modal.contains(document.activeElement)) {
        modal.querySelector<HTMLButtonElement>(`[data-action="${settingsAction}"]`)?.focus({ preventScroll: true });
      }
    }
    if (tutorialActive) this.positionTutorial();
    (this.element('close-modal') as HTMLButtonElement).disabled = mode === 'sellout';
    if (taskJustCompleted) {
      tutorialPanel.querySelector<HTMLButtonElement>('[data-action="next-tutorial"]')?.focus({ preventScroll: true });
    } else if (changed || lessonAdvanced) {
      const step = api.tutorialStep === null ? null : api.tutorialSteps[api.tutorialStep];
      const tutorialTarget = mode === 'tutorial' && step?.kind === 'practice' ? document.querySelector<HTMLElement>(step.target) : null;
      const tutorialNext = step && step.kind !== 'practice' ? tutorialPanel.querySelector<HTMLElement>('[data-action="next-tutorial"]') : null;
      const targetButton = tutorialTarget?.closest<HTMLElement>('button,[tabindex="0"]') || tutorialTarget?.querySelector<HTMLElement>('button:not(:disabled),[tabindex="0"]') || tutorialTarget;
      (targetButton || tutorialNext || this.element('modal-content').querySelector('button:not(:disabled),select') as HTMLElement || tutorialPanel.querySelector<HTMLElement>('[data-action="next-tutorial"],[data-action="skip-tutorial"]') || this.element('close-modal')).focus({ preventScroll: true });
    }
    this.renderedTutorialStep = api.tutorialStep;
    this.renderedTutorialCompletedStep = taskComplete ? api.tutorialStep : null;
  }

  private balanceSummary() {
    const api = this.api!;
    return `<div class="results-list balance-summary"><p class="balance-label">${tr('店铺余额', api.language)}</p><strong class="balance-value">￥${api.state.money.toFixed(1)}</strong></div>`;
  }

  private leaderboardPage() {
    const api=this.api!,text=(value:string)=>tr(value,api.language);
    const back=api.showHomepage?'back-home':'back-results',backLabel=text(api.showHomepage?'返回首页':'返回成绩');
    const button=(label:string,action:string,path:string,blocked=false)=>`<button type="button" class="rank-icon ui-press ui-focus" data-action="${action}" aria-label="${label}"${disabled(blocked)}><svg viewBox="0 0 24 24" aria-hidden="true">${path}</svg><span class="rank-sr">${label}</span></button>`;
    const tabs=([['all','总榜'],['week','周榜'],['day','日榜']] as const).map(([period,label])=>actionButton(text(label),'period:'+period,false,`aria-pressed="${api.leaderboardPeriod===period}"`)).join('');
    const badge=(rank:number)=>rank<=3?`<svg class="rank-crown crown-${rank}" viewBox="0 0 48 48" aria-hidden="true"><path d="m5 13 10 8 9-13 9 13 10-8-5 25H10Z"/><circle cx="5" cy="12" r="3"/><circle cx="24" cy="7" r="3"/><circle cx="43" cy="12" r="3"/><text x="24" y="34" text-anchor="middle">${rank}</text></svg>`:`<span class="rank-number" aria-hidden="true">${rank}</span>`;
    const rows=api.leaderboardRows.map(row=>`<li class="rank-row${row.rank<=3?' podium-'+row.rank:''}" aria-label="${text('第')}${row.rank}${text('名')}，${escapeHTML(row.nickname||text('小红书用户'))}，￥${Number(row.score).toFixed(1)}">${badge(row.rank)}<span class="rank-name" title="${escapeHTML(row.nickname||text('小红书用户'))}">${escapeHTML(row.nickname||text('小红书用户'))}</span><strong class="rank-score">￥${Number(row.score).toFixed(1)}</strong></li>`).join('');
    let list='';
    if(api.leaderboardLoading)list=`<p class="rank-state" role="status">${text('正在加载榜单…')}</p><div class="rank-skeleton" aria-hidden="true">${Array(5).fill('<div><i></i><span></span><b></b></div>').join('')}</div>`;
    else if(api.leaderboardMessage)list=`<div class="rank-state rank-error" role="status"><p>${text(api.leaderboardUnavailable?'当前环境暂不支持排行榜。':'排行榜加载失败，请稍后重试。')}</p>${actionButton(text('重新加载'),'refresh-leaderboard')}</div>`;
    else if(!rows)list=`<p class="rank-state" role="status">${text('本期暂无成绩')}</p>`;
    else list=`<ol class="leaderboard-rows">${rows}</ol>`;
    const exact=api.myRank?.status==='EXACT'&&typeof api.myRank.score==='number';
    const rank=api.leaderboardLoading?text('正在加载…'):exact?(api.language==='en'?'Rank '+api.myRank.rank:`第 ${api.myRank.rank} 名`):api.myRank?.status==='OVER_LIMIT'?'500+':api.myRank?text('本期还没有成绩'):text('个人成绩暂不可用');
    const amount=!api.leaderboardLoading&&exact?'￥'+api.myRank.score.toFixed(1):'—';
    return `<div class="rank-page"><header class="rank-header">${button(backLabel,back,'<path d="m15 5-7 7 7 7"/>')}<h1 id="board-title">${text('经营排行榜')}</h1>${button(text('刷新排行榜'),'refresh-leaderboard','<path d="M20 10a8 8 0 1 0-2 8M20 4v6h-6"/>',api.leaderboardLoading)}</header><div class="leaderboard-tabs" aria-label="${text('排行榜周期')}">${tabs}</div><p class="rank-rule">${text('按结算余额排名 · 同分先达成者靠前')}</p><div class="rank-list" id="rank-list" aria-busy="${api.leaderboardLoading}" tabindex="0" aria-label="${text('排名列表')}">${list}</div><footer class="leaderboard-mine"><svg class="rank-trophy" viewBox="0 0 24 24" aria-hidden="true"><path d="M7 3h10v5a5 5 0 0 1-10 0ZM7 5H3v2a4 4 0 0 0 5 4m9-6h4v2a4 4 0 0 1-5 4m-4 6v4m-4 0h8"/></svg><div><p>${text('我的最高余额')}</p><strong>${rank}</strong></div><strong class="rank-my-score">${amount}</strong></footer></div>`;
  }

  private open(mode: ModalMode, trigger: HTMLElement | null = null) {
    this.trigger = trigger || document.activeElement as HTMLElement;
    this.localMode = mode;
    if (this.api) this.update(this.api);
  }

  private openStation(stoveId: number, trigger: HTMLElement) {
    this.stationId = stoveId;
    this.api?.playCookwareSfx();
    void vibrate('medium', 120);
    this.open('station', trigger);
  }

  private close() {
    const api = this.api!;
    if (this.activeMode === 'sellout') return;
    if (api.tutorialStep !== null) { this.finishTutorialPractice(); return; }
    if (this.activeMode === 'exit' || this.activeMode === 'tutorial-confirm') { api.cancelRoundConfirmation(); return; }
    if (this.activeMode === 'results') { api.returnHome(); return; }
    if (this.activeMode === 'settings') api.closeSettings();
    this.localMode = null;
    this.update(api);
  }

  private click(event: MouseEvent) {
    const api = this.api;
    const target = event.target as Element;
    if (!api || !(target instanceof Element)) return;
    if (target === this.element('overlay')) { if(this.activeMode!=='leaderboard')this.close(); return; }
    const button = target.closest<HTMLButtonElement>('button');
    if (api.tutorialStep !== null) {
      if (!button) return;
      if (button.id === 'close-modal' || button.dataset.action === 'close-tutorial') { this.finishTutorialPractice(); return; }
      const step = api.tutorialStep;
      if (button.disabled) return;
      if (button.dataset.action === 'next-tutorial') {
        if (this.tutorialCompletedStep === step || api.tutorialSteps[step].kind !== 'practice') this.moveToNextPracticeStep();
        return;
      }
      if (button.dataset.action === 'skip-tutorial') {
        if (this.tutorialCompletedStep !== step) this.moveToNextPracticeStep();
        return;
      }
      if (step === 0 && button.dataset.order) {
        if (this.tutorialCompletedStep === step) return;
        const order = api.state.activeOrders.find(item => item.id === button.dataset.order);
        if (!order) return;
        if (api.acceptOrder(order) && this.tutorialCompletedStep !== step) {
          this.completePracticeStep(tr('非常棒！订单已上灶', api.language), '[data-tutorial="stoves"]');
        }
        return;
      }
      if (step === 1 && button.dataset.buy) {
        if (this.tutorialCompletedStep === step) return;
        const id = button.dataset.buy as IngredientId;
        if (!api.buyIngredient(id)) return;
        this.tutorialPurchased.add(id);
        if (this.tutorialPurchased.size >= 3 && this.tutorialCompletedStep !== step) {
          this.completePracticeStep(tr('非常棒！采购完成', api.language));
        }
        return;
      }
      if (step === 2 && button.id === 'menu') {
        if (!this.tutorialMenuPeek) {
          this.tutorialMenuPeek = true;
          this.setMenuExpanded(true);
          this.completePracticeStep(tr('非常棒！菜单已打开', api.language), '.menu-sheet');
        }
        return;
      }
      if (step === 3 && button.dataset.stove) {
        const stove = api.state.stoves.find(item => item.id === Number(button.dataset.stove));
        if (stove?.isInstalled && !stove.isCooking && !stove.isDone) {
          this.tutorialStationPeek = true;
          this.openStation(stove.id, button);
          if (this.tutorialCompletedStep !== step) this.completePracticeStep(tr('非常棒！', api.language), '#modal');
          return;
        }
      }
      if (step === 6 && button.id === 'pause') {
        const paused = api.togglePause();
        if (this.tutorialCompletedStep !== step && paused) this.completePracticeStep(tr('非常棒！时间已暂停', api.language));
        return;
      }
      // Only the highlighted practice action should reach the real game handlers.
      return;
    }
    if (target === this.element('overlay')) { if(this.activeMode!=='leaderboard')this.close(); return; }
    if (!button || button.disabled) return;
    if (button.id === 'menu') {
      this.setMenuExpanded(!this.menuExpanded);
      this.update(api);
      return;
    }
    if (button.id === 'pause') { api.togglePause(); return; }
    if (button.id === 'settings') { this.trigger = button; this.localMode = null; api.openSettings(); return; }
    if (button.id === 'close-modal') { this.close(); return; }
    if (button.dataset.buy) { api.buyIngredient(button.dataset.buy as IngredientId); return; }
    if (button.dataset.recipeAction) {
      if (button.dataset.action === 'request-take-down') {
        this.pendingRecipeId = button.dataset.recipeAction;
        this.open('dish-confirm', button);
      } else if (button.dataset.action === 'put-on-menu') {
        api.putRecipeOnMenu(button.dataset.recipeAction);
      }
      return;
    }
    if (button.dataset.order) {
      const order = api.state.activeOrders.find(item => item.id === button.dataset.order);
      if (order) {
        if (api.state.stoves.some(stove => stove.isDone && stove.dishId === order.dishId)) api.serveDish(order.id);
        else api.acceptOrder(order);
      }
      return;
    }
    if (button.dataset.stove) {
      const stove = api.state.stoves.find(item => item.id === Number(button.dataset.stove));
      if (!stove) return;
      if (!stove.isInstalled) api.buildStove(stove.id);
      else this.openStation(stove.id, button);
      return;
    }
    const [action, id] = (button.dataset.action || '').split(':');
    switch (action) {
      case 'start': this.localMode = null; api.startGame(); break;
      case 'close': this.close(); break;
      case 'bgm': api.toggleBgm(); break;
      case 'sound': api.toggleSound(); break;
      case 'language': api.changeLanguage(api.language === 'zh' ? 'en' : 'zh'); break;
      case 'tutorial': this.localMode = null; api.requestRoundConfirmation('tutorial'); break;
      case 'begin-tutorial-replay': api.startTutorialReplay(); break;
      case 'next-tutorial': api.nextTutorial(); break;
      case 'exit': this.localMode = null; api.requestRoundConfirmation('restart'); break;
      case 'confirm-take-down':
        if (this.pendingRecipeId) api.takeRecipeOffMenu(this.pendingRecipeId);
        this.pendingRecipeId = null; this.localMode = null; this.update(api); break;
      case 'cancel-take-down':
        this.pendingRecipeId = null; this.localMode = null; this.update(api); break;

      case 'settle': api.confirmSellout(); break;
      case 'save-video': void api.saveAndOpenNote(true); break;
      case 'share-poster': void api.publishResultNote(); break;
      case 'share': void api.saveAndOpenNote(); break;
      case 'publish-comment': void api.publishResultComment(); break;
      case 'open-leaderboard': void api.loadLeaderboard('all'); this.open('leaderboard', button); break;
      case 'period': void api.loadLeaderboard(id as 'all' | 'week' | 'day'); break;
      case 'refresh-leaderboard': void api.loadLeaderboard(api.leaderboardPeriod,true); break;
      case 'back-results': this.open('results', button); break;
      case 'back-home': this.open(null, this.element('home-leaderboard')); break;
      case 'equip': if (api.changeStationCookware(this.stationId, id)) this.open(null); break;
      case 'remove': api.removeCookware(Number(id)); this.open(null); break;
      case 'cancel': api.cancelCooking(Number(id)); this.open(null); break;
      case 'discard': api.discardDish(Number(id)); this.open(null); break;
      case 'serve': api.serveDish(id); this.open(null); break;
    }
  }

  private key(event: KeyboardEvent) {
    if (this.api?.tutorialStep !== null && this.api && event.key === 'Escape') {
      event.preventDefault(); this.finishTutorialPractice(); return;
    }
    if (!this.activeMode && event.key === 'Escape' && this.menuExpanded && this.api) {
      event.preventDefault();
      this.setMenuExpanded(false);
      this.update(this.api);
      return;
    }
    if (!this.activeMode) return;
    if (event.key === 'Escape') { event.preventDefault(); this.close(); }
    if (this.activeMode === 'menu') return;
    if (event.key !== 'Tab') return;
    const roots = this.api?.tutorialStep !== null && this.api
      ? [this.element('tutorial-panel'), ...(this.element('modal').hidden ? [] : [this.element('modal')])]
      : [this.element('modal')];
    const items = roots.flatMap(root => Array.from(root.querySelectorAll<HTMLElement>('button:not(:disabled),select,input,[tabindex="0"]')));
    const first = items[0], last = items[items.length - 1];
    if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
  }
}
