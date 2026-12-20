import type { Language } from './i18n';

type Result = { errCode?: number; errMsg?: string; routed?: boolean };
type CommentRequest = {
  payload: {
    action: 'post_comment';
    content: string;
    miniToolSnapshotInfo: string;
  };
  saveToAlbum: false;
};

export type ResultCommentHost = {
  launchOptions?: { miniToolEnv?: { buildVersion?: number | string } };
  miniTool?: {
    getLaunchOptions?: () => Promise<{ miniToolEnv?: { buildVersion?: number | string } }>;
    interactionOpenApi?: (input: CommentRequest) => Promise<Result | void>;
  };
};

function readBuildVersion(value: unknown): number | null {
  if ((typeof value !== 'number' && typeof value !== 'string') || !/^[1-9]\d{6,}$/.test(String(value))) return null;
  const version = Number(value);
  return Number.isSafeInteger(version) ? version : null;
}

async function supportsComments(host: ResultCommentHost): Promise<boolean | null> {
  let build = readBuildVersion(host.launchOptions?.miniToolEnv?.buildVersion);
  if (build === null && typeof host.miniTool?.getLaunchOptions === 'function') {
    try {
      const options = await host.miniTool.getLaunchOptions();
      build = readBuildVersion(options?.miniToolEnv?.buildVersion);
    } catch {
      return null;
    }
  }
  return build === null ? null : Math.floor(build / 1000) >= 9490;
}

function commentText(balance: number, language: Language): string {
  const amount = balance.toFixed(1);
  if (language === 'en') {
    return balance >= 140
      ? `I just finished a shift in Kitchen Master with ¥${amount} left in the till! Running the restaurant gets busy, but it’s fun. Come give it a try!`
      : `I just made it through a full shift in Kitchen Master with ¥${amount} left. Serving everyone gets hectic! Try it and see for yourself.`;
  }
  return balance >= 140
    ? `我刚在《厨房大师》完成了一局经营挑战，最后店铺余额￥${amount}！接单做菜、招呼客人还挺有意思，你也来开店试试～`
    : `我刚在《厨房大师》忙完一整局，最后余额￥${amount}，顾客一多真有点手忙脚乱！不信你也来挑战看看～`;
}

export async function sendResultComment(host: ResultCommentHost | undefined, balance: number, language: Language): Promise<string> {
  if (!Number.isFinite(balance) || balance < 0) return '本局余额无效，暂时无法生成评论。';
  if (!host?.miniTool) return '请在小红书客户端中打开游戏后再试。';
  const supported = await supportsComments(host);
  if (supported === null) return '无法确认当前客户端版本，请在小红书 9.49 或更高版本中重试。';
  if (!supported) return '评论功能需要小红书客户端 9.49 或更高版本。';
  const api = host.miniTool;
  if (typeof api.interactionOpenApi !== 'function') return '当前环境不支持发布评论，请在小红书客户端中打开。';

  const roundedBalance = Math.round(balance * 10) / 10;
  const payload: CommentRequest = {
    payload: {
      action: 'post_comment',
      content: commentText(roundedBalance, language),
      miniToolSnapshotInfo: JSON.stringify({ game: '厨房大师中餐厅', page: 'result', balance: roundedBalance }),
    },
    saveToAlbum: false,
  };

  try {
    const result = await api.interactionOpenApi(payload);
    if (result && ((result.errCode != null && Number(result.errCode) !== 0) || /:fail/i.test(result.errMsg || ''))) {
      if (Number(result.errCode) === 20001) return '打开评论区失败，请检查小红书的相关权限。';
      return '打开评论区失败，请稍后重试。';
    }
    if (result && result.routed === false) return '评论区暂时无法打开，请稍后重试。';
    return '评论编辑页已打开，请检查内容后发布。';
  } catch (error) {
    const failure = error as { errCode?: number };
    if (failure?.errCode === 20001) return '打开评论区失败，请检查小红书的相关权限。';
    return '打开评论区失败，请稍后重试。';
  }
}
