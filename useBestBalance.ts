import { useCallback, useEffect, useRef, useState } from 'react';

export const BEST_BALANCE_KEY = 'kitchen-master.best-balance.v1';
type RecordApi = {
  getLaunchOptions?: () => Promise<{miniToolEnv?: {buildVersion?: number | string}}>;
  getStorage?: (input: {key:string}) => Promise<{data?:string | null}>;
  setStorage?: (input: {key:string;data:string}) => Promise<{errMsg?:string}>;
  getMyRank?: (input: {board:number;period:'all'}) => Promise<{status:string;score:number | null}>;
};

function bounded<T>(operation: Promise<T>): Promise<T> {
  return new Promise((resolve,reject) => {
    const timer = window.setTimeout(() => reject(new Error('Record request timed out')),4000);
    operation.then(value => { window.clearTimeout(timer);resolve(value); },error => { window.clearTimeout(timer);reject(error); });
  });
}

export function validBalance(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

export function parseBestBalance(data: string | null | undefined): number | null {
  if (!data) return null;
  const record = JSON.parse(data);
  if (!record || record.version !== 1 || !validBalance(record.bestBalance)) throw new Error('Invalid best-balance record');
  return record.bestBalance;
}

async function recordClient(): Promise<{api:RecordApi | undefined;version:number;isBrowser:boolean}> {
  const host = (window as Window & {xhs?: {miniTool?:RecordApi;launchOptions?:{miniToolEnv?:{buildVersion?:number | string}}}}).xhs;
  const api = host?.miniTool;
  let build = Number(host?.launchOptions?.miniToolEnv?.buildVersion) || 0;
  if (!build && api?.getLaunchOptions) {
    try { build = Number((await bounded(api.getLaunchOptions())).miniToolEnv?.buildVersion) || 0; } catch { /* No browser-storage fallback. */ }
  }
  return {api,version:Math.floor(build / 1000),isBrowser:!host};
}

export function useBestBalance() {
  const [bestBalance,setBestBalance] = useState<number | null>(null);
  const [recordLoading,setRecordLoading] = useState(true);
  const [recordSaved,setRecordSaved] = useState(false);
  const best = useRef<number | null>(null);
  const alive = useRef(true);
  const loaded = useRef<Promise<void>>(Promise.resolve());
  const queue = useRef<Promise<void>>(Promise.resolve());
  const cacheChecked = useRef(false);

  const merge = useCallback((value:number) => {
    if (!validBalance(value) || (best.current !== null && value <= best.current)) return false;
    best.current = value;
    if (alive.current) setBestBalance(value);
    return true;
  },[]);

  const persist = useCallback(() => {
    queue.current = queue.current.catch(() => {}).then(async () => {
      await loaded.current;
      const {api,version,isBrowser} = await recordClient();
      if (!alive.current || best.current === null) return;
      if (isBrowser) {
        try {
          if (!cacheChecked.current) {
            const stored = parseBestBalance(window.localStorage.getItem(BEST_BALANCE_KEY));
            if (stored !== null) merge(stored);
            cacheChecked.current = true;
          }
          window.localStorage.setItem(BEST_BALANCE_KEY,JSON.stringify({version:1,bestBalance:best.current}));
          if (alive.current) setRecordSaved(true);
        } catch { if (alive.current) setRecordSaved(false); }
        return;
      }
      if (version < 9460 || !api?.setStorage || !api.getStorage) { setRecordSaved(false); return; }
      try {
        if (!cacheChecked.current) {
          const stored = parseBestBalance((await bounded(api.getStorage({key:BEST_BALANCE_KEY}))).data);
          if (stored !== null) merge(stored);
          cacheChecked.current = true;
        }
        const result = await bounded(api.setStorage({key:BEST_BALANCE_KEY,data:JSON.stringify({version:1,bestBalance:best.current})}));
        if (alive.current) setRecordSaved(result?.errMsg === 'setStorage:ok');
      } catch { if (alive.current) setRecordSaved(false); }
    });
    return queue.current;
  },[merge]);

  const rememberBalance = useCallback((value:number) => {
    if (merge(value)) void persist();
  },[merge,persist]);

  useEffect(() => {
    alive.current = true;
    loaded.current = (async () => {
      const {api,version,isBrowser} = await recordClient();
      if (isBrowser) {
        try {
          const value = parseBestBalance(window.localStorage.getItem(BEST_BALANCE_KEY));
          cacheChecked.current = true;
          if (value !== null) merge(value);
          setRecordSaved(true);
        } catch { if (alive.current) setRecordSaved(false); }
      } else if (version >= 9460 && api?.getStorage) {
        try {
          const result = await bounded(api.getStorage({key:BEST_BALANCE_KEY}));
          const value = parseBestBalance(result?.data);
          if (!alive.current) return;
          cacheChecked.current = true;
          if (value !== null) merge(value);
          setRecordSaved(true);
        } catch { if (alive.current) setRecordSaved(false); }
      }
      if (version >= 9510 && api?.getMyRank) {
        try {
          const mine = await bounded(api.getMyRank({board:1,period:'all'}));
          if (alive.current && mine.status === 'EXACT' && validBalance(mine.score)) {
            if (merge(mine.score)) void persist();
          }
          if (alive.current && mine.status === 'OVER_LIMIT' && best.current === null) setRecordSaved(false);
        } catch { /* Personal records remain usable when the leaderboard is unavailable. */ }
      }
      if (alive.current) setRecordLoading(false);
    })();
    return () => { alive.current = false; };
  },[merge,persist]);

  return {bestBalance,recordLoading,recordSaved,rememberBalance};
}
