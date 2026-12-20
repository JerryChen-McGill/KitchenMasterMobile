type HapticStrength = 'light' | 'medium' | 'heavy';
type HapticHost = Window & {
  xhs?: { miniTool?: { vibrateShort?: (options: { type: HapticStrength }) => Promise<unknown> } };
};

// 小红书 9.50+ 通过容器接口提供 iOS 和 Android 的原生触感反馈。
export const vibrate = async (strength: HapticStrength, webDuration: number) => {
  try {
    const miniTool = typeof window === 'undefined' ? undefined : (window as HapticHost).xhs?.miniTool;
    if (typeof miniTool?.vibrateShort === 'function') {
      await miniTool.vibrateShort({ type: strength });
      return;
    }
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      navigator.vibrate(webDuration);
    }
  } catch {
    // 触感反馈失败时继续执行游戏操作。
  }
};
