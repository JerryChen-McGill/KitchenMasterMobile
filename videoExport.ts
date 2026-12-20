type Launch = { miniToolEnv?: {buildVersion?: number} };
type Result = {errCode?: number; errMsg?: string};
type Tool = {
  getLaunchOptions?(): Promise<Launch>;
  writeTempFile?(input: {data:string}): Promise<Result & {filePath?:string}>;
  saveMediaToPhotosAlbum?(input: {items:{type:'video',filePath:string}[]}): Promise<Result & {results?:Result[]}>;
  postNote?(input: object): Promise<Result | void>;
};
type Host = {launchOptions?:Launch; miniTool?:Tool};

function rejectedReference(error: any) {
  return [10001,50202,50203].includes(Number(error?.errCode)) ||
    /invalid param|invalid file|参数错误|参数无效/i.test(String(error?.errMsg || error?.message || error));
}

function check(result: Result | void) {
  if (result && ((result.errCode != null && Number(result.errCode) !== 0) || /:fail/i.test(result.errMsg || ''))) throw result;
}

function explain(stage: string, error: any) {
  const code = Number(error?.errCode);
  const prefix = stage + '失败' + (code ? '（'+code+'）' : '') + '。';
  if (code === 20001) return prefix+'请检查小红书的相册权限。';
  if (code === 15101) return prefix+'系统相册无法保存该视频。';
  if (rejectedReference(error)) return prefix+'当前环境未接受视频参数，请在手机小红书内验证。';
  return prefix + String(error?.errMsg || error?.message || (typeof error === 'string' ? error : '请稍后重试。')).slice(0,100);
}

// This state belongs to one completed shift only. Never persist a temporary URL.
export function createVideoExport() {
  let saved = false;
  let path = '';
  return async function send(host: Host | undefined, saveOnly: boolean, read: () => Promise<string>,
    cover: () => string, content: string, cancelled: () => boolean, onStage?: (stage: string) => void) {
    let stage = '检查客户端';
    const mark = (next: string) => { stage = next; onStage?.(next); };
    try {
      const tool = host?.miniTool;
      if (!tool) return '请在手机小红书内打开游戏后再试。';
      if (!saveOnly && !tool.postNote) return '当前环境不支持打开笔记编辑页。';
      if (saveOnly && saved) return '视频已保存到相册。';
      let version = Number(host.launchOptions?.miniToolEnv?.buildVersion);
      if (!version && tool.getLaunchOptions) {
        try { version = Number((await tool.getLaunchOptions())?.miniToolEnv?.buildVersion); }
        catch { /* Missing preview metadata must not block an available API. */ }
      }
      const canSave = tool.saveMediaToPhotosAlbum && (!version || version >= 9560000);
      if (saveOnly && !canSave) return '请在支持视频保存的小红书 9.56 或更高版本中打开。';
      let data: string;
      async function direct() {
        if (!data) {
          const uri = await read();
          const payload = uri.slice(uri.lastIndexOf(',')+1).replace(/\s/g,'');
          if (!payload || payload.length%4 || !/^[A-Za-z0-9+/]+={0,2}$/.test(payload) ||
              atob(payload.slice(0,16)).slice(4,8) !== 'ftyp') throw new Error('本局 MP4 数据无效。');
          data = 'data:video/mp4;base64,' + payload;
        }
        return data;
      }
      mark('准备视频');
      if (!path && tool.writeTempFile) {
        const encoded = await direct();
        if (cancelled()) return '';
        try {
          const file = await tool.writeTempFile({data:encoded});
          check(file);
          const ref = file?.filePath?.trim();
          if (ref && /^xhsfile:\/\/\S+$/.test(ref)) path = ref;
        } catch (error) {
          if (Number(error?.errCode) === 20001) throw error;
          // The SDK also accepts a typed Data URI directly.
        }
      }
      let ref = path || await direct();
      if (cancelled()) return '';
      if (!saved && canSave) {
        mark('保存到相册');
        const save = async () => {
          const response = await tool.saveMediaToPhotosAlbum({items:[{type:'video',filePath:ref}]});
          check(response);
          const item = response?.results?.[0];
          check(item);
          if (item?.errCode !== 0) throw new Error('未收到相册保存确认。');
          saved = true;
        };
        try { await save(); }
        catch (error) {
          if (!rejectedReference(error)) throw error;
          if (path) {
            path = '';
            ref = await direct();
            if (cancelled()) return '';
            try { await save(); }
            catch (retry) { if (saveOnly || !rejectedReference(retry)) throw retry; }
          } else if (saveOnly) throw error;
        }
      }
      if (saveOnly) return '视频已保存到相册。';
      if (cancelled()) return '';
      mark('打开笔记编辑页');
      const post = async (withCover: boolean) => {
        const resources = withCover ? {video_url:ref,cover_url:cover()} : {video_url:ref};
        check(await tool.postNote({title:'厨房大师中餐厅挑战',content,pageType:'video_publish',
          mediaInfo:{video_resources:resources}}));
      };
      try { await post(true); }
      catch (error) {
        if (!rejectedReference(error)) throw error;
        path = '';
        ref = await direct();
        if (cancelled()) return '';
        await post(false);
      }
      return saved ? '视频已保存，已打开笔记编辑页。' : '已打开笔记编辑页，视频未保存到相册。';
    } catch (error) {
      return (saved ? '视频已保存到相册。' : '') + explain(stage,error);
    }
  };
}

export const getVideoHost = () => (window as Window & {xhs?:Host}).xhs;
