import { useKitchenSounds } from './useKitchenSounds';
import { useShiftVideo } from './useShiftVideo';
const entriesToObject = <K extends string, V>(entries: Array<[K, V]>): Record<K, V> => entries.reduce((result, entry) => { result[entry[0]] = entry[1]; return result; }, {} as Record<K, V>);

import { useState, useEffect, useRef } from 'react';

import { IngredientId, GameState, Recipe, Order, Stove, PendingDelivery, CustomerType } from './types';
import { createInitialCookwareInventory, createInitialInventory, RESTAURANTS, RestaurantId, RestaurantConfig } from './restaurants';
import { Language, localizeRestaurant, tr } from './i18n';
import { equipCookware, clearStationDish } from './gameTransitions';
import { chooseCustomerPortrait, getMaxCustomers, getPopularityCap } from './customerRoster';
import { useBestBalance } from './useBestBalance';
import { useResultPoster } from './useResultPoster';
import { sendResultComment, type ResultCommentHost } from './resultComment';
import { SHIFT_BELL_TIME } from './constants';
import { vibrate } from './kitchenHaptics';

export type LeaderboardPeriod = 'all' | 'week' | 'day';
type RankRow = { rank: number; score: number; nickname: string | null };
type MyRank = { status: 'EXACT' | 'OVER_LIMIT' | 'NO_SCORE' | 'NOT_PARTICIPATING'; rank: number | null; score: number | null };
type LeaderboardApi = {
  getLaunchOptions?: () => Promise<{ miniToolEnv?: { buildVersion?: string | number } }>;
  submitScore?: (options: { board: number; score: number }) => Promise<{ score?: number }>;
  getRankList?: (options: { board: number; period: LeaderboardPeriod }) => Promise<{ data?: RankRow[] }>;
  getMyRank?: (options: { board: number; period: LeaderboardPeriod }) => Promise<MyRank>;
};

const chineseRestaurantBgm = './assets/chinese-restaurant-bgm.wav';
const customerPortraits: Record<CustomerType, string> = {
  normal: './assets/customer-hoodie-2d.png',
  blogger: './assets/customer-glasses-2d.png',
  happy: './assets/customer-flower-2d.png',
  grumpy: './assets/customer-bun-2d.png',
};
const GAME_AUDIO_VOLUME = 0.5;

type TutorialStep = { target: string; title: string; text: string; kind: 'practice' | 'info' | 'finish' };
type RoundConfirmation = 'restart' | 'tutorial';
type TutorialReplay = { pausedState: GameState; resumePaused: boolean };

const getTutorialSteps = (language: Language): TutorialStep[] => [
  { target: '.order-bubble, .order-status', title: tr('接订单', language), text: tr('点订单开始制作', language), kind: 'practice' },
  { target: '[data-tutorial="supplies"]', title: tr('采购食材', language), text: tr('采购3种食材', language), kind: 'practice' },
  { target: '[data-tutorial="recipes"]', title: tr('查看菜单', language), text: tr('点菜单看6道菜', language), kind: 'practice' },
  { target: '[data-tutorial="stoves"] .stove:not(.is-locked):not(.is-cooking):not(.is-done)', title: tr('使用灶台', language), text: tr('点灶台看3种锅', language), kind: 'practice' },
  { target: '.money', title: tr('资金目标', language), text: tr('经营目标是赚取更多资金', language), kind: 'info' },
  { target: '.reputation', title: tr('人气规则', language), text: tr('人气过低会减少订单', language), kind: 'info' },
  { target: '#pause', title: tr('暂停时间', language), text: tr('点这里可暂停游戏', language), kind: 'practice' },
  { target: '#settings', title: tr('重看教程', language), text: tr('可在设置里回看新手教程', language), kind: 'finish' },
];

// 创建灶台数组 - 初始只有前INITIAL_STOVES个灶台已安装
const createStoves = (restaurant: RestaurantConfig): Stove[] => {
  return Array(restaurant.stoveCount).fill(null).map((_, i) => ({
    id: i,
    cookwareId: restaurant.initialCookwareIds[i] ?? null,
    isInstalled: i < restaurant.initialStoves,
    installTimeLeft: 0,
    isCooking: false,
    isDone: false,
    dishId: null,
    orderId: null,
    timeRemaining: 0,
    cookTimeTotal: 0,
    progress: 0
  }));
};

export const useKitchenGame = () => {
  const bestRecord = useBestBalance();
  const [language, setLanguage] = useState<Language>('zh');
  const [restaurantId, setRestaurantId] = useState<RestaurantId>('chinese');
  const restaurant = localizeRestaurant(RESTAURANTS[restaurantId], language);
  const tutorialSteps = getTutorialSteps(language);
  const changeLanguage = (nextLanguage: Language) => {
    setLanguage(nextLanguage);
  };
  useEffect(() => {
    document.title = language === 'en' ? 'Kitchen Master · Restaurant Management Simulation' : 'Kitchen Master · 餐厅经营模拟';
    document.documentElement.lang = language === 'en' ? 'en' : 'zh-CN';
  }, [language]);
  const ingredients = restaurant.ingredients;
  const recipes = restaurant.recipes;
  const [state, setState] = useState<GameState>({
    money: restaurant.initialMoney,
    inventory: createInitialInventory(restaurant),
    stoves: createStoves(restaurant),
    cookwareInventory: createInitialCookwareInventory(restaurant),
    activeOrders: [],
    pendingDeliveries: [],
    popularity: 100,
    unavailableRecipeIds: [],
    timeLeft: restaurant.gameDuration,
    gameStatus: 'idle',
    isPaused: false
  });
  
  const [tutorialStep, setTutorialStep] = useState<number | null>(null);
  const tutorialActive = tutorialStep !== null;
  const [tutorialReplay, setTutorialReplay] = useState<TutorialReplay | null>(null);
  const [roundConfirmation, setRoundConfirmation] = useState<RoundConfirmation | null>(null);
  const wasPausedBeforeConfirmation = useRef(false);
  const sortedRecipes = [...recipes].sort((a, b) => a.salePrice - b.salePrice);
  const [showHomepage, setShowHomepage] = useState(true);
  const [showResults, setShowResults] = useState(false);
  const [leaderboardPeriod, setLeaderboardPeriod] = useState<LeaderboardPeriod>('all');
  const [leaderboardRows, setLeaderboardRows] = useState<RankRow[]>([]);
  const [myRank, setMyRank] = useState<MyRank | null>(null);
  const [leaderboardLoading, setLeaderboardLoading] = useState(false);
  const [leaderboardMessage, setLeaderboardMessage] = useState('');
  const [leaderboardUnavailable, setLeaderboardUnavailable] = useState(false);
  const leaderboardCache = useRef<Partial<Record<LeaderboardPeriod, { at: number; rows: RankRow[]; mine: MyRank | null }>>>({});
  const leaderboardRequest = useRef(0);
  const submittedScoreForRound = useRef(false);
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const wasPausedBeforeSettingsRef = useRef(false);
  const [selloutAmount, setSelloutAmount] = useState<number | null>(null);
  const [selloutReady, setSelloutReady] = useState(false);
  const selloutProcessedRef = useRef(false);

const [notification, setNotification] = useState<{msg: string, type: 'success' | 'error' | 'neutral'} | null>(null);
  const [isMuted, setIsMuted] = useState(false);
  const [isBgmMuted, setIsBgmMuted] = useState(false);
  const [ingredientHint, setIngredientHint] = useState<{ ids: IngredientId[]; sequence: number }>({ ids: [], sequence: 0 });
  const [cookwareHintSequence, setCookwareHintSequence] = useState(0);
  const timerRef = useRef<number | null>(null);
  const soundContextRef = useRef<AudioContext | null>(null);
  // Shared recording bus: the shift recorder owns it, both sound hooks feed it.
  const recordTapRef = useRef<AudioNode | null>(null);
  const sounds = useKitchenSounds(isMuted, soundContextRef, recordTapRef);
  const shiftBellPlayed = useRef(false);
  useEffect(() => {
    if (tutorialActive || shiftBellPlayed.current || state.gameStatus !== 'playing' || state.isPaused || state.timeLeft > SHIFT_BELL_TIME || state.timeLeft <= 0) return;
    shiftBellPlayed.current = true;
    sounds.play('shift-bell');
  }, [state.gameStatus, state.isPaused, state.timeLeft, sounds.play, tutorialActive]);

  const orderAudio = useRef(new Map<string, 'sale' | 'expired'>());
  const heardOrders = useRef(new Set<string>());
  // Drain after React commits. Updaters may run twice in development.
  useEffect(() => {
    let sale = false, expired = false;
    orderAudio.current.forEach((kind,id) => {
      if (heardOrders.current.has(id)) return;
      heardOrders.current.add(id);
      if (kind === 'sale') sale = true; else expired = true;
    });
    orderAudio.current.clear();
    if (sale) sounds.play('coin-earn');
    if (expired) sounds.play('customer-negative');
  }, [state, sounds.play]);
  const video = useShiftVideo(tutorialReplay?.pausedState ?? state, customerPortraits, soundContextRef, chineseRestaurantBgm, recordTapRef, tutorialActive);
  const poster = useResultPoster(state,language);
  const [isPublishingComment, setIsPublishingComment] = useState(false);
  const [commentMessage, setCommentMessage] = useState('');
  const commentGeneration = useRef(0);
  const commentBusy = useRef(false);

  const publishResultComment = async () => {
    if (commentBusy.current || state.gameStatus !== 'ended') return;
    commentBusy.current = true;
    setIsPublishingComment(true);
    setCommentMessage('');
    const round = commentGeneration.current;
    try {
      const host = (window as Window & { xhs?: ResultCommentHost }).xhs;
      const message = await sendResultComment(host, state.money, language);
      if (round === commentGeneration.current) setCommentMessage(message);
    } catch {
      if (round === commentGeneration.current) setCommentMessage('打开评论区失败，请稍后重试。');
    } finally {
      if (round === commentGeneration.current) {
        commentBusy.current = false;
        setIsPublishingComment(false);
      }
    }
  };

  useEffect(() => {
    if (ingredientHint.ids.length === 0) return;
    const timeout = window.setTimeout(() => setIngredientHint(hint => ({ ...hint, ids: [] })), 1000);
    return () => window.clearTimeout(timeout);
  }, [ingredientHint]);

  useEffect(() => {
    if (cookwareHintSequence === 0) return;
    const timeout = window.setTimeout(() => setCookwareHintSequence(0), 1000);
    return () => window.clearTimeout(timeout);
  }, [cookwareHintSequence]);
  
  const bgmRef = useRef<HTMLAudioElement | null>(null);
  useEffect(() => {
    bgmRef.current = new Audio(chineseRestaurantBgm);
    bgmRef.current.loop = true;
    bgmRef.current.volume = GAME_AUDIO_VOLUME;
    // 首屏性能：2.2MB 的 BGM 只在开局播放时下载，不在首页挂载时预取。
    bgmRef.current.preload = 'none';
    return () => {
      bgmRef.current?.pause();
      void soundContextRef.current?.close().catch(() => {});
    };
  }, []);

  useEffect(() => {
    const bgm = bgmRef.current;
    if (!bgm) return;
    bgm.muted = isBgmMuted;
    if (restaurantId === 'chinese' && state.gameStatus === 'playing' && !isBgmMuted) {
      bgm.play().catch(() => {});
    } else {
      bgm.pause();
    }
  }, [restaurantId, state.gameStatus, isBgmMuted]);

  // 游戏结束后，将仓库食材按半价折现，并短暂展示清仓动画。
  useEffect(() => {
    if (state.gameStatus !== 'ended' || selloutProcessedRef.current) return;
    selloutProcessedRef.current = true;

    const amount = (Object.keys(ingredients) as IngredientId[]).reduce((total, id) => {
      const item = ingredients[id];
      return total + (item ? Math.floor(item.price / 2) * (state.inventory[id] ?? 0) : 0);
    }, 0);
    setState(prev => ({
      ...prev,
      money: prev.money + amount,
      inventory: entriesToObject(Object.keys(ingredients).map(id => [id, 0])) as GameState['inventory'],
    }));
    setSelloutAmount(amount);
    bestRecord.rememberBalance(state.money + amount);
  }, [state.gameStatus]);

  // 清仓动画播放约 2.6 秒后显示确认按钮，等待玩家继续。
  useEffect(() => {
    if (state.gameStatus !== 'ended' || selloutAmount === null) return;
    const timeout = window.setTimeout(() => {
      setSelloutReady(true);
    }, 2600);
    return () => window.clearTimeout(timeout);
  }, [state.gameStatus, selloutAmount]);

  const getLeaderboardApi = (): LeaderboardApi | null => {
    const xhs = (window as Window & { xhs?: { miniTool?: LeaderboardApi } }).xhs;
    return xhs?.miniTool ?? null;
  };

  const leaderboardClientSupported = async (api: LeaderboardApi): Promise<boolean> => {
    const xhs = (window as Window & { xhs?: { launchOptions?: { miniToolEnv?: { buildVersion?: string | number } } } }).xhs;
    let build = Number(xhs?.launchOptions?.miniToolEnv?.buildVersion) || 0;
    if (!build && typeof api.getLaunchOptions === 'function') {
      try { build = Number((await api.getLaunchOptions()).miniToolEnv?.buildVersion) || 0; } catch { return false; }
    }
    return Math.floor(build / 1000) >= 9510;
  };

  const submitFinalBalanceScore = async (balance: number) => {
    if (submittedScoreForRound.current) return;
    submittedScoreForRound.current = true;
    const api = getLeaderboardApi();
    if (!api || typeof api.submitScore !== 'function' || !(await leaderboardClientSupported(api))) {
      setLeaderboardMessage('当前客户端暂不支持排行榜；本局仍可正常结算。');
      return;
    }
    const score = Math.round(balance * 10) / 10;
    if (!Number.isFinite(score) || score < -1_000_000 || score > 1_000_000) {
      setLeaderboardMessage('店铺余额超出排行榜分数范围，未提交。');
      return;
    }
    try {
      const saved = await api.submitScore({ board: 1, score });
      if (typeof saved?.score === 'number') bestRecord.rememberBalance(saved.score);
      setLeaderboardMessage(`本局店铺余额 ￥${score.toFixed(1)} 已提交至总榜、周榜和日榜。`);
      leaderboardCache.current = {};
    } catch (error) {
      const failure = error as { errCode?: number };
      if (failure?.errCode === 1005 || failure?.errCode === 10003) {
        setLeaderboardUnavailable(true);
        setLeaderboardMessage('排行榜未获平台授权，请在创服配置用户头像昵称授权后重新打包。');
      } else setLeaderboardMessage('排行榜暂时不可用，本局结算不受影响。');
    }
  };

  const loadLeaderboard = async (period: LeaderboardPeriod, force = false) => {
    const request = ++leaderboardRequest.current;
    setLeaderboardPeriod(period);
    const cached = leaderboardCache.current[period];
    if (!force && cached && Date.now() - cached.at < 45_000) {
      setLeaderboardRows(cached.rows); setMyRank(cached.mine); setLeaderboardLoading(false); setLeaderboardMessage('');
      return;
    }
    setLeaderboardLoading(true); setLeaderboardMessage('');
    if (period !== leaderboardPeriod) { setLeaderboardRows([]); setMyRank(null); }
    const api = getLeaderboardApi();
    const supported = api && typeof api.getRankList === 'function' && typeof api.getMyRank === 'function' && await leaderboardClientSupported(api);
    if (request !== leaderboardRequest.current) return;
    if (!supported) {
      setLeaderboardUnavailable(true); setLeaderboardRows([]); setMyRank(null); setLeaderboardLoading(false);
      setLeaderboardMessage('当前客户端或运行环境未开放排行榜。');
      return;
    }
    setLeaderboardMessage('正在加载榜单…');
    for (const delay of [0, 500, 1000, 2000, 4000]) {
      if (delay) await new Promise(resolve => window.setTimeout(resolve, delay));
      try {
        const [list, mine] = await Promise.all([api.getRankList({ board: 1, period }), api.getMyRank({ board: 1, period })]);
        if (request !== leaderboardRequest.current) return;
        const rows = Array.isArray(list.data) ? list.data : [];
        if (period === 'all' && mine.status === 'EXACT' && typeof mine.score === 'number') bestRecord.rememberBalance(mine.score);
        leaderboardCache.current[period] = { at: Date.now(), rows, mine };
        setLeaderboardRows(rows); setMyRank(mine); setLeaderboardLoading(false); setLeaderboardMessage('');
        return;
      } catch (error) {
        const failure = error as { errCode?: number };
        if (failure?.errCode === 1005 || failure?.errCode === 10003) {
          setLeaderboardUnavailable(true); setLeaderboardLoading(false);
          setLeaderboardMessage('排行榜未获平台授权，请在创服配置用户头像昵称授权。');
          return;
        }
        if (failure?.errCode !== 2002 || delay === 4000) {
          setLeaderboardLoading(false); setLeaderboardMessage(failure?.errCode === 2002 ? '榜单仍在准备中，请稍后重试。' : '排行榜加载失败，请稍后重试。');
          return;
        }
      }
    }
  };

  const confirmSellout = () => {
    void submitFinalBalanceScore(state.money);
    setSelloutAmount(null);
    setSelloutReady(false);
    setNotification(null);
    setShowResults(true);
  };

  const openSettings = () => {
    wasPausedBeforeSettingsRef.current = state.isPaused;
    if (!state.isPaused && state.gameStatus === 'playing') setState(prev => ({ ...prev, isPaused: true }));
    setIsSettingsOpen(true);
  };

  const closeSettings = () => {
    setIsSettingsOpen(false);
    if (!wasPausedBeforeSettingsRef.current && state.gameStatus === 'playing') setState(prev => ({ ...prev, isPaused: false }));
  };

  const playUiTone = (frequency: number, duration: number, type: OscillatorType = 'sine') => {
    const AudioContextCtor = window.AudioContext;
    if (!AudioContextCtor) return;
    try {
      const audioContext = soundContextRef.current ?? new AudioContextCtor();
      soundContextRef.current = audioContext;
      if (audioContext.state === 'suspended') void audioContext.resume().catch(() => {});
      const oscillator = audioContext.createOscillator();
      const gain = audioContext.createGain();
      const now = audioContext.currentTime;
      oscillator.type = type;
      oscillator.frequency.setValueAtTime(frequency, now);
      gain.gain.setValueAtTime(0.0001, now);
      // 620Hz 三角波提示音仅有 0.055s，短音听感偏弱，峰值需高于采样音效才够响。
      // 峰值 0.168 ≈ 上次 0.12 的 1.4 倍（约 +3dB，人耳可明显感知的响度变化）。
      gain.gain.exponentialRampToValueAtTime(0.168, now + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
      oscillator.connect(gain);
      // Mute silences local playback only; the video keeps every operation tone.
      if (!isMuted) gain.connect(audioContext.destination);
      const bus = recordTapRef.current;
      if (bus) gain.connect(bus);

      oscillator.onended = () => {
        oscillator.onended = null;
        oscillator.disconnect();
        gain.disconnect();
      };
      oscillator.start(now);
      oscillator.stop(now + duration + 0.02);
    } catch {
      // Sound effects are optional when the current WebView lacks Web Audio.
    }
  };

  const playSfx = () => playUiTone(620, 0.055, 'triangle');

  const playCookwareSfx = () => sounds.play('pot');
  const playMenuSfx = (expanded: boolean) => sounds.play(expanded ? 'menu-open' : 'menu-close');

  const notify = (msg: string, type: 'success' | 'error' | 'neutral' = 'neutral', playNotificationSound = true) => {
    setNotification({ msg, type });
    if (type === 'error' && playNotificationSound) sounds.play('cook-error');
    setTimeout(() => setNotification(null), 2000);
  };

  const createNewOrder = (forRestaurant: RestaurantConfig = restaurant, present: readonly Order[] = [], unavailableRecipeIds: readonly string[] = []): Order | null => {
    const restaurantRecipes = forRestaurant.recipes.filter(recipe => !unavailableRecipeIds.includes(recipe.id));
    if (!restaurantRecipes.length) return null;
    const randomRecipe = restaurantRecipes[Math.floor(Math.random() * restaurantRecipes.length)];
    const roll = Math.random();
    let type: CustomerType = 'normal';
    if (roll < 0.15) type = 'blogger';
    else if (roll < 0.30) type = 'grumpy';
    else if (roll < 0.45) type = 'happy';
    
    const expiry = 40 + Math.floor(Math.random() * 40); // 40-80秒
    return {
      id: Math.random().toString(36).substr(2, 9),
      dishId: randomRecipe.id,
      expiryTime: expiry,
      maxTime: 80, // 统一80秒
      type,
      portraitId: chooseCustomerPortrait(present),
      isUrgent: false,
      urgentTimeLeft: 0,
      isCooking: false
    };
  };

  const createShift = (forRestaurant: RestaurantConfig): GameState => {
    const initialOrders: Order[] = [];
    while (initialOrders.length < getMaxCustomers(100)) {
      const order = createNewOrder(forRestaurant, initialOrders);
      if (!order) break;
      initialOrders.push(order);
    }
    return {
      money: forRestaurant.initialMoney,
      inventory: createInitialInventory(forRestaurant),
      stoves: createStoves(forRestaurant),
      cookwareInventory: createInitialCookwareInventory(forRestaurant),
      activeOrders: initialOrders,
      pendingDeliveries: [],
      popularity: 100,
      unavailableRecipeIds: [],
      timeLeft: forRestaurant.gameDuration,
      gameStatus: 'playing',
      isPaused: false
    };
  };

  const startGame = (forRestaurantId: RestaurantId = restaurantId, showTutorial = showHomepage) => {
    commentGeneration.current++;
    commentBusy.current = false;
    setIsPublishingComment(false);
    setCommentMessage('');
    sounds.stop();
    shiftBellPlayed.current = false;
    orderAudio.current.clear();
    heardOrders.current.clear();
    video.resetVideo();
    poster.resetPoster();
    video.prepareMusic();
    const forRestaurant = RESTAURANTS[forRestaurantId];
    const shouldShowTutorial = showTutorial;
    setShowHomepage(false);
    setShowResults(false);
    setRoundConfirmation(null);
    setTutorialReplay(null);
    setIsSettingsOpen(false);
    setNotification(null);
    setIngredientHint(hint => ({ ...hint, ids: [] }));
    selloutProcessedRef.current = false;
    submittedScoreForRound.current = false;
    setLeaderboardMessage('');
    setSelloutAmount(null);
    setSelloutReady(false);
    const bgm = bgmRef.current;
    if (forRestaurantId === 'chinese' && bgm) {
      playSfx();
      if (!isBgmMuted) {
        bgm.currentTime = 0;
        bgm.play().catch(() => {});
      } else {
        bgm.pause();
        bgm.currentTime = 0;
      }
    } else if (bgm) {
      bgm.pause();
      bgm.currentTime = 0;
    }
    setState(createShift(forRestaurant));
    setTutorialStep(shouldShowTutorial ? 0 : null);
  };

  const clearTutorialFeedback = () => {
    sounds.stop();
    setNotification(null);
    setIngredientHint(hint => ({ ...hint, ids: [] }));
    setCookwareHintSequence(0);
  };

  const startTutorialReplay = () => {
    if (roundConfirmation !== 'tutorial' || state.gameStatus !== 'playing' || tutorialActive) return;
    setTutorialReplay({ pausedState: state, resumePaused: wasPausedBeforeConfirmation.current });
    setRoundConfirmation(null);
    clearTutorialFeedback();
    setState(createShift(RESTAURANTS[restaurantId]));
    setTutorialStep(0);
  };

  const closeTutorial = () => {
    if (!tutorialReplay) { startGame(restaurantId, false); return; }
    clearTutorialFeedback();
    setState({ ...tutorialReplay.pausedState, isPaused: tutorialReplay.resumePaused });
    setTutorialReplay(null);
    setTutorialStep(null);
  };

  const takeRecipeOffMenu = (recipeId: string) => {
    if (state.gameStatus !== 'playing' || state.isPaused || !recipes.some(recipe => recipe.id === recipeId) || state.unavailableRecipeIds.includes(recipeId)) return;
    setState(prev => {
      if (prev.gameStatus !== 'playing' || prev.isPaused || prev.unavailableRecipeIds.includes(recipeId)) return prev;
      const unavailableRecipeIds = [...prev.unavailableRecipeIds, recipeId];
      return {
        ...prev,
        popularity: Math.min(getPopularityCap(unavailableRecipeIds.length), Math.max(0, prev.popularity - 25)),
        unavailableRecipeIds,
      };
    });
    const recipe = recipes.find(item => item.id === recipeId);
    const nextCap = getPopularityCap(state.unavailableRecipeIds.length + 1);
    if (recipe) notify(language === 'en' ? `${recipe.name} is off the menu. Popularity decreased by 25 points; the cap is now ${nextCap}.` : `${recipe.name}已下架，人气值降低25点，上限降至${nextCap}`, 'neutral', false);
  };

  const putRecipeOnMenu = (recipeId: string) => {
    if (state.gameStatus !== 'playing' || state.isPaused || !state.unavailableRecipeIds.includes(recipeId)) return;
    setState(prev => {
      if (prev.gameStatus !== 'playing' || prev.isPaused || !prev.unavailableRecipeIds.includes(recipeId)) return prev;
      return { ...prev, unavailableRecipeIds: prev.unavailableRecipeIds.filter(id => id !== recipeId) };
    });
    const recipe = recipes.find(item => item.id === recipeId);
    if (recipe) notify(language === 'en' ? `${recipe.name} is back on the menu.` : `${recipe.name}已重新上架`, 'success', false);
  };

  const buyIngredient = (id: IngredientId): boolean => {
    const item = ingredients[id];
    if (!item || state.isPaused) return false;
    if (state.gameStatus !== 'playing' || state.money < item.price ||
      state.inventory[id] + state.pendingDeliveries.filter(d => d.ingredientId === id).length >= 10) return false;
    setState(prev => {
      if (prev.isPaused || prev.gameStatus !== 'playing') return prev;
      if (prev.inventory[id] + prev.pendingDeliveries.filter(d => d.ingredientId === id).length >= 10 || prev.money < item.price) return prev;
      return { ...prev, money: prev.money - item.price,
        pendingDeliveries: [...prev.pendingDeliveries, { id: Math.random().toString(36).slice(2, 9), ingredientId: id, timeLeft: item.deliveryTime }] };
    });
    sounds.play('ingredient-buy');
    void vibrate('light', 90);
    return true;
  };

  const highlightMissingIngredients = (recipe: Recipe): boolean => {
    if (state.isPaused) return false;
    const missing = Object.entries(recipe.ingredients)
      .filter(([ingId, count]) => state.inventory[ingId as IngredientId] < (count || 0))
      .map(([ingId]) => ingId as IngredientId);
    setIngredientHint(hint => ({ ids: missing, sequence: hint.sequence + 1 }));
    if (missing.length) {
      const list = Object.entries(recipe.ingredients)
        .filter(([ingId, count]) => state.inventory[ingId as IngredientId] < (count || 0))
        .map(([ingId, count]) => `${ingredients[ingId as IngredientId]?.name || ingId}×${Math.max(0,(count || 0)-state.inventory[ingId as IngredientId])}`)
        .join('、');
      notify(language === 'en' ? 'Not enough ingredients to cook this dish.' : `食材不足：${list}`, 'error');
    }
    return missing.length > 0;
  };

  const stoveCanCookRecipe = (stove: Stove, recipe: Recipe): boolean => {
    if (!stove.isInstalled || stove.isCooking || stove.isDone) return false;
    if (restaurant.cookwareTypes.length === 0) return true;
    const cookware = restaurant.cookwareTypes.find(item => item.id === stove.cookwareId);
    return Boolean(cookware && (!recipe.requiredStationType || cookware.compatibleStationTypes.includes(recipe.requiredStationType)));
  };

  const hasAvailableStation = (recipe: Recipe): boolean => state.stoves.some(stove => stoveCanCookRecipe(stove, recipe));

  const startCooking = (recipe: Recipe, orderId: string | null = null): boolean => {
    if (state.gameStatus !== 'playing' || state.isPaused || highlightMissingIngredients(recipe)) return false;

    const pressureCookerIndex = recipe.requiredStationType === 'boiling'
      ? state.stoves.findIndex(stove => stove.cookwareId === 'pressure-cooker' && stoveCanCookRecipe(stove, recipe))
      : -1;
    const freeStoveIndex = pressureCookerIndex >= 0
      ? pressureCookerIndex
      : state.stoves.findIndex(stove => stoveCanCookRecipe(stove, recipe));
    if (freeStoveIndex === -1) {
      if (restaurant.cookwareTypes.length > 0) {
        setCookwareHintSequence(sequence => sequence + 1);
      }
      const requiredStation = restaurant.stationTypes.find(type => type.id === recipe.requiredStationType);
      const message = requiredStation
        ? language === 'en' ? 'No suitable cookware on any stove.' : `灶台上没有空闲${requiredStation.equipmentLabel}`
        : language === 'en' ? 'No available stove!' : '没有可用灶台！';
      notify(message, 'error');
      return false;
    }

    // 开始烹饪用真实锅声采样（pot.wav），而非 55ms 合成短音：
    // 合成音时长太短、先天响度低，调峰值也无法听起来和其他采样音效一样响。
    sounds.play('pot');
    void vibrate('medium', 120);
    const newInventory = { ...state.inventory };
    Object.entries(recipe.ingredients).forEach(([ingId, count]) => { newInventory[ingId as IngredientId] -= (count || 0); });
    const newStoves = [...state.stoves];
    const cookware = restaurant.cookwareTypes.find(item => item.id === newStoves[freeStoveIndex].cookwareId);
    const cookTimeTotal = Math.max(1, Math.ceil(recipe.cookingTime * (cookware?.cookingTimeMultiplier ?? 1)));
    newStoves[freeStoveIndex] = { ...newStoves[freeStoveIndex], isCooking: true, dishId: recipe.id, orderId, timeRemaining: cookTimeTotal, cookTimeTotal, progress: 0 };
    setState(prev => ({
      ...prev, inventory: newInventory, stoves: newStoves,
      activeOrders: prev.activeOrders.map(order => order.id === orderId ? { ...order, isCooking: true } : order),
    }));
    return true;
  };

  // 接受订单并开始烹饪
  const acceptOrder = (order: Order): boolean => {
    if (state.gameStatus !== 'playing' || state.isPaused || order.isCooking) return false;
    
    const recipe = recipes.find(r => r.id === order.dishId);
    if (!recipe) return false;

    return startCooking(recipe, order.id);
  };

  const cancelCooking = (stoveId: number) => {
    if (state.isPaused) return;
    setState(prev => clearStationDish(prev, stoveId));
    playSfx();
  };

  const discardDish = (stoveId: number) => {
    if (state.isPaused) return;
    setState(prev => clearStationDish(prev, stoveId));
    playSfx();
    void vibrate('heavy', 150);
    notify('菜品已丢弃', 'neutral');
  };
  // 上菜 - 用灶台上的菜品完成订单
  const serveDish = (orderId: string) => {
    if (state.isPaused) return;
    
    const order = state.activeOrders.find(o => o.id === orderId);
    if (!order) return;
    
    const recipe = recipes.find(r => r.id === order.dishId);
    if (!recipe) return;
    
    // 查找灶台上是否有对应的已做好的菜品
    const stoveIndex = state.stoves.findIndex(s => s.isDone && s.dishId === order.dishId);
    if (stoveIndex === -1) {
      notify("灶台上没有对应的菜品!", 'error');
      return;
    }
    
    // 清除灶台上的菜品
    const newStoves = state.stoves.map((s, i) => {
      if (i === stoveIndex) {
        return { ...s, isDone: false, dishId: null, orderId: null, progress: 0, timeRemaining: 0, cookTimeTotal: 0 };
      }
      return s;
    });
    
    // 计算收益
    let popGain = 1;
    let tip = 0;
    if (order.type === 'blogger') { popGain = 15; }
    if (order.type === 'happy') { popGain = 10; tip = 20; }
    
    // 移除订单
    const newOrders = state.activeOrders.filter(o => o.id !== orderId);
    
    orderAudio.current.set(order.id, 'sale');
    void vibrate('medium', 130);
    setState(prev => ({
      ...prev,
      stoves: newStoves,
      activeOrders: newOrders,
      money: prev.money + recipe.salePrice + tip,
      popularity: Math.min(100, prev.popularity + popGain)
    }));
    notify(`上菜: ${recipe.name}! +￥${recipe.salePrice + tip}`, 'success');
  };

  // 建造空灶台；锅具需要另行购买和放置。
  const buildStove = (stoveId: number) => {
    if (state.isPaused) return;
    
    const stove = state.stoves[stoveId];
    if (stove.isInstalled || stove.installTimeLeft > 0) return; // 灶台已安装或正在安装
    if (state.money < restaurant.stoveInstallCost) return notify("资金不足，无法安装新灶台!", 'error');
    
    playSfx();
    setState(prev => ({
      ...prev,
      money: prev.money - restaurant.stoveInstallCost,
      stoves: prev.stoves.map(s => {
        if (s.id === stoveId) {
          return { ...s, installTimeLeft: restaurant.stoveInstallTime };
        }
        return s;
      })
    }));
    notify(`开始建造灶台...`, 'neutral');
  };

  const buyCookware = (cookwareId: string) => {
    if (state.isPaused) return false;
    const cookware = restaurant.cookwareTypes.find(item => item.id === cookwareId);
    if (!cookware) return false;
    if (state.money < cookware.price) { notify("资金不足，无法购买锅具!", 'error'); return false; }
    playCookwareSfx();
    setState(prev => ({
      ...prev,
      money: prev.money - cookware.price,
      cookwareInventory: { ...prev.cookwareInventory, [cookwareId]: (prev.cookwareInventory[cookwareId] ?? 0) + 1 },
    }));
    notify(`已购买${cookware.name}，可放到空灶台上`, 'success', false);
    return true;
  };

  const placeFirstAvailableCookware = (cookwareId: string) => {
    if (state.isPaused || (state.cookwareInventory[cookwareId] ?? 0) < 1) return;
    const emptyStove = state.stoves.find(stove => stove.isInstalled && !stove.isCooking && !stove.isDone && !stove.cookwareId);
    if (emptyStove) placeCookware(emptyStove.id, cookwareId);
  };

  const placeCookware = (stoveId: number, cookwareId: string) => {
    if (state.isPaused) return;
    const stove = state.stoves[stoveId];
    const cookware = restaurant.cookwareTypes.find(item => item.id === cookwareId);
    if (!stove?.isInstalled || stove.isCooking || stove.isDone || stove.cookwareId || !cookware) return;
    if ((state.cookwareInventory[cookwareId] ?? 0) < 1) return;
    playCookwareSfx();
    setState(prev => ({
      ...prev,
      cookwareInventory: { ...prev.cookwareInventory, [cookwareId]: prev.cookwareInventory[cookwareId] - 1 },
      stoves: prev.stoves.map(item => item.id === stoveId ? { ...item, cookwareId } : item),
    }));
    notify(`已将${cookware.name}放到灶台上`, 'success', false);
  };

  const removeCookware = (stoveId: number) => {
    if (state.isPaused) return;
    const stove = state.stoves[stoveId];
    if (!stove?.cookwareId || stove.isCooking || stove.isDone) return;
    const cookwareId = stove.cookwareId;
    const cookware = restaurant.cookwareTypes.find(item => item.id === cookwareId);
    playCookwareSfx();
    setState(prev => ({
      ...prev,
      cookwareInventory: { ...prev.cookwareInventory, [cookwareId]: (prev.cookwareInventory[cookwareId] ?? 0) + 1 },
      stoves: prev.stoves.map(item => item.id === stoveId ? { ...item, cookwareId: null } : item),
    }));
    notify(cookware ? `已撤下${cookware.name}，可重新放置` : '已撤下锅具', 'neutral', false);
  };

  const togglePause = () => {
    if (state.gameStatus !== 'playing') return false;
    const nextPaused = !state.isPaused;
    playSfx();
    setState(prev => ({ ...prev, isPaused: !prev.isPaused }));
    return nextPaused;
  };

  useEffect(() => {
    if (state.gameStatus !== 'playing') return;
    // 如果暂停，清理定时器
    if (state.isPaused) {
      if (timerRef.current) {
        clearInterval(timerRef.current);
        timerRef.current = null;
      }
      return;
    }
    // 如果未暂停，启动定时器
    timerRef.current = window.setInterval(() => {
      setState(prev => {
        if (prev.isPaused || prev.gameStatus !== 'playing') return prev;
        if (prev.timeLeft <= 0 && !tutorialActive) {
          clearInterval(timerRef.current!); 
          bgmRef.current?.pause();
          return { ...prev, gameStatus: 'ended', timeLeft: Math.max(0, prev.timeLeft) }; 
        }

        const newInventory = { ...prev.inventory };
        const stillPending: PendingDelivery[] = [];

        prev.pendingDeliveries.forEach(d => {
          if (d.timeLeft <= 1) { 
            if (newInventory[d.ingredientId] < 10) {
              newInventory[d.ingredientId]++; 
            }
          }
          else stillPending.push({ ...d, timeLeft: d.timeLeft - 1 });
        });

        const updatedStoves = prev.stoves.map(s => {
          // 处理灶台安装倒计时
          if (s.installTimeLeft > 0) {
            const newInstallTime = s.installTimeLeft - 1;
            if (newInstallTime === 0) {
              // 安装完成
              return { ...s, isInstalled: true, installTimeLeft: 0 };
            }
            return { ...s, installTimeLeft: newInstallTime };
          }
          // 处理烹饪倒计时
          if (!s.isCooking) return s;
          const recipe = recipes.find(r => r.id === s.dishId)!;
          const newTime = Math.max(0, s.timeRemaining - 1);
          const cookTimeTotal = s.cookTimeTotal || recipe.cookingTime;
          return { ...s, timeRemaining: newTime, progress: ((cookTimeTotal - newTime) / cookTimeTotal) * 100 };
        });

        let newPopularity = prev.popularity;
        let currentMoney = prev.money;
        let currentOrders = [...prev.activeOrders];

        const finalStoves = updatedStoves.map(s => {
          if (s.isCooking && s.timeRemaining === 0) {
            const recipe = recipes.find(r => r.id === s.dishId)!;
            
            // 如果有关联的订单ID，尝试自动完成订单
            if (s.orderId) {
              const orderIndex = currentOrders.findIndex(o => o.id === s.orderId);
              if (orderIndex !== -1) {
                // 订单还存在，自动完成
                const order = currentOrders[orderIndex];
                let popGain = 1;
                let tip = 0;
                if (order.type === 'blogger') { popGain = 15; }
                if (order.type === 'happy') { popGain = 10; tip = 20; }
                orderAudio.current.set(order.id, 'sale');
                currentMoney += recipe.salePrice + tip;
                newPopularity = Math.min(100, newPopularity + popGain);
                currentOrders.splice(orderIndex, 1);
                notify(`卖出: ${recipe.name}!`, 'success');
                return { ...s, isCooking: false, dishId: null, orderId: null, progress: 0, timeRemaining: 0, cookTimeTotal: 0 };
              }
              // 订单已过期，灶台上的菜保留，需要手动上菜
            }
            
            // 关联的订单已过期，保留在灶台
            return { ...s, isCooking: false, isDone: true, progress: 100 };
          }
          return s;
        });

        // 检查订单是否到期
        const expired = currentOrders.filter(o => o.expiryTime <= 1);
        expired.forEach(o => {
          orderAudio.current.set(o.id, 'expired');
          // 订单彻底过期，扣除人气值
          let popLoss = 5;
          if (o.type === 'blogger') { popLoss = 30; }
          if (o.type === 'grumpy') { popLoss = 20; }
          newPopularity = Math.max(0, newPopularity - popLoss);
          notify("订单过期!", "error");
        });

        // 更新所有订单的倒计时
        currentOrders = currentOrders.map(o => {
          return { ...o, expiryTime: o.expiryTime - 1 };
        });

        // 过滤掉已过期的订单（expiryTime <= 0）
        let remainingOrders = currentOrders.filter(o => o.expiryTime > 0);
        newPopularity = Math.min(getPopularityCap(prev.unavailableRecipeIds.length), newPopularity);

        // 根据更新后的人气值计算最大订单数
        const maxOrders = getMaxCustomers(newPopularity);
        
        // 确保订单数量始终保持在最大值（立即补充，不使用随机概率）
        while (remainingOrders.length < maxOrders) {
          const order = createNewOrder(restaurant, remainingOrders, prev.unavailableRecipeIds);
          if (!order) break;
          remainingOrders.push(order);
        }
        // 如果订单数超过最大值，移除多余的订单（从最旧的开始）
        if (remainingOrders.length > maxOrders) {
          remainingOrders.splice(0, remainingOrders.length - maxOrders);
        }

        return {
          ...prev, 
          timeLeft: Math.max(0, prev.timeLeft - 1),
          stoves: finalStoves, 
          money: currentMoney, 
          popularity: newPopularity, 
          activeOrders: remainingOrders,
          pendingDeliveries: stillPending, 
          inventory: newInventory
        };
      });
    }, 1000);
    return () => clearInterval(timerRef.current!);
  }, [state.gameStatus, state.isPaused, tutorialActive]);



  const changeStationCookware = (stoveId: number, cookwareId: string): boolean => {
    const next = equipCookware(state, restaurant, stoveId, cookwareId);
    if (next.error) { notify(next.error, 'error'); return false; }
    setState(next.state);
    if (next.state !== state) {
      playCookwareSfx();
      void vibrate('medium', 120);
    }
    return true;
  };
  const requestRoundConfirmation = (confirmation: RoundConfirmation) => {
    if (state.gameStatus !== 'playing' || tutorialActive || roundConfirmation) return;
    wasPausedBeforeConfirmation.current = isSettingsOpen ? wasPausedBeforeSettingsRef.current : state.isPaused;
    setIsSettingsOpen(false);
    setRoundConfirmation(confirmation);
    setState(prev => ({ ...prev, isPaused: true }));
  };
  const cancelRoundConfirmation = () => {
    setRoundConfirmation(null);
    setState(prev => ({ ...prev, isPaused: wasPausedBeforeConfirmation.current }));
  };
  const returnHome = () => {
    commentGeneration.current++;
    commentBusy.current = false;
    setIsPublishingComment(false);
    setCommentMessage('');
    sounds.stop();
    orderAudio.current.clear();
    heardOrders.current.clear();
    video.resetVideo();
    poster.resetPoster();
    setRoundConfirmation(null); setTutorialReplay(null); setShowResults(false); setIsSettingsOpen(false);
    setTutorialStep(null); setNotification(null); setShowHomepage(true);
    setState(prev => ({ ...prev, gameStatus: 'idle', isPaused: false }));
  };
  return {
    state, restaurant, language, changeLanguage, ingredients, recipes, sortedRecipes,
    customerPortraits,
    bestBalance:bestRecord.bestBalance,recordLoading:bestRecord.recordLoading,recordSaved:bestRecord.recordSaved,
    showHomepage, showResults, roundConfirmation, requestRoundConfirmation, cancelRoundConfirmation, returnHome,
    startGame: () => { startGame('chinese'); },
    isSettingsOpen, openSettings, closeSettings, togglePause, isMuted, isBgmMuted,
    toggleSound: () => setIsMuted(value => !value), toggleBgm: () => setIsBgmMuted(value => !value),
    startTutorialReplay, isTutorialReplay: tutorialReplay !== null,
    tutorialStep, tutorialSteps, closeTutorial,
    nextTutorial: () => { if (tutorialStep === tutorialSteps.length - 1) closeTutorial(); else setTutorialStep(step => (step || 0) + 1); },
    selloutAmount, selloutReady, confirmSellout, notification, ingredientHint, cookwareHintSequence,
    isPublishingComment, commentMessage, publishResultComment,
    leaderboardPeriod, leaderboardRows, myRank, leaderboardLoading, leaderboardMessage, leaderboardUnavailable,
    loadLeaderboard, setLeaderboardPeriod,
    buyIngredient, startCooking, hasAvailableStation, acceptOrder, serveDish,
    buildStove, cancelCooking, discardDish, removeCookware, changeStationCookware, playCookwareSfx, playMenuSfx,
    takeRecipeOffMenu, putRecipeOnMenu,
    ...video,
    ...poster,
    formatTime: (seconds: number) => `${Math.floor(seconds / 60)}:${(seconds % 60).toString().padStart(2, '0')}`,
  };
};
export type KitchenGame = ReturnType<typeof useKitchenGame>;
